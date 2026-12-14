import fs from "node:fs";
import path from "node:path";

/** Sid's own call after actually trying a finding. */
export const APPLIED_VERDICTS = ["recommend", "skip"] as const;
export type AppliedVerdict = (typeof APPLIED_VERDICTS)[number];

export interface AppliedEntry {
  appliedAt: string;
  link: string;
  note?: string;
  /** recommend = "how I used it, I'd use it again"; skip = honest "not for me" review. */
  verdict?: AppliedVerdict;
  /** Sid's first-person thoughts, shown publicly next to the verdict. */
  take?: string;
  /** HTTPS URL of a GIF, image or MP4 (e.g. from scripts/radar-clip.sh) shown on the verdict card. */
  media?: string;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

export type AppliedMap = Record<string, AppliedEntry>;

export function getAppliedMapPath(aiMemoryDir: string): string {
  return path.join(aiMemoryDir, "tech-radar", "applied.json");
}

export function loadAppliedMap(aiMemoryDir: string): AppliedMap {
  const filePath = getAppliedMapPath(aiMemoryDir);
  if (!fs.existsSync(filePath)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    console.warn(`[warn] ignoring invalid applied mapping at ${filePath}: ${err instanceof Error ? err.message : String(err)}`);
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    console.warn(`[warn] ignoring applied mapping at ${filePath}: expected a JSON object keyed by finding filename`);
    return {};
  }
  const map: AppliedMap = {};
  for (const [filename, value] of Object.entries(parsed)) {
    const entry = toAppliedEntry(value);
    if (entry) map[filename] = entry;
  }
  return map;
}

function toAppliedEntry(value: unknown): AppliedEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { appliedAt, link, note, verdict, take, media } = value as Record<string, unknown>;
  if (typeof appliedAt !== "string" || !appliedAt || typeof link !== "string" || !link) return null;
  const knownVerdict = APPLIED_VERDICTS.find((candidate) => candidate === verdict);
  return {
    appliedAt,
    link,
    ...(typeof note === "string" && note ? { note } : {}),
    ...(knownVerdict ? { verdict: knownVerdict } : {}),
    ...(typeof take === "string" && take.trim() ? { take: take.trim() } : {}),
    ...(httpsUrl(media) ? { media: httpsUrl(media)! } : {}),
  };
}
