import { describe, expect, it } from "vitest";
import type { FindingSummary, PublicFindingSummary } from "../src/findings.js";
import { auditFindings, auditPublicFindings, enrichmentProfile, enrichmentStatus, filterCounts, filterCountsFromPublic, recoveryQueue, publicEnrichmentProfile } from "../src/findingAudit.js";

function finding(overrides: Partial<FindingSummary> = {}): FindingSummary {
  return {
    id: "sample.md",
    filename: "sample.md",
    path: "tech-radar/findings/sample.md",
    title: "Sample",
    saved: "2026-06-28",
    tags: ["instagram"],
    source: { platform: "instagram", label: "Creator", url: "https://example.com/post", classification: "unknown" },
    targetProject: "tech-radar-api",
    verdict: "#try-soon",
    summary: "Summary",
    displayTitle: "Sample",
    displaySummary: "Summary",
    evidence: { caption: true, transcript: false, ocr: false, repo: false, docs: false },
    quality: { score: 42, level: "weak", reasons: ["caption", "source uncertainty"] },
    triage: { kind: "unknown_tool", retryable: true, reasons: [] },
    retry: null,
    diagnostics: { extractionWarnings: [] },
    workflow: { kind: "standalone", artifactType: null, role: null, parent: null, children: [] },
    recommendedAction: "Retry",
    ...overrides,
  };
}

function publicFinding(overrides: Partial<PublicFindingSummary> = {}): PublicFindingSummary {
  return {
    id: "public.md",
    filename: "public.md",
    path: "tech-radar/findings/public.md",
    title: "Public",
    saved: "2026-06-28",
    tags: ["github"],
    source: { platform: "github", label: "Repo", url: "https://github.com/example/tool", classification: "public_artifact" },
    summary: "Summary",
    displayTitle: "Public",
    displaySummary: "Summary",
    evidence: { caption: true, transcript: false, ocr: false, repo: true, docs: false },
    quality: { score: 60, level: "review", reasons: ["caption", "repo"] },
    triage: { kind: "repo_backed", retryable: true, reasons: [] },
    retry: null,
    diagnostics: { extractionWarnings: [] },
    workflow: { kind: "standalone", artifactType: null, role: null, parent: null, children: [] },
    publicStatus: { state: "published", publishable: true, reason: null },
    isPrivate: false,
    applied: null,
    ...overrides,
  };
}

