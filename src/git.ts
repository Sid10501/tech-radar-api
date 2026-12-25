import { childRepo, inboxUrlKey, parseInboxLine, rowRunId } from "./lib/inboxLifecycle.js";
import { redactUrlSecrets } from "./urlPrivacy.js";
import { findingCoverageSection, youtubeVideoSourceKey } from "./findings.js";
import { parseCaptureCoverage, type CaptureCoverage } from "./lib/captureCoverage.js";
import { simpleGit, SimpleGit } from "simple-git";
import fs from "node:fs";
import path from "node:path";

let mutationTail = Promise.resolve();

export async function acquireAiMemoryRepoMutation(): Promise<() => void> {
  const previous = mutationTail;
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  mutationTail = previous.then(() => current, () => current);
  await previous;
  return release;
}

export async function withAiMemoryRepoMutation<T>(operation: () => Promise<T>): Promise<T> {
  const release = await acquireAiMemoryRepoMutation();
  try {
    return await operation();
  } finally {
    release();
  }
}

export interface AiMemoryRepoOptions {
  remoteUrl: string;
  localDir: string;
  gitAuthor: { name: string; email: string };
  sshKeyPath?: string;
  branch?: string;
}

export interface InboxRow {
  url: string;
  status: "pending" | "running" | "awaiting_media" | "downstream_pending" | "processed" | "partial" | "needs_review" | "failed" | "skipped";
  finding: string | null;
  date: string;
  error?: string;
}

export interface IndexRow {
  date: string;
  title: string;
  finding: string;
  targetProject: string;
}

export interface WriteFindingForSourceInput {
  sourceUrl: string | null;
  filename: string;
  body: string;
  date: string;
}

export interface WriteFindingResult {
  filename: string;
  generatedFilename: string;
  replacedExisting: boolean;
  preservedCoverage?: true;
}

export class AiMemoryRepo {
  private git!: SimpleGit;
  private readonly opts: AiMemoryRepoOptions;

  constructor(opts: AiMemoryRepoOptions) {
    this.opts = opts;
  }

