import fs from "node:fs";
import path from "node:path";
import { getFindingsDir, getPublicFindingDetail } from "../findings.js";

export interface BurndownCandidate {
  filename: string;
  title: string;
  saved: string | null;
  kickstarter: string;
  commandHints: number;
}

export interface LabSnapshot {
  reviews: Array<{ findingId: string; decision: string; briefId: string | null; updatedAt: string }>;
  briefs: Array<{ findingIds: string[] }>;
}

const COMMAND_PATTERN = /(?:^\s*(?:\$\s*)?|`)(?:npm|npx|pnpm|yarn|bun|bunx|pip3?|pipx|uv|uvx|python3?|node|deno|cargo|go|brew|docker|git clone|make)\s+[^\s`]/gm;
const UNSAFE_GUIDE = /pseudo[- ]?code|untested|unverified|placeholder|\{\{|<[^>\n]+>|\bREDACTED\b|--dangerously-skip-permissions|\bsudo\b|\b(?:curl|wget)\b[^\n]*\|\s*(?:ba)?sh\b/i;
const RESTRICTED = /\bsupersed(?:es|ed)\b|^[-* \t#]*(?:(?:visibility|status)\s*:[* \t]*(?:private|draft|unpublished)|(?:isPrivate|draft)\s*:[* \t]*true|published\s*:[* \t]*false|private\b)/im;

export function sectionText(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex(line => line.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
}

/** Even a planned draft, dangling review link or independently linked brief belongs to the owner. */
export function attemptedFindingIds(lab: LabSnapshot): Set<string> {
  const done = new Set(lab.briefs.flatMap(brief => brief.findingIds));
  for (const review of lab.reviews) {
    if (review.decision !== "Try" || review.briefId !== null) done.add(review.findingId);
  }
  return done;
}

export function burndownCandidate(aiMemoryDir: string, filename: string): BurndownCandidate | null {
  if (!/^[a-zA-Z0-9_-]+\.md$/.test(filename) || filename === "_template.md") return null;
  const file = path.join(getFindingsDir(aiMemoryDir), filename);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null;
  const markdown = fs.readFileSync(file, "utf8");
  const guide = sectionText(markdown, "Kickstarter guide");
  const hints = guide.match(COMMAND_PATTERN)?.length ?? 0;
  if (!hints || guide.length < 40 || UNSAFE_GUIDE.test(guide) || RESTRICTED.test(markdown)) return null;
  const fit = markdown.match(/^## Fit for .+/gim);
  if (fit?.length !== 1 ||
      markdown.match(/^## Kickstarter guide\s*$/gim)?.length !== 1 ||
      markdown.match(/^\s*[-*]\s+Verdict:/gim)?.length !== 1 ||
      !/^- Verdict:\s*(?:`#try-soon`|#try-soon)\s*$/m.test(sectionText(markdown, fit[0].slice(3).trim()))) return null;

  // Reject guides altered by the public privacy projection, including redacted credentials.
  const detail = getPublicFindingDetail(filename, aiMemoryDir);
  if (!detail || detail.finding.isPrivate !== false || detail.finding.applied ||
      detail.finding.publicStatus.state !== "published" || detail.sections.kickstarter !== guide) return null;
  return { filename, title: detail.finding.displayTitle, saved: detail.finding.saved,
    kickstarter: detail.sections.kickstarter, commandHints: hints };
}

export function listBurndownCandidates(aiMemoryDir: string, skip: Set<string>): BurndownCandidate[] {
  const dir = getFindingsDir(aiMemoryDir);
  if (!fs.existsSync(dir)) return [];
  const candidates: BurndownCandidate[] = [];
  for (const filename of fs.readdirSync(dir)) {
    if (skip.has(filename)) continue;
    const candidate = burndownCandidate(aiMemoryDir, filename);
    if (candidate) candidates.push(candidate);
  }
  return rankCandidates(candidates);
}

export function rankCandidates(candidates: BurndownCandidate[]): BurndownCandidate[] {
  return [...candidates].sort((a, b) =>
    (a.saved ?? "9999").localeCompare(b.saved ?? "9999") || a.filename.localeCompare(b.filename));
}
