import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { decodeEntities } from "./displayText.js";
import { INJECTION_PATTERNS } from "./lib/untrustedContent.js";
import { currentBudget, BudgetError } from "./automationBudget.js";
import { searchX, validTopic } from "./xResearch.js";

// A Gmail message ID is unique within one mailbox. Accept only the pair,
// never a client-supplied URL, mailbox address or credential.
const insightLimit = 600;
const nextStepLimit = 350;
const readerFields = {
  gmailId: z
    .string()
    .regex(/^[a-f0-9]{12,20}$/i)
    .optional(),
  mailbox: z.enum(["personal", "professional"]).optional(),
  headline: z.string().trim().min(1).max(132).optional(),
  insight: z.string().trim().min(1).max(insightLimit).optional(),
  nextStep: z.string().trim().min(1).max(nextStepLimit).optional(),
};
function paired(item: { gmailId?: string; mailbox?: string }) {
  return (item.gmailId === undefined) === (item.mailbox === undefined);
}
const NewsletterIssue = z
  .object({
    sender: z.string().max(254).email(),
    subject: z.string().trim().min(1).max(180),
    summary: z.string().max(500),
    receivedAt: z.string().datetime(),
    ...readerFields,
  })
  .strict()
  .refine(paired);

export const NewsletterBatch = z
  .object({ issues: z.array(NewsletterIssue).min(1).max(20) })
  .strict();

