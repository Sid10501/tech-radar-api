import { usefulReading } from "./publicDiscovery.js";
import { citeArchivedRoles } from "./archiveCitations.js";
import { redactUrlSecrets, redactPublicUrlSecrets } from "./urlPrivacy.js";
import { parseCaptureCoverage, needsCaptureReview, type CaptureCoverage } from "./lib/captureCoverage.js";
import fs from "node:fs";
import path from "node:path";
import { loadAppliedMap, type AppliedEntry, type AppliedMap } from "./applied.js";
import { decodeEntities, deriveDisplaySummary, deriveDisplayTitle, parseDisplayHeader } from "./displayText.js";

export interface FindingEvidence {
  caption: boolean;
  transcript: boolean;
  ocr: boolean;
  visualReading?: boolean;
  repo: boolean;
  docs: boolean;
}

export interface FindingQuality {
  score: number;
  level: "strong" | "review" | "weak";
  reasons: string[];
}

export type FindingTriageKind =
  | "repo_backed"
  | "concept_explainer"
  | "educational_post"
  | "no_public_artifact_expected"
  | "dm_gated"
  | "unresolved_shortlink"
  | "unknown_tool";

export type FindingTriageReason =
  | "incomplete_capture"
  | "concept_only"
  | "educational_post"
  | "no_artifact_expected"
  | "repo_found_source_weak"
  | "shortlink_unresolved"
  | "dm_gated_no_link";

export interface FindingTriage {
  kind: FindingTriageKind;
  retryable: boolean;
  reasons: FindingTriageReason[];
}

export interface FindingRetryHistory {
  previousCoverage?: CaptureCoverage;
  updated: string | null;
  previousFilename: string | null;
  generatedFilename: string | null;
}

export interface FindingDiagnostics {
  extractionWarnings: string[];
  duplicateGroup?: FindingDuplicateGroup;
  publicArtifactKey?: string;
}

export interface FindingDuplicateGroup {
  id: string;
  count: number;
  canonicalFindingId: string;
  reason: "same source URL" | "same public artifact" | "same title and creator";
}

export interface FindingWorkflowChild {
  url: string;
  type: string;
  role: string;
  filename: string | null;
  title: string | null;
  status: "processed" | "pending";
}

export interface FindingWorkflowParent {
  filename: string;
  title: string;
  url: string;
  type: string;
  role: string;
}

export interface FindingWorkflow {
  kind: "workflow" | "artifact" | "standalone";
  artifactType: string | null;
  role: string | null;
  parent: FindingWorkflowParent | null;
  children: FindingWorkflowChild[];
}

export interface FindingSummary {
  captureCoverage?: CaptureCoverage;
  id: string;
  filename: string;
  path: string;
  title: string;
  saved: string | null;
  tags: string[];
  source: {
    platform: string;
    label: string | null;
    url: string | null;
    classification: "public_artifact" | "dm_gated" | "unknown";
  };
  targetProject: string;
  verdict: string;
  summary: string;
  displayTitle: string;
  displaySummary: string;
  evidence: FindingEvidence;
  quality: FindingQuality;
  triage: FindingTriage;
  retry: FindingRetryHistory | null;
  diagnostics: FindingDiagnostics;
  workflow: FindingWorkflow;
  recommendedAction: "Create task" | "Backlog" | "Skip" | "Retry" | "Review";
}

export type PublicFindingStatusState =
  | "published"
  | "needs_verification"
  | "hidden_unresolved"
  | "duplicate_of";

export type PublicFindingStatusReason =
  | "source_uncertainty"
  | "shortlink_unresolved"
  | "incomplete_capture"
  | "weak_signal"
  | "weak_retryable"
  | "unresolved_capture"
  | "duplicate"
  | null;

export interface PublicFindingStatus {
  state: PublicFindingStatusState;
  publishable: boolean;
  reason: PublicFindingStatusReason;
  canonicalFindingId?: string;
}

export type PublicFindingSummary = Omit<FindingSummary, "targetProject" | "verdict" | "recommendedAction"> & {
  publicStatus: PublicFindingStatus;
  isPrivate: false;
  applied: AppliedEntry | null;
};

export interface FindingDetail {
  finding: FindingSummary;
  markdown: string;
  sections: {
    tldr: string;
    shown: string;
    coverage?: string;
    workflow: string;
    research: string;
    links: string;
    kickstarter: string;
    publicAlternatives?: string;
    extendedCapture?: string;
    fit: string;
    implementation: string;
    childArtifacts: string;
    followups: string;
    retryHistory: string;
    extractionWarnings: string;
  };
}

export interface PublicFindingDetail {
  finding: PublicFindingSummary;
  markdown: string;
  sections: {
    tldr: string;
    shown: string;
    coverage?: string;
    workflow: string;
    research: string;
    links: string;
    kickstarter: string;
    publicAlternatives?: string;
    childArtifacts: string;
    retryHistory: string;
    extractionWarnings: string;
  };
}

const DEFAULT_AI_MEMORY_DIR = "/Users/work/Repositories/ai-memory";
const TEMPLATE_SECTION_HEADING =
  /^## (TL;DR|What the post showed|Source coverage|Workflow Audit|What it actually is|Links|Kickstarter guide|Fit for .+|Implementation Idea|Child Artifact Intake Status|Extended capture|Follow-ups|Retry history|Correction — \d{4}-\d{2}-\d{2})\s*$/m;
const PRIVATE_PROJECT_REFERENCE =
  /\b(Cross-Tax|StockBot|Finance Assistant|Kalkine Stocks Tracker|tech-radar-api|ai-video)\b/i;

function textBetween(body: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^## ${escaped}\\s*$`, "m").exec(body);
  if (!match) return "";
  const tail = body.slice(match.index + match[0].length);
  const nextHeading = TEMPLATE_SECTION_HEADING.exec(tail);
  const section = nextHeading ? tail.slice(0, nextHeading.index) : tail;
  // Only split this heading in a guide. It must never end a private section
  // such as a transcript containing a literal "## Public alternatives".
  return (heading === "Kickstarter guide" ? section.split(/^## Public alternatives\s*$/m, 1)[0] : section).trim();
}

function stripMarkdown(value: string): string {
  return decodeEntities(redactUrlSecrets(value))
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_>#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSavedDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (/^\d{8}$/.test(clean)) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  return clean || null;
}

function parseTags(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((tag) => decodeEntities(tag.trim().replace(/^#/, "")))
    .filter((tag) => tag && !/^x[0-9a-f]{2,}$/i.test(tag) && !/^\d+$/.test(tag));
}

function firstUrl(body: string, label: string): string | null {
  const match = body.match(new RegExp(`- ${label}:\\s*(https?://\\S+)`, "i"));
  return match?.[1]?.replace(/[),.]+$/, "") ?? null;
}

function isRealGithubRepoUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host !== "github.com") return false;
    const [owner, repo] = parsed.pathname.split("/").filter(Boolean);
    if (!owner || !repo) return false;
    const blocked = new Set([
      "about",
      "collections",
      "contact",
      "enterprise",
      "events",
      "explore",
      "features",
      "github-copilot",
      "login",
      "marketplace",
      "new",
      "notifications",
      "orgs",
      "pricing",
      "search",
      "settings",
      "signup",
      "sponsors",
      "topics",
      "trending",
    ]);
    return !blocked.has(owner.toLowerCase()) && !blocked.has(repo.toLowerCase());
  } catch {
    return false;
  }
}

function isRealGithubGistUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host !== "gist.github.com") return false;
    const [owner, gistId] = parsed.pathname.split("/").filter(Boolean);
    return Boolean(owner && gistId && /^[a-f0-9]+$/i.test(gistId));
  } catch {
    return false;
  }
}

