#!/usr/bin/env bash
# radar-clip: turn a rough macOS screen recording into post-ready assets,
# optionally narrated in Sid's ElevenLabs voice.
#
#   scripts/radar-clip.sh <recording.mov> <slug> [--narrate script.txt | --draft-script finding.md] [--keep-idle]
#
# Outputs to ${RADAR_CLIP_DIR:-$HOME/Movies/radar-clips}/<slug>/:
#   clip.mp4      16:9, idle (frozen) stretches removed, 1080p max, H.264
#   vertical.mp4  9:16 1080x1920 for Reels/Shorts/TikTok (blurred fill)
#   preview.gif   10s, 720px wide, for the portfolio card / README
#   poster.jpg    frame from 1s in, for OG images
#   narration.mp3 + narrated.mp4 / narrated-vertical.mp4 when --narrate is given
#   script.txt    with --draft-script: Claude Code (`claude -p`) drafts a ~20s voice-over
#                 from the finding, your take and the clip length, then narrates it.
#                 Edit script.txt and rerun with --narrate to change the wording.
#
# Narration needs ELEVENLABS_VOICE_ID and an API key. The key is read from
# ELEVENLABS_API_KEY, or else from the macOS Keychain item "elevenlabs":
#   security add-generic-password -a "$USER" -s elevenlabs -w   # prompts for the key
# Never paste the key into a chat or commit it.
set -euo pipefail

usage() { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
[[ $# -ge 2 ]] || usage
input=$1; slug=$2; shift 2
narration_file=""; draft_from=""; keep_idle=0
while [[ $# -gt 0 ]]; do
  case $1 in
    --narrate) narration_file=${2:?--narrate needs a text file}; shift 2 ;;
    --draft-script) draft_from=${2:?--draft-script needs a finding .md file}; shift 2 ;;
    --keep-idle) keep_idle=1; shift ;;
    *) usage ;;
  esac
done
[[ -f $input ]] || { echo "No such recording: $input" >&2; exit 1; }
[[ $slug =~ ^[a-z0-9][a-z0-9-]{0,80}$ ]] || { echo "Slug must be lowercase letters, digits and dashes" >&2; exit 1; }
command -v ffmpeg >/dev/null || { echo "Install ffmpeg first: brew install ffmpeg" >&2; exit 1; }

out="${RADAR_CLIP_DIR:-$HOME/Movies/radar-clips}/$slug"
mkdir -p "$out"
duration() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }

# Encoder: VideoToolbox on Apple Silicon, libx264 elsewhere.
if ffmpeg -hide_banner -encoders 2>/dev/null | grep -q h264_videotoolbox; then
  venc=(-c:v h264_videotoolbox -b:v 8M -allow_sw 1)
else
  venc=(-c:v libx264 -crf 20 -preset medium)
fi

# 1. Master clip. mpdecimate drops frames identical to the previous one, which
#    removes the dead air while you read or wait; setpts closes the gaps.
idle_filter="mpdecimate=hi=64*24:lo=64*8:frac=0.5,setpts=N/FRAME_RATE/TB,"
[[ $keep_idle == 1 ]] && idle_filter=""
echo "→ clip.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$input" -an \
  -vf "${idle_filter}fps=30,scale='min(1920,iw)':-2:flags=lanczos,format=yuv420p" \
  "${venc[@]}" -movflags +faststart "$out/clip.mp4"

# 2. Vertical cut: the screen centred over a blurred, zoomed copy of itself.
echo "→ vertical.mp4"
ffmpeg -hide_banner -loglevel error -y -i "$out/clip.mp4" -filter_complex \
  "[0:v]split[a][b];[a]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=10,scale=1080:1920[bg];[b]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p" \
  "${venc[@]}" -movflags +faststart "$out/vertical.mp4"

# 3. GIF preview and poster frame.
echo "→ preview.gif, poster.jpg"
ffmpeg -hide_banner -loglevel error -y -t 10 -i "$out/clip.mp4" -filter_complex \
  "fps=12,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" \
  "$out/preview.gif"
