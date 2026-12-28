import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listSavedRecoveries } from "../src/savedRecoveries.js";

const source = "https://www.instagram.com/p/Example/";
const failure = `| 2026-05-02 | ${source}?img_index=3 | failed | | Research failed |`;
const note = `# Slide review
**Source:** instagram · [Original](${source})
## What the post showed
> Caption: (paraphrase) Two examples
| Slide | Topic | Labels |
| --- | --- | --- |
| 1 | Cover | First label |
| 3 | Testing | Last label |
## Follow-ups
Private unrelated notes`;

describe("private saved slide evidence", () => {
  let root: string;
  let dir: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "recovery-notes-"));
    dir = path.join(root, "tech-radar/private-recoveries");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "example.md"), note);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
  const setInbox = (text: string) => fs.writeFileSync(path.join(dir, "../INBOX.md"), text);
  it("joins a failed URL to its numbered readings and leaves a missing slide missing", () => {
    setInbox(failure + "\n" + failure.replace("2026-05-02","2026-04-30").replace("failed","processed"));
    const [row] = listSavedRecoveries(root);
    expect(row.slides.map(s => s.index)).toEqual([1, 3]);
    expect(row.failure).toBe("Research failed");
    expect(JSON.stringify(row)).not.toContain("unrelated");
    fs.writeFileSync(path.join(dir, "example.md"), note.replace("Last label","Corrected label"));
    expect(listSavedRecoveries(root)[0].evidenceHash).not.toBe(row.evidenceHash);
  });
  it("excludes successful retries, malformed slide tables and symlinks", () => {
    setInbox(failure + "\n" + failure.replace("?img_index=3","").replace("failed","processed"));
    expect(listSavedRecoveries(root)).toEqual([]);
    setInbox(failure);
    fs.writeFileSync(path.join(dir, "example.md"), note.replace("| 3 |","| 1 |"));
    fs.writeFileSync(path.join(root, "other.md"), note);
    fs.symlinkSync(path.join(root, "other.md"), path.join(dir, "linked.md"));
    expect(listSavedRecoveries(root)).toEqual([]);
  });
});