function githubUrls(body: string): string[] {
  return [...body.matchAll(/https?:\/\/github\.com\/[^\s)\],]+/gi)].map((match) => match[0]);
}

function hasDmGatedSignal(body: string): boolean {
  const text = decodeEntities(body);
  return /\bcomment\b.{0,80}\b(?:i['’]?ll|i will)\s+send\s+it\s+over\b|\b(comment|reply|send|sent|dm|dms)\b.{0,80}\b(dm|dms|repo|link|access|agent|template)\b|\b(dm|dms)\b.{0,80}\b(comment|reply|send|sent|repo|link|access)/i.test(text);
}

function classifySourceEvidence(
  body: string,
  evidence: FindingEvidence,
  directPublicArtifact: boolean,
): FindingSummary["source"]["classification"] {
  if (directPublicArtifact) return "public_artifact";
  if (hasDmGatedSignal(body)) return "dm_gated";
  if (evidence.repo || evidence.docs) return "public_artifact";
  return "unknown";
}

function isDirectPublicArtifact(sourceUrl: string | null): boolean {
  return isRealGithubRepoUrl(sourceUrl) || isRealGithubGistUrl(sourceUrl);
}

// A linked repository does not change the input medium. A reel can still
// need a transcript, while a repository page or slide deck has no speech.
export function missingMedia(
  source: Pick<FindingSummary["source"], "platform" | "url">,
  evidence: FindingEvidence,
  coverage?: CaptureCoverage,
) {
  const slides = Boolean(coverage) || /\/photo\//i.test(source.url ?? "");
  const video = !slides && !isDirectPublicArtifact(source.url) &&
    ["instagram", "tiktok", "youtube"].includes(source.platform);
  return {
    transcript: video && !evidence.transcript,
    visual: (video || slides) && !evidence.ocr && !evidence.visualReading,
  };
}

function qualityFromSignals(evidence: FindingEvidence, signals: string[]): FindingQuality {
  const reasons = [...signals];
  let score = 20;
  if (evidence.caption) score += 15;
  if (evidence.transcript) score += 20;
  if (evidence.ocr || evidence.visualReading) score += 15;
  if (evidence.repo) score += 15;
  if (evidence.docs) score += 5;
  if (evidence.repo && evidence.docs) score += 5;
  if (reasons.includes("source-backed")) score += 35;
  if (reasons.includes("project fit")) score += 10;
  if (reasons.includes("skip verdict")) score -= 25;
  if (reasons.includes("dm gated")) score -= 20;
  if (reasons.includes("source uncertainty")) score -= 18;
  if (reasons.includes("low repo signal")) score -= 10;

  // More capture channels cannot resolve an unknown identity or independently
  // verify an uncited claim. Keep the original score thresholds for all sources.
  const limited = reasons.some(reason => ["source uncertainty", "incomplete capture", "unresolved shortlink",
    "claims without citations", "dm gated"].includes(reason));
  score = Math.max(0, Math.min(limited ? 79 : 100, score));
  const level = score >= 80 ? "strong" : score >= 60 ? "review" : "weak";
  if (level === "weak" && evidence.repo && !reasons.includes("source-backed") &&
      (reasons.includes("needs transcript") || reasons.includes("needs OCR"))) {
    reasons.push("repo found, source weak");
  }
  return { score, level, reasons };
}

function scoreFinding(
  body: string,
  evidence: FindingEvidence,
  targetProject: string,
  verdict: string,
  source: FindingSummary["source"],
  coverage?: CaptureCoverage,
): FindingQuality {
  const reasons: string[] = [];
  const direct = isDirectPublicArtifact(source.url);
  if (evidence.caption) reasons.push("caption");
  if (evidence.transcript) reasons.push("transcript");
  if (evidence.ocr) reasons.push("OCR");
  if (evidence.visualReading) reasons.push("visual reading");
  if (evidence.repo) reasons.push("repo");
  if (evidence.docs) reasons.push("docs");
  if (evidence.repo && evidence.docs) reasons.push("repo and docs linked");
  if (targetProject && targetProject !== "none" && targetProject !== "unknown") reasons.push("project fit");
  if (verdict.includes("#skip") && !direct) reasons.push("skip verdict");
  if (direct) reasons.push("source-backed");
  if (source.classification === "dm_gated") reasons.push("dm gated");
  if (needsCaptureReview(coverage)) reasons.push("incomplete capture");
  if (hasUnresolvedShortlink(body, source.url)) reasons.push("unresolved shortlink");
  if (/^- Identity: unresolved\b/im.test(body) ||
      (!direct && /no links found|no confirmed github url|\bunverified\b/i.test(body))) {
    reasons.push("source uncertainty");
  }
  if (/^- reported: .+\(evidence: none\)\s*$/im.test(body)) reasons.push("claims without citations");
  if (/\b0 github stars\b|github stars:\s*0\b/i.test(body)) reasons.push("low repo signal");
  const gaps = missingMedia(source, evidence, coverage);
  if (gaps.transcript) reasons.push("needs transcript");
  if (gaps.visual) reasons.push("needs OCR");
  return qualityFromSignals(evidence, reasons);
}

function recommendedAction(
  quality: FindingQuality,
  targetProject: string,
  verdict: string,
  evidence: FindingEvidence,
  classification: FindingSummary["source"]["classification"],
  directPublicArtifact: boolean,
  triage: FindingTriage,
): FindingSummary["recommendedAction"] {
  if (triage.reasons.includes("incomplete_capture")) return "Retry";
  if (verdict.includes('#skip')) return 'Skip';
  if (verdict.includes('#bookmark')) return 'Backlog';
  if (classification === "dm_gated") return "Skip";
  if ((verdict.includes("#skip") || targetProject === "none") && !(directPublicArtifact && (evidence.repo || evidence.docs))) {
    return "Skip";
  }
  if (triage.retryable) return "Retry";
  if (quality.level === "weak") return "Review";
  if (verdict.includes("#skip") || targetProject === "none") return "Review";
  if (quality.level === "strong" && targetProject && targetProject !== "unknown") return "Create task";
  if (quality.level === "review") return "Review";
  return "Backlog";
}

function triageFinding(
  body: string,
  evidence: FindingEvidence,
  classification: FindingSummary["source"]["classification"],
  directPublicArtifact: boolean,
  quality: FindingQuality,
): FindingTriage {
  const publicArtifact = directPublicArtifact || evidence.repo || evidence.docs || classification === "public_artifact";
  if (classification === "dm_gated") {
    return { kind: "dm_gated", retryable: false, reasons: publicArtifact ? [] : ["dm_gated_no_link"] };
  }

  const unresolvedShortlink = quality.reasons.includes("unresolved shortlink");

  if (publicArtifact) {
    const reasons: FindingTriageReason[] = [];
    if (quality.reasons.includes("repo found, source weak")) reasons.push("repo_found_source_weak");
    if (unresolvedShortlink) reasons.push("shortlink_unresolved");
    const retryable = unresolvedShortlink || quality.reasons.includes("source uncertainty") ||
      (quality.level === "weak" &&
        (quality.reasons.includes("needs transcript") || quality.reasons.includes("needs OCR")));
    return { kind: "repo_backed", retryable, reasons };
  }

  if (unresolvedShortlink) {
    return { kind: "unresolved_shortlink", retryable: true, reasons: ["shortlink_unresolved"] };
  }

  if (hasUnsupportedLandingPage(body)) {
    return { kind: "no_public_artifact_expected", retryable: false, reasons: ["no_artifact_expected"] };
  }

  const clean = stripMarkdown(body).toLowerCase();
  if (isConceptExplainer(clean)) {
    return { kind: "concept_explainer", retryable: false, reasons: ["concept_only", "no_artifact_expected"] };
  }
  if (isEducationalPost(clean)) {
    return { kind: "educational_post", retryable: false, reasons: ["educational_post", "no_artifact_expected"] };
  }
  if (isNoArtifactExpected(clean)) {
    return { kind: "no_public_artifact_expected", retryable: false, reasons: ["no_artifact_expected"] };
  }

  return { kind: "unknown_tool", retryable: quality.level === "weak", reasons: [] };
}

function hasUnresolvedShortlink(body: string, sourceUrl: string | null): boolean {
  const resolved = resolvedShortlinkSources(body);
  return shortlinkUrls([body, sourceUrl ?? ""].join("\n")).some((url) => !resolved.has(url));
}

function resolvedShortlinkSources(body: string): Set<string> {
  const resolved = new Set<string>();
  for (const line of body.split("\n")) {
    const match = line.match(/^[-*]\s+resolved\s+·\s+[^·\n]+\s+·\s+expanded(?:\s+·\s+\d+\s+redirects?)?:\s+(https?:\/\/\S+)\s+→\s+https?:\/\/\S+/i);
    if (match) resolved.add(cleanTrailingUrl(match[1]));
  }
  return resolved;
}

function shortlinkUrls(value: string): string[] {
  return [...value.matchAll(/https?:\/\/(?:t\.co|bit\.ly|bitly\.com|tinyurl\.com|cutt\.ly|goo\.gl)\/[^\s)\],]+/gi)].map(
    (match) => cleanTrailingUrl(match[0]),
  );
}

