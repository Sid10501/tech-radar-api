import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import {
  expandShortlinksInExtract,
  type ResolveShortlinkOptions,
  type ShortlinkExpansion,
} from "./shortlinks.js";
import { isAllowedPublicHttpUrl } from "./urlSafety.js";
import type { VideoReadingResult } from './videoReading.js';

export type LinkedArtifactType =
  | "github_repo"
  | "docs"
  | "skill"
  | "voice_input"
  | "terminal_tool"
  | "agent_interface"
  | "interactive_planning"
  | "validation_gate"
  | "long_running_agent"
  | "worktree_orchestration"
  | "agent_orchestration"
  | "profile"
  | "reference";

export interface LinkedArtifact {
  url: string;
  type: LinkedArtifactType;
  role: string;
}

export interface PhotoCapture {
  kind: "enumerated" | "unverified";
  requested_index?: number;
  slides: Array<{ index: number; status: string; text: string | null }>;
}

export interface ExtractResult {
  url: string;
  platform: "tiktok" | "instagram" | "youtube" | "google_drive" | "other";
  status: "ok" | "partial" | "failed";
  error: string | null;
  title: string | null;
  creator: string | null;
  caption: string | null;
  hashtags: string[];
  duration_sec: number | null;
  transcript: string | null;
  transcript_segments?: Array<{ start_ms: number; end_ms: number; text: string }>;
  transcript_source: "whisper" | "subs" | "document" | null;
  visual_text: string | null;
  visual_text_source: "ocr" | "browser_ocr" | "vision_ocr" | null;
  /** Model observations kept separate from OCR and speech. */
  video_reading?: VideoReadingResult;
  upload_date: string | null;
  raw_metadata_keys: string[];
  instagram_capture?: PhotoCapture;
  photo_capture?: PhotoCapture;
  media_assets?: ExtractedMediaAsset[];
  extraction_warnings?: string[];
  enriched_links?: EnrichedLinks | null;
  source_links?: string[];
  linked_artifacts?: LinkedArtifact[];
  extraction_methods?: string[];
  shortlink_expansions?: ShortlinkExpansion[];
  chapters?: Array<{
    title: string;
    start_time: number;
    end_time?: number | null;
  }>;
  top_comments?: Array<{
    author: string | null;
    text: string;
    like_count: number | null;
    timestamp?: number | string | null;
  }>;
  /** Pre-wrapped by extract_post.py when pipeline uses ai-memory llm-defense */
  caption_for_llm?: string | null;
  transcript_for_llm?: string | null;
  title_for_llm?: string | null;
  visual_text_for_llm?: string | null;
}

export interface ExtractedMediaAsset {
  type: "image" | "video" | "screenshot" | "thumbnail";
  source: string;
  path?: string | null;
  url?: string | null;
  ocr_text?: string | null;
  /** Decoded frame presentation time from the start of the video; absent for untimed assets. */
  timestamp_ms?: number | null;
  confidence?: "high" | "medium" | "low";
}

export interface EnrichedLinkCandidate {
  kind: "github" | "docs" | "npm";
  url: string;
  source: "caption" | "transcript" | "visual_text" | "title" | "source_url";
  confidence: "confirmed" | "candidate";
  requires_github?: string;
  discovered_by?: "explicit" | "curated" | "github_search";
  search_query?: string;
}

export interface EnrichedLinks {
  confirmed: {
    github: string | null;
    docs: string | null;
    npm: string | null;
  };
  candidates: EnrichedLinkCandidate[];
  warnings: string[];
  github?: {
    stars: number;
    lastPushed: string;
    openIssues: number;
    language: string | null;
    license: string | null;
    archived: boolean;
  } | null;
}

export class ExtractError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "ExtractError";
  }
}

function resolveScriptPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env["EXTRACT_SCRIPT_PATH"],
    // Dist runtime: /app/dist/src -> /app/scripts
    path.resolve(here, "../../scripts/run_pipeline.sh"),
    // TS runtime from source: /app/src -> /app/scripts
    path.resolve(here, "../scripts/run_pipeline.sh"),
    // Bundled path from process root.
    path.resolve(process.cwd(), "scripts/run_pipeline.sh"),
    // Fallback to ai-memory checkout paths.
    process.env["AI_MEMORY_LOCAL_DIR"]
      ? path.join(process.env["AI_MEMORY_LOCAL_DIR"], "tech-radar", "scripts", "run_pipeline.sh")
      : undefined,
    // Back-compat for older layout assumptions.
    path.resolve(here, "../../..", "ai-memory/tech-radar/scripts/run_pipeline.sh"),
    path.resolve(process.cwd(), "ai-memory/tech-radar/scripts/run_pipeline.sh"),
  ];

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }

  throw new ExtractError(
    `extract failed: run_pipeline.sh not found. Checked: ${candidates.filter(Boolean).join(", ")}`
  );
}

export interface ExtractOptions extends ResolveShortlinkOptions {
  outDir?: string;
  /** Request bounded YouTube frames after judging caption-only intake insufficient. */
  youtubeVisuals?: boolean;
}

export async function extract(url: string, options: ExtractOptions = {}): Promise<ExtractResult> {
  if (!(await isAllowedPublicHttpUrl(url))) {
    throw new ExtractError(`blocked submitted URL: ${url}`);
  }
  const scriptPath = resolveScriptPath();

  return new Promise((resolve, reject) => {
    const env = options.youtubeVisuals === undefined ? process.env : {
      ...process.env, YOUTUBE_VISUAL_ENABLED: options.youtubeVisuals ? "1" : "0",
    };
    execFile("bash", [scriptPath, url, ...(options.outDir ? [options.outDir] : [])], { maxBuffer: 10 * 1024 * 1024, env }, (err, stdout, stderr) => {
      if (err) {
        if (stdout.trim()) {
          try {
            return resolve(parseExtractJson(stdout) as ExtractResult);
          } catch {
            // Fall through to the existing shell-level error when stdout is not extractor JSON.
          }
        }
        const termination = [
          err.code != null ? `exit=${err.code}` : null,
          err.signal ? `signal=${err.signal}` : null,
          err.killed ? "killed=true" : null,
        ].filter(Boolean).join(", ");
        return reject(new ExtractError(`extract failed${termination ? ` (${termination})` : ""}: ${stderr || err.message}`, err));
      }
      try {
        const result = parseExtractJson(stdout) as ExtractResult;
        void expandShortlinksInExtract(result, options).then(resolve, () => resolve(result));
      } catch (parseErr) {
        reject(
          new ExtractError(
            `extract failed: could not parse JSON output (${compactPreview(stdout)})`,
            parseErr
          )
        );
      }
    });
  });
}

function parseExtractJson(stdout: string): ExtractResult {
  try {
    return JSON.parse(stdout) as ExtractResult;
  } catch {
    const start = stdout.indexOf("{");
    const end = stdout.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const maybeJson = stdout.slice(start, end + 1);
      return JSON.parse(maybeJson) as ExtractResult;
    }
    throw new Error("No JSON object found in extractor output");
  }
}

function compactPreview(value: string, max = 180): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return "empty stdout";
  return clean.length > max ? `${clean.slice(0, max)}...` : clean;
}
