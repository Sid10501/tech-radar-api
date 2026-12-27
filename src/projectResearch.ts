import fs from "node:fs";
import path from "node:path";
import { loadAppliedMap } from "./applied.js";
import {
  listFindings,
  toPublicFinding,
  type FindingSummary,
} from "./findings.js";
import { FindingIdSchema, type LabState } from "./lab.js";
import type { SourceInbox } from "./sourceInbox.js";

type Story = ReturnType<
  SourceInbox["preview"]
>["groups"][number]["items"][number];
type Topic = { terms: RegExp; title: string; test: string; goal: string };

// Match facts from a story and a finding independently. A search query,
// generated next step, stack, or boilerplate project name is not evidence.
const topics: Topic[] = [
  {
    terms:
      /\b(?:coding agents?|agentic coding|code review|AI coding assistants?|coding assistant|multi[- ]agent|software agents?|agents? (?:built|shipped|wrote|reviewed))\b/i,
    title: "Does an agent save time after review?",
    test: "Choose a small closed bug. From the same starting commit, compare a manual fix and an agent draft. Use the same acceptance tests and include every minute spent reviewing and correcting the patch.",
    goal: "Keep the draft workflow only if both fixes pass and total time falls by at least 20% with no unrelated changes.",
  },
  {
    terms:
      /\b(?:transcri(?:be|ption|pts?)|subtitles?|speech[- ]to[- ]text|captions?|whisper|on[- ]screen text|OCR)\b/i,
    title: "Which names get lost in the transcript?",
    test: "Mark ten names or URLs by hand across three public clips. Compare the current transcript with a second pass that also reads the frames where those names appear.",
    goal: "Recover at least two additional exact matches with no invented URLs. Stop if the second pass takes longer than a manual check.",
  },
  {
    terms:
      /\b(?:product demos?|video (?:generat\w+|edit\w+|production)|demo videos?|text[- ]to[- ]video|AI video|Higgsfield|sound effects?)\b/i,
    title: "Can a shorter demo explain the same task?",
    test: "Show one real task in a screen recording. Cut a second version under 20 seconds. Give each version to three different viewers and ask them to name the input, action and result.",
    goal: "Use the short cut if all three viewers can explain the task unaided and its score matches or beats the original.",
  },
  {
    terms:
      /\b(?:AI writing|generic (?:copy|writing|phrasing)|AI slop|writing[- ]editing|copywriting|landing pages?|typography|interface design|user experience|custom fonts?)\b/i,
    title: "Can a new visitor explain the product?",
    test: "Replace the first screen’s headline with a concrete user task and show one real output. Give five people ten seconds each with either the old or new screen, using different people for each version.",
    goal: "Keep the change if at least four of five new visitors can name the task and the result, and more succeed than on the original.",
  },
  {
    terms:
      /\b(?:inference costs?|model pricing|cost per (?:token|request)|local models?|on[- ]device AI|token costs?|cheaper models?|quantized models?)\b/i,
    title: "Does a cheaper model lower cost per usable result?",
    test: "Run the same ten public inputs through the existing workflow and a cheaper alternative. Grade against a fixed answer key and include retries and corrections in cost per accepted answer.",
    goal: "Switch only if cost per accepted answer falls by 25% or more with at least the same number of correct answers and no new critical errors.",
  },
  {
    terms:
      /\b(?:invoices?|receipt extraction|expense tracking|invoice processing|bank statements?)\b/i,
    title: "Can I cut the time it takes to check a payment?",
    test: "Use five fictional invoices, including a duplicate and a missing price. Time manual entry and assisted entry through final review. Check each amount against the original.",
    goal: "All known totals match, the missing price stays blank, the duplicate is flagged and review time drops at least 20%.",
  },
];

// Only the first column of the documented Active Projects table may
// contribute to output. Do not parse prose, the stack, sessions or paths.
export function projectNames(markdown: string) {
  const names = new Map<string, string>();
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) =>
    /^## Active Projects\s*$/i.test(line),
  );
  if (start < 0) return names;
  const rows = lines.slice(start + 1).filter((line) => line.trim());
  const cells = (line: string) =>
    line
      .trim()
      .split("|")
      .slice(1, -1)
      .map((s) => s.trim());
  const header = cells(rows[0] ?? "")
    .join("|")
    .toLowerCase();
  if (!["project|stack", "project|stack|status"].includes(header)) return names;
  const columns = header.split("|").length;
  const dividers = cells(rows[1] ?? "");
  if (
    dividers.length !== columns ||
    !dividers.every((d) => /^:?-{3,}:?$/.test(d))
  )
    return names;
  for (const row of rows.slice(2, 102)) {
    if (!row.startsWith("|")) break;
    const values = cells(row);
    if (values.length !== columns) continue;
    const [name, , status] = values;
    if (status !== undefined && !/^active\b/i.test(status)) continue;
    if (/^[a-z0-9][a-z0-9 -]{0,79}$/i.test(name))
      names.set(name.toLowerCase(), name);
  }
  return names;
}