function hasUnsupportedLandingPage(value: string): boolean {
  return /https?:\/\/(?:linktr\.ee|lnk\.bio|bio\.link)\/[^\s)\],]+/i.test(value);
}

function isConceptExplainer(cleanText: string): boolean {
  return /\b(?:explainer|explained|concepts?|terminology|glossary|terms?|what\s+(?:is|are)|words everyone pretends|ai words)\b/.test(cleanText);
}

function isEducationalPost(cleanText: string): boolean {
  return /\b(?:course|curriculum|tutorial|lessons?|learning chapters|learn how|workshop|bootcamp|class)\b/.test(cleanText);
}

function isNoArtifactExpected(cleanText: string): boolean {
  if (/\b(?:repo|github|docs|documentation|library|framework|sdk|plugin|tool)\b/.test(cleanText)) return false;
  return /\b(?:my workflow|personal workflow|workflow advice|advice|principles|practices|tips|how i|before coding)\b/.test(cleanText);
}

function qualityWithTriageReasons(
  quality: FindingQuality,
  action: FindingSummary["recommendedAction"],
  retry: FindingRetryHistory | null,
): FindingQuality {
  const reasons = [...quality.reasons];
  const add = (reason: string) => {
    if (!reasons.includes(reason)) reasons.push(reason);
  };

  add(action === "Retry" ? "triage enrich" : `triage ${action.toLowerCase()}`);
  if (retry?.previousFilename || retry?.generatedFilename) add("duplicate/retry history");

  return { ...quality, reasons };
}

function markerText(source: string, marker: string, untilMarkers: string[] = []): string {
  const lower = source.toLowerCase();
  const markerIndex = lower.indexOf(marker.toLowerCase());
  if (markerIndex < 0) return "";
  const afterStart = markerIndex + marker.length;
  const after = source.slice(afterStart);
  const afterLower = lower.slice(afterStart);
  const nextIndexes = untilMarkers
    .map((until) => afterLower.indexOf(until.toLowerCase()))
    .filter((index) => index >= 0);
  const end = nextIndexes.length ? Math.min(...nextIndexes) : after.length;
  return after.slice(0, end).trim();
}

function parseBulletLines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim().replace(/^[-*]\s+/, ""))
    .filter(Boolean);
}

function parseLinkedArtifacts(markdown: string): FindingWorkflowChild[] {
  const shown = textBetween(markdown, "What the post showed");
  const linkedArtifacts = markerText(shown, "Linked artifacts:", ["Top comments:", "Extraction warnings:"]);
  return parseBulletLines(linkedArtifacts)
    .map((line): FindingWorkflowChild | null => {
      const match = line.match(/^([^·:]+?)\s*·\s*(.+?):\s*(https?:\/\/\S+)$/);
      if (!match) return null;
      return {
        type: decodeEntities(match[1].trim()),
        role: decodeEntities(match[2].trim()),
        url: cleanTrailingUrl(match[3]),
        filename: null,
        title: null,
        status: "pending",
      };
    })
    .filter((artifact): artifact is FindingWorkflowChild => {
      return artifact !== null && artifact.type !== "profile" && artifact.type !== "reference";
    });
}

