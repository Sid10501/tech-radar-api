import { readingGuides } from "./readingGuides.js";
import type { ExtractResult } from "./extract.js";
import { INJECTION_PATTERNS } from "./lib/untrustedContent.js";
import { githubRepo } from "./researchGrounding.js";

export type PublicAlternative = { name: string; url: string; reason: string };

interface Reference {
  matches: RegExp[];
  guide: PublicAlternative;
}

interface Workflow extends Reference {
  query: string;
  description: RegExp[];
  lead: string;
}

// These guides were checked against their maintainers' documentation. They
// describe ways to perform a task, never evidence about a particular video.
const workflows: Workflow[] = [
  {
    matches: [
      /\b(?:claude(?:code|skills?)?|(?:ai |coding )?agents?)\b/i,
      /\b(?:skills?[ -]finder|find[ -]skills?|(?:find|search|discover)\w*\b.{0,60}\bskills?)\b/i,
      /\b(?:install\w*|download\w*|director(?:y|ies)|catalog(?:ue)?)\b/i,
    ],
    guide: {
      name: "Vercel Labs · Find Skills",
      url: "https://github.com/vercel-labs/skills/blob/main/skills/find-skills/SKILL.md",
      reason:
        "The guide explains how to search for agent skills by task. Try looking up “landing page copy” and read a result before installing anything.",
    },
    query: '"skills" "search" "install" "agent"',
    description: [
      /\b(?:agent|claude)\w*\b/i,
      /\b(?:find|search|discover)\w*\b[^.!?;]{0,48}\bskills\b/i,
      /\binstall(?:s|ing)?\b/i,
    ],
    lead: "finding and installing agent skills",
  },
  {
    matches: [
      /\b(?:video|audio|podcast|recording|footage)s?\b/i,
      /\b(?:cut(?:ting)?|remov(?:e|es|ing)|trim(?:s|ming)?|skip(?:s|ping)?)\b.{0,36}\b(?:silences?|silent (?:parts?|sections?)|pauses?|dead (?:air|space))\b/i,
    ],
    guide: {
      name: "Auto-Editor",
      url: "https://github.com/WyattBlue/auto-editor",
      reason:
        "The README shows how to cut silent sections using audio levels. Try a short recording and check that quiet words survive the cut.",
    },
    query: "video silence",
    description: [
      /\bvideos?\b/i,
      /\bsilences?\b/i,
      /\b(?:cut|remov|trim|skip)\w*\b/i,
    ],
    lead: "cutting silent sections from video",
  },
  {
    matches: [
      /\b(?:speech[ -]to[ -]text|(?:audio|video|podcast|recording|speech|voice)\b.{0,45}\btranscri(?:ption|be)\w*|transcri(?:ption|be)\w*\b.{0,45}\b(?:audio|videos?|podcasts?|recordings?|speech|voice))\b/i,
    ],
    guide: {
      name: "OpenAI Whisper",
      url: "https://github.com/openai/whisper",
      reason:
        "The README shows how to transcribe an audio file. Compare the names and numbers in a short recording with the text it produces.",
    },
    query: "audio transcription",
    description: [
      /\b(?:audio|speech|voice)\b/i,
      /\btranscri(?:ption|be)\w*\b/i,
    ],
    lead: "transcribing speech",
  },
];

