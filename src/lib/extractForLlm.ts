import { photoCapture } from "./captureCoverage.js";
import type { ExtractResult } from "../extract.js";
import { buildWorkflowAuditBlock, linkedArtifactsForExtract } from "./linkedArtifacts.js";
import { wrapAsUntrusted } from "./untrustedContent.js";
import { visualEvidence } from "../videoEvidence.js";
import { videoReadingText } from '../videoReading.js';

/** Prefer pipeline `*_for_llm` fields; otherwise wrap raw extractor text. */
export function llmCaptionBlock(extract: ExtractResult): string {
  if (extract.caption_for_llm) return extract.caption_for_llm;
  if (extract.caption?.trim()) {
    return wrapAsUntrusted(extract.caption, { label: "post caption" });
  }
  return "";
}

export function llmTranscriptBlock(extract: ExtractResult): string {
  if (extract.transcript_for_llm) return extract.transcript_for_llm;
  const raw = extract.transcript?.trim() ?? "";
  if (!raw) return "";
  return wrapAsUntrusted(raw, { label: "post transcript" });
}

export function llmVisualTextBlock(extract: ExtractResult): string {
  if (extract.visual_text_for_llm) return extract.visual_text_for_llm;
  const raw = extract.visual_text?.trim() ?? "";
  if (!raw) return "";
  return wrapAsUntrusted(raw, { label: "post on-screen text / OCR" });
}

export function llmCommentsBlock(extract: ExtractResult): string {
  const comments = extract.top_comments ?? [];
  if (comments.length === 0) return "";
  const raw = comments
    .map((comment, index) => {
      const author = comment.author?.trim() || "unknown";
      const likes = typeof comment.like_count === "number" ? `, ${comment.like_count} likes` : "";
      return `${index + 1}. ${author}${likes}: ${comment.text}`;
    })
    .join("\n");
  return wrapAsUntrusted(raw, { label: "YouTube comments" });
}

export function llmChaptersBlock(extract: ExtractResult): string {
  const chapters = extract.chapters ?? [];
  if (chapters.length === 0) return "";
  const raw = chapters
    .slice(0, 30)
    .map((chapter, index) => {
      const start = formatTimestamp(chapter.start_time);
      const end = typeof chapter.end_time === "number" ? `-${formatTimestamp(chapter.end_time)}` : "";
      return `${index + 1}. ${start}${end}: ${chapter.title}`;
    })
    .join("\n");
  return wrapAsUntrusted(raw, { label: "YouTube chapters" });
}

export function llmLinkedArtifactsBlock(extract: ExtractResult): string {
  const artifacts = linkedArtifactsForExtract(extract);
  if (artifacts.length === 0) return "";
  return artifacts
    .map((artifact) => `- ${artifact.type} · ${artifact.role}: ${artifact.url}`)
    .join("\n");
}

export function llmTitleBlock(extract: ExtractResult): string {
  if (extract.title_for_llm) return extract.title_for_llm;
  if (extract.title?.trim()) {
    return wrapAsUntrusted(extract.title, { label: "post title" });
  }
  return "unknown";
}

export function llmEnrichedLinksBlock(extract: ExtractResult): string {
  if (!extract.enriched_links) return "";
  return wrapAsUntrusted(JSON.stringify(extract.enriched_links, null, 2), {
    label: "deterministic link enrichment evidence",
    maxChars: 4_000,
  });
}

export function buildResearchUserMessage(extract: ExtractResult): string {
  const capture = photoCapture(extract);
  const caption = llmCaptionBlock(extract);
  const transcript = llmTranscriptBlock(extract);
  const visualText = llmVisualTextBlock(extract);
  const frameObservations = visualEvidence({ ...extract, visual_text: null }).map((item) => {
    const timestamp = item.timestampMs == null ? "timestamp unavailable" : `${(item.timestampMs / 1000).toFixed(3)}s`;
    return `${timestamp}: ${item.text.slice(0, 160)}`;
  }).join("\n");
  const title = llmTitleBlock(extract);
  const enrichedLinks = llmEnrichedLinksBlock(extract);
  const comments = llmCommentsBlock(extract);
  const chapters = llmChaptersBlock(extract);
  const linkedArtifacts = llmLinkedArtifactsBlock(extract);
  const hashtags = (extract.hashtags ?? []).join(", ") || "(none)";
  const sourceLinks = (extract.source_links ?? []).filter(Boolean);

  const parts = [
    "Research the following technology extracted from a social media post.",
    "",
    `URL (reference only): ${extract.url}`,
    `Platform: ${extract.platform}`,
    ...(capture ? [
      wrapAsUntrusted(JSON.stringify(capture), { label: "ordered photo slide evidence", maxChars: 18000 }),
      "Identify each recovered item and cite its slide number. State which promised items cannot be identified. Preview OCR cannot establish carousel coverage.",
    ] : []),
    `Creator (metadata): ${extract.creator ?? "unknown"}`,
    `Hashtags (metadata): ${hashtags}`,
    "",
    "Post title:",
    title,
  ];

  if (sourceLinks.length > 0) {
    parts.push("", "Source links found:", sourceLinks.map((link) => `- ${link}`).join("\n"));
  }
  if (linkedArtifacts) {
    parts.push("", "Linked artifacts:", linkedArtifacts);
  }
  const workflowAudit = buildWorkflowAuditBlock(linkedArtifactsForExtract(extract));
  if (workflowAudit) {
    parts.push(
      "",
      "Workflow intake guidance:",
      "This source appears to describe an AI-agent workflow. Evaluate memory, skills, validation, and harness changes separately from individual tools.",
      workflowAudit,
    );
  }

  if (caption) {
    parts.push("", "Post caption:", caption);
  }
  if (transcript) {
    parts.push("", "Transcript excerpt:", transcript);
  }
  if (chapters) {
    parts.push("", "Learning chapters:", chapters);
  }
  if (visualText) {
    parts.push("", "On-screen text / OCR:", visualText);
  }
  const videoReading = videoReadingText(extract);
  if (videoReading) {
    parts.push('', 'Video visual reading (model observations of sampled frames; not independently verified capabilities):',
      wrapAsUntrusted(videoReading, { label: 'timestamped video visual observations', maxChars: 12_000 }));
  }
  if (extract.extraction_warnings?.length) {
    parts.push("", "Capture limitations:",
      wrapAsUntrusted(extract.extraction_warnings.join("\n"), { label: "extraction warnings", maxChars: 4_000 }));
  }
  if (frameObservations) {
    parts.push("", "Frame observations (OCR excerpts; source timestamps, not verified claims):",
      wrapAsUntrusted(frameObservations, { label: "timestamped video frame OCR", maxChars: 5_000 }));
  }
  if (enrichedLinks) {
    parts.push(
      "",
      "Enriched links:",
      enrichedLinks,
      "",
      "Use confirmed GitHub/docs/npm links when present. Treat candidate links as leads that must be verified before reporting them as confirmed.",
    );
  }
  if (comments) {
    parts.push("", "Top comments:", comments);
  }

  parts.push(
    "",
    "Produce the JSON report as instructed. Call github_lookup if the technology has a GitHub repo.",
  );

  return parts.join("\n");
}

function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