function parseChildArtifactStatus(markdown: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of parseBulletLines(textBetween(markdown, "Child Artifact Intake Status"))) {
    const match = line.match(/^(.+?):\s*`([^`]+\.md)`/);
    if (!match) continue;
    out.set(match[1].trim().toLowerCase(), match[2].trim());
  }
  return out;
}

function workflowFromMarkdown(markdown: string): FindingWorkflow {
  const children = parseLinkedArtifacts(markdown);
  return {
    kind: children.length ? "workflow" : "standalone",
    artifactType: null,
    role: null,
    parent: null,
    children,
  };
}

function cleanTrailingUrl(rawUrl: string): string {
  return rawUrl.replace(/[),.;]+$/, "");
}

function parseRetryHistory(body: string): FindingRetryHistory | null {
  const retryHistory = textBetween(body, "Retry history");
  if (!retryHistory) return null;

  const previousCoverage = parseCaptureCoverage(retryHistory.match(/^- Previous slide capture: (.+)$/m)?.[1] ?? "");
  return {
    ...(previousCoverage ? { previousCoverage } : {}),
    updated: retryHistory.match(/^- Updated:\s*(.+)$/m)?.[1]?.trim() ?? null,
    previousFilename: retryHistory.match(/^- Previous filename:\s*`?([^`\n]+)`?/m)?.[1]?.trim() ?? null,
    generatedFilename: retryHistory.match(/^- Generated filename:\s*`?([^`\n]+)`?/m)?.[1]?.trim() ?? null,
  };
}

function hasCapturedText(value: string, unavailable: RegExp): boolean {
  const clean = stripMarkdown(value);
  return Boolean(clean && !unavailable.test(clean));
}

function withoutPrivateSections(markdown: string): string {
  markdown = removeTemplateSections(markdown, "Extended capture");
  // Public appendices can follow owner notes in old findings. Inside the owner
  // block a generated heading such as "Links" still belongs to the owner.
  const ownerStart = /^## Fit for .+$/m.exec(markdown) ?? /^## Implementation Idea\s*$/m.exec(markdown);
  if (ownerStart) {
    const tail = markdown.slice(ownerStart.index);
    const lastFollowups = [...tail.matchAll(/^## Follow-ups\s*$/gm)].at(-1);
    const boundary = lastFollowups?.index ?? 0;
    const appendix = /^## (?:Retry history|Child Artifact Intake Status|Correction — \d{4}-\d{2}-\d{2})\s*$/m.exec(tail.slice(boundary));
    markdown = markdown.slice(0, ownerStart.index) + (appendix ? tail.slice(boundary + appendix.index) : "");
  }
  const withoutSections = removeTemplateSections(
    removeTemplateSections(removeTemplateSections(markdown, "Fit for .+"), "Implementation Idea"),
    "Follow-ups",
  );
  return withoutPrivateProjectReferences(withoutEmbeddedPrivateDecisionBlocks(withoutSections)).trim();
}

function removeTemplateSections(markdown: string, headingPattern: string): string {
  const heading = new RegExp(`^## ${headingPattern}\\s*$`, "m");
  let next = markdown;
  while (true) {
    const match = heading.exec(next);
    if (!match) return next;
    const before = next.slice(0, match.index);
    const tail = next.slice(match.index + match[0].length);
    const nextHeading = TEMPLATE_SECTION_HEADING.exec(tail);
    next = before + (nextHeading ? tail.slice(nextHeading.index) : "");
  }
}

function withoutEmbeddedPrivateDecisionBlocks(markdown: string): string {
  return markdown
    .split("\n")
    .filter((line) => !isPrivateDecisionLine(line))
    .join("\n");
}

function isPrivateDecisionLine(line: string): boolean {
  return (
    /^\s*[-*]?\s*(Target project|targetProject|Verdict|verdict|Recommended action|recommendedAction|followups|implementation|fit):/i.test(line) ||
    /^\s*[-*]\s+.*\bSid\b/i.test(line)
  );
}

function withoutPrivateProjectReferences(markdown: string): string {
  return markdown
    .split(/\n{2,}/)
    .filter((block) => !PRIVATE_PROJECT_REFERENCE.test(block))
    .join("\n\n");
}

function publicQuality(finding: FindingSummary): FindingQuality {
  // A private score can have been clamped at either end. Recalculate before
  // applying limits so private fit/skip decisions cannot affect public scores.
  const signals = finding.quality.reasons.filter(reason =>
    reason !== "project fit" && reason !== "skip verdict" && reason !== "low repo signal" &&
    reason !== "repo found, source weak" &&
    !reason.startsWith("triage "));
  return qualityFromSignals(finding.evidence, signals);
}

export function toPublicFinding(finding: FindingSummary, appliedMap: AppliedMap = {}): PublicFindingSummary {
  const { targetProject: _targetProject, verdict: _verdict, recommendedAction: _recommendedAction, triage: _triage, ...rest } = finding;
  const quality = publicQuality(finding);
  const triage = publicTriage(finding, quality);
  if (needsCaptureReview(finding.captureCoverage)) {
    triage.retryable = true;
    triage.reasons.push("incomplete_capture");
  }
  return redactPublicUrlSecrets({
    ...rest,
    quality,
    triage,
    retry: publicRetryHistory(finding.retry),
    diagnostics: publicDiagnostics(finding.diagnostics),
    publicStatus: publicStatusFor(finding, quality, triage),
    isPrivate: false,
    applied: appliedMap[finding.filename] ?? null,
  });
}

function publicStatusFor(finding: FindingSummary, quality: FindingQuality, triage: FindingTriage): PublicFindingStatus {
  const duplicateGroup = finding.diagnostics.duplicateGroup;
  if (duplicateGroup && duplicateGroup.canonicalFindingId !== finding.id) {
    return {
      state: "duplicate_of",
      publishable: false,
      reason: "duplicate",
      canonicalFindingId: duplicateGroup.canonicalFindingId,
    };
  }

  if (isUnresolvedPublicCapture(finding, quality, triage)) {
    return {
      state: "hidden_unresolved",
      publishable: false,
      reason: "unresolved_capture",
    };
  }

  if (needsCaptureReview(finding.captureCoverage)) {
    return { state: "needs_verification", publishable: true, reason: "incomplete_capture" };
  }

  if (quality.level === "weak") {
    return {
      state: "needs_verification",
      publishable: true,
      reason: triage.retryable ? "weak_retryable" : "weak_signal",
    };
  }

  if (triage.retryable) {
    return {
      state: "needs_verification",
      publishable: true,
      reason: triage.reasons.includes("shortlink_unresolved") ? "shortlink_unresolved" : "source_uncertainty",
    };
  }

  return {
    state: "published",
    publishable: true,
    reason: null,
  };
}

