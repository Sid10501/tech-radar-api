#!/usr/bin/env python3
"""
extract_post.py — URL → JSON with caption, creator, hashtags, transcript.

Usage:
    python3 extract_post.py <url> [--out-dir /tmp/tech-radar] [--no-transcribe]

Design goals:
- Graceful degradation. TikTok/IG sometimes block sandbox IPs; the script
  should still return whatever it could extract (URL + platform at minimum)
  rather than crash.
- Single source of truth for the schema: the JSON keys below are what the
  research agent and the INBOX writer both depend on.
- Best-effort transcription with faster-whisper. Skipped automatically when
  no audio was downloaded or when faster-whisper isn't installed.

JSON schema:
{
  "url": str,
  "platform": "tiktok" | "instagram" | "youtube" | "google_drive" | "other",
  "status": "ok" | "partial" | "failed",
  "error": str | null,
  "title": str | null,
  "creator": str | null,
  "caption": str | null,
  "hashtags": [str],
  "duration_sec": int | null,
  "transcript": str | null,
  "transcript_source": "whisper" | "subs" | "document" | null,
  "visual_text": str | null,
  "visual_text_source": "ocr" | null,
  "upload_date": str | null,
  "raw_metadata_keys": [str],
  "source_links": [str],
  "linked_artifacts": [{"url": str, "type": str, "role": str}],
  "extraction_methods": [str],
  "chapters": [{"title": str, "start_time": number, "end_time": number | null}],
  "top_comments": [{"author": str | null, "text": str, "like_count": int | null, "timestamp": int | str | null}]
}
"""
from __future__ import annotations

import argparse
import queue
import html
from html.parser import HTMLParser
import ipaddress
import json
import math
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlencode, urlparse, quote

# stdlib only on purpose — the fallback has to work even when pip is useless.
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen
from urllib.error import URLError, HTTPError


class DownloadLimitExceeded(Exception):
    pass


# --- Platform detection ------------------------------------------------------

def detect_platform(url: str) -> str:
    host = (urlparse(url).netloc or "").lower()
    if "tiktok.com" in host:
        return "tiktok"
    if "instagram.com" in host:
        return "instagram"
    if "youtube.com" in host or "youtu.be" in host:
        return "youtube"
    if host in {"drive.google.com", "drive.usercontent.google.com"}:
        return "google_drive"
    return "other"


def is_allowed_fetch_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host or host == "localhost" or host.endswith(".localhost"):
        return False
    try:
        ip = ipaddress.ip_address(host)
        return is_public_ip(ip)
    except ValueError:
        pass
    return resolves_to_public_address(host)


def is_public_ip(ip: ipaddress._BaseAddress) -> bool:
    return ip.is_global and not ip.is_multicast


def resolves_to_public_address(host: str) -> bool:
    previous_timeout = socket.getdefaulttimeout()
    socket.setdefaulttimeout(_float_env("FETCH_DNS_TIMEOUT_SEC", 2.0, 0.1, 10.0))
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except OSError:
        return False
    finally:
        socket.setdefaulttimeout(previous_timeout)
    ips: list[ipaddress._BaseAddress] = []
    for info in infos:
        sockaddr = info[4]
        if not sockaddr:
            continue
        try:
            ips.append(ipaddress.ip_address(sockaddr[0]))
        except ValueError:
            continue
    return bool(ips) and all(is_public_ip(ip) for ip in ips)


def run_with_timeout(fn, timeout_sec: float, label: str):
    result_queue: queue.Queue = queue.Queue(maxsize=1)

    def target() -> None:
        try:
            result_queue.put((True, fn()))
        except Exception as e:
            result_queue.put((False, e))

    worker = threading.Thread(target=target, daemon=True)
    worker.start()
    try:
        ok, value = result_queue.get(timeout=timeout_sec)
    except queue.Empty as e:
        raise TimeoutError(f"{label} exceeded {timeout_sec:.1f}s") from e
    if ok:
        return value
    raise value


def output_dir_bytes(out_dir: Path) -> int:
    total = 0
    for path in out_dir.rglob("*"):
        try:
            if path.is_file():
                total += path.stat().st_size
        except OSError:
            continue
    return total


# --- Hashtag extraction ------------------------------------------------------

HASHTAG_RE = re.compile(r"#(\w[\w-]{0,49})")
URL_RE = re.compile(r"https?://[^\s<>)\]]+")


def pull_hashtags(text: str | None) -> list[str]:
    if not text:
        return []
    seen = []
    for m in HASHTAG_RE.findall(text):
        tag = m.lower()
        if tag not in seen:
            seen.append(tag)
    return seen


def pull_links(text: str | None) -> list[str]:
    if not text:
        return []
    seen = []
    for raw in URL_RE.findall(text):
        link = raw.rstrip(".,;:!?\"'")
        if link not in seen:
            seen.append(link)
    return seen

KNOWN_LINKED_ARTIFACTS = {
    "github.com/kunchenguid/no-mistakes": {
        "type": "validation_gate",
        "role": "pre-push validation gate",
    },
    "github.com/kunchenguid/lavish-axi": {
        "type": "interactive_planning",
        "role": "interactive planning artifact",
    },
    "github.com/kunchenguid/gnhf": {
        "type": "long_running_agent",
        "role": "long-running agent loop",
    },
    "github.com/kunchenguid/treehouse": {
        "type": "worktree_orchestration",
        "role": "parallel worktree management",
    },
    "github.com/kunchenguid/firstmate": {
        "type": "agent_orchestration",
        "role": "agent crew coordination",
    },
    "github.com/vercel-labs/skills": {
        "type": "skill",
        "role": "agent skill system",
    },
    "github.com/starmel/opensuperwhisper": {
        "type": "voice_input",
        "role": "voice input tool",
    },
}


def classify_linked_artifacts(links: list[str]) -> list[dict]:
    out = []
    seen: set[str] = set()
    for raw in links:
        url = raw.strip()
        if not url or url in seen:
            continue
        seen.add(url)
        out.append(classify_linked_artifact(url))
    return out


def classify_linked_artifact(url: str) -> dict:
    normalized = normalize_url_for_match(url)
    known = KNOWN_LINKED_ARTIFACTS.get(normalized)
    if known:
        return {"url": url, **known}
    if normalized.startswith("github.com/"):
        return {"url": url, "type": "github_repo", "role": "linked GitHub repository"}
    if normalized in {"wezterm.org/index.html", "wezterm.org"}:
        return {"url": url, "type": "terminal_tool", "role": "terminal cockpit"}
    if normalized == "axi.md":
        return {"url": url, "type": "agent_interface", "role": "agent-facing CLI/interface pattern"}
    if normalized.startswith("linktr.ee/"):
        return {"url": url, "type": "profile", "role": "creator/profile link"}
    if normalized.endswith(".dev") or ".dev/" in normalized or normalized.endswith(".io") or ".io/" in normalized:
        return {"url": url, "type": "docs", "role": "documentation site"}
    return {"url": url, "type": "reference", "role": "source reference"}


def normalize_url_for_match(url: str) -> str:
    try:
        parsed = urlparse(url)
        host = parsed.netloc or ""
        path = parsed.path.rstrip("/")
        return f"{host}{path}".lower()
    except Exception:
        return re.sub(r"^https?://", "", url.lower()).rstrip("/")


def extract_youtube_video_id(url: str) -> str | None:
    parsed = urlparse(url)
    host = (parsed.netloc or "").lower()
    if "youtu.be" in host:
        video_id = parsed.path.strip("/").split("/")[0]
        return video_id or None
    if "youtube.com" in host:
        if parsed.path == "/watch":
            return parse_qs(parsed.query).get("v", [None])[0]
        parts = [part for part in parsed.path.split("/") if part]
        if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live"}:
            return parts[1]
    return None


def extract_google_drive_file_id(url: str) -> str | None:
    parsed = urlparse(url)
    host = (parsed.netloc or "").lower()
    if host not in {"drive.google.com", "drive.usercontent.google.com"}:
        return None
    parts = [part for part in parsed.path.split("/") if part]
    if len(parts) >= 3 and parts[0] == "file" and parts[1] == "d":
        return parts[2]
    query_id = parse_qs(parsed.query).get("id", [None])[0]
    return query_id or None


# --- oEmbed / HTML fallback --------------------------------------------------

