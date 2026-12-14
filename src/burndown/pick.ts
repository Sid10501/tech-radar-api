import fs from "node:fs";
import path from "node:path";
import { getFindingsDir, parseFindingMarkdown } from "../findings.js";

export interface BurndownCandidate {
  filename: string;
  title: string;
  saved: string | null;
  targetProject: string;
  kickstarter: string;
  /** Rough testability signal: number of shell-looking commands in the kickstarter. */
  commandHints: number;
}

/** Minimal Lab state shape the picker needs; matches GET /api/lab. */
export interface LabSnapshot {
  reviews?: Array<{ findingId: string; decision: string; briefId: string | null }>;
  briefs?: Array<{ id: string; experiment: { status: string } }>;
}

const COMMAND_PATTERN = /\b(npm|npx|pnpm|yarn|bun|bunx|pip|pipx|uv|uvx|python3?|node|deno|cargo|go|brew|docker|git clone|curl|wget|make)\b/g;

export function sectionText(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex(line => line.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
}

/** Findings already handled: applied, dismissed, or with an experiment that left "planned". */
export function attemptedFindingIds(lab: LabSnapshot): Set<string> {
  const statusByBrief = new Map((lab.briefs ?? []).map(brief => [brief.id, brief.experiment.status]));
  const done = new Set<string>();
  for (const review of lab.reviews ?? []) {
    if (review.decision === "Dismiss") done.add(review.findingId);
    const status = review.briefId ? statusByBrief.get(review.briefId) : undefined;
    if (status && status !== "planned") done.add(review.findingId);
  }
  return done;
}

export function listBurndownCandidates(aiMemoryDir: string, skip: Set<string>): BurndownCandidate[] {
  const dir = getFindingsDir(aiMemoryDir);
  if (!fs.existsSync(dir)) return [];
  const candidates: BurndownCandidate[] = [];
  for (const filename of fs.readdirSync(dir).filter(file => file.endsWith(".md") && file !== "_template.md")) {
    if (skip.has(filename)) continue;
    const markdown = fs.readFileSync(path.join(dir, filename), "utf8");
    const finding = parseFindingMarkdown(filename, markdown);
    // Only the plain verdict counts; mixed verdicts ("#try-soon / #skip") need a human.
    if (finding.verdict.replace(/`/g, "").trim() !== "#try-soon") continue;
    const kickstarter = sectionText(markdown, "Kickstarter guide");
    if (kickstarter.length < 40) continue;
    candidates.push({ filename, title: finding.title, saved: finding.saved, targetProject: finding.targetProject,
      kickstarter, commandHints: kickstarter.match(COMMAND_PATTERN)?.length ?? 0 });
  }
  return rankCandidates(candidates);
}

/**
 * GUESS at a sensible order: kickstarters with concrete commands first (they can
 * actually be exercised in CI), then oldest saved first so the backlog burns down
 * from the bottom. Filename breaks ties so runs are deterministic.
 */
export function rankCandidates(candidates: BurndownCandidate[]): BurndownCandidate[] {
  return [...candidates].sort((a, b) =>
    Number(b.commandHints > 0) - Number(a.commandHints > 0)
    || (a.saved ?? "9999").localeCompare(b.saved ?? "9999")
    || a.filename.localeCompare(b.filename));
}