function isUnresolvedPublicCapture(finding: FindingSummary, quality: FindingQuality, triage: FindingTriage): boolean {
  if (quality.level !== "weak" || !triage.retryable) return false;
  if (triage.kind === "unresolved_shortlink") return true;

  const text = stripMarkdown([
    finding.title,
    finding.summary,
    finding.displayTitle,
    finding.displaySummary,
  ].join("\n")).toLowerCase();
  return (
    /\bunresolved\b/.test(text) ||
    /\bcould not be identified\b/.test(text) ||
    /\bunable to identify\b/.test(text) ||
    /\bunderlying technology could not\b/.test(text) ||
    /\bspecific technology unavailable\b/.test(text) ||
    /\bno actionable information\b/.test(text)
  );
}

function publicTriage(finding: FindingSummary, quality: FindingQuality): FindingTriage {
  const publicText = [
    finding.title,
    finding.summary,
    finding.displayTitle,
    finding.displaySummary,
    finding.tags.join(" "),
  ].join("\n");
  return triageFinding(
    publicText,
    finding.evidence,
    finding.source.classification,
    isDirectPublicArtifact(finding.source.url),
    quality,
  );
}

function publicRetryHistory(retry: FindingRetryHistory | null): FindingRetryHistory | null {
  if (!retry) return null;
  return {
    updated: retry.updated,
    previousFilename: publicSafeValue(retry.previousFilename),
    generatedFilename: publicSafeValue(retry.generatedFilename),
  };
}

function publicDiagnostics(diagnostics: FindingDiagnostics): FindingDiagnostics {
  const duplicateGroup = diagnostics.duplicateGroup
    ? {
        id: diagnostics.duplicateGroup.id,
        count: diagnostics.duplicateGroup.count,
        canonicalFindingId: diagnostics.duplicateGroup.canonicalFindingId,
        reason: diagnostics.duplicateGroup.reason,
      }
    : undefined;
  return {
    extractionWarnings: diagnostics.extractionWarnings.filter((warning) => !PRIVATE_PROJECT_REFERENCE.test(warning)),
    ...(duplicateGroup ? { duplicateGroup } : {}),
  };
}

function publicSafeValue(value: string | null): string | null {
  if (!value) return null;
  return PRIVATE_PROJECT_REFERENCE.test(value) ? null : value;
}

export function findingCoverageSection(markdown: string): string {
  return textBetween(withoutPrivateSections(markdown), "Source coverage");
}