type Match = {
  project: string;
  findingId: string;
  title: string;
  summary: string;
};

export function recommend(stories: Story[], archive: Match[]) {
  const candidates = topics.flatMap(({ terms, ...proposal }) => {
    const matches = archive.filter((item) =>
      terms.test(item.title + " " + item.summary),
    );
    if (!matches.length) return [];
    const sources = new Set<string>();
    const headlines = new Set<string>();
    const evidence: { id: string; term: string }[] = [];
    for (const story of stories) {
      const body =
        story.kind === "x"
          ? story.excerpt
          : (story.headline || story.title) +
            " " +
            (story.insight || story.excerpt);
      const term = body.match(terms)?.[0];
      const source = story.source.toLowerCase();
      const key = (story.kind === "x" ? story.excerpt : story.title)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
      if (!term || !key || sources.has(source) || headlines.has(key)) continue;
      evidence.push({ id: story.id, term });
      sources.add(source);
      headlines.add(key);
    }
    if (!evidence.length) return [];
    // Prefer a finding that actually contains the same phrase. Otherwise
    // cite the exact topic match from the newest relevant finding.
    const finding =
      matches.find((item) =>
        evidence.some((e) =>
          (item.title + " " + item.summary)
            .toLowerCase()
            .includes(e.term.toLowerCase()),
        ),
      ) ?? matches[0];
    const term = (finding.title + " " + finding.summary).match(terms)![0];
    return [
      {
        ...proposal,
        project: finding.project,
        slug: finding.project.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        finding: { id: finding.findingId, title: finding.title, term },
        sources: evidence.length,
        stories: evidence.slice(0, 3),
      },
    ];
  });
  const used = new Set<string>();
  return candidates
    .sort((a, b) => b.sources - a.sources)
    .filter((item) => {
      const id = item.stories[0].id;
      if (used.has(id) || used.has(item.finding.id)) return false;
      used.add(id);
      used.add(item.finding.id);
      return true;
    })
    .slice(0, 3);
}

export function projectResearch(
  directory: string,
  inbox: SourceInbox,
  lab: LabState,
) {
  const memory = path.join(directory, "GLOBAL_MEMORY.md");
  const stat = fs.lstatSync(memory);
  if (!stat.isFile() || stat.size > 1024 * 1024)
    throw new Error("Unavailable project list");
  const active = projectNames(fs.readFileSync(memory, "utf8"));
  if (!active.size) return { status: "no_projects", suggestions: [] };
  const saved = new Set(lab.briefs.map((b) => b.inboxItemId));
  const stories = inbox
    .preview()
    .groups.flatMap((g) => g.items)
    .filter((item) => !saved.has(item.id))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!stories.length) return { status: "ready", suggestions: [] };
  const ignored = new Set([
    ...Object.keys(loadAppliedMap(directory)),
    ...lab.briefs.flatMap((b) => b.findingIds),
    ...lab.reviews
      .filter((r) => r.decision !== "Try" || r.briefId)
      .map((r) => r.findingId),
  ]);
  const findings = listFindings(directory);
  for (const item of findings) {
    const canonical = item.diagnostics.duplicateGroup?.canonicalFindingId;
    if (canonical && ignored.has(item.id)) ignored.add(canonical);
  }
  const archive = findings.flatMap((item: FindingSummary) => {
    const project = active.get(item.targetProject.toLowerCase().trim());
    if (
      !project ||
      ignored.has(item.id) ||
      !FindingIdSchema.safeParse(item.id).success ||
      ["Skip", "Retry"].includes(item.recommendedAction)
    )
      return [];
    const pub = toPublicFinding(item);
    if (
      pub.publicStatus.state !== "published" ||
      pub.triage.retryable ||
      pub.source.classification === "dm_gated"
    )
      return [];
    return [
      {
        project,
        findingId: item.id,
        title: pub.displayTitle.slice(0, 180),
        summary: pub.displaySummary.slice(0, 450),
      },
    ];
  });
  return { status: "ready", suggestions: recommend(stories, archive) };
}
