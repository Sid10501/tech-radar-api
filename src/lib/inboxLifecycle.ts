import type { InboxRow } from "../git.js";
import type { ExtractResult } from "../extract.js";
import { lookupGithubGrounded } from "../githubGrounding.js";
import { githubRepo } from "../researchGrounding.js";

export function parseInboxLine(line: string): InboxRow | undefined {
  if (!/^\|\s*\d{4}-\d{2}-\d{2}\s*\|/.test(line)) return;
  const [, date, url, status, finding, error] = line.split("|").map(cell => cell.trim());
  if (!url || !status) return;
  return { date, url, status: status as InboxRow["status"], finding: finding || null, error: error || undefined };
}

export function rowRunId(row: InboxRow): string | undefined {
  return row.finding?.match(/(?:^|;)run:([A-Za-z0-9_-]{1,200})(?:;|$)/)?.[1];
}

// A child may only target an exact GitHub repository root, never a profile,
// arbitrary path, query URL or another hostname. Preserve case for display.
export function childRepo(url: string): string | null {
  if (!url.startsWith("https://github.com/")) return null;
  const repo = githubRepo(url);
  return repo && (url === `https://github.com/${repo}` || url === `https://github.com/${repo}/`) ? repo : null;
}

export function isGithubChild(url: string, marker?: string): boolean {
  return !!marker && (marker.endsWith(": github_repo") || /^https?:\/\/(?:www\.)?github\.com(?:[/:]|$)/i.test(url));
}

export function inboxUrlKey(url: string): string {
  const repo = childRepo(url);
  return repo ? `https://github.com/${repo.toLowerCase()}` : url;
}

export function immediateChildLimit(): number {
  const value = process.env["TECH_RADAR_AUTO_GITHUB_CHILDREN"] ?? "";
  return /^[1-3]$/.test(value) ? Number(value) : 0;
}

export async function extractGithubChild(url: string): Promise<ExtractResult> {
  const repo = childRepo(url);
  if (!repo) throw new Error("Invalid child repository");
  // Public-only lookup checks the returned identity and rejects private repos.
  const { evidence, warnings } = await lookupGithubGrounded(repo);
  return {
    url, platform: "other", status: "ok", error: null, title: repo, creator: repo.split("/")[0],
    caption: `Public GitHub repository ${repo}. Metadata only, no capabilities tested. ${evidence.excerpt}`,
    source_links: [url], extraction_methods: ["github:metadata"], extraction_warnings: warnings,
    hashtags: [], duration_sec: null, transcript: null, transcript_source: null,
    visual_text: null, visual_text_source: null, upload_date: null, raw_metadata_keys: [],
  };
}
