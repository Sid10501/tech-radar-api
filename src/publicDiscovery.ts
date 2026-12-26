import type { ExtractResult } from "./extract.js";
import { INJECTION_PATTERNS } from "./lib/untrustedContent.js";
import { githubRepo } from "./researchGrounding.js";

export type PublicAlternative = { name: string; url: string; reason: string };

interface Workflow {
  matches: RegExp[];
  guide: PublicAlternative;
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

function matchWorkflow(source: ExtractResult): Workflow | undefined {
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
  for (const field of texts) {
    if (!field) continue;
    const text = field
      .slice(0, 12000)
      .replace(/https?:\/\/\S+/gi, " ")
      .replace(/\s+/g, " ");
    if (INJECTION_PATTERNS.some((re) => re.test(text))) continue;
    for (let i = 0; i < text.length; i += 240) {
      const snippet = text.slice(i, i + 480);
      const workflow = workflows.find((w) =>
        w.matches.every((re) => re.test(snippet)),
      );
      if (workflow) return workflow;
    }
  }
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