  async init(): Promise<void> {
    const { remoteUrl, localDir, gitAuthor, sshKeyPath } = this.opts;

    // simple-git 4 guards Git control variables supplied through .env(). Keep
    // app-only GIT_* secrets and editor/askpass hooks out of Git subprocesses.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key, value]) =>
        value !== undefined && !/^GIT_/i.test(key) && !/^(EDITOR|VISUAL|PAGER|PREFIX|SSH_ASKPASS)$/i.test(key)),
    ) as Record<string, string>;
    if (sshKeyPath) {
      env["GIT_SSH_COMMAND"] = `ssh -i ${sshKeyPath} -o StrictHostKeyChecking=no`;
    }

    if (!fs.existsSync(path.join(localDir, ".git"))) {
      fs.mkdirSync(path.dirname(localDir), { recursive: true });
      const parentGit = simpleGit({
        baseDir: path.dirname(localDir),
        config: [],
        unsafe: { allowUnsafeSshCommand: true },
        allowEnvironment: ["GIT_SSH_COMMAND"],
      });
      if (sshKeyPath) parentGit.env(env);
      const branch = this.opts.branch ?? "master";
      await parentGit.clone(remoteUrl, path.basename(localDir), ["-b", branch]);
    }

    this.git = simpleGit({
      baseDir: localDir,
      config: [
        `user.name=${gitAuthor.name}`,
        `user.email=${gitAuthor.email}`,
      ],
      unsafe: { allowUnsafeSshCommand: true },
      allowEnvironment: ["GIT_SSH_COMMAND"],
    });
    if (sshKeyPath) this.git.env(env);
  }

  async pullLatest(): Promise<void> {
    // Pull without specifying branch — uses the tracking branch set up by clone
    await this.git.pull(["--ff-only"]);
  }

  async writeFinding(filename: string, body: string): Promise<void> {
    const findingsDir = path.join(this.opts.localDir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    const safeFilename = safeFindingFilename(filename);
    fs.writeFileSync(path.join(findingsDir, safeFilename), body, "utf8");
    await this.git.add(path.join("tech-radar", "findings", safeFilename));
  }

  async writeFindingForSource(input: WriteFindingForSourceInput): Promise<WriteFindingResult> {
    const findingsDir = path.join(this.opts.localDir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    const existingFilename = input.sourceUrl ? this.findFindingBySourceUrl(input.sourceUrl) : null;
    const generatedFilename = safeFindingFilename(input.filename);
    const targetFilename = safeFindingFilename(existingFilename ?? generatedFilename);
    let body = input.body;
    if (existingFilename) {
      const oldSection = findingCoverageSection(fs.readFileSync(path.join(findingsDir, targetFilename), "utf8"));
      const previousCoverage = parseCaptureCoverage(oldSection);
      if (previousCoverage && previousCoverage.listed !== null) {
        const newSection = findingCoverageSection(input.body);
        const current = parseCaptureCoverage(newSection);
        const newSlides = capturedSlideOrdinals(newSection);
        if (!current || current.listed === null || current.listed < previousCoverage.listed ||
            current.withText < previousCoverage.withText || [...capturedSlideOrdinals(oldSection)].some(index => !newSlides.has(index))) {
          return { filename: targetFilename, generatedFilename, replacedExisting: false, preservedCoverage: true };
        }
      }
      body = appendRetryMetadata(input.body, { date: input.date, generatedFilename, previousFilename: existingFilename, previousCoverage });
    }

    fs.writeFileSync(path.join(findingsDir, targetFilename), body, "utf8");
    await this.git.add(path.join("tech-radar", "findings", targetFilename));
    return {
      filename: targetFilename,
      generatedFilename,
      replacedExisting: Boolean(existingFilename),
    };
  }

  private findFindingBySourceUrl(sourceUrl: string): string | null {
    const findingsDir = path.join(this.opts.localDir, "tech-radar", "findings");
    if (!fs.existsSync(findingsDir)) return null;
    const sourceKey = canonicalSourceKey(sourceUrl);
    for (const file of fs.readdirSync(findingsDir).filter((name) => name.endsWith(".md")).sort()) {
      const content = fs.readFileSync(path.join(findingsDir, file), "utf8");
      const existingSourceUrl = sourceUrlFromMarkdown(content);
      if (existingSourceUrl && redactUrlSecrets(existingSourceUrl) === redactUrlSecrets(sourceUrl)) return file;
      if (sourceKey && existingSourceUrl && canonicalSourceKey(existingSourceUrl) === sourceKey) return file;
    }
    return null;
  }

  childAlreadyResolved(url: string): boolean {
    const key = inboxUrlKey(url);
    const inboxPath = path.join(this.opts.localDir, "tech-radar", "INBOX.md");
    const lines = fs.existsSync(inboxPath) ? fs.readFileSync(inboxPath, "utf8").split("\n") : [];
    return lines.some(line => {
      const row = parseInboxLine(line);
      return row?.status === "processed" && inboxUrlKey(row.url) === key;
    }) || archivedChildUrls(path.join(this.opts.localDir, "tech-radar", "findings")).has(key);
  }

  async updateInbox(row: InboxRow, runId = rowRunId(row)): Promise<void> {
    const inboxPath = path.join(this.opts.localDir, "tech-radar", "INBOX.md");
    const errorCell = row.error?.slice(0, 120).replace(/[\r\n|]/g, " ") ?? "";
    const newRow = `| ${row.date} | ${row.url} | ${row.status} | ${row.finding ?? ""} | ${errorCell} |`;
    const lines = fs.existsSync(inboxPath) ? fs.readFileSync(inboxPath, "utf8").split("\n") : [];

    // Claim an existing unowned pending row instead of appending another.
    // A matching run ID takes priority over a URL shared with another intent.
    const key = inboxUrlKey(row.url);
    const slots: number[] = [];
    for (const [index, line] of lines.entries()) {
      const current = parseInboxLine(line);
      if (!current || inboxUrlKey(current.url) !== key) continue;
      const owner = rowRunId(current);
      if (owner && owner === runId) slots.push(index);
      else if (!owner && ["pending", "running"].includes(current.status)) slots.push(index);
    }
    if (slots.length) {
      lines[slots[0]] = newRow;
      for (const index of slots.slice(1).reverse()) lines.splice(index, 1);
    } else {
      const sentinel = lines.findIndex(line => line.trim() === "<!-- new rows inserted above this line -->");
      lines.splice(sentinel < 0 ? lines.length : sentinel, 0, newRow);
    }

    fs.writeFileSync(inboxPath, lines.join("\n"), "utf8");
    await this.git.add(path.join("tech-radar", "INBOX.md"));
  }

  async updateInboxIfMissing(row: InboxRow): Promise<boolean> {
    if (/[\r\n|]/.test(row.url) || this.inboxHasUrl(row.url)) return false;
    await this.updateInbox(row);
    return true;
  }

  private inboxHasUrl(url: string): boolean {
    const inboxPath = path.join(this.opts.localDir, "tech-radar", "INBOX.md");
    if (!fs.existsSync(inboxPath)) return false;
    const key = inboxUrlKey(url);
    return fs.readFileSync(inboxPath, "utf8").split("\n").some(line => {
      const row = parseInboxLine(line);
      return row && inboxUrlKey(row.url) === key;
    });
  }

  async updateIndex(row: IndexRow): Promise<void> {
    const indexPath = path.join(this.opts.localDir, "tech-radar", "INDEX.md");
    const cell = (value: string) => value.replace(/\s+/g, " ").trim().replace(/\|/g, "&#124;");
    const newRow = `| ${row.date} | ${cell(row.title)} | [${row.finding}](findings/${encodeURIComponent(row.finding)}) | ${cell(row.targetProject)} |`;

    let content = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : "";
    const sentinel = "<!-- new rows inserted above this line -->";
    if (content.includes(sentinel)) {
      content = content.replace(sentinel, () => `${newRow}\n${sentinel}`);
    } else {
      content += `\n${newRow}`;
    }

    fs.writeFileSync(indexPath, content, "utf8");
    await this.git.add(path.join("tech-radar", "INDEX.md"));
  }

  async commitAndPush(message: string): Promise<void> {
    const status = await this.git.status();
    if (status.staged.length === 0) return;
    await this.git.commit(message);
    try {
      await this.git.push();
    } catch (pushErr) {
      const msg = pushErr instanceof Error ? pushErr.message : String(pushErr);
      if (msg.includes("rejected") || msg.includes("fetch first") || msg.includes("non-fast-forward")) {
        // Remote has new commits — pull with rebase and retry once
        await this.git.pull(["--rebase"]);
        await this.git.push();
      } else {
        throw pushErr;
      }
    }
  }
}

export function archivedChildUrls(findingsDir: string): Set<string> {
  const urls = new Set<string>();
  if (!fs.existsSync(findingsDir)) return urls;
  for (const file of fs.readdirSync(findingsDir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".md")) continue;
    const source = sourceUrlFromMarkdown(fs.readFileSync(path.join(findingsDir, file.name), "utf8"));
    if (source && childRepo(source)) urls.add(inboxUrlKey(source));
  }
  return urls;
}