ffmpeg -hide_banner -loglevel error -y -ss 1 -i "$out/clip.mp4" -frames:v 1 -q:v 3 "$out/poster.jpg"

# 4. Optional: let Claude Code draft the voice-over from the finding.
if [[ -n $draft_from ]]; then
  [[ -f $draft_from ]] || { echo "No such finding: $draft_from" >&2; exit 1; }
  command -v claude >/dev/null || { echo "--draft-script needs the Claude Code CLI (claude)" >&2; exit 1; }
  seconds=$(python3 -c "import sys; print(round(float(sys.argv[1])))" "$(duration "$out/clip.mp4")")
  echo "→ script.txt (drafted by claude for a ${seconds}s clip)"
  claude -p "Write a spoken voice-over for a ${seconds}-second screen recording about the tool in this Tech Radar finding. \
Speak as Sid, first person, plain and specific: what it is, what I did with it, and whether I recommend it. \
If the finding has a Fit for Sid section or a verdict, keep that honest, including what did not work. \
About $((seconds * 5 / 2)) words, no more than $((seconds * 3)). No hype words, no emoji, no stage directions. Output only the words to speak." \
    < "$draft_from" > "$out/script.txt"
  [[ -s $out/script.txt ]] || { echo "claude returned an empty script" >&2; exit 1; }
  cat "$out/script.txt"
  narration_file="$out/script.txt"
fi

# 5. Optional narration in Sid's voice.
if [[ -n $narration_file ]]; then
  [[ -f $narration_file ]] || { echo "No such narration script: $narration_file" >&2; exit 1; }
  : "${ELEVENLABS_VOICE_ID:?Set ELEVENLABS_VOICE_ID to the ID of your cloned voice}"
  key=${ELEVENLABS_API_KEY:-$(security find-generic-password -s elevenlabs -w 2>/dev/null || true)}
  [[ -n $key ]] || { echo "No ElevenLabs key in ELEVENLABS_API_KEY or Keychain item 'elevenlabs'" >&2; exit 1; }
  echo "→ narration.mp3 (${ELEVENLABS_MODEL:-eleven_multilingual_v2})"
  body=$(python3 -c 'import json,sys; print(json.dumps({"text": open(sys.argv[1]).read().strip(), "model_id": sys.argv[2]}))' \
    "$narration_file" "${ELEVENLABS_MODEL:-eleven_multilingual_v2}")
  # Key goes through a header file on stdin so it never appears in `ps`.
  status=$(printf 'xi-api-key: %s\n' "$key" | curl -sS -o "$out/narration.mp3" -w '%{http_code}' \
    -X POST "https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}?output_format=mp3_44100_128" \
    -H @- -H 'Content-Type: application/json' --data-binary "$body")
  [[ $status == 200 ]] || { echo "ElevenLabs returned HTTP $status:" >&2; cat "$out/narration.mp3" >&2; rm -f "$out/narration.mp3"; exit 1; }

  # Hold the last frame if the voice-over runs longer than the video.
  extra=$(python3 -c "import sys; print(max(0.0, float(sys.argv[1]) - float(sys.argv[2]) + 0.5))" \
    "$(duration "$out/narration.mp3")" "$(duration "$out/clip.mp4")")
  for name in clip vertical; do
    target=$([[ $name == clip ]] && echo narrated || echo narrated-vertical)
    echo "→ $target.mp4"
    ffmpeg -hide_banner -loglevel error -y -i "$out/$name.mp4" -i "$out/narration.mp3" \
      -filter_complex "[0:v]tpad=stop_mode=clone:stop_duration=$extra[v]" -map "[v]" -map 1:a \
      "${venc[@]}" -c:a aac -b:a 160k -movflags +faststart "$out/$target.mp4"
  done
fi

echo "Done: $out"
ls -lh "$out"