OEMBED_ENDPOINTS = {
    "tiktok":    "https://www.tiktok.com/oembed?url={url}",
    "instagram": "https://graph.facebook.com/v17.0/instagram_oembed?url={url}&access_token=",
    "youtube":   "https://www.youtube.com/oembed?url={url}&format=json",
}

_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15"


def _http_get(url: str, timeout: int = 10) -> str | None:
    if not is_allowed_fetch_url(url):
        return None
    try:
        req = Request(url, headers={"User-Agent": _UA, "Accept": "application/json,text/html;q=0.9,*/*;q=0.5"})
        with urlopen(req, timeout=timeout) as r:
            max_bytes = _int_env("HTTP_TEXT_MAX_BYTES", 2 * 1024 * 1024, 1024, 10 * 1024 * 1024)
            return _read_limited_response(r, max_bytes).decode("utf-8", errors="replace")
    except (DownloadLimitExceeded, URLError, HTTPError, TimeoutError, OSError):
        return None


_TIKTOK_PAGE_HOSTS = {"www.tiktok.com", "tiktok.com", "vm.tiktok.com", "vt.tiktok.com"}
_TIKTOK_POST = re.compile(r"/(@[A-Za-z0-9._-]*)/(photo|video)/([0-9]{10,22})/?")
_TIKTOK_STATE = re.compile(r"""<script\b[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>(.*?)</script>""", re.S)


def tiktok_url_allowed(url: str, media: bool = False) -> bool:
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        allowed = host.endswith((".tiktokcdn.com", ".tiktokcdn-us.com")) if media else host in _TIKTOK_PAGE_HOSTS
        return bool(allowed and parsed.scheme == "https" and parsed.port in (None, 443)
                    and parsed.username is None and parsed.password is None)
    except ValueError:
        return False