// A targeted reading list can answer a question without a remote search.
// Require context in addition to a product name. Never infer a DM destination.
const references: Reference[] = [
  {
    matches: [
      /\bphonebox\b/i,
      /\bandroid\b/i,
      /\b(?:panel|widgets?|computer)\b/i,
    ],
    guide: {
      name: "Ersin Koç · PhoneBox",
      url: "https://github.com/ersinkoc/phonebox",
      reason:
        "The project describes turning an Android phone into a desk panel. Check which computer platforms it supports before repurposing a phone.",
    },
  },
  {
    matches: [
      /\bauto[ -]ontology\b/i,
      /\bnvidia\b/i,
      /\b(?:agents?|semantic layer)\b/i,
    ],
    guide: {
      name: "NVIDIA · Auto Ontology",
      url: "https://github.com/NVIDIA/auto-ontology",
      reason:
        "The README explains how agents connect business terms to database fields. Try defining whether revenue includes refunds, then check the answer against a hand calculation.",
    },
  },
  {
    matches: [/\bobscura\b/i, /\bbrowser\b/i, /\b(?:ai|agents?|headless)\b/i],
    guide: {
      name: "Obscura browser",
      url: "https://github.com/h4ckf0r0day/obscura",
      reason:
        "The README describes a browser for automated tasks. Before trusting a speed claim, compare whether both browsers return the same text from a public page.",
    },
  },
  {
    matches: [
      /\bhermes[ -]agent\b/i,
      /\b(?:setup|skills?|nous research|autonomous)\b/i,
    ],
    guide: {
      name: "Nous Research · Hermes Agent",
      url: "https://github.com/NousResearch/hermes-agent",
      reason:
        "The project explains how Hermes turns repeated tasks into skills. Compare its documented setup with the steps in the post before giving it access to any accounts.",
    },
  },
  {
    matches: [
      /\bopenworker\b/i,
      /\b(?:ai coworker|andrew ng|agent harness)\b/i,
    ],
    guide: {
      name: "OpenWorker",
      url: "https://github.com/andrewyng/openworker",
      reason:
        "The README distinguishes the desktop app from the developer kit. For a first test, ask the app to turn fictional meeting notes into a brief and check for invented decisions.",
    },
  },
  {
    matches: [
      /\bsystem design\b/i,
      /\b(?:sharding|load balancing|scalability|consistent hashing)\b/i,
      /\b(?:learn|course|lessons?|study|interview)\b/i,
    ],
    guide: {
      name: "The System Design Primer",
      url: "https://github.com/donnemartin/system-design-primer",
      reason:
        "The primer explains design trade-offs. Sketch how a request reaches one of two servers, then use the load balancing section to check what happens when one fails.",
    },
  },
  {
    matches: [
      /\bclaude certified architect\b/i,
      /\b(?:study guide|practice questions|exam)\b/i,
    ],
    guide: {
      name: "Claude certification practice guide",
      url: "https://github.com/paullarionov/claude-certified-architect",
      reason:
        "This community study guide includes practice questions and explanations. Try five questions, then check any disputed answers against Anthropic’s own documentation.",
    },
  },
  {
    matches: [
      /\bui\b/i,
      /\b(?:component|pre[ -]?built|ui) librar(?:y|ies)\b/i,
      /\b(?:customiz\w*|reus\w*|components?)\b/i,
    ],
    guide: {
      name: "shadcn/ui",
      url: "https://github.com/shadcn-ui/ui",
      reason:
        "The project offers components you can customize. Try a dialog from the docs and check whether Escape closes it and focus returns to the button that opened it.",
    },
  },
  {
    matches: [
      /\blaunch(?:es|ing)?\b/i,
      /\b(?:announcement post|product hunt|product launch|launch checklist|waitlist)\b/i,
    ],
    guide: {
      name: "Corey Haines · Launch Strategy",
      url: "https://github.com/coreyhaines31/marketingskills/blob/main/skills/launch/SKILL.md",
      reason:
        "Read the launch checklist and pick one audience, one channel and one action. Count signups from that channel before expanding the campaign.",
    },
  },
];

function matchWorkflow(
  source: ExtractResult,
): Reference | Workflow | undefined {
  if (
    source.status === "failed" ||
    !["instagram", "tiktok", "youtube"].includes(source.platform)
  )
    return;
  if (
    source.enriched_links?.confirmed.github ||
    source.source_links?.some((link) => githubRepo(link))
  )
    return;
  // Use the filtered text if supplied. OCR, comments, tags and visual guesses
  // alone should never trigger a lookup. Keep clues close in a single field.
  const texts = [
    source.caption_for_llm ?? source.caption,
    source.transcript_for_llm ?? source.transcript,
    source.title_for_llm ?? source.title,
  ];
  return matchingEntries(texts, [...references, ...workflows], 1)[0];
}

function matchingEntries<T extends { matches: RegExp[] }>(
  texts: Array<string | null | undefined>, entries: T[], limit: number,
): T[] {
  const matched = new Set<T>();
  for (const field of texts) {
    if (!field) continue;
    const text = field
      .slice(0, 12000)
      .replace(/https?:\/\/\S+/gi, " ")
      .replace(/\s+/g, " ");
    if (INJECTION_PATTERNS.some((re) => re.test(text))) continue;
    for (let i = 0; i < text.length; i += 240) {
      const snippet = text.slice(i, i + 480);
      for (const entry of entries) {
        if (entry.matches.every((re) => re.test(snippet))) matched.add(entry);
        if (matched.size >= limit) return [...matched];
      }
    }
  }
  return [...matched];
}