function safeFindingFilename(filename: string): string {
  if (
    !filename ||
    filename !== path.basename(filename) ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename === "." ||
    filename === ".." ||
    !filename.endsWith(".md")
  ) {
    throw new Error(`invalid finding filename: ${filename}`);
  }
  return filename;
}

function sourceUrlFromMarkdown(content: string): string | null {
  const sourceLine = content.match(/^\*\*Source:\*\*\s*(.+)$/m)?.[1]?.trim();
  return sourceLine?.match(/\]\(([^)]+)\)/)?.[1]?.trim() ?? null;
}

function cleanUrl(rawUrl: string): string {
  return rawUrl.replace(/[),.;]+$/, "");
}

function canonicalSourceKey(rawUrl: string): string | null {
  try {
    const parsed = new URL(cleanUrl(rawUrl));
    const youtube = youtubeVideoSourceKey(parsed);
    if (youtube) return youtube;
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    const pathParts = parsed.pathname.split("/").filter(Boolean);

    if (host === "instagram.com") {
      const [kind, shortcode] = pathParts;
      if (kind && shortcode && ["p", "reel", "tv"].includes(kind.toLowerCase())) {
        return `instagram:${kind.toLowerCase()}:${shortcode}`;
      }
    }

    if (host === "vt.tiktok.com" && pathParts[0]) return `tiktok:short:${pathParts[0].toLowerCase()}`;
    if (host.endsWith("tiktok.com")) {
      const videoIndex = pathParts.findIndex((part) => part.toLowerCase() === "video");
      if (videoIndex >= 0 && pathParts[videoIndex + 1]) return `tiktok:video:${pathParts[videoIndex + 1]}`;
    }

    if ((host === "x.com" || host === "twitter.com") && pathParts.length >= 3 && pathParts[1]?.toLowerCase() === "status") {
      return `x:status:${pathParts[2]}`;
    }
  } catch {
    return null;
  }
  return null;
}

function capturedSlideOrdinals(section: string): Set<number> {
  const ordinals = new Set<number>();
  for (const match of section.matchAll(/^- \[?Slide (\d+)(?:\]\([^)]+\))? · (.+)$/gm)) {
    // Generated rows carry a status. Hand-reviewed rows may carry a description instead.
    if (!/^(?:unavailable|ocr unavailable|skipped|no text|failed)(?:[:. ]|$)/i.test(match[2])) ordinals.add(Number(match[1]));
  }
  return ordinals;
}

function appendRetryMetadata(
  body: string,
  metadata: { date: string; generatedFilename: string; previousFilename: string; previousCoverage?: CaptureCoverage },
): string {
  const block = [
    "",
    "## Retry history",
    "",
    `- Updated: ${metadata.date}`,
    ...(metadata.previousCoverage ? [
      metadata.previousCoverage.listed === null ? "- Previous slide capture: Slide coverage unknown." :
        `- Previous slide capture: OCR returned text for ${metadata.previousCoverage.withText} of ${metadata.previousCoverage.listed} listed media items.`,
    ] : []),
    `- Previous filename: \`${metadata.previousFilename}\``,
    `- Generated filename: \`${metadata.generatedFilename}\``,
    "",
  ].join("\n");
  return `${body.trimEnd()}\n${block}`;
}

export function setupSshKey(base64Key: string): string {
  const keyPath = "/tmp/tech-radar-deploy-key";
  const keyData = Buffer.from(base64Key, "base64").toString("utf8");
  fs.writeFileSync(keyPath, keyData, { mode: 0o600 });
  return keyPath;
}
