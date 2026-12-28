import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { stillFailingFromInbox } from "./failedRuns.js";
import { canonicalizeSocialUrl } from "./socialVideoRouting.js";

export interface SavedRecovery {
  id: string;
  filename: string;
  sourceUrl: string;
  title: string;
  caption: string;
  slides: Array<{ index: number; topic: string; text: string }>;
  evidenceHash: string;
  failure: string;
  failureDate: string;
}

function sourceKey(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.username || url.password) return undefined;
    return canonicalizeSocialUrl(raw);
  } catch {
    return undefined;
  }
}

function readSlideTable(markdown: string): SavedRecovery["slides"] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex(line => /^\|\s*Slide\s*\|\s*Topic\s*\|[^|]+\|\s*$/i.test(line));
  if (start < 0 || !/^\|(?:\s*:?-{3,}:?\s*\|){3}\s*$/.test(lines[start + 1] ?? "")) return [];
  const slides: SavedRecovery["slides"] = [];
  const seen = new Set<number>();
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const row = /^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*(.+?)\s*\|\s*$/.exec(line);
    if (!row) return [];
    const index = Number(row[1]);
    if (!Number.isSafeInteger(index) || index < 1 || seen.has(index) || !row[3].trim()) return [];
    seen.add(index);
    slides.push({ index, topic: row[2].trim(), text: row[3].trim() });
  }
  return slides;
}

// Match private archive notes to outstanding failures without changing the intake ledger.
export function listSavedRecoveries(aiMemoryDir: string): SavedRecovery[] {
  const radar = path.join(aiMemoryDir, "tech-radar");
  const dir = path.join(radar, "private-recoveries");
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  const inbox = path.join(radar, "INBOX.md");
  if (!fs.lstatSync(inbox, { throwIfNoEntry: false })?.isFile()) return [];
  const failures = new Map(stillFailingFromInbox(fs.readFileSync(inbox, "utf8"), sourceKey)
    .map(row => [row.url, { failureDate: row.date, failure: row.error || "Failed (no reason recorded)" }]));
  const records: SavedRecovery[] = [];
  for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !/^[a-z0-9][a-z0-9._-]*\.md$/i.test(file.name)) continue;
    const raw = fs.readFileSync(path.join(dir, file.name), "utf8");
    const link = /^\*\*Source:\*\*[^\n]*?\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/m.exec(raw)?.[1];
    const sourceUrl = link && sourceKey(link);
    const failure = sourceUrl && failures.get(sourceUrl);
    if (!sourceUrl || !failure) continue;
    const shown = raw.split(/^## What the post showed[ \t]*\r?$/m)[1]?.split(/^## /m)[0] ?? "";
    const slides = readSlideTable(shown);
    if (!slides.length) continue;
    const title = /^# (.+)$/m.exec(raw)?.[1].trim() ?? file.name;
    const caption = /^> Caption:\s*(.*)$/m.exec(shown)?.[1].trim() ?? "";
    const evidenceHash = createHash("sha256").update(JSON.stringify({ title, sourceUrl, caption, slides })).digest("hex");
    records.push({ id: file.name.slice(0, -3), filename: file.name, sourceUrl, title, caption, slides, evidenceHash, ...failure });
  }
  return records.sort((a, b) => b.failureDate.localeCompare(a.failureDate) || a.id.localeCompare(b.id));
}