const day = 86_400_000;
const key = (s: string) => createHash("sha256").update(s).digest("hex");
const csv = (s?: string) => [
  ...new Set(
    (s ?? "")
      .split(/[,\n]/)
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];

export function sourceConfig(env: NodeJS.ProcessEnv) {
  const senders = csv(env.NEWSLETTER_SENDERS?.toLowerCase());
  const token = env.NEWSLETTER_TOKEN?.trim();
  const owner = env.AUTH_TOKEN?.trim();
  const bridge =
    owner &&
    token &&
    token.length >= 32 &&
    token !== owner &&
    senders.length > 0
      ? token
      : "";
  const topics = csv(env.X_RESEARCH_TOPICS);
  const handles = csv(env.X_RESEARCH_HANDLES);
  const mode = env.X_RESEARCH_MODE;
  const xToken = env.X_BEARER_TOKEN?.trim();
  const enabled =
    owner &&
    xToken &&
    (mode === "manual" || mode === "daily") &&
    (mode !== "daily" || topics.length > 0) &&
    topics.length <= 30 &&
    topics.every(validTopic) &&
    handles.length <= 10 &&
    handles.every((s) => /^@?\w{1,15}$/.test(s));
  return {
    bridge,
    senders,
    topics,
    handles,
    xToken: enabled ? xToken : "",
    daily: !!enabled && mode === "daily",
  };
}

function clean(raw: string) {
  return decodeEntities(raw)
    .normalize("NFKC")
    .replace(/[\p{Cf}\u034f]/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .replace(/(?:https?:\/\/|www\.|\b[\w.-]+\.[a-z]{2,}\b|\S+@\S+)\S*/gi, "")
    .replace(/<[^>]*>|[<>]/g, "")
    .replace(/\b(?:unsubscribe|manage preferences|view in browser)\b.*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const exclude =
  /\b(?:password|verification code|security alert|sign[- ]?in|one[- ]time|magic link|reset your|receipt for|payment confirmation|your account|your order|your subscription|your (?:\w+ )?wrapped|your \d{4} universe|bearer\s+|(?:token|secret|api[ _-]?key)\s*[:=]|sk-[\w-]{10,}|gh[pousr]_[\w]+|github_pat_)|\b\d+% off\b|^\s*(?:re|fw|fwd):/i;

// These private annotations are for display only. Drop suspect text rather
// than persisting a partial instruction or credential.
function readerNote(raw: string | undefined, limit: number) {
  if (!raw) return;
  const note = clean(raw);
  if (!note || note.length > limit) return;
  for (const value of [raw, note]) {
    if (
      exclude.test(value) ||
      INJECTION_PATTERNS.some((pattern) => pattern.test(value)) ||
      /(?:\b(?:data|javascript|mailto):|:\/\/|\b[A-Za-z0-9_-]{32,}\b)/i.test(
        value,
      )
    )
      return;
  }
  return note;
}

// These are suggested tests, never conclusions inferred from a headline.
// Only these local questions are offered to the planner. Never copy an issue,
// subject, handle or post into a model prompt or an outbound search.
const tests = [
  [
    /\b(?:invoic\w*|quote calculator|client quote|freelance pricing)\b/i,
    "Client billing",
    "Can five fictional jobs go from quote to invoice faster than by hand, with every charge traceable to a rate card? Leave missing prices blank.",
  ],
  [
    /\b(?:video (?:analysis|search|links?|transcription)|captions?|transcri(?:be|ption|pt)s?|subtitles?|ocr|on.screen text|screen recording)\b/i,
    "Video research",
    "Can Radar save a link shown briefly in a video? Check five clips against a manual replay. Count wrong links separately from missing ones.",
  ],
  [
    /\b(?:software factor\w*|(?:coding|code|engineering|developer) agents?|agentic (?:code|coding|development)|coding assistant|code review|pull requests?)\b/i,
    "Development workflow",
    "Can an agent prepare one small pull request faster than I can? Compare total time including review, run the same tests and record every correction.",
  ],
  [
    /\b(?:inference costs?|ollama|local models?|open models?|token costs?|model pricing)\b/i,
    "Model costs",
    "Can a cheaper model extract the same names and links from ten public posts? Compare cost per correct result against the current model.",
  ],
  [
    /\b(?:deployment failure|health checks?|downtime|uptime|outages?|incident alerts?)\b/i,
    "Service reliability",
    "Would an alert catch a stalled Radar job before a user notices? Simulate one stalled job locally and measure the time until detection.",
  ],
  [
    /\b(?:sound gen\w*|audio editing|animation|animating|video editing|video gen\w*)\b/i,
    "Production time",
    "Can I finish the same 30-second demo faster with this workflow? Include editing time and have someone check whether the steps are still clear.",
  ],
  [
    /\b(?:subscribers?|customer interviews?|paying users?|paid pilots?|sales calls?)\b/i,
    "Customer research",
    "Which task did three potential customers last pay to solve? Ask for concrete examples and compare their current workarounds before building.",
  ],
] as const;

export const digestQuestions: string[] = tests.map(
  ([, , question]) => question,
);

const Entry = z
  .object({
    id: z.string().length(64),
    kind: z.enum(["email", "x"]),
    date: z.string().datetime(),
    source: z.string(),
    title: z.string(),
    excerpt: z.string(),
    url: z.string().optional(),
    ...readerFields,
  })
  .refine(paired);
type Entry = z.infer<typeof Entry>;
export const MailCheck = z.object({
  mailbox: z.enum(["personal", "professional"]),
  submitted: z.number().int().min(0).max(10000),
}).strict();
const CheckReceipt = z.object({
  date: z.string().datetime(),
  submitted: MailCheck.shape.submitted,
});
const State = z.object({
  mailChecks: z.object({
    personal: CheckReceipt.optional(),
    professional: CheckReceipt.optional(),
  }).optional(),
  entries: z.array(Entry),
  ignored: z.array(z.object({ id: z.string(), until: z.number() })),
  last: z
    .object({
      date: z.string(),
      topic: z.string(),
      status: z.enum(["started", "failed", "complete"]),
      count: z.number(),
    })
    .optional(),
});
type State = z.infer<typeof State>;

function brief(entries: Entry[]) {
  const groups = new Map<
    string,
    { name: string; question: string; items: (Entry & { match?: string })[] }
  >();
  for (const entry of entries) {
    const line = entry.title + " " + entry.excerpt;
    const test = tests.find(([pattern]) => pattern.test(line));
    const name =
      test?.[1] ?? (entry.kind === "x" ? "X · " + entry.title : "Other issues");
    const group = groups.get(name) ?? {
      name,
      question: test?.[2] ?? "",
      items: [] as (Entry & { match?: string })[],
    };
    group.items.push({ ...entry, match: test?.[0].exec(line)?.[0] });
    groups.set(name, group);
  }
  // Prefer a concrete test appearing across multiple issues, then recency.
  const priority = (g: { question: string; items: Entry[] }) =>
    g.question
      ? 2 +
        Number(g.items.length > 1) +
        Number(new Set(g.items.map((e) => e.source)).size > 1)
      : Number(g.items[0].kind === "x");
  return [...groups.values()].sort(
    (a, b) =>
      priority(b) - priority(a) ||
      b.items[0].date.localeCompare(a.items[0].date),
  );
}

export class SourceInbox {
  private readonly file: string;
  constructor(
    private readonly dir: string,
    readonly config: ReturnType<typeof sourceConfig>,
    private readonly lookup: typeof searchX = async (...args) => {
      currentBudget().reserveX();
      return searchX(...args);
    },
    private readonly clock = () => Date.now(),
  ) {
    this.file = path.join(dir, "sources.json");
  }

  private read(): State {
    if (!fs.existsSync(this.file)) return { entries: [], ignored: [] };
    const state = State.parse(JSON.parse(fs.readFileSync(this.file, "utf8")));
    const now = this.clock();
    state.entries = state.entries.filter(
      (e) => Date.parse(e.date) > now - 14 * day,
    );
    state.ignored = state.ignored.filter((e) => e.until > now);
    if (state.last && Date.parse(state.last.date) <= now - 14 * day)
      delete state.last;
    return state;
  }

  private write(state: State) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = this.file + "." + randomUUID();
    fs.writeFileSync(tmp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  prune() {
    if (fs.existsSync(this.file)) this.write(this.read());
  }

  private merge(state: State, items: Entry[]) {
    const seen = new Map(state.entries.map((e) => [e.id, e]));
    const ignored = new Set(state.ignored.map((e) => e.id));
    const now = this.clock();
    let added = 0;
    for (const item of items) {
      const time = Date.parse(item.date);
      if (
        ignored.has(item.id) ||
        !Number.isFinite(time) ||
        time <= now - 14 * day ||
        time > now + 300_000
      )
        continue;
      const previous = seen.get(item.id);
      if (previous) {
        // A later sync can enrich an old preview without changing its age,
        // original link, digest identity, position or dismissal status.
        if (previous.kind === "email" && item.kind === "email") {
          if (!previous.gmailId && item.gmailId) {
            previous.gmailId = item.gmailId;
            previous.mailbox = item.mailbox;
          }
          previous.headline ??= item.headline;
          previous.insight ??= item.insight;
          previous.nextStep ??= item.nextStep;
        }
        continue;
      }
      seen.set(item.id, item);
      state.entries.push(item);
      added++;
    }
    state.entries.sort((a, b) => b.date.localeCompare(a.date));
    state.entries = state.entries.slice(0, 300);
    this.write(state);
    return added;
  }

  ingest({ issues }: z.infer<typeof NewsletterBatch>) {
    const rows: Entry[] = [];
    for (const input of issues) {
      const parsed = NewsletterIssue.safeParse(input);
      if (!parsed.success) continue;
      const issue = parsed.data;
      const sender = issue.sender.toLowerCase();
      if (!this.config.senders.includes(sender)) continue;
      const raw = issue.subject + " " + issue.summary;
      if (
        exclude.test(raw) ||
        INJECTION_PATTERNS.some((pattern) => pattern.test(raw))
      )
        continue;
      const title = clean(issue.subject).slice(0, 180);
      const excerpt = clean(issue.summary).slice(0, 500);
      if (!title || exclude.test(title + " " + excerpt)) continue;
      const source = sender.split("@")[1];
      const date = new Date(issue.receivedAt).toISOString();
      const id = key(
        ["email", sender, date.slice(0, 10), title.toLowerCase()].join("\n"),
      );
      rows.push({
        id,
        kind: "email",
        source,
        title,
        excerpt,
        date,
        gmailId: issue.gmailId,
        mailbox: issue.mailbox,
        headline: readerNote(issue.headline, 132),
        insight: readerNote(issue.insight, insightLimit),
        nextStep: readerNote(issue.nextStep, nextStepLimit),
      });
    }
    return this.merge(this.read(), rows);
  }

  // The bridge reports completed searches, even on days with no issues.
  // Server time prevents clients from masking a stopped schedule with a future date.
  recordMailCheck({ mailbox, submitted }: z.infer<typeof MailCheck>) {
    const state = this.read();
    state.mailChecks ??= {};
    state.mailChecks[mailbox] = { date: new Date(this.clock()).toISOString(), submitted };
    this.write(state);
  }

  dismiss(ids: string[]) {
    const state = this.read();
    state.entries = state.entries.filter((item) => {
      if (!ids.includes(item.id)) return true;
      state.ignored.push({
        id: item.id,
        until: Date.parse(item.date) + 14 * day,
      });
      return false;
    });
    state.ignored = state.ignored.slice(-1000);
    this.write(state);
  }

  private today() {
    return new Date(this.clock()).toISOString().slice(0, 10);
  }
  nextTopic() {
    const topics = this.config.topics;
    return topics[Math.floor(this.clock() / day) % topics.length];
  }
  preview() {
    const state = this.read();
    const { bridge, xToken, daily, topics, handles } = this.config;
    return {
      groups: brief(state.entries),
      total: state.entries.length,
      mailEnabled: !!bridge,
      mailChecks: state.mailChecks ?? {},
      senderCount: bridge ? new Set(this.config.senders).size : 0,
      x: {
        enabled: !!xToken,
        daily,
        topics,
        handles,
        last: state.last,
        used: state.last?.date === this.today(),
        next: this.nextTopic(),
      },
    };
  }

  async research(topic: string) {
    if (!this.config.xToken) return "disabled";
    if (!validTopic(topic)) return "invalid";
    const state = this.read();
    const date = this.today();
    if (state.last?.date === date) return "limit";
    // Single writer per Lab. Reserve before awaiting X, then reread so a
    // concurrent email import or dismissal survives provider latency.
    state.last = { date, topic, status: "started", count: 0 };
    this.write(state);
    let posts: Awaited<ReturnType<typeof searchX>>;
    try {
      posts = await this.lookup(topic, this.config.xToken, this.config.handles);
    } catch (error) {
      const current = this.read();
      if (error instanceof BudgetError && current.last?.date === date) {
        delete current.last;
        this.write(current);
        return "budget";
      }
      if (current.last?.date === date) {
        current.last.status = "failed";
        this.write(current);
      }
      return "failed";
    }
    const current = this.read();
    const items = posts.map((p) => ({
      id: key("x:" + p.id),
      kind: "x" as const,
      date: p.date,
      source: "@" + p.author,
      title: topic,
      excerpt: p.text,
      url: p.url,
    }));
    if (current.last?.date === date) {
      current.last.status = "complete";
      current.last.count = posts.length;
    }
    this.merge(current, items);
    return "complete";
  }
}