export function parseFindingMarkdown(filename: string, markdown: string): FindingSummary {
  markdown = removeTemplateSections(markdown, "Extended capture");
  const title = decodeEntities(markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || filename.replace(/\.md$/, ""));
  const sourceLine = markdown.match(/^\*\*Source:\*\*\s*(.+)$/m)?.[1]?.trim() ?? "";
  const sourceMatch = sourceLine.match(/^([^·\n]+?)(?:\s*·\s*(?:\[([^\]]+)\]\(([^)]+)\)|(.+)))?$/);
  const platform = sourceMatch?.[1]?.trim().toLowerCase() || "unknown";
  const sourceLabel = sourceMatch?.[2] || sourceMatch?.[4] ? decodeEntities((sourceMatch[2] ?? sourceMatch[4]).trim()) : null;
  const sourceUrl = sourceMatch?.[3]?.trim() ?? null;
  const saved = normalizeSavedDate(markdown.match(/^\*\*Saved:\*\*\s*(.+)$/m)?.[1]);
  const tags = parseTags(markdown.match(/^\*\*Tags:\*\*\s*(.+)$/m)?.[1]);
  const tldr = textBetween(markdown, "TL;DR");
  // Independent reading recommendations must not improve capture quality or
  // make two different posts duplicates just because they share a suggestion.
  const publicBody = citeArchivedRoles(removeTemplateSections(withoutPrivateSections(markdown), "Public alternatives"), platform);
  const shown = textBetween(publicBody, "What the post showed");
  const targetProject = decodeEntities(markdown.match(/^- Target project:\s*(.+)$/m)?.[1]?.trim() || "unknown");
  const verdict = markdown.match(/^- Verdict:\s*`?([^`\n]+)`?/m)?.[1]?.trim() || "unknown";
  const repoUrl = firstUrl(publicBody, "Repo");
  const docsUrl = firstUrl(publicBody, "Docs");
  const evidenceMarkers = [
    'Video visual reading:',
    "Learning chapters:",
    "On-screen text / OCR:",
    "Extraction path:",
    "Source links found:",
    "Shortlink expansions:",
    "Linked artifacts:",
    "Top comments:",
    "Extraction warnings:",
  ];
  const captionText = markerText(shown, "> Caption:", ["Key claims from transcript:", ...evidenceMarkers]);
  const transcriptText = markerText(shown, "Key claims from transcript:", evidenceMarkers);
  const ocrText = markerText(shown, "On-screen text / OCR:", [
    'Video visual reading:',
    "Extraction path:",
    "Source links found:",
    "Shortlink expansions:",
    "Linked artifacts:",
    "Top comments:",
    "Learning chapters:",
    "Extraction warnings:",
  ]);
  const extractionWarnings = parseBulletLines(markerText(textBetween(markdown, "What the post showed"), "Extraction warnings:"));
  const readingText = markerText(shown, 'Video visual reading:', evidenceMarkers.filter(marker => marker !== 'Video visual reading:'));
  const evidence: FindingEvidence = {
    caption: hasCapturedText(captionText, /^\(?(?:none|no caption available)\)?$/i),
    transcript: hasCapturedText(transcriptText, /^[-\s]*(\(no transcript available\)|no transcript available)$/i),
    ocr: hasCapturedText(ocrText, /^[-\s]*(\(no on[- ]screen text available\)|no on[- ]screen text available|not captured)$/i),
    ...(readingText ? { visualReading: /^> (?:\d+\.\d{3}s|Time unavailable): \S/m.test(readingText) } : {}),
    repo: isRealGithubRepoUrl(repoUrl) || isRealGithubRepoUrl(sourceUrl) || githubUrls(publicBody).some(isRealGithubRepoUrl),
    docs: Boolean(docsUrl),
  };
  const directPublicArtifact = isDirectPublicArtifact(sourceUrl);
  const classification = classifySourceEvidence(publicBody, evidence, directPublicArtifact);
  const summary = stripMarkdown(tldr).slice(0, 420) || "No summary available.";
  const displayHeader = parseDisplayHeader(redactUrlSecrets(markdown));
  const displayTitle = displayHeader?.title || deriveDisplayTitle(redactUrlSecrets(title)) || title;
  const displaySummary = displayHeader?.summary || deriveDisplaySummary(redactUrlSecrets(tldr)) || summary;
  const retry = parseRetryHistory(markdown);
  const captureCoverage = parseCaptureCoverage(textBetween(publicBody, "Source coverage"));
  const scoredQuality = scoreFinding(publicBody, evidence, targetProject, verdict,
    { platform, label: sourceLabel, url: sourceUrl, classification }, captureCoverage);
  const triage = triageFinding(publicBody, evidence, classification, directPublicArtifact, scoredQuality);
  if (needsCaptureReview(captureCoverage)) {
    triage.retryable = true;
    triage.reasons.push("incomplete_capture");
  }
  const action = recommendedAction(scoredQuality, targetProject, verdict, evidence, classification, directPublicArtifact, triage);
  const quality = qualityWithTriageReasons(scoredQuality, action, retry);
  const workflow = workflowFromMarkdown(markdown);

  return {
    ...(captureCoverage ? { captureCoverage } : {}),
    id: filename,
    filename,
    path: `tech-radar/findings/${filename}`,
    title,
    saved,
    tags,
    source: { platform, label: sourceLabel, url: sourceUrl, classification },
    targetProject,
    verdict,
    summary,
    displayTitle,
    displaySummary,
    evidence,
    quality,
    triage,
    retry,
    diagnostics: { extractionWarnings, publicArtifactKey: publicArtifactDuplicateKey(markdown, sourceUrl) ?? undefined },
    workflow,
    recommendedAction: action,
  };
}

export function getAiMemoryDir(): string {
  return process.env["AI_MEMORY_LOCAL_DIR"] || DEFAULT_AI_MEMORY_DIR;
}

export function getFindingsDir(aiMemoryDir = getAiMemoryDir()): string {
  return path.join(aiMemoryDir, "tech-radar", "findings");
}

export function listFindings(aiMemoryDir = getAiMemoryDir()): FindingSummary[] {
  const dir = getFindingsDir(aiMemoryDir);
  if (!fs.existsSync(dir)) return [];
  const findings = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".md") && file !== "_template.md")
    .map((file) => parseFindingMarkdown(file, fs.readFileSync(path.join(dir, file), "utf8")))
    .sort((a, b) => {
      const aDate = a.saved ?? "";
      const bDate = b.saved ?? "";
      if (aDate !== bDate) return bDate.localeCompare(aDate);
      return a.title.localeCompare(b.title);
    });
  return withDuplicateDiagnostics(withWorkflowRelationships(findings, aiMemoryDir));
}

function withWorkflowRelationships(findings: FindingSummary[], aiMemoryDir: string): FindingSummary[] {
  const byFilename = new Map(findings.map((finding) => [finding.filename, finding]));
  const bySourceUrl = new Map<string, FindingSummary>();
  for (const finding of findings) {
    const key = relationshipUrlKey(finding.source.url);
    if (key) bySourceUrl.set(key, finding);
  }

  const parentByChild = new Map<string, FindingWorkflowParent>();

  const withChildren = findings.map((finding) => {
    if (!finding.workflow.children.length) return finding;
    const childStatus = parseChildArtifactStatus(fs.readFileSync(path.join(getFindingsDir(aiMemoryDir), finding.filename), "utf8"));
    const children = finding.workflow.children.map((child) => {
      const matched = bySourceUrl.get(relationshipUrlKey(child.url) ?? "");
      const statusFilename = childStatus.get(child.role.toLowerCase()) ?? childStatus.get(child.type.toLowerCase()) ?? matched?.filename ?? null;
      const childFinding = statusFilename ? byFilename.get(statusFilename) : matched;
      const filename = childFinding?.filename ?? statusFilename ?? null;
      const enrichedChild: FindingWorkflowChild = {
        ...child,
        filename,
        title: childFinding?.title ?? null,
        status: filename ? "processed" : "pending",
      };
      if (filename) {
        parentByChild.set(filename, {
          filename: finding.filename,
          title: finding.title,
          url: child.url,
          type: child.type,
          role: child.role,
        });
      }
      return enrichedChild;
    });
    return {
      ...finding,
      workflow: {
        ...finding.workflow,
        kind: "workflow" as const,
        children,
      },
    };
  });

  return withChildren.map((finding) => {
    const parent = parentByChild.get(finding.filename);
    if (!parent) return finding;
    return {
      ...finding,
      workflow: {
        ...finding.workflow,
        kind: "artifact",
        artifactType: parent.type,
        role: parent.role,
        parent,
        children: finding.workflow.children,
      },
    };
  });
}

function relationshipUrlKey(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    parsed.search = "";
    parsed.hostname = parsed.hostname.replace(/^www\./, "").toLowerCase();
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return normalizeDuplicateText(rawUrl) || null;
  }
}

function withDuplicateDiagnostics(findings: FindingSummary[]): FindingSummary[] {
  const duplicateByFilename = new Map<string, FindingDuplicateGroup>();
  const sourceGroups = new Map<string, FindingSummary[]>();

  for (const finding of findings) {
    const sourceUrl = normalizeDuplicateUrl(finding.source.url);
    if (!sourceUrl) continue;
    const key = `url:${sourceUrl}`;
    sourceGroups.set(key, [...(sourceGroups.get(key) ?? []), finding]);
  }

  for (const [key, group] of sourceGroups.entries()) {
    if (group.length < 2) continue;
    const duplicateGroup = duplicateGroupFor(key, group, "same source URL");
    for (const finding of group) duplicateByFilename.set(finding.filename, duplicateGroup);
  }

  const artifactGroups = new Map<string, FindingSummary[]>();
  for (const finding of findings) {
    if (duplicateByFilename.has(finding.filename)) continue;
    const key = finding.diagnostics.publicArtifactKey;
    if (!key) continue;
    artifactGroups.set(key, [...(artifactGroups.get(key) ?? []), finding]);
  }

  for (const [key, group] of artifactGroups.entries()) {
    if (group.length < 2) continue;
    const duplicateGroup = duplicateGroupFor(key, group, "same public artifact");
    for (const finding of group) duplicateByFilename.set(finding.filename, duplicateGroup);
  }

  const fallbackGroups = new Map<string, FindingSummary[]>();
  for (const finding of findings) {
    if (duplicateByFilename.has(finding.filename)) continue;
    if (normalizeDuplicateUrl(finding.source.url)) continue;
    const key = fallbackDuplicateGroupKey(finding);
    if (!key) continue;
    fallbackGroups.set(key, [...(fallbackGroups.get(key) ?? []), finding]);
  }

  for (const [key, group] of fallbackGroups.entries()) {
    if (group.length < 2) continue;
    const duplicateGroup = duplicateGroupFor(key, group, "same title and creator");
    for (const finding of group) duplicateByFilename.set(finding.filename, duplicateGroup);
  }

  return findings.map((finding) => {
    const duplicateGroup = duplicateByFilename.get(finding.filename);
    if (!duplicateGroup) return finding;
    return {
      ...finding,
      quality: {
        ...finding.quality,
        reasons: finding.quality.reasons.includes("duplicate") ? finding.quality.reasons : [...finding.quality.reasons, "duplicate"],
      },
      diagnostics: {
        ...finding.diagnostics,
        duplicateGroup,
      },
    };
  });
}

function duplicateGroupFor(key: string, group: FindingSummary[], reason: FindingDuplicateGroup["reason"]): FindingDuplicateGroup {
  const canonicalFindingId = [...group].sort(compareDuplicateCanonical)[0].filename;
  return {
    id: stableDuplicateId(key),
    count: group.length,
    canonicalFindingId,
    reason,
  };
}

function compareDuplicateCanonical(a: FindingSummary, b: FindingSummary): number {
  const aScore = duplicateCanonicalScore(a);
  const bScore = duplicateCanonicalScore(b);
  if (aScore !== bScore) return bScore - aScore;
  const aQuality = publicQuality(a).score;
  const bQuality = publicQuality(b).score;
  if (aQuality !== bQuality) return bQuality - aQuality;
  const aSaved = a.saved ?? "";
  const bSaved = b.saved ?? "";
  if (aSaved !== bSaved) return bSaved.localeCompare(aSaved);
  return a.filename.localeCompare(b.filename);
}

function duplicateCanonicalScore(finding: FindingSummary): number {
  const quality = publicQuality(finding);
  const triage = publicTriage(finding, quality);
  if (needsCaptureReview(finding.captureCoverage)) {
    triage.retryable = true;
    triage.reasons.push("incomplete_capture");
  }
  if (isUnresolvedPublicCapture(finding, quality, triage)) return 0;
  if (quality.level === "strong") return 3;
  if (quality.level === "review") return 2;
  return 1;
}

function fallbackDuplicateGroupKey(finding: FindingSummary): string | null {
  const title = normalizeDuplicateText(finding.title);
  const creator = normalizeDuplicateText(finding.source.label ?? "");
  const platform = normalizeDuplicateText(finding.source.platform);
  if (!title || !creator || !platform || platform === "unknown") return null;
  return `title:${platform}:${creator}:${title}`;
}

function publicArtifactDuplicateKey(markdown: string, sourceUrl: string | null): string | null {
  const sourceKey = sourceUrl && normalizeGithubArtifactKey(sourceUrl);
  if (sourceKey) return sourceKey;

  const publicText = removeTemplateSections(withoutPrivateSections(markdown), "Public alternatives");
  const links = textBetween(publicText, "Links");
  const listed = [...githubUrls(links), ...githubUrls(textBetween(publicText, "Source coverage"))];
  const candidates = listed.length ? listed : githubUrls(publicText);
  const keys = new Set(candidates.map(normalizeGithubArtifactKey).filter((key): key is string => !!key));
  if (keys.size > 1) return null;
  return [...keys][0] ?? curatedPublicArtifactKey(publicText);
}

function normalizeGithubArtifactKey(rawUrl: string): string | null {
  if (!isRealGithubRepoUrl(rawUrl) && !isRealGithubGistUrl(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (host === "github.com" && segments[0] && segments[1]) {
      return `github:${segments[0].toLowerCase()}/${segments[1].replace(/\.git$/i, "").toLowerCase()}`;
    }
    if (host === "gist.github.com" && segments[0] && segments[1] && /^[a-f0-9]+$/i.test(segments[1])) {
      return `gist:${segments[0].toLowerCase()}/${segments[1].toLowerCase()}`;
    }
  } catch {
    return null;
  }
  return null;
}

function curatedPublicArtifactKey(markdown: string): string | null {
  const text = stripMarkdown(markdown);
  if (
    /\bkronos\b/i.test(text) &&
    (/\bK-line\s+Tokenization\b/i.test(text) ||
      /\b12\s+billion records\b/i.test(text) ||
      /\bcandlestick charts?\b/i.test(text) ||
      /\bquant\s+trading\b/i.test(text))
  ) {
    return "curated:kronos";
  }
  return null;
}

function normalizeDuplicateUrl(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    parsed.hostname = parsed.hostname.replace(/^(?:www|m|mobile)\./, "").toLowerCase();
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    stripTrackingParams(parsed.searchParams);
    const socialKey = canonicalSocialSourceKey(parsed);
    if (socialKey) return socialKey;
    parsed.searchParams.sort();
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return normalizeDuplicateText(rawUrl) || null;
  }
}

export function youtubeVideoSourceKey(url: URL): string | null {
  const host = url.hostname.replace(/^(?:www|m|mobile)\./, "").toLowerCase();
  const segments = url.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" && segments[0]) return `youtube:${segments[0]}`;
  if (host !== "youtube.com" && host !== "music.youtube.com") return null;
  if (/^(?:shorts|embed|live)$/i.test(segments[0] ?? "") && segments[1]) return `youtube:${segments[1]}`;
  const id = url.searchParams.get("v");
  return segments[0] === "watch" && id ? `youtube:${id}` : null;
}

function canonicalSocialSourceKey(url: URL): string | null {
  const host = url.hostname;
  const segments = url.pathname.split("/").filter(Boolean);

  if (host === "instagram.com" && /^(?:p|reel|reels|tv)$/i.test(segments[0] ?? "") && segments[1]) {
    return `instagram:${segments[1]}`;
  }

  const youtube = youtubeVideoSourceKey(url);
  if (youtube) return youtube;

  if (host === "tiktok.com") {
    const videoIndex = segments.findIndex((segment) => segment.toLowerCase() === "video");
    if (videoIndex >= 0 && segments[videoIndex + 1]) return `tiktok:${segments[videoIndex + 1]}`;
    const legacyVideo = segments[0]?.toLowerCase() === "v" ? segments[1]?.replace(/\.html$/i, "") : null;
    if (legacyVideo) return `tiktok:${legacyVideo}`;
  }

  if ((host === "x.com" || host === "twitter.com") && segments[1]?.toLowerCase() === "status" && segments[2]) {
    return `x:${segments[2]}`;
  }

  return null;
}

function stripTrackingParams(params: URLSearchParams): void {
  const trackingParams = new Set([
    "fbclid",
    "gclid",
    "igsh",
    "mc_cid",
    "mc_eid",
    "si",
  ]);
  for (const key of [...params.keys()]) {
    const normalized = key.toLowerCase();
    if (normalized.startsWith("utm_") || trackingParams.has(normalized)) {
      params.delete(key);
    }
  }
}

function normalizeDuplicateText(value: string): string {
  return decodeEntities(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function stableDuplicateId(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `dup-${(hash >>> 0).toString(36)}`;
}

export function listPublicFindings(aiMemoryDir = getAiMemoryDir()): PublicFindingSummary[] {
  const appliedMap = loadAppliedMap(aiMemoryDir);
  return listClusteredFindings(aiMemoryDir)
    .map((finding) => toPublicFinding(finding, appliedMap))
    .filter((finding) => finding.publicStatus.publishable);
}

export function listClusteredFindings(aiMemoryDir = getAiMemoryDir()): FindingSummary[] {
  return listFindings(aiMemoryDir).filter((finding) => {
    const duplicateGroup = finding.diagnostics.duplicateGroup;
    return !duplicateGroup || duplicateGroup.canonicalFindingId === finding.id;
  });
}

// Only the authenticated owner list and detail routes use these files.
// Keep them out of ordinary findings, public projections and retry jobs.
export function ownerRecoveries(aiMemoryDir = getAiMemoryDir(), id?: string): FindingDetail[] {
  const dir = path.join(aiMemoryDir, "tech-radar", "private-recoveries");
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = entry.name;
    if (!entry.isFile() || (id !== undefined && file !== id) ||
        !/^recovered-\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/.test(file)) return [];
    if (fs.existsSync(path.join(getFindingsDir(aiMemoryDir), file))) return [];
    const location = path.join(dir, file);
    if (fs.statSync(location).size > 256_000) return [];
    const markdown = fs.readFileSync(location, "utf8");
    const finding = parseFindingMarkdown(file, markdown);
    finding.path = "tech-radar/private-recoveries/" + file;
    finding.triage.retryable = false;
    finding.recommendedAction = "Review";
    return [findingDetail(finding, markdown)];
  });
}

export function getFindingDetail(filename: string, aiMemoryDir = getAiMemoryDir()): FindingDetail | null {
  const safeName = path.basename(filename);
  if (safeName !== filename || !safeName.endsWith(".md")) return null;
  const fullPath = path.join(getFindingsDir(aiMemoryDir), safeName);
  if (!fs.existsSync(fullPath)) return null;
  const markdown = fs.readFileSync(fullPath, "utf8");
  const finding = listFindings(aiMemoryDir).find((candidate) => candidate.filename === safeName) ?? parseFindingMarkdown(safeName, markdown);
  return findingDetail(finding, markdown);
}

function findingDetail(finding: FindingSummary, markdown: string): FindingDetail {
  return {
    finding,
    markdown,
    sections: {
      tldr: textBetween(markdown, "TL;DR"),
      shown: textBetween(markdown, "What the post showed"),
      coverage: textBetween(markdown, "Source coverage"),
      workflow: textBetween(markdown, "Workflow Audit"),
      research: textBetween(markdown, "What it actually is"),
      links: textBetween(markdown, "Links"),
      kickstarter: textBetween(markdown, "Kickstarter guide"),
      publicAlternatives: textBetween(markdown, "Public alternatives"),
      extendedCapture: textBetween(markdown, "Extended capture"),
      fit: textBetween(markdown, "Fit for Sid"),
      implementation: textBetween(markdown, "Implementation Idea"),
      childArtifacts: textBetween(markdown, "Child Artifact Intake Status"),
      followups: textBetween(markdown, "Follow-ups"),
      retryHistory: textBetween(markdown, "Retry history"),
      extractionWarnings: markerText(textBetween(markdown, "What the post showed"), "Extraction warnings:"),
    },
  };
}

// Only remove exact template repeats after the public and scoring passes.
// Keep the archive intact: "no links found" is still a source-quality signal.
function publicReadingCopy(markdown: string): string {
  const rows = markdown.split("\n");
  const unique = (heading: string) => rows.indexOf(heading) === rows.lastIndexOf(heading)
    ? rows.indexOf(heading) : -1;
  const intro = unique("## TL;DR");
  const shown = unique("## What the post showed");
  const research = unique("## What it actually is");
  const links = unique("## Links");
  if (intro < 0 || shown <= intro || research <= shown || links <= research) return markdown;

  const summary = rows.slice(intro + 1, shown).join("\n").trim();
  const fields = rows.slice(research + 1, links);
  // A custom heading or code block makes the template boundaries ambiguous.
  if (fields.some(row => /^(?:#|```|~~~)/.test(row.trimStart()))) return markdown;
  const what = fields.find(row => row.startsWith("- What: "));
  const why = fields.find(row => row.startsWith("- Why it matters: "));
  const omit = new Set<number>();
  if (what && why) {
    const description = what.slice("- What: ".length).trim();
    const reason = why.slice("- Why it matters: ".length).trim();
    if (summary === description + " " + reason || (description === reason && summary === description)) {
      omit.add(research + 1 + fields.indexOf(what));
      omit.add(research + 1 + fields.indexOf(why));
    }
  }
  const empty = fields.indexOf("- How it compares to alternatives:");
  if (empty >= 0 && fields[empty + 1] === "  - (none identified)" && fields[empty + 2]?.startsWith("- GitHub stars:")) {
    omit.add(research + 1 + empty);
    omit.add(research + 2 + empty);
  }
  if (rows.slice(links + 1, links + 4).join("\n") === "\n- (no links found)\n" &&
      ["## Research evidence", "## Kickstarter guide"].includes(rows[links + 4])) {
    for (let i = links; i < links + 4; i++) omit.add(i);
  }
  return rows.filter((_, index) => !omit.has(index)).join("\n");
}