// Works on existing public evidence without another model call, remote query,
// archive write, owner context, score change or arbitrary link from the post.
export function usefulReading(markdown: string, platform: string, hasArtifact: boolean): string {
  if (!["instagram", "youtube", "tiktok"].includes(platform)) return markdown;
  const parts = markdown.split(/^## What the post showed[ \t]*$/m);
  if (parts.length !== 2) return markdown;
  const shown = parts[1].split(/^## /m, 1)[0];
  const original = shown.split(/^(?:On-screen text \/ OCR|Extraction path|Source links found|Learning chapters|Video visual reading|Shortlink expansions|Linked artifacts|Top comments|Extraction warnings):/mi, 1)[0];
  const [caption, transcript, extra] = original.split(/^Key claims from transcript:/mi);
  if (extra !== undefined || !caption.trim().startsWith("> Caption:") || /^(?:#{1,6}\s|```|~~~)/m.test(original)) return markdown;
  const texts = [caption, transcript];
  if (/^## What the documentation says/m.test(markdown)) return markdown;
  const primary = matchingEntries(texts, readingGuides, 2);
  const appendix: string[] = [];
  if (primary.length) {
    appendix.push("## What the documentation says", ...primary.map(({ name, url, takeaway }) => "[" + name + "](" + url + ") — " + takeaway));
  } else if (!hasArtifact && !/^## Public alternatives/m.test(markdown)) {
    const fallback = matchingEntries(texts, [...references, ...workflows], 1)[0]?.guide;
    if (fallback && !markdown.includes(fallback.url)) {
      appendix.push("## Public alternatives", "This is an independent suggestion. The original post does not establish that the creator used it.",
        "- [" + fallback.name + "](" + fallback.url + ") — " + fallback.reason);
    }
  }
  if (!appendix.length) return markdown;
  const at = markdown.search(/^## (?:What it actually is|Links|Research evidence|Kickstarter guide)\s*$/m);
  if (at < parts[0].length + shown.length) return markdown;
  return markdown.slice(0, at) + appendix.join("\n\n") + "\n\n" + markdown.slice(at);
}


const MAX_BYTES = 128 * 1024;

async function readResults(response: Response): Promise<unknown[]> {
  if (
    !response.ok ||
    Number(response.headers.get("content-length")) > MAX_BYTES
  )
    return [];
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = response.body?.getReader();
  if (!reader) return [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_BYTES) return [];
      chunks.push(part.value);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return Array.isArray(data?.items) ? data.items.slice(0, 5) : [];
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function matchingLead(
  item: unknown,
  workflow: Workflow,
): PublicAlternative | undefined {
  if (!item || typeof item !== "object") return;
  const row = item as Record<string, unknown>;
  if (
    row.private !== false ||
    row.archived !== false ||
    row.fork !== false ||
    row.disabled !== false
  )
    return;
  if (
    typeof row.full_name !== "string" ||
    githubRepo(row.full_name) !== row.full_name
  )
    return;
  const url = "https://github.com/" + row.full_name;
  if (
    row.html_url !== url ||
    row.full_name.toLowerCase() ===
      githubRepo(workflow.guide.url)?.toLowerCase()
  )
    return;
  const description = row.description;
  if (
    typeof description !== "string" ||
    description.length > 500 ||
    INJECTION_PATTERNS.some((re) => re.test(description))
  )
    return;
  if (!workflow.description.every((re) => re.test(description))) return;
  // Never reproduce arbitrary descriptions or present a search hit as tested.
  return {
    name: row.full_name,
    url,
    reason:
      "Its GitHub description mentions " +
      workflow.lead +
      ". Check the README before trying it. Radar has not tested this project.",
  };
}

/** At most one anonymous public search. Only static task terms leave the server. */
export async function discoverPublicAlternatives(
  extract: ExtractResult,
  fetcher: typeof fetch = fetch,
): Promise<PublicAlternative[]> {
  const workflow = matchWorkflow(extract);
  if (!workflow) return [];
  const alternatives = [{ ...workflow.guide }];
  if (!("query" in workflow)) return alternatives;
  const params = new URLSearchParams({
    q: workflow.query + " in:description is:public archived:false fork:false",
    sort: "stars",
    order: "desc",
    per_page: "5",
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetcher(
      "https://api.github.com/search/repositories?" + params,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "tech-radar-api/1.0",
        },
        signal: controller.signal,
        redirect: "error",
      },
    );
    for (const item of await readResults(response)) {
      const lead = matchingLead(item, workflow);
      if (lead) {
        alternatives.push(lead);
        break;
      }
    }
  } catch {
    // Rate limits, network failures and bad responses must not break a finding.
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return alternatives;
}