describe("finding audit helpers", () => {
  it("orders the entire recovery queue by evidence gap, omitting dismissed, duplicate and non-retryable items", () => {
    const weak = finding();
    const partial = finding({
      id: "older",
      triage: { kind: "unknown_tool", retryable: true, reasons: ["incomplete_capture"] },
      captureCoverage: { withText: 3, listed: 5 },
      retry: { updated: "2026-07-02", previousFilename: "older", generatedFilename: "new", previousCoverage: { withText: 1, listed: 5 } },
    });
    const duplicate = finding({ id: "copy", diagnostics: { extractionWarnings: [],
      duplicateGroup: { id: "source", reason: "same source URL", canonicalFindingId: "older", count: 2 } } });
    const ready = finding({ triage: { kind: "unknown_tool", retryable: false, reasons: [] } });
    const rows = recoveryQueue([weak, duplicate, finding({ id: "dismissed" }), ...Array(16).fill(ready), partial],
      [{ findingId: "dismissed", decision: "Dismiss" }, { findingId: "older", decision: "Bookmark" }]);
    expect(rows.map(row => row.id)).toEqual(["older", weak.id]);
    expect(rows[0]).toMatchObject({ reason: "Incomplete slide capture", currentSlides: "3 of 5 listed media items returned OCR text.",
      previousSlides: "1 of 5 listed media items returned OCR text.", capturedSignals: ["caption"] });
    expect(rows[1]?.previousSlides).toBe("No slide counts recorded.");
  });

  it("computes latest batch health and evidence counts for FindingSummary rows", () => {
    const rows = [
      finding({
        id: "a.md",
        quality: { score: 85, level: "strong", reasons: [] },
        evidence: { caption: true, transcript: true, ocr: true, repo: true, docs: false },
        recommendedAction: "Create task",
      }),
      finding({
        id: "b.md",
        quality: { score: 63, level: "review", reasons: [] },
        evidence: { caption: true, transcript: false, ocr: false, repo: true, docs: true },
        recommendedAction: "Review",
      }),
      finding({
        id: "c.md",
        quality: { score: 20, level: "weak", reasons: [] },
        evidence: { caption: true, transcript: false, ocr: false, repo: false, docs: false },
      }),
    ];

    expect(auditFindings(rows, 3)).toEqual({
      total: 3,
      quality: { strong: 1, review: 1, weak: 1 },
      evidence: { caption: 3, transcript: 1, ocr: 1, visualReading: 0, repo: 2, docs: 1 },
      actions: { "Create task": 1, Backlog: 0, Skip: 0, Retry: 1, Review: 1 },
      needsEnrichment: 1,
      missingTranscript: 2,
      missingRepoOrDocs: 1,
      enrichmentReasons: {
        incomplete_capture: 0,
        weak_quality: 1,
        missing_repo_or_docs: 1,
        missing_transcript: 2,
        missing_ocr: 2,
        source_uncertainty: 0,
        low_repo_signal: 0,
        concept_only: 0,
        educational_post: 0,
        no_artifact_expected: 0,
        repo_found_source_weak: 0,
        shortlink_unresolved: 0,
        dm_gated_no_link: 0,
      },
    });
  });

  it("computes public audit without private action or project fields", () => {
    const rows = [
      publicFinding(),
      publicFinding({
        id: "weak.md",
        source: { platform: "instagram", label: "Creator", url: "https://example.com/post", classification: "unknown" },
        evidence: { caption: true, transcript: false, ocr: true, repo: false, docs: false },
        quality: { score: 40, level: "weak", reasons: ["caption", "OCR"] },
      }),
    ];

    const audit = auditPublicFindings(rows);

    expect(audit).toEqual({
      total: 2,
      quality: { strong: 0, review: 1, weak: 1 },
      evidence: { caption: 2, transcript: 0, ocr: 1, visualReading: 0, repo: 1, docs: 0 },
      needsEnrichment: 1,
      missingTranscript: 1,
      missingRepoOrDocs: 1,
      enrichmentReasons: {
        incomplete_capture: 0,
        weak_quality: 1,
        missing_repo_or_docs: 1,
        missing_transcript: 1,
        missing_ocr: 0,
        source_uncertainty: 0,
        low_repo_signal: 0,
        concept_only: 0,
        educational_post: 0,
        no_artifact_expected: 0,
        repo_found_source_weak: 0,
        shortlink_unresolved: 0,
        dm_gated_no_link: 0,
      },
    });
    expect(audit).not.toHaveProperty("actions");
    expect(filterCountsFromPublic(rows)).toEqual({
      all: 2,
      strong: 0,
      review: 1,
      weak: 1,
      repo: 1,
      ocr: 1,
      enrich: 1,
    });
    expect(filterCountsFromPublic(rows)).not.toHaveProperty("project");
    expect(filterCountsFromPublic(rows)).not.toHaveProperty("skip");
  });

  it("returns private enrichment states from evidence and project decision fields", () => {
    expect(enrichmentStatus(finding({ targetProject: "Cross-Tax" }))).toBe("needs-enrichment");
    expect(enrichmentStatus(finding({ targetProject: "none", verdict: "#try-soon" }))).toBe("skip");
    expect(enrichmentStatus(finding({ verdict: "#skip-after-review" }))).toBe("skip");
    expect(enrichmentStatus(finding({ recommendedAction: "Skip" }))).toBe("skip");
    expect(
      enrichmentStatus(
        finding({
          evidence: { caption: true, transcript: true, ocr: false, repo: true, docs: false },
          quality: { score: 82, level: "strong", reasons: ["caption", "transcript", "repo"] },
        }),
      ),
    ).toBe("ready");
  });

  it("does not keep source-backed public artifacts in the enrichment queue only for missing repo/docs", () => {
    const sourceBacked = finding({
      source: { platform: "github", label: "Gist", url: "https://gist.github.com/example/abcdef123456", classification: "public_artifact" },
      quality: { score: 70, level: "review", reasons: ["caption", "source-backed"] },
      recommendedAction: "Review",
    });

    expect(enrichmentProfile(sourceBacked).status).toBe("ready");
    expect(filterCounts([sourceBacked])).toMatchObject({ enrich: 0, repo: 1 });

    const publicSourceBacked = publicFinding({
      source: { platform: "github", label: "Gist", url: "https://gist.github.com/example/abcdef123456", classification: "public_artifact" },
      evidence: { caption: true, transcript: false, ocr: false, repo: false, docs: false },
      quality: { score: 70, level: "review", reasons: ["caption", "source-backed"] },
    });

    expect(auditPublicFindings([publicSourceBacked])).toMatchObject({
      needsEnrichment: 0,
      missingRepoOrDocs: 0,
    });
    expect(filterCountsFromPublic([publicSourceBacked])).toMatchObject({ enrich: 0, repo: 1 });
  });

  it("returns public-safe enrichment reasons separately from private skip reasons", () => {
    const profile = enrichmentProfile(
      finding({
        targetProject: "none",
        verdict: "#skip",
        recommendedAction: "Skip",
        quality: { score: 12, level: "weak", reasons: ["source uncertainty", "low repo signal"] },
      }),
    );

    expect(profile).toEqual({
      status: "skip",
      publicStatus: "needs-enrichment",
      reasons: ["weak_quality", "missing_repo_or_docs", "missing_transcript", "missing_ocr", "source_uncertainty", "low_repo_signal"],
      privateReasons: ["target_project_none", "skip_verdict", "recommended_skip"],
    });
  });

  it("does not queue weak concept or no-artifact findings for enrichment", () => {
    const concept = finding({
      title: "8 AI words everyone pretends to understand",
      quality: { score: 45, level: "weak", reasons: ["caption"] },
      recommendedAction: "Review",
      triage: {
        kind: "concept_explainer",
        retryable: false,
        reasons: ["concept_only", "no_artifact_expected"],
      },
    });

    const profile = enrichmentProfile(concept);

    expect(profile).toMatchObject({
      status: "ready",
      publicStatus: "ready",
      reasons: expect.arrayContaining(["weak_quality", "concept_only", "no_artifact_expected"]),
    });
    expect(filterCounts([concept])).toMatchObject({ enrich: 0 });
    expect(auditFindings([concept])).toMatchObject({
      needsEnrichment: 0,
      enrichmentReasons: expect.objectContaining({
        concept_only: 1,
        no_artifact_expected: 1,
      }),
    });
  });

  it("keeps repo-backed weak findings and unresolved shortlinks in the enrichment queue", () => {
    const repoWeak = finding({
      evidence: { caption: true, transcript: false, ocr: false, repo: true, docs: false },
      quality: { score: 50, level: "weak", reasons: ["caption", "repo found, source weak"] },
      triage: {
        kind: "repo_backed",
        retryable: true,
        reasons: ["repo_found_source_weak"],
      },
    });
    const shortlink = finding({
      source: { platform: "x", label: "Post", url: "https://t.co/abc123", classification: "unknown" },
      quality: { score: 45, level: "weak", reasons: ["caption"] },
      triage: {
        kind: "unresolved_shortlink",
        retryable: true,
        reasons: ["shortlink_unresolved"],
      },
    });

    expect(enrichmentProfile(repoWeak)).toMatchObject({
      status: "needs-enrichment",
      reasons: expect.arrayContaining(["weak_quality", "repo_found_source_weak"]),
    });
    expect(enrichmentProfile(shortlink)).toMatchObject({
      status: "needs-enrichment",
      reasons: expect.arrayContaining(["weak_quality", "shortlink_unresolved"]),
    });
    expect(filterCounts([repoWeak, shortlink])).toMatchObject({ enrich: 2 });
  });

  it("does not count same-source duplicates as dashboard enrichment queue work", () => {
    const duplicate = finding({
      id: "duplicate.md",
      filename: "duplicate.md",
      diagnostics: {
        extractionWarnings: [],
        duplicateGroup: { id: "dup-source", count: 2, canonicalFindingId: "duplicate.md", reason: "same source URL" },
      },
    });

    expect(enrichmentProfile(duplicate).status).toBe("needs-enrichment");
    expect(filterCounts([duplicate])).toMatchObject({ enrich: 0 });
  });

  it("uses public enrichment profiles consistently for audit and filters", () => {
    const sourceUncertain = publicFinding({
      source: { platform: "instagram", label: "Creator", url: "https://example.com/post", classification: "unknown" },
      evidence: { caption: true, transcript: true, ocr: false, repo: false, docs: false },
      quality: { score: 62, level: "review", reasons: ["caption", "source uncertainty"] },
      triage: { kind: "unknown_tool", retryable: true, reasons: [] },
    });

    expect(publicEnrichmentProfile(sourceUncertain)).toMatchObject({
      status: "needs-enrichment",
      reasons: expect.arrayContaining(["source_uncertainty"]),
    });
    expect(auditPublicFindings([sourceUncertain])).toMatchObject({ needsEnrichment: 1 });
    expect(filterCountsFromPublic([sourceUncertain])).toMatchObject({ enrich: 1 });
  });

  it("computes filter counts used by the dashboard", () => {
    const counts = filterCounts([
      finding({
        id: "a.md",
        quality: { score: 85, level: "strong", reasons: [] },
        evidence: { caption: true, transcript: true, ocr: true, repo: true, docs: false },
      }),
      finding({ id: "b.md", targetProject: "none", verdict: "#skip", recommendedAction: "Skip" }),
      finding({
        id: "c.md",
        targetProject: "unknown",
        quality: { score: 65, level: "review", reasons: [] },
        evidence: { caption: true, transcript: true, ocr: false, repo: false, docs: true },
        recommendedAction: "Review",
      }),
      finding({ id: "d.md", targetProject: "unknown" }),
    ]);

    expect(counts).toEqual({
      all: 4,
      strong: 1,
      review: 1,
      weak: 2,
      repo: 2,
      project: 1,
      ocr: 1,
      enrich: 1,
      skip: 1,
    });
  });
});

describe("evidence applicability", () => {
  it("counts only relevant capture gaps and recognizes visual readings independently of OCR", () => {
    const slides = finding({ captureCoverage: { listed: 3, withText: 0 } });
    const video = finding({ evidence: { ...slides.evidence, visualReading: true } });
    expect(enrichmentProfile(slides).reasons).not.toContain("missing_transcript");
    expect(enrichmentProfile(video).reasons).not.toContain("missing_ocr");
    expect(auditFindings([slides, video])).toMatchObject({
      missingTranscript: 1,
      evidence: { ocr: 0, visualReading: 1 },
      enrichmentReasons: { missing_transcript: 1, missing_ocr: 1 },
    });
  });

  it("omits missing links when a finding explicitly expects no artifact", () => {
    const lesson = finding({ triage: { kind: "educational_post", retryable: false, reasons: ["no_artifact_expected"] } });
    expect(auditFindings([lesson])).toMatchObject({ missingRepoOrDocs: 0, enrichmentReasons: { missing_repo_or_docs: 0 } });
  });
});
