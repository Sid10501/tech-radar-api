import { redactUrlSecrets } from "./urlPrivacy.js";
import { photoCapture, measuredCoverage, needsCaptureReview } from "./lib/captureCoverage.js";
import { findingFilename } from "./lib/slug.js";
import { buildWorkflowAuditBlock, linkedArtifactsForExtract } from "./lib/linkedArtifacts.js";
import type { ExtractResult } from "./extract.js";
import type { PublicAlternative } from "./publicDiscovery.js";
import type { ResearchOutput } from "./agents/research.js";
import type { ImplementationOutput } from "./agents/implementation.js";
import { videoReadingText } from './videoReading.js';

const OWNER_NAME = process.env["OWNER_NAME"] ?? "the developer";

export interface ComposedFinding {
  filename: string;
  body: string;
}

export function composeFinding(input: {
  extract: ExtractResult;
  research: ResearchOutput;
  publicAlternatives?: PublicAlternative[];
  implementation: ImplementationOutput;
}): ComposedFinding {
  const { extract, research, implementation } = input;

  const date = extract.upload_date ?? new Date().toISOString().slice(0, 10);
  const title = redactUrlSecrets(extract.title ?? '').split(/[\r\n]/, 1)[0].trim().slice(0, 180)
    || redactUrlSecrets(research.what).replace(/\s+/g, ' ').trim().slice(0, 60);
  const filename = findingFilename(title, date);

  const tags = [
    extract.platform,
    ...(extract.hashtags ?? []).slice(0, 3),
  ].filter(Boolean).join(", ");

  const starsFormatted = research.viability_signals.github_stars?.toLocaleString("en-US") ?? "unknown";

  const links: string[] = [];
  if (research.links.github) links.push(`- Repo: ${research.links.github}`);
  if (research.links.docs) links.push(`- Docs: ${research.links.docs}`);
  if (research.links.npm) links.push(`- npm: ${research.links.npm}`);
  if (links.length === 0) links.push("- (no links found)");

  const overview = [...new Set([research.what.trim(), research.why.trim()])].filter(Boolean).join(" ");
  // Discovery is editorial context. It never identifies the original tool or
  // author, adds a source link, or supplies a command to the weekly bot.
  const related = (input.publicAlternatives ?? []).slice(0, 2);
  const independent = related.length ? [
    "## Public alternatives", "",
    "Radar found these independently. The original post does not establish that the creator used them.", "",
    ...related.map(item => "- [" + item.name + "](" + item.url + ") — " + item.reason), "",
  ].join("\n") + "\n" : "";
  const alternatives = related.length ? [] : research.comparisons.filter((item) => item.trim());
  const comparisons = alternatives.length
    ? ["- How it compares to alternatives:", ...alternatives.map((item) => `  - ${item}`)].join("\n") + "\n"
    : "";

  const capture = photoCapture(extract);
  const coverage = capture?.kind === "enumerated"
    ? `OCR returned text for ${capture.slides.filter(slide => slide.text).length} of ${capture.slides.length} listed media items.`
    : capture ? "Slide coverage unknown. The extractor could not enumerate the post’s media." : "";
  const captureSection = coverage ? `\n## Source coverage\n\n${coverage}${capture?.requested_index ? ` The submitted link pointed to slide ${capture.requested_index}.` : ""}\n${(capture?.slides ?? []).map(slide => {
    const label = `Slide ${slide.index}`;
    let reference = label;
    if (extract.platform === "instagram") {
      const url = new URL(extract.url);
      url.search = new URLSearchParams({ img_index: String(slide.index) }).toString();
      reference = `[${label}](${url.href})`;
    }
    return `- ${reference} · ${slide.status}: ${slide.text?.slice(0, 1800).replace(/\s+/g, " ") ?? "No text captured"}`;
  }).join("\n")}\n` : "";
  const idea = implementation.standalone_idea;
  const singleLine = (value: string) => value.replace(/\s+/g, " ").trim();
  const ideaBlock = idea ? [
    "### Standalone build idea (brainstorm)", "", "Build: " + singleLine(idea.title),
    "Problem: " + singleLine(idea.problem), "Prototype: " + singleLine(idea.prototype),
    "Question: " + singleLine(idea.question), "Success criteria: " + singleLine(idea.successCriteria),
  ].join("\n\n") : "";
  const verdict = needsCaptureReview(measuredCoverage(capture)) ? "#review" : implementation.target_project === "none" ? "#skip" : "#try-soon";
  const visualTextBlock = extract.visual_text?.trim()
    ? `\nOn-screen text / OCR:\n${extract.visual_text.slice(0, 400)}\n`
    : "";
  const reading = extract.video_reading;
  const visualReadingBlock = reading ? [
    '\nVideo visual reading:',
    `- ${reading.status}; ${reading.frames_sent} of ${reading.frames_available} sampled frames sent; model: ${reading.model}.`,
    '- Model observations of sparse frames, not verified product capabilities or complete video coverage.',
    ...(reading.usage ? [`- Tokens: ${reading.usage.input_tokens} input, ${reading.usage.output_tokens} output; elapsed: ${reading.elapsed_ms} ms.`] : []),
    ...videoReadingText(extract).split('\n').filter(Boolean).map(line => `> ${singleLine(line)}`),
    '',
  ].join('\n') : '';
  const chaptersBlock = (extract.chapters ?? []).length > 0
    ? `\nLearning chapters:\n${extract.chapters!.slice(0, 20).map((chapter) => {
        const title = chapter.title.trim() || "Untitled";
        return `- ${formatTimestamp(chapter.start_time)} ${title}`;
      }).join("\n")}\n`
    : "";
  const extractionMethodsBlock = (extract.extraction_methods ?? []).length > 0
    ? `\nExtraction path:\n${extract.extraction_methods!.map((method) => `- ${method}`).join("\n")}\n`
    : "";
  const sourceLinksBlock = (extract.source_links ?? []).length > 0
    ? `\nSource links found:\n${extract.source_links!.map((link) => `- ${link}`).join("\n")}\n`
    : "";
  const shortlinkExpansionsBlock = (extract.shortlink_expansions ?? []).length > 0
    ? `\nShortlink expansions:\n${extract.shortlink_expansions!.map((entry) => {
        const host = entry.finalHost ?? "unknown host";
        const destination = entry.expandedUrl ? ` → ${entry.expandedUrl}` : "";
        const hops = `${entry.redirectCount} ${entry.redirectCount === 1 ? "redirect" : "redirects"}`;
        return `- ${entry.status} · ${host} · ${entry.reason} · ${hops}: ${entry.sourceUrl}${destination}`;
      }).join("\n")}\n`
    : "";
  const linkedArtifacts = linkedArtifactsForExtract(extract);
  const linkedArtifactsBlock = linkedArtifacts.length > 0
    ? `\nLinked artifacts:\n${linkedArtifacts.map((artifact) => `- ${artifact.type} · ${artifact.role}: ${artifact.url}`).join("\n")}\n`
    : "";
  const topCommentsBlock = (extract.top_comments ?? []).length > 0
    ? `\nTop comments:\n${extract.top_comments!.slice(0, 5).map((comment) => {
        const author = comment.author?.trim() || "unknown";
        const likes = typeof comment.like_count === "number" ? ` · ${comment.like_count} likes` : "";
        return `- ${author}${likes}: ${comment.text.slice(0, 220)}`;
      }).join("\n")}\n`
    : "";
  const extractionWarnings = (extract.extraction_warnings ?? []).filter((warning) => warning.trim());
  const extractionWarningsBlock = extractionWarnings.length
    ? `\nExtraction warnings:\n${extractionWarnings.map((warning) => `- ${warning}`).join("\n")}\n`
    : "";
  const workflowAudit = buildWorkflowAuditBlock(linkedArtifacts);
  const workflowAuditSection = workflowAudit
    ? `\n## Workflow Audit\n\n${workflowAudit}\n`
    : "";

  const displayLine =
    research.display_name && research.display_summary
      ? `\n**Display:** ${research.display_name.trim()} — ${research.display_summary.trim()}`
      : "";

  const extendedEvidence = [
    ["Transcript", extract.transcript_source, extract.transcript],
    ["On-screen text", extract.visual_text_source, extract.visual_text],
  ].flatMap(([label, method, raw]) => {
    if (!raw || raw.length <= 400) return [];
    const limit = 16000;
    return [`${label} (${method || "method unrecorded"}, ${Math.min(raw.length, limit)} of ${raw.length} characters saved)\n\n> ${singleLine(raw.slice(0, limit))}`];
  }).join("\n\n");

  const body = `# ${title}

**Source:** ${extract.platform} · [${extract.creator ?? "unknown"}](${extract.url})
**Saved:** ${date}
**Tags:** ${tags}${displayLine}

## TL;DR

${overview}

## What the post showed

> Caption: ${extract.caption ?? "(none)"}

Key claims from transcript:
${(extract.transcript ?? "").slice(0, 400) || "- (no transcript available)"}
${chaptersBlock}
${visualTextBlock}
${visualReadingBlock}
${extractionMethodsBlock}
${sourceLinksBlock}
${shortlinkExpansionsBlock}
${linkedArtifactsBlock}
${topCommentsBlock}
${extractionWarningsBlock}

${captureSection}
${workflowAuditSection}
## What it actually is

- What: ${research.what}
- Who built it / maintained by: ${research.who}
- Status: ${research.status}
- Why it matters: ${research.why}
${comparisons}- GitHub stars: ${starsFormatted} · License: ${research.viability_signals.license ?? "unknown"} · Archived: ${research.viability_signals.archived === null ? "unknown" : research.viability_signals.archived ? "yes" : "no"}

## Links

${links.join("\n")}

## Research evidence

${(research.grounding_warnings ?? []).map(warning => `- Review limitation: ${warning}`).join("\n")}

General descriptions are reported, not independently tested. source_verified means the exact quotation was found in retrieved source text; it does not establish that an upstream claim works locally.
- Identity: ${research.identity?.status ?? "unresolved"} · Basis: ${research.identity?.basis ?? "unresolved"}
${(research.identity?.finding_ids ?? []).map(id => `- Prior finding: ${id}`).join("\n")}
${(research.claims ?? []).map(claim => `- ${claim.status}: ${claim.statement} (evidence: ${claim.evidence_ids.join(", ") || "none"})`).join("\n")}
${(research.evidence ?? []).map(source => `- [${source.id}](${source.url}) · ${source.kind} · retrieved ${source.retrieved_at} · published ${source.published_at ?? "unknown"}\n  Source excerpt: ${source.excerpt.slice(0, 1200).replace(/\n/g, " ")}`).join("\n")}

## Kickstarter guide

**Suggested test.** This trial has not been run. Treat any code as pseudocode and check the project’s instructions first.

${research.kickstarter}

${independent}## Fit for ${OWNER_NAME}

- Target project: ${singleLine(implementation.target_project)}
- ${singleLine(implementation.fit_for_owner)}
- Verdict: \`${verdict}\`

## Implementation Idea

Pseudocode / untested proposal; no local execution was performed by the recommendation agent.

${implementation.implementation_idea_markdown.trim().replace(/^#{1,2}(?=\s)/gm, "###")}
${ideaBlock}
${extendedEvidence ? "\n## Extended capture\n\n" + extendedEvidence + "\n" : ""}
## Follow-ups

${implementation.follow_ups.map((f) => `- [ ] ${singleLine(f)}`).join("\n")}
`;

  return { filename, body: redactUrlSecrets(body) };
}

function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}