export function getPublicFindingDetail(filename: string, aiMemoryDir = getAiMemoryDir()): PublicFindingDetail | null {
  const detail = getFindingDetail(filename, aiMemoryDir);
  if (!detail) return null;
  // getFindingDetail has already resolved duplicate and workflow relationships.
  const finding = toPublicFinding(detail.finding, loadAppliedMap(aiMemoryDir));
  if (!finding.publicStatus.publishable) return null;
  // Keep original section boundaries. An inserted reading guide is never
  // part of a caption, transcript, slide coverage report or artifact list.
  const sourceCopy = publicReadingCopy(citeArchivedRoles(
    redactUrlSecrets(withoutPrivateSections(detail.markdown)), finding.source.platform,
  ));
  const publicMarkdown = usefulReading(
    sourceCopy,
    finding.source.platform,
    finding.evidence.repo || finding.evidence.docs,
  );
  return {
    finding,
    markdown: publicMarkdown,
    sections: {
      tldr: textBetween(sourceCopy, "TL;DR"),
      shown: textBetween(sourceCopy, "What the post showed"),
      coverage: textBetween(sourceCopy, "Source coverage"),
      workflow: textBetween(sourceCopy, "Workflow Audit"),
      research: textBetween(sourceCopy, "What it actually is"),
      links: textBetween(sourceCopy, "Links"),
      kickstarter: textBetween(sourceCopy, "Kickstarter guide"),
      publicAlternatives: textBetween(publicMarkdown, "Public alternatives"),
      childArtifacts: textBetween(sourceCopy, "Child Artifact Intake Status"),
      retryHistory: textBetween(sourceCopy, "Retry history"),
      extractionWarnings: markerText(textBetween(sourceCopy, "What the post showed"), "Extraction warnings:"),
    },
  };
}