def fetch_tiktok_asset(url: str, *, media: bool, max_bytes: int) -> tuple[str, bytes] | None:
    if not tiktok_url_allowed(url, media) or not is_allowed_fetch_url(url):
        return None

    class ScopedRedirect(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            if not tiktok_url_allowed(newurl, media) or not is_allowed_fetch_url(newurl):
                raise URLError("TikTok redirect outside expected origin")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    try:
        with build_opener(ScopedRedirect()).open(Request(url, headers={"User-Agent": _UA}), timeout=12) as response:
            return response.geturl(), _read_limited_response(response, max_bytes) if max_bytes else b""
    except (DownloadLimitExceeded, URLError, HTTPError, TimeoutError, OSError, ValueError):
        return None


def tiktok_photo_manifest(url: str) -> dict | None:
    parsed = urlparse(url)
    post = _TIKTOK_POST.fullmatch(parsed.path)
    if not post and (parsed.hostname in {"vt.tiktok.com", "vm.tiktok.com"} or parsed.path.startswith("/t/")):
        resolved = fetch_tiktok_asset(url, media=False, max_bytes=0)
        post = _TIKTOK_POST.fullmatch(urlparse(resolved[0]).path) if resolved else None
    if not post or parsed.hostname not in _TIKTOK_PAGE_HOSTS:
        return None
    author, kind, post_id = post.groups()
    unavailable = {"entries": [], "caption": None, "creator": None} if kind == "photo" else None
    # TikTok serves the public photo manifest on the video rendering of the same post ID.
    page = fetch_tiktok_asset(f"https://www.tiktok.com/{author}/video/{post_id}", media=False,
                              max_bytes=_int_env("HTTP_TEXT_MAX_BYTES", 2 * 1024**2, 1024, 10 * 1024**2))
    if not page:
        return unavailable
    match = _TIKTOK_STATE.search(page[1].decode("utf-8", errors="replace"))
    if not match:
        return unavailable
    try:
        detail = json.loads(match[1])["__DEFAULT_SCOPE__"]["webapp.video-detail"]
        item = detail["itemInfo"]["itemStruct"]
        photos = item["imagePost"]["images"]
        if detail.get("statusCode") != 0 or item.get("id") != post_id or not isinstance(photos, list) or not 1 <= len(photos) <= 100:
            return unavailable
    except (KeyError, TypeError, ValueError, AttributeError, RecursionError):
        return unavailable
    children = []
    for photo in photos:
        image = photo.get("imageURL") if isinstance(photo, dict) else None
        urls = image.get("urlList") if isinstance(image, dict) else None
        candidates = urls[:5] if isinstance(urls, list) else []
        first = next((u for u in candidates if isinstance(u, str) and tiktok_url_allowed(u, media=True)), None)
        children.append({"thumbnail": first})
    account = item.get("author")
    handle = account.get("uniqueId") if isinstance(account, dict) else None
    return {
        "entries": children,
        "creator": handle if isinstance(handle, str) and handle else author[1:] or None,
        "caption": item.get("desc") if isinstance(item.get("desc"), str) else None,
    }


def try_oembed(url: str, platform: str) -> dict | None:
    endpoint = OEMBED_ENDPOINTS.get(platform)
    if not endpoint:
        return None
    body = _http_get(endpoint.format(url=quote(url, safe=":/?&=@")))
    if not body:
        return None
    try:
        return json.loads(body)
    except json.JSONDecodeError:
        return None


class PostMetaParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta: dict[str, str] = {}

    def handle_starttag(self, tag, attrs):
        if tag != "meta":
            return
        values = dict(attrs)
        key = (values.get("property") or values.get("name") or "").lower()
        content = (values.get("content") or "").strip()
        if content and key in {"og:title", "og:description", "og:image", "twitter:title", "twitter:description", "description"}:
            self.meta.setdefault(key, content)


def try_html_meta(url: str) -> dict | None:
    body = _http_get(url, timeout=12)
    if not body:
        return None
    parser = PostMetaParser()
    try:
        parser.feed(body)
        parser.close()
    except (ValueError, AssertionError):
        pass  # Malformed markup may follow usable head metadata.
    return parser.meta or None


# --- yt-dlp extraction -------------------------------------------------------

def run_ytdlp(
    url: str,
    out_dir: Path,
    want_audio: bool,
    want_video: bool,
    want_subtitles: bool,
    max_comments: int,
) -> tuple[dict | None, Path | None, Path | None, str | None]:
    """Return (info_dict, audio_path, video_path, error). Any of those may be None."""
    if not is_allowed_fetch_url(url):
        return None, None, None, "yt-dlp blocked: unsafe URL"
    try:
        import yt_dlp  # type: ignore
    except ImportError as e:
        return None, None, None, f"yt-dlp not installed: {e}"

    want_comments = max_comments > 0
    node = shutil.which("node")
    max_download_bytes = _int_env("YTDLP_MAX_DOWNLOAD_BYTES", 50 * 1024 * 1024, 1024 * 1024, 500 * 1024 * 1024)
    socket_timeout = _float_env("YTDLP_SOCKET_TIMEOUT_SEC", 20.0, 1.0, 120.0)
    def duration_filter(info, *, incomplete=False):
        duration = info.get("duration") if isinstance(info, dict) else None
        return "duration_limit: media exceeds 1800 seconds" if isinstance(duration, (int, float)) and duration > 1800 else None
    ydl_opts = {
        # Node is supplied by our container; yt-dlp only enables Deno by default.
        **({"js_runtimes": {"node": {"path": node}}} if node else {}),
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "socket_timeout": socket_timeout,
        "retries": 1,
        "fragment_retries": 1,
        "max_filesize": max_download_bytes,
        "match_filter": duration_filter,
        "skip_download": not (want_audio or want_video),
        "outtmpl": str(out_dir / "%(id)s.%(ext)s"),
        "format": "best[height<=720]/best" if want_video else "bestaudio/best",
        "keepvideo": want_video,
        "postprocessors": [] if (not want_audio or want_video) else [
            {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "64"},
        ],
        "writesubtitles": want_subtitles,
        "writeautomaticsub": want_subtitles,
        "subtitleslangs": ["en", "en.*"],
        "subtitlesformat": "vtt/best",
        "getcomments": want_comments,
        "extractor_args": {
            "youtube": {
                "comment_sort": ["top"],
                "max_comments": [str(max_comments)],
            },
        } if want_comments else {},
    }

    audio_path: Path | None = None
    video_path: Path | None = None
    info: dict | None = None
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = run_with_timeout(
                lambda: ydl.extract_info(url, download=want_audio or want_video or want_subtitles),
                _float_env("YTDLP_EXTRACT_TIMEOUT_SEC", 60.0, 1.0, 300.0),
                "yt-dlp extract_info",
            )
            if (want_audio or want_video or want_subtitles) and output_dir_bytes(out_dir) > max_download_bytes:
                return info, None, None, f"yt-dlp download exceeded {max_download_bytes} bytes"
            if (want_audio or want_video) and info:
                base = Path(ydl.prepare_filename(info))
                if want_video:
                    candidates = [
                        base,
                        base.with_suffix(".mp4"),
                        base.with_suffix(".webm"),
                        base.with_suffix(".mkv"),
                        base.with_suffix(".mov"),
                    ]
                    video_path = next((p for p in candidates if p.exists()), None)
                    if want_audio and video_path:
                        audio_path = video_path
                mp3 = base.with_suffix(".mp3")
                if mp3.exists():
                    audio_path = mp3
                elif not audio_path and base.exists():
                    audio_path = base
        return info, audio_path, video_path, None
    except TimeoutError as e:
        return info, audio_path, video_path, f"yt-dlp timeout: {e}"
    except Exception as e:
        return info, audio_path, video_path, f"yt-dlp error: {e.__class__.__name__}: {e}"


def parse_vtt_text(path: Path) -> str | None:
    try:
        body = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None

    lines: list[str] = []
    seen: set[str] = set()
    for raw in body.splitlines():
        line = raw.strip()
        if (
            not line
            or line == "WEBVTT"
            or line.startswith("Kind:")
            or line.startswith("Language:")
            or line.startswith("NOTE")
            or "-->" in line
            or re.match(r"^\d+$", line)
        ):
            continue
        clean = html.unescape(re.sub(r"<[^>]+>", "", line))
        clean = re.sub(r"\s+", " ", clean).strip()
        if not clean:
            continue
        key = clean.lower()
        if key not in seen:
            seen.add(key)
            lines.append(clean)
    text = " ".join(lines).strip()
    return text or None


def parse_vtt_segments(path: Path) -> list[dict]:
    try:
        body = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    def millis(value: str) -> int:
        parts = value.replace(",", ".").split(":")
        seconds = float(parts[-1]) + (int(parts[-2]) * 60 if len(parts) > 1 else 0) + (int(parts[-3]) * 3600 if len(parts) > 2 else 0)
        return round(seconds * 1000)
    out: list[dict] = []
    for block in re.split(r"\n\s*\n", body):
        lines = [line.strip() for line in block.splitlines() if line.strip()]
        timing = next((line for line in lines if "-->" in line), None)
        if not timing:
            continue
        start, end = [part.strip().split()[0] for part in timing.split("-->", 1)]
        text = " ".join(re.sub(r"<[^>]+>", "", line) for line in lines[lines.index(timing) + 1:]).strip()
        text = re.sub(r"\s+", " ", html.unescape(text))
        if text:
            out.append({"start_ms": millis(start), "end_ms": millis(end), "text": text})
    return out


def find_subtitle_text(out_dir: Path, video_id: str | None) -> tuple[str | None, list[dict], str | None]:
    patterns = [f"{video_id}*.vtt"] if video_id else ["*.vtt"]
    for pattern in patterns:
        for path in sorted(out_dir.glob(pattern), key=lambda p: p.stat().st_size):
            text = parse_vtt_text(path)
            if text:
                name = path.stem.rpartition(".")[2]
                return text, parse_vtt_segments(path), valid_track_language(name) if "." in path.stem else None
    return None, [], None


def valid_track_language(value: object) -> str | None:
    return value if isinstance(value, str) and re.fullmatch(r"[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*", value) else None


def track_rank(language: str, kind: str, source_language: str | None) -> tuple:
    # Keep original-language speech aligned with the frames. Within that language prefer manual text.
    code = language.lower().removesuffix("-orig")
    source = (source_language or "").lower()
    match = bool(source and code.split("-")[0] == source.split("-")[0])
    return (not match if source else False, kind != "manual", code != source,
            not language.endswith("-orig"), code.split("-")[0] != "en", language)


def youtube_source_language(info: dict | None) -> str | None:
    info = info or {}
    reported = valid_track_language(info.get("language"))
    if reported:
        return reported
    # yt-dlp marks original auto-caption tracks with "-orig"; translations can have many codes.
    originals = {code[:-5] for code in info.get("automatic_captions") or {}
                 if valid_track_language(code) and code.endswith("-orig")}
    return originals.pop() if len(originals) == 1 else None


def preferred_cli_track(info: dict | None) -> tuple[str | None, str]:
    info = info or {}
    tracks = []
    for field, kind in (("subtitles", "manual"), ("automatic_captions", "generated")):
        for code, formats in (info.get(field) or {}).items():
            if not valid_track_language(code) or not formats:
                continue
            # yt-dlp lists machine translations alongside original ASR tracks.
            if kind == "generated" and all("tlang=" in str(f.get("url", "")) for f in formats if isinstance(f, dict)):
                continue
            tracks.append((code, kind))
    source_language = youtube_source_language(info)
    return min(tracks, key=lambda track: track_rank(*track, source_language)) if tracks else (None, "unknown")


def download_subtitles_cli(url: str, out_dir: Path, code: str | None = None, kind: str = "unknown") -> str | None:
    if not is_allowed_fetch_url(url):
        return "subtitle fallback blocked: unsafe URL"
    if not shutil.which("yt-dlp"):
        return "subtitle fallback skipped: yt-dlp CLI not installed"
    flags = {"manual": ["--write-subs"], "generated": ["--write-auto-subs"]}.get(kind, ["--write-subs", "--write-auto-subs"])
    node = shutil.which("node")
    try:
        subprocess.run(
            [
                "yt-dlp",
                *(["--js-runtimes", f"node:{node}"] if node else []),
                "--skip-download",
                *flags,
                "--sub-langs",
                code or "en.*",
                "--sub-format",
                "vtt/srv3/best",
                "--convert-subs",
                "vtt",
                "-o",
                str(out_dir / "%(id)s.%(ext)s"),
                url,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            timeout=45,
        )
        return None
    except Exception as e:
        return f"subtitle fallback error: {e.__class__.__name__}: {e}"


def run_ytdlp_json_cli(url: str, max_comments: int) -> tuple[dict | None, str | None]:
    if not is_allowed_fetch_url(url):
        return None, "metadata fallback blocked: unsafe URL"
    if not shutil.which("yt-dlp"):
        return None, "metadata fallback skipped: yt-dlp CLI not installed"
    node = shutil.which("node")
    args = ["yt-dlp", "--skip-download", *(["--js-runtimes", f"node:{node}"] if node else [])]
    if detect_platform(url) == "instagram":
        args.extend(["--dump-single-json", "--ignore-no-formats-error", "--compat-options", "no-certifi"])
    else:
        args.append("--dump-json")
    if max_comments > 0:
        args.extend([
            "--write-comments",
            "--extractor-args",
            f"youtube:comment_sort=top;max_comments={max_comments}",
        ])
    args.append(url)
    try:
        result = subprocess.run(
            args,
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=45,
        )
        return json.loads(result.stdout), None
    except Exception as e:
        return None, f"metadata fallback error: {e.__class__.__name__}: {e}"


def merge_cli_info(info: dict | None, cli_info: dict | None) -> dict | None:
    if not cli_info:
        return info
    if not info:
        return cli_info
    for key in ("description", "title", "fulltitle", "uploader", "channel", "duration", "upload_date", "id"):
        if not info.get(key) and cli_info.get(key):
            info[key] = cli_info[key]
    if cli_info.get("comments"):
        info["comments"] = cli_info["comments"]
    return info


def transcript_snippets_to_text(snippets) -> str | None:
    lines: list[str] = []
    seen: set[str] = set()
    for snippet in snippets or []:
        raw = None
        if isinstance(snippet, dict):
            raw = snippet.get("text")
        else:
            raw = getattr(snippet, "text", None)
        clean = html.unescape(str(raw or ""))
        clean = re.sub(r"\s+", " ", clean).strip()
        if not clean:
            continue
        key = clean.lower()
        if key not in seen:
            seen.add(key)
            lines.append(clean)
    text = " ".join(lines).strip()
    return text or None


def transcript_snippets_to_segments(snippets) -> list[dict]:
    out: list[dict] = []
    for snippet in snippets or []:
        value = snippet if isinstance(snippet, dict) else {
            "text": getattr(snippet, "text", None), "start": getattr(snippet, "start", None), "duration": getattr(snippet, "duration", None),
        }
        text = re.sub(r"\s+", " ", html.unescape(str(value.get("text") or ""))).strip()
        start = value.get("start")
        duration = value.get("duration")
        if text and isinstance(start, (int, float)):
            out.append({"start_ms": round(start * 1000), "end_ms": round((start + (duration if isinstance(duration, (int, float)) else 0)) * 1000), "text": text})
    return out


def fetch_youtube_transcript_api(video_id: str | None, source_language: str | None) -> tuple[str | None, list[dict], dict | None, str | None]:
    if not video_id:
        return None, [], None, "youtube-transcript-api skipped: missing video id"
    try:
        from youtube_transcript_api import YouTubeTranscriptApi  # type: ignore
        tracks = [track for track in YouTubeTranscriptApi().list(video_id) if valid_track_language(track.language_code)]
        ordered = sorted(tracks, key=lambda track: track_rank(track.language_code, "generated" if track.is_generated else "manual", source_language))
        failure = None
        for track in ordered[:2]:
            try:
                raw = track.fetch().to_raw_data()
            except Exception as exc:
                failure = exc
                continue
            text = transcript_snippets_to_text(raw)
            if text:
                provenance = {"language": track.language_code, "kind": "generated" if track.is_generated else "manual"}
                return text, transcript_snippets_to_segments(raw), provenance, None
        if failure:
            raise failure
        return None, [], None, "youtube-transcript-api: no usable caption track"
    except Exception as e:
        return None, [], None, f"youtube-transcript-api error: {e.__class__.__name__}: {e}"


def collect_chapters(info: dict | None) -> list[dict]:
    if not info:
        return []
    out = []
    for chapter in info.get("chapters") or []:
        title = str(chapter.get("title") or "").strip()
        start_time = chapter.get("start_time")
        if not title or not isinstance(start_time, (int, float)):
            continue
        end_time = chapter.get("end_time")
        out.append({
            "title": title,
            "start_time": start_time,
            "end_time": end_time if isinstance(end_time, (int, float)) else None,
        })
    return out


def collect_top_comments(info: dict | None, max_comments: int) -> list[dict]:
    if not info or max_comments <= 0:
        return []
    comments = info.get("comments") or []
    out = []
    for comment in comments[:max_comments]:
        text = str(comment.get("text") or "").strip()
        if not text:
            continue
        out.append({
            "author": comment.get("author"),
            "text": text,
            "like_count": comment.get("like_count"),
            "timestamp": comment.get("timestamp"),
        })
    return out


def parse_youtube_api_comments(payload: dict, max_comments: int) -> list[dict]:
    out = []
    for item in (payload.get("items") or [])[:max_comments]:
        snippet = (
            item.get("snippet", {})
            .get("topLevelComment", {})
            .get("snippet", {})
        )
        text = html.unescape(str(snippet.get("textDisplay") or snippet.get("textOriginal") or "")).strip()
        if not text:
            continue
        out.append({
            "author": snippet.get("authorDisplayName"),
            "text": text,
            "like_count": snippet.get("likeCount"),
            "timestamp": snippet.get("publishedAt"),
        })
    return out


def fetch_youtube_api_comments(video_id: str | None, max_comments: int) -> tuple[list[dict], str | None]:
    api_key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if not api_key or not video_id or max_comments <= 0:
        return [], None
    params = urlencode({
        "part": "snippet",
        "videoId": video_id,
        "maxResults": min(max_comments, 100),
        "order": "relevance",
        "textFormat": "plainText",
        "key": api_key,
    })
    body = _http_get(f"https://www.googleapis.com/youtube/v3/commentThreads?{params}", timeout=12)
    if not body:
        return [], "youtube-data-api comments error: empty response"
    try:
        payload = json.loads(body)
    except json.JSONDecodeError as e:
        return [], f"youtube-data-api comments error: invalid JSON: {e}"
    if payload.get("error"):
        message = payload.get("error", {}).get("message") or "unknown API error"
        return [], f"youtube-data-api comments error: {message}"
    return parse_youtube_api_comments(payload, max_comments), None


# --- Google Drive documents --------------------------------------------------

def filename_from_content_disposition(value: str | None) -> str | None:
    if not value:
        return None
    star_match = re.search(r"filename\*=UTF-8''([^;]+)", value, re.IGNORECASE)
    if star_match:
        return unquote(star_match.group(1).strip())
    match = re.search(r'filename="?(?P<name>[^";]+)"?', value, re.IGNORECASE)
    if match:
        return match.group("name").strip()
    return None


def safe_download_name(filename: str | None, fallback: str) -> str:
    raw = filename or fallback
    clean = re.sub(r"[/\\:\0]+", "-", raw).strip().strip(".")
    return clean or fallback


def download_google_drive_file(url: str, out_dir: Path) -> tuple[Path | None, str | None, str | None]:
    if not is_allowed_fetch_url(url):
        return None, None, "google-drive download blocked: unsafe URL"
    file_id = extract_google_drive_file_id(url)
    if not file_id:
        return None, None, "google-drive: missing file id"

    max_bytes = _int_env("GOOGLE_DRIVE_MAX_BYTES", 25 * 1024 * 1024, 1024, 100 * 1024 * 1024)
    download_url = f"https://drive.google.com/uc?export=download&id={quote(file_id)}"
    try:
        req = Request(download_url, headers={"User-Agent": _UA, "Accept": "*/*"})
        with urlopen(req, timeout=30) as r:
            filename = filename_from_content_disposition(r.headers.get("content-disposition"))
            body = _read_limited_response(r, max_bytes)
    except DownloadLimitExceeded:
        return None, None, f"google-drive download skipped: file exceeds {max_bytes} bytes"
    except (URLError, HTTPError, TimeoutError, OSError) as e:
        return None, None, f"google-drive download error: {e.__class__.__name__}: {e}"

    if body.lstrip().startswith(b"<"):
        return None, filename, "google-drive download error: received HTML instead of file bytes"

    name = safe_download_name(filename, f"{file_id}.bin")
    path = out_dir / name
    try:
        path.write_bytes(body)
    except OSError as e:
        return None, filename, f"google-drive write error: {e.__class__.__name__}: {e}"
    return path, filename or name, None


def extract_pdf_text(path: Path) -> tuple[str | None, str | None]:
    try:
        from pypdf import PdfReader  # type: ignore
    except ImportError as e:
        return None, f"pypdf not installed: {e}"

    max_pages = _int_env("PDF_MAX_PAGES", 20, 1, 200)
    max_chars = _int_env("PDF_MAX_CHARS", 20000, 1000, 100000)
    try:
        reader = PdfReader(str(path))
        parts: list[str] = []
        for page in reader.pages[:max_pages]:
            text = page.extract_text() or ""
            clean = re.sub(r"\s+", " ", text).strip()
            if clean:
                parts.append(clean)
            if sum(len(part) for part in parts) >= max_chars:
                break
        body = "\n\n".join(parts).strip()
        return (body[:max_chars] or None), None
    except Exception as e:
        return None, f"pdf extraction error: {e.__class__.__name__}: {e}"


# --- Whisper transcription ---------------------------------------------------

def transcribe(audio_path: Path) -> tuple[str | None, list[dict], str | None]:
    # A silent video is usable visual evidence, not a Whisper decoder failure.
    if shutil.which("ffprobe"):
        try:
            probe = subprocess.run([
                "ffprobe", "-v", "error", "-select_streams", "a", "-show_entries",
                "stream=index", "-of", "json", str(audio_path),
            ], capture_output=True, text=True, timeout=10)
            streams = json.loads(probe.stdout).get("streams") if probe.returncode == 0 else None
            if streams == []:
                return None, [], "no audio stream: transcription skipped"
        except (OSError, ValueError, subprocess.TimeoutExpired):
            pass  # Unknown stream state: let the existing decoder report its result.
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError as e:
        return None, [], f"faster-whisper not installed: {e}"
    try:
        whisper_model = os.environ.get("WHISPER_MODEL", "tiny")
        model = WhisperModel(whisper_model, device="cpu", compute_type="int8")
        segments, _info = model.transcribe(str(audio_path), language=None, vad_filter=True)
        items = list(segments)
        text = " ".join(seg.text.strip() for seg in items).strip()
        timed = [{"start_ms": round(seg.start * 1000), "end_ms": round(seg.end * 1000), "text": seg.text.strip()} for seg in items if seg.text.strip()]
        return text or None, timed, None if text else "whisper: no speech text returned"
    except Exception as e:
        return None, [], f"whisper error: {e.__class__.__name__}: {e}"


# --- On-screen text OCR ------------------------------------------------------

IMAGE_EXTENSIONS = {"jpg", "jpeg", "png", "webp", "avif"}
HEIF_URL_EXTENSIONS = {"heic", "heif"}
IMAGE_URL_EXTENSIONS = IMAGE_EXTENSIONS | HEIF_URL_EXTENSIONS


def negotiated_image_extension(body: bytes) -> str | None:
    """Instagram may serve JPEG from a HEIC URL after content negotiation."""
    if body.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if body.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if body.startswith(b"RIFF") and body[8:12] == b"WEBP":
        return "webp"
    return None


def _int_env(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except ValueError:
        return default
    return max(minimum, min(maximum, value))


def _float_env(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.environ.get(name, str(default)))
    except ValueError:
        return default
    return max(minimum, min(maximum, value))


def _read_limited_response(response, max_bytes: int) -> bytes:
    content_length = response.headers.get("content-length") or response.headers.get("Content-Length")
    if content_length:
        try:
            if int(content_length) > max_bytes:
                raise DownloadLimitExceeded(f"response exceeds {max_bytes} bytes")
        except ValueError:
            pass
    body = response.read(max_bytes + 1)
    if len(body) > max_bytes:
        raise DownloadLimitExceeded(f"response exceeds {max_bytes} bytes")
    return body


def clean_ocr_line(line: str) -> str:
    return re.sub(r"\s+", " ", line).strip()


def merge_text_blocks(blocks: list[str | None]) -> str:
    seen: set[str] = set()
    lines: list[str] = []
    for block in blocks:
        if not block:
            continue
        for line in block.splitlines():
            clean = clean_ocr_line(line)
            if len(clean) < 3:
                continue
            key = clean.lower()
            if key in seen:
                continue
            seen.add(key)
            lines.append(clean)
    return "\n".join(lines).strip()


def collect_image_urls(info: dict | None, meta: dict | None = None) -> list[str]:
    urls: list[str] = []
    seen: set[str] = set()

    def add(value: object) -> None:
        if not isinstance(value, str) or not value.startswith("http"):
            return
        clean = html.unescape(value).rstrip("),.;")
        if clean in seen:
            return
        lowered = clean.split("?", 1)[0].rsplit(".", 1)[-1].lower()
        if lowered not in IMAGE_URL_EXTENSIONS:
            return
        seen.add(clean)
        urls.append(clean)

    def walk(node: object) -> None:
        if isinstance(node, list):
            for item in node:
                walk(item)
            return
        if not isinstance(node, dict):
            return
        add(node.get("thumbnail"))
        add(node.get("display_url"))
        ext = str(node.get("ext") or "").lower()
        if ext in IMAGE_URL_EXTENSIONS:
            add(node.get("url"))
        for thumb in node.get("thumbnails") or []:
            if isinstance(thumb, dict):
                add(thumb.get("url"))
        walk(node.get("entries") or [])
        walk(node.get("requested_downloads") or [])

    walk(info or {})
    if meta:
        add(meta.get("og:image") or meta.get("twitter:image"))
    # Keep directly supported thumbnails ahead of aliases that may contain genuine HEIF.
    return sorted(urls, key=lambda url: urlparse(url).path.rsplit(".", 1)[-1].lower() in HEIF_URL_EXTENSIONS)


def download_image_assets(urls: list[str], out_dir: Path, *, tiktok: bool = False) -> tuple[list[Path], list[dict], list[str]]:
    max_images = _int_env("OCR_MAX_IMAGES", 8, 1, 20)
    images_dir = out_dir / "ocr-images"
    images_dir.mkdir(parents=True, exist_ok=True)
    paths: list[Path] = []
    assets: list[dict] = []
    warnings: list[str] = []

    for index, url in enumerate(urls[:max_images], start=1):
        ext = url.split("?", 1)[0].rsplit(".", 1)[-1].lower()
        if tiktok:
            reply = fetch_tiktok_asset(url, media=True, max_bytes=_int_env("OCR_IMAGE_MAX_BYTES", 5 * 1024**2, 1024, 25 * 1024**2))
            body = reply[1] if reply else None
        else:
            body = _http_get_bytes(url, timeout=15)
        if body is None:
            warnings.append("TikTok image download failed" if tiktok else f"image download failed: {url}")
            continue
        if ext in HEIF_URL_EXTENSIONS:
            negotiated = negotiated_image_extension(body)
            if negotiated is None:
                warnings.append(f"image {index}: HEIF URL returned an unsupported image format")
                continue
            ext = negotiated
        elif ext not in IMAGE_EXTENSIONS:
            ext = "jpg"
        path = images_dir / f"image-{index:03d}.{ext}"
        try:
            path.write_bytes(body)
        except OSError as e:
            warnings.append(f"image write failed: {e}")
            continue
        paths.append(path)
        assets.append({
            "type": "image",
            "source": "tiktok:photo-manifest" if tiktok else "metadata",
            "url": None if tiktok else url,
            "path": str(path),
            "ocr_text": None,
            "confidence": "medium",
        })

    return paths, assets, warnings


def _http_get_bytes(url: str, timeout: int = 10) -> bytes | None:
    if not is_allowed_fetch_url(url):
        return None
    try:
        req = Request(url, headers={"User-Agent": _UA, "Accept": "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5"})
        with urlopen(req, timeout=timeout) as r:
            max_bytes = _int_env("OCR_IMAGE_MAX_BYTES", 5 * 1024 * 1024, 1024, 25 * 1024 * 1024)
            return _read_limited_response(r, max_bytes)
    except (DownloadLimitExceeded, URLError, HTTPError, TimeoutError, OSError):
        return None


def ocr_still_image(path: Path, mode: int, timeout: float) -> tuple[str, float, int]:
    """Read text and word confidence from the same Tesseract invocation."""
    result = subprocess.run(
        ["tesseract", str(path), "stdout", "--psm", str(mode), "tsv"],
        env={**os.environ, "OMP_THREAD_LIMIT": os.environ.get("OMP_THREAD_LIMIT", "1")},
        check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=timeout,
    )
    lines: dict[tuple[str, ...], list[str]] = {}
    scores = []
    confident_chars = 0
    for row in result.stdout.splitlines():
        fields = row.split("\t", 11)
        if len(fields) != 12 or fields[0] != "5" or not fields[11].strip():
            continue
        word = fields[11].strip()
        score = float(fields[10])
        lines.setdefault(tuple(fields[1:5]), []).append(word)
        scores.append(score)
        if score >= 65:
            confident_chars += sum(char.isalnum() for char in word)
    text = "\n".join(" ".join(words) for words in lines.values())
    return text, sum(scores) / len(scores) if scores else 0.0, confident_chars


def extract_image_text(image_paths: list[Path]) -> tuple[str | None, str | None]:
    if not shutil.which("tesseract"):
        return None, "ocr skipped: tesseract not installed"
    blocks: list[str] = []
    failures = []
    for image_path in image_paths:
        if not image_path.exists():
            failures.append("ocr: image unavailable")
            continue
        budget = _float_env("OCR_TESSERACT_TIMEOUT_SEC", 20.0, 1.0, 120.0)
        deadline = time.monotonic() + budget
        try:
            text, confidence, reliable_chars = ocr_still_image(image_path, 6, budget)
        except (OSError, subprocess.SubprocessError, ValueError) as exc:
            failures.append(f"ocr: {type(exc).__name__}")
            continue
        remaining = deadline - time.monotonic()
        # One sparse-layout pass for weak screenshots, sharing the original image timeout.
        if (confidence < 80 or reliable_chars < 12) and remaining >= 0.25:
            try:
                sparse, sparse_confidence, sparse_chars = ocr_still_image(image_path, 11, remaining)
                if sparse_chars > 0 and sparse_confidence > confidence and sparse_chars >= 0.85 * reliable_chars:
                    text = sparse
            except (OSError, subprocess.SubprocessError, ValueError):
                pass
        blocks.append(text)
    text = merge_text_blocks(blocks)
    return text or None, ", ".join(dict.fromkeys(failures)) or None


def probe_video_duration(video_path: Path) -> float | None:
    if not shutil.which("ffprobe"):
        return None
    try:
        result = subprocess.run(
            [
                "ffprobe", "-v", "error", "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1", str(video_path),
            ],
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=10,
        )
        duration = float(result.stdout.strip())
        return duration if duration > 0 else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def frame_sample_interval(duration_sec: float | None, max_frames: int) -> float:
    """Configured spacing is a minimum; a bounded budget still covers the full duration."""
    configured_interval = os.getenv("OCR_FRAME_INTERVAL_SEC")
    minimum = _float_env("OCR_FRAME_INTERVAL_SEC", 2.0, 0.5, 10.0) if configured_interval and configured_interval.strip() else 0.5
    if isinstance(duration_sec, (int, float)) and math.isfinite(duration_sec) and duration_sec > 0:
        return max(minimum, duration_sec / max(1, max_frames))
    return max(2.0, minimum)


def _screen_anchor(samples: list[tuple[float, float, float]], start: float, end: float, anchor: float) -> float:
    """Prefer a short, detailed screen within this window, retaining the anchor on scrolls."""
    cuts = [t for t, change, _ in samples if change > 0.1 and start < t < end]
    if not cuts:
        return anchor
    scenes = list(zip([start, *cuts], [*cuts, end]))
    # Opening cards can identify the project before a presenter or demo takes over.
    if start == 0 and 0.5 <= cuts[0] <= 1.5 and cuts[0] < anchor:
        return cuts[0] / 2
    # If a cut coincides with a seek, capture the preceding shot (even a very
    # brief one). Ignore adjacent spikes during a single multi-frame transition.
    before, cut = min(scenes[:-1], key=lambda pair: abs(pair[1] - anchor))
    if abs(cut - anchor) <= 0.2 + 1e-9 and cut - before >= 0.2 - 1e-9:
        return (before + cut) / 2

    # Fine horizontal detail is a cheap proxy for letters and browser chrome.
    # Require sustained contrast well above the anchor, avoiding one-frame
    # flashes. Prefer the closest qualifying shot to retain temporal coverage.
    nearby = [detail for t, _, detail in samples if abs(t - anchor) <= 0.2]
    if not nearby:
        return anchor
    threshold = max(2.0, 1.5 * sum(nearby) / len(nearby))
    candidates = []
    for left, right in scenes:
        if left <= anchor < right or right - left < 0.6:
            continue
        values = [detail for t, _, detail in samples if left + 0.1 <= t < right - 0.1]
        if values and sum(values) / len(values) > threshold:
            candidates.append((left + right) / 2)
    return min(candidates, key=lambda t: abs(t - anchor), default=anchor)


def scene_sample_times(video_path: Path, times: list[float], interval: float, duration: float, timeout: float) -> list[float]:
    """Bound the optional scan by time, pixels and frame count. Only saved frames supply PTS."""
    if duration > 120 or timeout <= 0:
        return times
    # Detect cuts on the full thumbnail. Measure horizontal second differences
    # above the lower third to favor text over keyboards and burned-in captions.
    filters = (
        "setpts=PTS-STARTPTS,fps=10,scale=240:160:flags=fast_bilinear,format=yuv420p,"
        "select='gte(scene,0)',crop=iw:ih*0.7:0:0,convolution=0m='-1 2 -1':0mode=row:0bias=128,"
        "lutyuv=y='abs(val-128)',signalstats,metadata=print:file=-"
    )
    try:
        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", str(video_path),
             "-map", "0:v:0", "-vf", filters, "-frames:v", "1200", "-an", "-f", "null", "-"],
            check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=timeout,
        )
        samples = [(float(t), float(change), float(detail)) for t, change, detail in re.findall(
            r"pts_time:([0-9.]+)\s+lavfi\.scene_score=([0-9.]+)[^:]*?lavfi\.signalstats\.YAVG=([0-9.]+)",
            result.stdout)]
    except (OSError, ValueError, subprocess.SubprocessError):
        return times
    if not samples or samples[-1][0] < duration - 0.3:
        return times
    return [_screen_anchor(samples, i * interval, min((i + 1) * interval, duration), t)
            for i, t in enumerate(times)]


def sample_video_frames(video_path: Path, out_dir: Path, duration_sec: float | None = None) -> tuple[list[dict], str | None]:
    """Cover the duration with bounded samples; record decoded PTS, never guessed time."""
    frames_dir = out_dir / "ocr-frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    # Clear prior invocation assets even when validation exits before sampling.
    for previous in frames_dir.glob("frame-*.png"):
        previous.unlink()
    index_path = frames_dir / "index.json"
    index_path.write_text("[]")
    if not shutil.which("ffmpeg"):
        return [], "ocr skipped: ffmpeg not installed"
    if not video_path.exists():
        return [], "ocr skipped: video file missing"
    duration = probe_video_duration(video_path) or duration_sec
    known_duration = isinstance(duration, (int, float)) and math.isfinite(duration) and duration > 0
    if known_duration and duration > 1800:
        return [], "duration_limit: media exceeds 1800 seconds"
    max_frames = _int_env("OCR_MAX_FRAMES", 8, 1, 20)
    interval = frame_sample_interval(duration, max_frames)
    times = [(i + 0.5) * interval for i in range(max_frames) if (i + 0.5) * interval < duration] if known_duration else [i * interval for i in range(max_frames)]
    if not times:
        times = [0.0]
    frames: list[dict] = []
    warning = None if known_duration else "frame coverage limited: video duration unavailable"
    budget = _float_env("OCR_FFMPEG_TIMEOUT_SEC", 30.0, 1.0, 180.0)
    deadline = time.monotonic() + budget
    if known_duration:
        # The 56s screen recording took 7–9s to scan on the production CPU.
        # Leave at least half the original deadline for decoding selected frames.
        times = scene_sample_times(video_path, times, interval, duration, min(15.0, budget / 2))
    for index, timestamp in enumerate(times, 1):
        frame = frames_dir / f"frame-{index:03d}.png"
        try:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("frame extraction budget exhausted")
            result = subprocess.run(
                ["ffmpeg", "-hide_banner", "-loglevel", "info", "-nostdin", "-y",
                 "-ss", str(timestamp), "-copyts", "-start_at_zero", "-i", str(video_path),
                 "-map", "0:v:0", "-vf", "scale=960:-1,showinfo", "-frames:v", "1",
                 "-fps_mode", "passthrough", "-update", "1", str(frame)],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=remaining,
            )
            if not frame.is_file():
                continue
            match = re.search(r"\bn:\s*0\s+pts:.*?\bpts_time:([0-9.eE+\-]+)", result.stderr)
            pts = float(match.group(1)) if match else None
            timestamp_ms = round(pts * 1000) if pts is not None and math.isfinite(pts) and 0 <= pts <= 1800 else None
            frames.append({"file": frame.name, "timestamp_ms": timestamp_ms, "ocr_text": None})
            index_path.write_text(json.dumps(frames))
        except Exception as error:
            if frame.exists():
                frame.unlink()
            warning = f"ocr frame extraction error: {error.__class__.__name__}: {error}"
            break
    return frames, warning


def extract_visual_text(video_path: Path, out_dir: Path, duration_sec: float | None = None) -> tuple[str | None, str | None]:
    """Keep per-frame OCR with its timestamp, plus a backwards-compatible aggregate."""
    frames, warning = sample_video_frames(video_path, out_dir, duration_sec)
    if not frames:
        return None, warning
    if not shutil.which("tesseract"):
        return None, warning or "ocr skipped: tesseract not installed"
    frames_dir = out_dir / "ocr-frames"
    blocks: list[str] = []
    for frame in frames:
        try:
            result = subprocess.run(
                ["tesseract", str(frames_dir / frame["file"]), "stdout", "--psm", "6"],
                check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                timeout=_float_env("OCR_TESSERACT_TIMEOUT_SEC", 20.0, 1.0, 120.0),
            )
            frame["ocr_text"] = merge_text_blocks([result.stdout]) or None
            blocks.append(frame["ocr_text"] or "")
        except Exception:
            warning = warning or "ocr incomplete: one or more sampled frames could not be read"
    (frames_dir / "index.json").write_text(json.dumps(frames))
    return merge_text_blocks(blocks) or None, warning


def ocr_frame_assets(out_dir: Path) -> list[dict]:
    """Only expose local sampled files, retaining frame-level text and source time."""
    frames_dir = out_dir / "ocr-frames"
    try:
        records = json.loads((frames_dir / "index.json").read_text())
        metadata = {entry["file"]: entry for entry in records if isinstance(entry, dict) and isinstance(entry.get("file"), str)}
    except (OSError, ValueError, TypeError):
        metadata = {}
    return [
        {"type": "screenshot", "source": "video-frame", "path": str(frame), "url": None,
         "ocr_text": metadata.get(frame.name, {}).get("ocr_text"),
         "timestamp_ms": metadata.get(frame.name, {}).get("timestamp_ms"), "confidence": "medium"}
        for frame in sorted(frames_dir.glob("frame-*.png"))[:20] if frame.is_file()
    ]


# --- Main --------------------------------------------------------------------

def extract_local_file(file_path: Path, out_dir: Path, source_id: str, do_transcribe: bool, do_ocr: bool) -> dict:
    """Extract only from a previously validated local file; this path performs no network access."""
    out_dir.mkdir(parents=True, exist_ok=True)
    result = {
        "url": f"https://uploads.invalid/{source_id}", "platform": "other", "status": "failed", "error": None,
        "title": file_path.name, "creator": None, "caption": None, "hashtags": [], "duration_sec": None,
        "transcript": None, "transcript_segments": [], "transcript_source": None, "visual_text": None, "visual_text_source": None,
        "upload_date": None, "raw_metadata_keys": [], "media_assets": [], "extraction_warnings": [],
        "source_links": [], "linked_artifacts": [], "extraction_methods": ["local-upload"], "chapters": [], "top_comments": [],
    }
    errors = []
    if do_transcribe:
        transcript, segments, error = transcribe(file_path)
        if transcript:
            result["transcript"], result["transcript_source"] = transcript, "whisper"
            result["transcript_segments"] = segments
            result["extraction_methods"].append("faster-whisper")
        elif error:
            errors.append(error)
    if do_ocr and file_path.suffix.lower() in {".mp4", ".mov", ".m4v", ".webm"}:
        visual, error = extract_visual_text(file_path, out_dir)
        result["media_assets"].extend(ocr_frame_assets(out_dir))
        if visual:
            result["visual_text"], result["visual_text_source"] = visual, "ocr"
            result["extraction_methods"].append("tesseract:ocr")
        if error:
            errors.append(error)
    result["status"] = "ok" if result["transcript"] or result["visual_text"] else "partial"
    if errors:
        result["error"] = " | ".join(errors)
        result["extraction_warnings"] = errors
    return result

def extract(url: str, out_dir: Path, do_transcribe: bool, do_ocr: bool) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    platform = detect_platform(url)

    result: dict = {
        "url": url,
        "platform": platform,
        "status": "failed",
        "error": None,
        "title": None,
        "creator": None,
        "caption": None,
        "hashtags": [],
        "duration_sec": None,
        "transcript": None,
        "transcript_segments": [],
        "transcript_source": None,
        "visual_text": None,
        "visual_text_source": None,
        "upload_date": None,
        "raw_metadata_keys": [],
        "media_assets": [],
        "extraction_warnings": [],
        "source_links": [],
        "linked_artifacts": [],
        "extraction_methods": [],
        "chapters": [],
        "top_comments": [],
    }

    if not is_allowed_fetch_url(url):
        result["error"] = "extraction blocked: unsafe URL"
        result["extraction_warnings"] = [result["error"]]
        return result

    if platform == "google_drive":
        file_path, filename, drive_err = download_google_drive_file(url, out_dir)
        errors: list[str] = []
        if filename:
            result["title"] = filename
            result["caption"] = filename
        if file_path:
            result["extraction_methods"].append("google-drive:download")
            if file_path.suffix.lower() == ".pdf":
                text, pdf_err = extract_pdf_text(file_path)
                if text:
                    result["transcript"] = text
                    result["transcript_source"] = "document"
                    result["source_links"] = pull_links(text)
                    result["linked_artifacts"] = classify_linked_artifacts(result["source_links"])
                    result["extraction_methods"].append("pypdf")
                elif pdf_err:
                    errors.append(pdf_err)
        if drive_err:
            errors.append(drive_err)

        if not result["caption"] and not result["title"]:
            meta = try_html_meta(url)
            if meta:
                result["title"] = meta.get("og:title") or meta.get("twitter:title")
                result["caption"] = result["title"]
                result["extraction_methods"].append("html-meta")

        if result["caption"] or result["transcript"]:
            result["status"] = "ok"
        else:
            result["status"] = "failed"
        if errors:
            result["error"] = " | ".join(errors)
        return result

    video_id = extract_youtube_video_id(url) if platform == "youtube" else None
    max_comments = _int_env("YOUTUBE_MAX_COMMENTS", 0, 0, 50) if platform == "youtube" else 0
    use_api_comments = platform == "youtube" and max_comments > 0 and bool(os.environ.get("YOUTUBE_API_KEY", "").strip())
    prefer_subtitles = platform == "youtube" and do_transcribe
    info, audio_path, video_path, yt_err = run_ytdlp(
        url,
        out_dir,
        want_audio=do_transcribe and not prefer_subtitles,
        want_video=do_ocr and (platform != "youtube" or os.getenv("YOUTUBE_VISUAL_ENABLED", "").strip() == "1"),
        want_subtitles=False,
        max_comments=0,
    )
    errors: list[str] = []
    metadata_from_cli = False

    if not info and (platform == "youtube" or (platform == "instagram" and urlparse(url).path.startswith("/p/"))):
        cli_info, cli_err = run_ytdlp_json_cli(url, 0)
        info = merge_cli_info(info, cli_info)
        metadata_from_cli = bool(cli_info)
        if cli_err and not info:
            errors.append(cli_err)

    if yt_err:
        errors.append(yt_err)

    html_meta: dict | None = None

    if info:
        result["extraction_methods"].append("yt-dlp-cli:metadata" if metadata_from_cli else "yt-dlp:metadata")
        result["raw_metadata_keys"] = sorted(info.keys())
        result["title"] = info.get("title") or info.get("fulltitle")
        result["creator"] = info.get("uploader") or info.get("channel") or info.get("uploader_id")
        caption = info.get("description") or (None if platform in {"instagram", "tiktok", "youtube"} else info.get("title"))
        result["caption"] = caption
        result["hashtags"] = pull_hashtags(caption)
        result["source_links"] = pull_links(caption)
        result["linked_artifacts"] = classify_linked_artifacts(result["source_links"])
        result["duration_sec"] = info.get("duration")
        if isinstance(result["duration_sec"], (int, float)) and result["duration_sec"] > 1800:
            result["status"] = "failed"
            result["error"] = "duration_limit: media exceeds 1800 seconds"
            result["extraction_warnings"] = [result["error"]]
            return result
        result["upload_date"] = info.get("upload_date")
        result["chapters"] = collect_chapters(info)

        if max_comments > 0 and platform == "youtube":
            api_comments, api_comments_err = fetch_youtube_api_comments(video_id or info.get("id"), max_comments)
            if api_comments:
                result["top_comments"] = api_comments
                result["extraction_methods"].append("youtube-data-api:comments")
            elif api_comments_err and use_api_comments:
                errors.append(api_comments_err)

            if not result["top_comments"]:
                result["top_comments"] = collect_top_comments(info, max_comments)
                if result["top_comments"]:
                    result["extraction_methods"].append("yt-dlp:comments")

            if not result["top_comments"]:
                cli_info, cli_err = run_ytdlp_json_cli(url, max_comments)
                info = merge_cli_info(info, cli_info)
                result["top_comments"] = collect_top_comments(info, max_comments)
                if result["top_comments"]:
                    result["extraction_methods"].append("yt-dlp-cli:comments")
                elif cli_err:
                    errors.append(cli_err)

    if prefer_subtitles:
        caption_id = video_id or (info or {}).get("id")
        source_language = youtube_source_language(info)
        text, segments, track, warning = fetch_youtube_transcript_api(caption_id, source_language)
        method = "youtube-transcript-api"
        if warning:
            errors.append(warning)
        if not text:
            text, segments, language = find_subtitle_text(out_dir, caption_id)
            method = "yt-dlp:subtitles"
            track = {"language": language, "kind": "unknown"}
        if not text:
            code, kind = preferred_cli_track(info)
            warning = download_subtitles_cli(url, out_dir, code, kind)
            text, segments, language = find_subtitle_text(out_dir, caption_id)
            method = "yt-dlp-cli:subtitles"
            track = {"language": language.removesuffix("-orig") if language else None, "kind": kind if language == code else "unknown"}
            if warning and not text:
                errors.append(warning)
        if text and track:
            result.update(transcript=text, transcript_segments=segments, transcript_source="subs", transcript_track=track)
            result["extraction_methods"].extend([method, f"captions:{track['kind']}:{track['language'] or 'unknown'}"])

    if do_transcribe and not result["transcript"] and platform == "youtube" and not audio_path:
        retry_info, retry_audio, _retry_video, retry_err = run_ytdlp(
            url,
            out_dir,
            want_audio=True,
            want_video=False,
            want_subtitles=False,
            max_comments=0,
        )
        if retry_info and not info:
            info = retry_info
        if retry_audio:
            audio_path = retry_audio
        if retry_err:
            errors.append(retry_err)

    tiktok_photos = tiktok_photo_manifest(url) if platform == "tiktok" and not video_path else None
    if tiktok_photos and tiktok_photos["entries"]:
        result["creator"] = tiktok_photos["creator"] or result["creator"]
        if tiktok_photos["caption"]:
            result["caption"] = tiktok_photos["caption"]
            result["hashtags"] = pull_hashtags(result["caption"])
            result["source_links"] = pull_links(result["caption"])
            result["linked_artifacts"] = classify_linked_artifacts(result["source_links"])
        result["title"] = result["title"] or (result["caption"] or "").split("\n")[0][:160] or "TikTok photo post"
        result["extraction_methods"].append("tiktok:photo-manifest")

    if not result["caption"]:
        oembed = try_oembed(url, platform) if not result["title"] else None
        if oembed:
            result["title"] = result["title"] or oembed.get("title")
            result["creator"] = result["creator"] or oembed.get("author_name")
            result["extraction_methods"].append("oembed")
        html_meta = try_html_meta(url)
        if html_meta:
            result["title"] = result["title"] or html_meta.get("og:title") or html_meta.get("twitter:title")
            cap = html_meta.get("og:description") or html_meta.get("twitter:description") or html_meta.get("description")
            if cap and not result["caption"]:
                result["caption"] = cap
                result["hashtags"] = result["hashtags"] or pull_hashtags(cap)
                result["source_links"] = result["source_links"] or pull_links(cap)
                result["linked_artifacts"] = result["linked_artifacts"] or classify_linked_artifacts(result["source_links"])
                result["extraction_methods"].append("html-meta:description")

        # TikTok's oEmbed title carries the creator's video description.
        if platform == "tiktok" and not result["caption"] and oembed and oembed.get("title"):
            result["caption"] = oembed["title"]
            result["hashtags"] = pull_hashtags(result["caption"])
            result["source_links"] = pull_links(result["caption"])
            result["linked_artifacts"] = classify_linked_artifacts(result["source_links"])
            result["extraction_methods"].append("tiktok:oembed-title")

    if do_transcribe and not result["transcript"] and audio_path and audio_path.exists():
        transcript, segments, w_err = transcribe(audio_path)
        if transcript:
            result["transcript"] = transcript
            result["transcript_source"] = "whisper"
            result["transcript_segments"] = segments
            result["extraction_methods"].append("faster-whisper")
        elif w_err:
            errors.append(w_err)

    visual_blocks: list[str] = []
    if do_ocr and video_path and video_path.exists():
        visual_text, ocr_err = extract_visual_text(video_path, out_dir, result.get("duration_sec"))
        result["media_assets"].extend(ocr_frame_assets(out_dir))
        # Acquisition is independent of whether OCR finds text in the video.
        result["media_assets"].append({
            "type": "video", "source": "yt-dlp", "path": str(video_path),
            "url": None, "ocr_text": visual_text, "confidence": "medium",
        })
        if visual_text:
            visual_blocks.append(visual_text)
            result["extraction_methods"].append("tesseract:ocr")
        if ocr_err:
            errors.append(ocr_err)

    post = re.fullmatch(r"/p/([A-Za-z0-9_-]+)/?", urlparse(url).path) if platform == "instagram" else None
    children = (info or {}).get("entries") if post else None
    if tiktok_photos:
        children = tiktok_photos["entries"]
    if isinstance(children, list) and children:
        slides = []
        limit = _int_env("OCR_MAX_IMAGES", 20, 1, 20)
        for index, child in enumerate(children, 1):
            slide = {"index": index, "status": "unavailable", "text": None}
            slides.append(slide)
            if not do_ocr or index > limit:
                slide["status"] = "skipped"
                continue
            if tiktok_photos:
                candidates = [child["thumbnail"]] if child["thumbnail"] else []
            else:
                candidates = collect_image_urls(child if isinstance(child, dict) else None)
            if not candidates:
                continue
            paths, assets, warnings = download_image_assets(candidates[:1], out_dir / f"slide-{index}", tiktok=bool(tiktok_photos))
            errors.extend(warnings)
            if paths:
                text, warning = extract_image_text(paths)
                slide.update(status="ocr" if text else "ocr unavailable" if warning else "no text", text=text)
                assets[0]["ocr_text"] = text
                result["media_assets"].extend(assets)
                visual_blocks.append(text)
                if warning and warning not in errors:
                    errors.append(warning)
        result["photo_capture" if tiktok_photos else "instagram_capture"] = {"kind": "enumerated", "slides": slides}
    elif do_ocr:
        image_urls = collect_image_urls(info, html_meta)
        image_paths, image_assets, image_warnings = download_image_assets(image_urls, out_dir)
        result["media_assets"].extend(image_assets)
        errors.extend(image_warnings)
        if image_assets and not (video_path and video_path.exists()) and platform in {"youtube", "instagram", "tiktok"}:
            errors.append("Visual evidence is limited to preview images; video frames were not captured.")
        for image_path, asset in zip(image_paths, image_assets):
            image_text, image_ocr_err = extract_image_text([image_path])
            if image_text:
                visual_blocks.append(image_text)
                asset["ocr_text"] = image_text
            if image_ocr_err and image_ocr_err not in errors:
                errors.append(image_ocr_err)
    if tiktok_photos is not None and not children:
        result["photo_capture"] = {"kind": "unverified", "slides": []}
    if post and not children and not video_path and not result["transcript"]:
        result["instagram_capture"] = {"kind": "unverified", "slides": []}

    merged_visual_text = merge_text_blocks(visual_blocks)
    if merged_visual_text:
        result["visual_text"] = merged_visual_text
        result["visual_text_source"] = "ocr"

    if result["caption"] or result["transcript"] or result["visual_text"]:
        result["status"] = "ok"
    elif info or result["title"]:
        result["status"] = "partial"
    else:
        result["status"] = "failed"

    if errors:
        result["error"] = " | ".join(errors)
        result["extraction_warnings"] = errors

    return result


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("url", nargs="?")
    ap.add_argument("--local-file", default=None)
    ap.add_argument("--source-id", default=None)
    ap.add_argument("--out-dir", default=None)
    ap.add_argument("--no-transcribe", action="store_true")
    ap.add_argument("--no-ocr", action="store_true")
    args = ap.parse_args()

    out_dir = Path(args.out_dir) if args.out_dir else Path(tempfile.mkdtemp(prefix="tech-radar-"))
    if args.local_file:
        if not args.source_id:
            ap.error("--source-id is required with --local-file")
        result = extract_local_file(Path(args.local_file), out_dir, args.source_id, not args.no_transcribe, not args.no_ocr)
    elif args.url:
        result = extract(args.url, out_dir, do_transcribe=not args.no_transcribe, do_ocr=not args.no_ocr)
    else:
        ap.error("url or --local-file is required")
    json.dump(result, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")
    return 0 if result["status"] != "failed" else 2


if __name__ == "__main__":
    sys.exit(main())
