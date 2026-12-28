import fs from "node:fs";

export interface StillFailingRow {
  url: string;
  date: string;
  error: string;
  reason: FailureReason;
}

export type FailureReason =
  | "provider_credits"
  | "provider_unavailable"
  | "agent_budget"
  | "tiktok_photo"
  | "extract"
  | "unrecorded"
  | "other";

/** Bucket a recorded INBOX error so a retry can target one cause (for example only credit failures). */
export function classifyFailure(error: string): FailureReason {
  if (!error.trim()) return "unrecorded";
  if (/credit balance is too low|insufficient[ _-]credits?|insufficient provider credits|out of credits/i.test(error)) return "provider_credits";
  if (/overloaded|rate limit|provider (?:overloaded|unavailable|quota)|\b529\b/i.test(error)) return "provider_unavailable";
  if (/iterations? without finishing|iteration budget|did not (?:return valid JSON|produce a valid answer)/i.test(error)) return "agent_budget";
  if (/tiktok\.com\/@[^/\s]*\/photo\//i.test(error)) return "tiktok_photo";
  if (/^extract failed/i.test(error)) return "extract";
  return "other";
}

/**
 * URLs whose most recent INBOX row is `failed`. Rows are not strictly ordered in the file,
 * so the latest row is chosen by date, with later file position breaking ties.
 */
export function stillFailingFromInbox(content: string, sourceKey: (url: string) => string | undefined = url => url): StillFailingRow[] {
  const latest = new Map<string, { date: string; index: number; status: string; error: string }>();
  content.split("\n").forEach((line, index) => {
    if (!/^\|\s*\d{4}-\d{2}-\d{2}\s*\|/.test(line)) return;
    const cols = line.split("|").slice(1, -1).map((c) => c.trim());
    const [date, url, status, , error = ""] = cols;
    if (!url || !status) return;
    const key = sourceKey(url);
    if (!key) return;
    const previous = latest.get(key);
    if (!previous || date > previous.date || (date === previous.date && index > previous.index)) {
      latest.set(key, { date, index, status, error });
    }
  });
  return [...latest.entries()]
    .filter(([, row]) => row.status === "failed")
    .map(([url, row]) => ({ url, date: row.date, error: row.error, reason: classifyFailure(row.error) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function readStillFailing(inboxPath: string): StillFailingRow[] {
  if (!fs.existsSync(inboxPath)) return [];
  return stillFailingFromInbox(fs.readFileSync(inboxPath, "utf8"));
}
