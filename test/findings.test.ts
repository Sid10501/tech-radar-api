import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { buildRssXml } from "../src/rss.js";
import os from "node:os";
import path from "node:path";
import {
  getFindingDetail,
  getPublicFindingDetail,
  listClusteredFindings,
  listFindings,
  listPublicFindings,
  parseFindingMarkdown,
  toPublicFinding,
} from "../src/findings.js";

const SAMPLE_FINDING = `# Ponytail agent rubric

**Source:** instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)
**Saved:** 20260615
**Tags:** instagram, computerscience, skill, tech

## TL;DR

Ponytail is useful as operating-system guidance, not a replacement for Superpowers.

## What the post showed

> Caption: this skill mimics that one senior dev with glasses and ponytail

Key claims from transcript:
It helps save tokens and make better architecture decisions.

On-screen text / OCR:
Token usage down
smallest useful diff

## What it actually is

- What: A reusable senior-dev prompt/rubric.
- Who built it / maintained by: Shawn
- Status: unknown
- Why it matters: It improves signal-to-noise in AI code review.
- GitHub stars: 120 · License: MIT · Archived: no

## Links

- Repo: https://github.com/example/ponytail

## Kickstarter guide

Read the repo and copy the prompt into your agent instructions.

## Fit for Sid

- Target project: ai-memory
- Verdict: \`#try-soon\`

## Implementation Idea

Add this to Sid's shared rubric.
`;

describe("parseFindingMarkdown()", () => {
  it.each([false, true])('keeps video model observations separate from OCR and transcript, OCR=%s', (ocr) => {
    const markdown = SAMPLE_FINDING.replace('It helps save tokens and make better architecture decisions.', '(no transcript available)')
      .replace('Token usage down\nsmallest useful diff', ocr ? 'Visible OCR' : '(no on-screen text available)')
      .replace('## What it actually is', 'Video visual reading:\n- completed; 1 frame.\n> 1.000s: A visible button\n\n## What it actually is');
    const evidence = parseFindingMarkdown('visual.md', markdown).evidence;
    expect(evidence.transcript).toBe(false);
    expect(evidence.ocr).toBe(ocr);
    expect(evidence.visualReading).toBe(true);
  });
  it('does not count a disabled visual reader as captured evidence', () => {
    const markdown = SAMPLE_FINDING.replace('It helps save tokens and make better architecture decisions.', '(no transcript available)')
      .replace('Token usage down\nsmallest useful diff', '(no on-screen text available)')
      .replace('## What it actually is', 'Video visual reading:\n- disabled; 0 frames.\n\n## What it actually is');
    expect(parseFindingMarkdown('disabled.md', markdown).evidence).toMatchObject({ transcript: false, ocr: false, visualReading: false });
  });
  it("extracts dashboard metadata, evidence flags, and quality from a finding", () => {
    const finding = parseFindingMarkdown("20260615-video-by-shawnchee.md", SAMPLE_FINDING);

    expect(finding.id).toBe("20260615-video-by-shawnchee.md");
    expect(finding.title).toBe("Ponytail agent rubric");
    expect(finding.source.platform).toBe("instagram");
    expect(finding.source.url).toBe("https://www.instagram.com/reel/DZmyMFoqCRm/");
    expect(finding.saved).toBe("2026-06-15");
    expect(finding.tags).toEqual(["instagram", "computerscience", "skill", "tech"]);
    expect(finding.targetProject).toBe("ai-memory");
    expect(finding.verdict).toBe("#try-soon");
    expect(finding.evidence.caption).toBe(true);
    expect(finding.evidence.transcript).toBe(true);
    expect(finding.evidence.ocr).toBe(true);
    expect(finding.evidence.repo).toBe(true);
    expect(finding.quality.score).toBeGreaterThanOrEqual(80);
    expect(finding.quality.level).toBe("strong");
    expect(finding.recommendedAction).toBe("Create task");
  });

  it("scores caption plus confirmed repo and docs as review quality", () => {
    const finding = parseFindingMarkdown(
      "20260706-palmier.md",
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Palmier Pro")
        .replace("Key claims from transcript:\nIt helps save tokens and make better architecture decisions.\n\n", "")
        .replace("On-screen text / OCR:\nToken usage down\nsmallest useful diff\n\n", "")
        .replace("- Repo: https://github.com/example/ponytail", [
          "- Repo: https://github.com/palmier-io/palmier-pro",
          "- Docs: https://github.com/palmier-io/palmier-pro#readme",
        ].join("\n"))
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#watch`"),
    );

    expect(finding.evidence).toMatchObject({
      caption: true,
      transcript: false,
      ocr: false,
      repo: true,
      docs: true,
    });
    expect(finding.quality.score).toBeGreaterThanOrEqual(60);
    expect(finding.quality.level).toBe("review");
  });

  it("keeps public and Sid-specific detail sections for the private dashboard", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "private-finding-sections-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING + "\n## Follow-ups\n\n- Re-run extraction if the source changes.\n",
    );

    const detail = getFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.sections.research).toContain("reusable senior-dev prompt");
    expect(detail?.sections.links).toContain("https://github.com/example/ponytail");
    expect(detail?.sections.kickstarter).toContain("copy the prompt");
    expect(detail?.sections.fit).toContain("Target project");
    expect(detail?.sections.implementation).toContain("shared rubric");
    expect(detail?.sections.followups).toContain("Re-run extraction");
  });

  it("keeps multi-paragraph extraction sections instead of stopping at the first line", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "multiline-finding-sections-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(path.join(findingsDir, "20260615-video-by-shawnchee.md"), SAMPLE_FINDING);

    const detail = getFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.sections.shown).toContain("Key claims from transcript:");
    expect(detail?.sections.shown).toContain("Token usage down");
    expect(detail?.sections.shown).not.toContain("## What it actually is");
  });

  it("keeps implementation content that starts with a nested markdown heading", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "implementation-heading-section-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING.replace(
        "Add this to Sid's shared rubric.",
        "## Senior Review Skill\n\nAdd this to Sid's shared rubric.",
      ) + "\n## Follow-ups\n\n- Re-run extraction if the source changes.\n",
    );

    const detail = getFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.sections.implementation).toContain("## Senior Review Skill");
    expect(detail?.sections.implementation).toContain("shared rubric");
    expect(detail?.sections.implementation).not.toContain("## Follow-ups");
  });

  it("exposes retry history without leaking it into follow-ups", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retry-history-section-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING + [
        "",
        "## Follow-ups",
        "",
        "- Verify the source repo.",
        "",
        "## Retry history",
        "",
        "- Updated: 2026-07-06",
        "- Previous filename: `20260615-video-by-shawnchee.md`",
        "- Generated filename: `20260706-new-title.md`",
        "",
      ].join("\n"),
    );

    const detail = getFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.finding.retry).toEqual({
      updated: "2026-07-06",
      previousFilename: "20260615-video-by-shawnchee.md",
      generatedFilename: "20260706-new-title.md",
    });
    expect(detail?.sections.followups).toContain("Verify the source repo");
    expect(detail?.sections.followups).not.toContain("Retry history");
    expect(detail?.sections.retryHistory).toContain("Generated filename");
  });

  it("exposes extraction warnings from what-the-post-showed details", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "extraction-warnings-section-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING.replace(
        "On-screen text / OCR:\nToken usage down\nsmallest useful diff",
        [
          "On-screen text / OCR:",
          "not captured",
          "",
          "Extraction warnings:",
          "- Vision OCR skipped: OPENAI_API_KEY is not configured",
          "- Only carousel metadata was available",
        ].join("\n"),
      ),
    );

    const detail = getFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.finding.diagnostics.extractionWarnings).toEqual([
      "Vision OCR skipped: OPENAI_API_KEY is not configured",
      "Only carousel metadata was available",
    ]);
    expect(detail?.sections.extractionWarnings).toContain("Vision OCR skipped");
  });

  it("keeps workflow audit as its own finding detail section", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-audit-section-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260705-kun-workflow.md"),
      SAMPLE_FINDING.replace(
        "## What it actually is",
        "## Workflow Audit\n\nWorkflow type: agentic engineering workflow\n\nRecommended intake:\n- Promote stable rules to memory, reusable instructions to skills.\n\n## What it actually is",
      ),
    );

    const detail = getFindingDetail("20260705-kun-workflow.md", dir);

    expect(detail?.sections.workflow).toContain("agentic engineering workflow");
    expect(detail?.sections.workflow).toContain("Promote stable rules");
    expect(detail?.sections.research).toContain("reusable senior-dev prompt");
  });

  it("builds parent-child workflow relationships from linked artifact markdown", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-relationships-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "kun-workflow.md"),
      SAMPLE_FINDING.replace(
        "On-screen text / OCR:\nToken usage down\nsmallest useful diff",
        [
          "On-screen text / OCR:",
          "Token usage down",
          "",
          "Linked artifacts:",
          "- validation_gate · pre-push validation gate: https://github.com/kunchenguid/no-mistakes",
          "- interactive_planning · interactive planning artifact: https://github.com/kunchenguid/lavish-axi",
        ].join("\n"),
      ) + [
        "",
        "## Child Artifact Intake Status",
        "",
        "- no-mistakes: `no-mistakes.md`",
        "- lavish-axi: `lavish-axi.md`",
        "",
        "## Follow-ups",
        "",
        "- Pilot one validation gate.",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "no-mistakes.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "No Mistakes")
        .replace("**Source:** instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)", "**Source:** github · [Repo](https://github.com/kunchenguid/no-mistakes)")
        .replace("- Repo: https://github.com/example/ponytail", "- Repo: https://github.com/kunchenguid/no-mistakes"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "lavish-axi.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Lavish AXI")
        .replace("**Source:** instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)", "**Source:** github · [Repo](https://github.com/kunchenguid/lavish-axi)")
        .replace("- Repo: https://github.com/example/ponytail", "- Repo: https://github.com/kunchenguid/lavish-axi"),
    );

    const findings = listFindings(dir);
    const parent = findings.find((finding) => finding.filename === "kun-workflow.md");
    const child = findings.find((finding) => finding.filename === "no-mistakes.md");
    const detail = getFindingDetail("kun-workflow.md", dir);

    expect(parent?.workflow.kind).toBe("workflow");
    expect(parent?.workflow.children).toEqual([
      expect.objectContaining({
        type: "validation_gate",
        role: "pre-push validation gate",
        filename: "no-mistakes.md",
        title: "No Mistakes",
        status: "processed",
      }),
      expect.objectContaining({
        type: "interactive_planning",
        role: "interactive planning artifact",
        filename: "lavish-axi.md",
        title: "Lavish AXI",
        status: "processed",
      }),
    ]);
    expect(child?.workflow).toMatchObject({
      kind: "artifact",
      artifactType: "validation_gate",
      role: "pre-push validation gate",
      parent: {
        filename: "kun-workflow.md",
        title: "Ponytail agent rubric",
      },
    });
    expect(detail?.sections.childArtifacts).toContain("no-mistakes.md");
  });

  it("does not count placeholder extraction markers as captured evidence", () => {
    const finding = parseFindingMarkdown(
      "20260615-video-by-shawnchee.md",
      SAMPLE_FINDING
        .replace("It helps save tokens and make better architecture decisions.", "- (no transcript available)")
        .replace("Token usage down\nsmallest useful diff", "not captured"),
    );

    expect(finding.evidence.caption).toBe(true);
    expect(finding.evidence.transcript).toBe(false);
    expect(finding.evidence.ocr).toBe(false);
  });

  it("does not fold learning evidence blocks into OCR evidence", () => {
    const finding = parseFindingMarkdown(
      "20260615-video-by-shawnchee.md",
      SAMPLE_FINDING.replace(
        "On-screen text / OCR:\nToken usage down\nsmallest useful diff",
        [
          "On-screen text / OCR:",
          "not captured",
          "",
          "Learning chapters:",
          "- 00:00 Setup",
          "",
          "Extraction path:",
          "- youtube-transcript-api",
          "",
          "Linked artifacts:",
          "- validation_gate · pre-push validation gate: https://github.com/kunchenguid/no-mistakes",
        ].join("\n"),
      ),
    );

    expect(finding.evidence.transcript).toBe(true);
    expect(finding.evidence.ocr).toBe(false);
  });

  it("treats skip verdicts as skip actions even when quality is weak", () => {
    const finding = parseFindingMarkdown(
      "20260615-video-by-shawnchee.md",
      SAMPLE_FINDING
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#skip`")
        .replace("- GitHub stars: 120", "- GitHub stars: 0")
        .replace("- Repo: https://github.com/example/ponytail", "- (no links found)"),
    );

    expect(finding.verdict).toBe("#skip");
    expect(finding.quality.level).toBe("weak");
    expect(finding.recommendedAction).toBe("Skip");
  });

  it("filters entity-like junk tags from social metadata", () => {
    const finding = parseFindingMarkdown(
      "20260615-video-by-shawnchee.md",
      SAMPLE_FINDING.replace("**Tags:** instagram, computerscience, skill, tech", "**Tags:** instagram, x201c, x1f449, 064, coding"),
    );

    expect(finding.tags).toEqual(["instagram", "coding"]);
  });

  it("treats direct GitHub findings as source-backed without requiring video evidence", () => {
    const finding = parseFindingMarkdown(
      "20260705-github-agent.md",
      [
        "# GitHub Agent",
        "",
        "**Source:** github · [Repo](https://github.com/example/github-agent)",
        "**Saved:** 20260705",
        "**Tags:** github, agent",
        "",
        "## TL;DR",
        "",
        "A direct repository for an agent workflow helper.",
        "",
        "## What it actually is",
        "",
        "- What: A source-backed GitHub project.",
        "- GitHub stars: 450 · License: MIT · Archived: no",
        "",
        "## Links",
        "",
        "- Repo: https://github.com/example/github-agent",
        "- Docs: https://github.com/example/github-agent#readme",
        "",
        "## Fit for Sid",
        "",
        "- Target project: ai-memory",
        "- Verdict: `#try-soon`",
      ].join("\n"),
    );

    expect(finding.source.classification).toBe("public_artifact");
    expect(finding.evidence.repo).toBe(true);
    expect(finding.quality.level).toBe("strong");
    expect(finding.recommendedAction).toBe("Create task");
    expect(toPublicFinding(finding).quality.level).not.toBe("weak");
  });

  it("treats direct GitHub Gist findings as source-backed public artifacts", () => {
    const finding = parseFindingMarkdown(
      "20260519-system-prompt-for-coding-agents.md",
      [
        "# System prompt for coding agents",
        "",
        "**Source:** github · [Gist](https://gist.github.com/acidgreenservers/001185d63e5cd65f9fbe6f7a1c70a200)",
        "**Saved:** 20260519",
        "**Tags:** github, agents",
        "",
        "## TL;DR",
        "",
        "A public Gist containing a coding-agent prompt.",
        "",
        "## What it actually is",
        "",
        "- What: A source-backed prompt artifact.",
        "- GitHub stars: unknown · License: unknown · Archived: no",
        "",
        "## Links",
        "",
        "- (no links found)",
        "",
        "## Fit for Sid",
        "",
        "- Target project: ai-memory",
        "- Verdict: `#try-soon`",
      ].join("\n"),
    );

    expect(finding.source.classification).toBe("public_artifact");
    expect(finding.quality.level).toBe("review");
    expect(finding.quality.reasons).toContain("source-backed");
    expect(finding.recommendedAction).toBe("Review");
  });

  it("does not count GitHub search pages as repository evidence", () => {
    const finding = parseFindingMarkdown(
      "20260705-search-placeholder.md",
      SAMPLE_FINDING.replace("- Repo: https://github.com/example/ponytail", "- Repo: https://github.com/search?q=ponytail+agent"),
    );

    expect(finding.evidence.repo).toBe(false);
    expect(finding.source.classification).toBe("unknown");
  });

  it("classifies DM-gated posts with no public artifact as weak skip candidates", () => {
    const finding = parseFindingMarkdown(
      "20260705-dm-gated.md",
      SAMPLE_FINDING
        .replace("Ponytail is useful as operating-system guidance, not a replacement for Superpowers.", "The post asks viewers to comment AGENT and says the repo will be sent by DM.")
        .replace("this skill mimics that one senior dev with glasses and ponytail", "comment AGENT and I will DM you the repo")
        .replace("- Repo: https://github.com/example/ponytail", "- (no links found)")
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#skip`"),
    );

    expect(finding.source.classification).toBe("dm_gated");
    expect(finding.quality.level).toBe("weak");
    expect(finding.quality.reasons).toContain("dm gated");
    expect(finding.recommendedAction).toBe("Skip");
  });

  it("classifies comment keyword posts that promise to send the resource as DM-gated", () => {
    const finding = parseFindingMarkdown(
      "20260504-comment-scrape.md",
      SAMPLE_FINDING
        .replace("Ponytail is useful as operating-system guidance, not a replacement for Superpowers.", "The post asks viewers to comment scrape and says I’ll send it over.")
        .replace("this skill mimics that one senior dev with glasses and ponytail", "comment scrape and I’ll send it over")
        .replace("- Repo: https://github.com/example/ponytail", "- (no links found)")
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#skip`"),
    );

    expect(finding.source.classification).toBe("dm_gated");
    expect(finding.triage).toMatchObject({
      kind: "dm_gated",
      retryable: false,
      reasons: expect.arrayContaining(["dm_gated_no_link"]),
    });
    expect(finding.recommendedAction).toBe("Skip");
  });

  it("decodes HTML entities before detecting DM-gated comment funnels", () => {
    const finding = parseFindingMarkdown(
      "20260504-comment-scrape-entity.md",
      SAMPLE_FINDING
        .replace("Ponytail is useful as operating-system guidance, not a replacement for Superpowers.", "The post asks viewers to comment scrape and says I&#x2019;ll send it over.")
        .replace("this skill mimics that one senior dev with glasses and ponytail", "comment scrape and I&#x2019;ll send it over")
        .replace("- Repo: https://github.com/example/ponytail", "- (no links found)")
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#skip`"),
    );

    expect(finding.source.classification).toBe("dm_gated");
    expect(finding.triage.kind).toBe("dm_gated");
    expect(finding.recommendedAction).toBe("Skip");
  });

  it("classifies concept explainers without artifacts as review-only, not retry", () => {
    const finding = parseFindingMarkdown(
      "20260628-ai-words.md",
      [
        "# 8 AI words everyone pretends to understand",
        "",
        "**Source:** instagram · [Creator](https://www.instagram.com/p/aiwords/)",
        "**Saved:** 20260628",
        "**Tags:** instagram, ai, explainer",
        "",
        "## TL;DR",
        "",
        "A concept explainer that defines common AI terms for operators.",
        "",
        "## What the post showed",
        "",
        "> Caption: 8 AI words everyone pretends to understand. Save this so you can explain agents, RAG, MCP, and embeddings.",
        "",
        "## Fit for Sid",
        "",
        "- Target project: tech-radar-api",
        "- Verdict: `#watch`",
      ].join("\n"),
    );

    expect(finding.quality.level).toBe("weak");
    expect(finding.triage).toMatchObject({
      kind: "concept_explainer",
      retryable: false,
      reasons: expect.arrayContaining(["concept_only", "no_artifact_expected"]),
    });
    expect(finding.recommendedAction).toBe("Review");
  });

  it("classifies educational posts without repos as review-only learning content", () => {
    const finding = parseFindingMarkdown(
      "20260531-builderscentral-course.md",
      [
        "# Builders Central agentic coding course",
        "",
        "**Source:** youtube · [Builders Central](https://www.youtube.com/watch?v=course)",
        "**Saved:** 20260531",
        "**Tags:** youtube, learning",
        "",
        "## TL;DR",
        "",
        "A tutorial curriculum for learning agentic engineering practices.",
        "",
        "## What the post showed",
        "",
        "> Caption: Free course and lessons for building better coding agents.",
        "",
        "Learning chapters:",
        "- 00:00 Introduction",
        "- 03:10 Lesson one",
        "",
        "## Fit for Sid",
        "",
        "- Target project: tech-radar-api",
        "- Verdict: `#watch`",
      ].join("\n"),
    );

    expect(finding.triage).toMatchObject({
      kind: "educational_post",
      retryable: false,
      reasons: expect.arrayContaining(["educational_post", "no_artifact_expected"]),
    });
    expect(finding.recommendedAction).toBe("Review");
  });

  it("keeps unresolved shortlink-only findings retryable", () => {
    const finding = parseFindingMarkdown(
      "20260620-shortlink-workflow.md",
      [
        "# Agentic engineering workflow",
        "",
        "**Source:** x · [Post](https://t.co/abc123)",
        "**Saved:** 20260620",
        "**Tags:** x, workflow",
        "",
        "## TL;DR",
        "",
        "A named workflow points through an unresolved shortlink.",
        "",
        "## What the post showed",
        "",
        "> Caption: Try the L8 principals agentic engineering workflow: https://t.co/abc123",
        "",
        "Source links found:",
        "- https://t.co/abc123",
        "",
        "Extraction warnings:",
        "- Shortlink was not expanded.",
        "",
        "## Fit for Sid",
        "",
        "- Target project: tech-radar-api",
        "- Verdict: `#try-soon`",
      ].join("\n"),
    );

    expect(finding.quality.level).toBe("weak");
    expect(finding.triage).toMatchObject({
      kind: "unresolved_shortlink",
      retryable: true,
      reasons: expect.arrayContaining(["shortlink_unresolved"]),
    });
    expect(finding.recommendedAction).toBe("Retry");
  });

  it("does not classify a successfully expanded shortlink as unresolved", () => {
    const finding = parseFindingMarkdown(
      "20260620-expanded-workflow.md",
      [
        "# Agentic engineering workflow",
        "",
        "**Source:** x · [Post](https://x.com/example/status/123)",
        "**Saved:** 20260620",
        "**Tags:** x, workflow",
        "",
        "## TL;DR",
        "",
        "A workflow linked through a short URL.",
        "",
        "## What the post showed",
        "",
        "> Caption: Project link: https://t.co/abc123",
        "",
        "Shortlink expansions:",
        "- resolved · example.com · expanded · 1 redirect: https://t.co/abc123 → https://example.com/tool",
        "",
        "## Fit for Sid",
        "",
        "- Target project: tech-radar-api",
        "- Verdict: `#try-soon`",
      ].join("\n"),
    );

    expect(finding.triage.kind).not.toBe("unresolved_shortlink");
    expect(finding.triage.reasons).not.toContain("shortlink_unresolved");
  });

  it("keeps a mixed resolved and unresolved shortlink finding retryable", () => {
    const finding = parseFindingMarkdown(
      "20260620-mixed-links.md",
      [
        "# Tool with a backup link",
        "",
        "**Source:** x · [Post](https://x.com/example/status/123)",
        "**Saved:** 20260620",
        "**Tags:** x, tool",
        "",
        "## TL;DR",
        "",
        "A well-supported tool with two source links.",
        "",
        "## What the post showed",
        "",
        "> Caption: Repo https://t.co/repo and details https://bit.ly/pending",
        "",
        "Source links found:",
        "- https://github.com/acme/tool",
        "",
        "Shortlink expansions:",
        "- resolved · github.com · expanded · 1 redirect: https://t.co/repo → https://github.com/acme/tool",
        "- unresolved · bit.ly · network_error · 0 redirects: https://bit.ly/pending",
        "",
        "## Links",
        "",
        "- Repo: https://github.com/acme/tool",
        "",
        "## Fit for Sid",
        "",
        "- Target project: tech-radar-api",
        "- Verdict: `#try-soon`",
      ].join("\n"),
    );

    expect(finding.triage).toMatchObject({ kind: "repo_backed", retryable: true });
    expect(finding.triage.reasons).toContain("shortlink_unresolved");
    expect(finding.recommendedAction).toBe("Retry");
  });

  it("does not put unsupported link-in-bio landing pages into a retry loop", () => {
    const finding = parseFindingMarkdown(
      "20260620-link-in-bio.md",
      [
        "# Creator resource page",
        "",
        "**Source:** x · [Post](https://x.com/example/status/123)",
        "**Saved:** 20260620",
        "**Tags:** x, resources",
        "",
        "## TL;DR",
        "",
        "The creator points to a landing page.",
        "",
        "## What the post showed",
        "",
        "> Caption: Resources at https://linktr.ee/example",
        "",
        "## Fit for Sid",
        "",
        "- Target project: tech-radar-api",
        "- Verdict: `#watch`",
      ].join("\n"),
    );

    expect(finding.triage.kind).not.toBe("unresolved_shortlink");
    expect(finding.triage.retryable).toBe(false);
    expect(finding.recommendedAction).not.toBe("Retry");
  });

  it("classifies personal workflow advice as no-public-artifact expected", () => {
    const finding = parseFindingMarkdown(
      "20260706-agent-workflow-advice.md",
      [
        "# How I review agentic engineering plans",
        "",
        "**Source:** linkedin · [Builder](https://www.linkedin.com/posts/example)",
        "**Saved:** 20260706",
        "**Tags:** linkedin, workflow",
        "",
        "## TL;DR",
        "",
        "A personal workflow advice post with no promised repository or public artifact.",
        "",
        "## What the post showed",
        "",
        "> Caption: My workflow for reviewing agent plans before coding: brainstorm, test, review, then ship.",
        "",
        "## Fit for Sid",
        "",
        "- Target project: tech-radar-api",
        "- Verdict: `#watch`",
      ].join("\n"),
    );

    expect(finding.triage).toMatchObject({
      kind: "no_public_artifact_expected",
      retryable: false,
      reasons: expect.arrayContaining(["no_artifact_expected"]),
    });
    expect(finding.recommendedAction).toBe("Review");
  });

  it("adds actionable weak-quality reasons for repo-backed posts that still need extraction review", () => {
    const finding = parseFindingMarkdown(
      "20260706-repo-backed-weak.md",
      [
        "# Repo-backed weak workflow",
        "",
        "**Source:** instagram · [Creator](https://www.instagram.com/reel/weak/)",
        "**Saved:** 20260706",
        "**Tags:** instagram, workflow",
        "",
        "## TL;DR",
        "",
        "A repository was found, but the source post has little usable extraction context.",
        "",
        "## What the post showed",
        "",
        "> Caption: (none)",
        "",
        "Key claims from transcript:",
        "(no transcript available)",
        "",
        "## What it actually is",
        "",
        "- What: A thin source mention with a repository.",
        "- GitHub stars: 0 · License: unknown · Archived: no",
        "",
        "## Links",
        "",
        "- Repo: https://github.com/example/repo-backed-weak",
        "",
        "## Fit for Sid",
        "",
        "- Target project: ai-memory",
        "- Verdict: `#watch`",
      ].join("\n"),
    );

    expect(finding.quality.level).toBe("weak");
    expect(finding.triage).toMatchObject({
      kind: "repo_backed",
      retryable: true,
      reasons: expect.arrayContaining(["repo_found_source_weak"]),
    });
    expect(finding.evidence.caption).toBe(false);
    expect(finding.quality.reasons).toContain("repo found, source weak");
    expect(finding.quality.reasons).toContain("needs transcript");
    expect(finding.recommendedAction).toBe("Retry");
  });

  it("explains why caption-plus-repo findings are still weak", () => {
    const finding = parseFindingMarkdown(
      "20260706-christian-quant-finance.md",
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Christian quant finance repos")
        .replace("Key claims from transcript:\nIt helps save tokens and make better architecture decisions.\n\n", "")
        .replace("On-screen text / OCR:\nToken usage down\nsmallest useful diff\n\n", "")
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#watch`"),
    );

    expect(finding.evidence).toMatchObject({
      caption: true,
      transcript: false,
      ocr: false,
      repo: true,
    });
    expect(finding.quality.score).toBe(50);
    expect(finding.quality.level).toBe("weak");
    expect(finding.quality.reasons).toEqual(
      expect.arrayContaining([
        "repo found, source weak",
        "needs transcript",
        "needs OCR",
        "triage skip",
      ]),
    );
  });

  it("keeps comment-to-receive posts DM-gated even when a repo URL is present", () => {
    const finding = parseFindingMarkdown(
      "20260706-ketan-loop-engineering.md",
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Ketan loop engineering")
        .replace("Ponytail is useful as operating-system guidance, not a replacement for Superpowers.", "The post says comment LOOP and I will DM you the repo.")
        .replace("this skill mimics that one senior dev with glasses and ponytail", "comment LOOP and I will DM you the repo")
        .replace("Key claims from transcript:\nIt helps save tokens and make better architecture decisions.\n\n", "")
        .replace("On-screen text / OCR:\nToken usage down\nsmallest useful diff\n\n", "")
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#watch`"),
    );

    expect(finding.evidence.repo).toBe(true);
    expect(finding.source.classification).toBe("dm_gated");
    expect(finding.quality.level).toBe("weak");
    expect(finding.quality.reasons).toEqual(expect.arrayContaining(["dm gated", "triage skip"]));
    expect(finding.recommendedAction).toBe("Skip");
  });

  it("keeps explicit skip verdicts even when a real public artifact exists", () => {
    const finding = parseFindingMarkdown(
      "20260705-stale-skip.md",
      SAMPLE_FINDING
        .replace("**Source:** instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)", "**Source:** github · [Repo](https://github.com/example/ponytail)")
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#skip`"),
    );

    expect(finding.source.classification).toBe("public_artifact");
    expect(finding.recommendedAction).toBe("Skip");
  });
});

it('keeps explicit bookmark and skip decisions ahead of quality and project heuristics', () => {
  const bookmark = parseFindingMarkdown('bookmark.md', SAMPLE_FINDING.replace('- Verdict: `#try-soon`', '- Verdict: `#bookmark`'));
  const skip = parseFindingMarkdown('skip.md', SAMPLE_FINDING.replace('- Verdict: `#try-soon`', '- Verdict: `#skip`'));
  expect(bookmark.recommendedAction).toBe('Backlog');
  expect(skip.recommendedAction).toBe('Skip');
});

describe("public finding shape", () => {
  it("discards malformed encoded credential URLs in public Markdown", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-malformed-url-"));
    try {
      fs.mkdirSync(path.join(dir, "tech-radar/findings"), { recursive: true });
      const url = "https://example.com/?redirect=https%3A%2F%2Fexample.com%2F%3Ftoken%3Dsyntheticsecret%ZZ";
      fs.writeFileSync(path.join(dir, "tech-radar/findings/sample.md"), SAMPLE_FINDING.replace(
        "- Repo: https://github.com/example/ponytail",
        `- Repo: https://github.com/example/ponytail\n- Docs: [lesson](${url})`,
      ));
      const detail = getPublicFindingDetail("sample.md", dir);
      expect(detail).not.toBeNull();
      expect(detail?.sections.links).toContain("[lesson](https://example.com/?redirect=REDACTED_CREDENTIAL_URL)");
      expect(JSON.stringify(detail)).not.toContain("syntheticsecret");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["&#115;ynthetic-secret", "synthetic)secret", "synthetic]secret", "synthetic}secret"])("redacts complete credential values in public detail: %s", credential => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-url-value-"));
    try {
      fs.mkdirSync(path.join(dir, "tech-radar/findings"), { recursive: true });
      const url = `https://example.com/?token=${credential}&v=lesson&t=42`;
      fs.writeFileSync(path.join(dir, "tech-radar/findings/sample.md"), SAMPLE_FINDING.replace(
        "- Repo: https://github.com/example/ponytail",
        `- Repo: https://github.com/example/ponytail\n- Docs: [lesson](${url})\n- Warning: ${url}`,
      ));
      const detail = getPublicFindingDetail("sample.md", dir);
      expect(detail).not.toBeNull();
      expect(detail?.sections.links).toContain("[lesson](https://example.com/?token=REDACTED&v=lesson&t=42)");
      expect(JSON.stringify(detail)).not.toContain("secret");
      expect(JSON.stringify(detail)).not.toContain("ynthetic");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("redacts credential URL parameters in legacy list, detail, diagnostics, and RSS without changing private data", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-url-secrets-"));
    try {
      fs.mkdirSync(path.join(dir, "tech-radar/findings"), { recursive: true });
      const url = "https://www.youtube.com/watch?v=lesson&t=42&mcp_token=synthetic-mcp-value&access_token=synthetic-access-value";
      const markdown = SAMPLE_FINDING
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", url)
        .replace("## What the post showed", `**Display:** Safe lesson — See ${url}

## What the post showed`)
        .replace("Key claims from transcript:", `Extraction warnings:
- Failed fetching ${url}

Key claims from transcript:`)
        .replace("- Repo: https://github.com/example/ponytail", `- Repo: https://github.com/example/ponytail
- Docs: [lesson](${url})`);
      fs.writeFileSync(path.join(dir, "tech-radar/findings/sample.md"), markdown);
      const findings = listPublicFindings(dir);
      const detail = getPublicFindingDetail("sample.md", dir);
      expect(findings).toHaveLength(1);
      expect(detail).not.toBeNull();
      for (const output of [JSON.stringify(findings), JSON.stringify(detail), buildRssXml(findings, { siteBase: "https://radar.example" })]) {
        expect(output).not.toContain("synthetic-mcp-value");
        expect(output).not.toContain("synthetic-access-value");
        expect(output).not.toContain("synthetic mcp value");
        expect(output).not.toContain("synthetic access value");
      }
      expect(findings[0].source.url).toContain("v=lesson&t=42");
      expect(detail?.sections.links).toContain("https://github.com/example/ponytail");
      expect(detail?.finding.diagnostics.extractionWarnings[0]).toContain("Failed fetching");
      expect(getFindingDetail("sample.md", dir)?.finding.source.url).toBe(url);
      expect(fs.readFileSync(path.join(dir, "tech-radar/findings/sample.md"), "utf8")).toBe(markdown);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("marks weak retryable public findings as needing verification without hiding identifiable tools", () => {
    const finding = parseFindingMarkdown(
      "20260803-gemini-web2api.md",
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Gemini Web2API")
        .replace("Ponytail is useful as operating-system guidance, not a replacement for Superpowers.", "Gemini Web2API proxies requests through an authenticated browser session.")
        .replace("Key claims from transcript:\nIt helps save tokens and make better architecture decisions.\n\n", "")
        .replace("On-screen text / OCR:\nToken usage down\nsmallest useful diff\n\n", "")
        .replace("## Links\n\n- Repo: https://github.com/example/ponytail", "## Links\n\n- (no links found)")
        .replace("- Target project: ai-memory", "- Target project: unknown"),
    );

    const publicFinding = toPublicFinding(finding);

    expect(publicFinding.quality.level).toBe("weak");
    expect(publicFinding.triage.retryable).toBe(true);
    expect(publicFinding.publicStatus).toMatchObject({
      state: "needs_verification",
      publishable: true,
      reason: "weak_retryable",
    });
  });

  it("keeps unresolved weak captures out of public lists and details", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-unresolved-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "unresolved.md"),
      [
        "# Harnoor Singh (@iHarnoorSingh) on X",
        "",
        "**Source:** other · [unknown](https://x.com/iharnoorsingh/status/2052902837844406361?s=46)",
        "**Saved:** 20260621",
        "**Tags:** other",
        "**Display:** Unresolved X.com Short Link — The captured post only contained a shortened t.co URL, so the underlying technology could not be identified.",
        "",
        "## TL;DR",
        "",
        "Unable to identify the technology from the provided post data. The caption contains only a shortened URL with no visible technology name or description.",
        "",
        "## What the post showed",
        "",
        "> Caption: https://t.co/Hgx0AJIj78",
        "",
        "Key claims from transcript:",
        "- (no transcript available)",
        "",
        "## Links",
        "",
        "- (no links found)",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(findingsDir, "sample.md"), SAMPLE_FINDING);

    const privateFinding = listFindings(dir).find((finding) => finding.id === "unresolved.md");

    expect(privateFinding?.quality.level).toBe("weak");
    expect(toPublicFinding(privateFinding!).publicStatus).toMatchObject({
      state: "hidden_unresolved",
      publishable: false,
      reason: "unresolved_capture",
    });
    expect(listPublicFindings(dir).map((finding) => finding.id)).toEqual(["sample.md"]);
    expect(getPublicFindingDetail("unresolved.md", dir)).toBeNull();
  });

  it("does not expose direct public details for non-canonical duplicate findings", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-duplicate-detail-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/dupe/"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Same source duplicate")
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/dupe/?igsh=tracking"),
    );

    expect(toPublicFinding(listFindings(dir).find((finding) => finding.id === "b.md")!).publicStatus).toMatchObject({
      state: "duplicate_of",
      publishable: false,
      canonicalFindingId: "a.md",
    });
    expect(getPublicFindingDetail("a.md", dir)?.finding.publicStatus).toMatchObject({ state: "published", publishable: true });
    expect(getPublicFindingDetail("b.md", dir)).toBeNull();
  });

  it("keeps a resolved duplicate public when an older unresolved capture is the filename-sort candidate", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-resolved-duplicate-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      [
        "# Unresolved X.com Short Link",
        "",
        "**Source:** instagram · [Creator](https://www.instagram.com/reel/shared-source/)",
        "**Saved:** 20260614",
        "**Tags:** instagram",
        "**Display:** Unresolved X.com Short Link — The captured post only contained a shortened t.co URL, so the underlying technology could not be identified.",
        "",
        "## TL;DR",
        "",
        "Unable to identify the technology from the provided post data.",
        "",
        "## What the post showed",
        "",
        "> Caption: https://t.co/Hgx0AJIj78",
        "",
        "Key claims from transcript:",
        "- (no transcript available)",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/shared-source/"),
    );

    expect(listFindings(dir).find((finding) => finding.id === "b.md")?.diagnostics.duplicateGroup?.canonicalFindingId).toBe("b.md");
    expect(listPublicFindings(dir).map((finding) => finding.id)).toEqual(["b.md"]);
    expect(getPublicFindingDetail("a.md", dir)).toBeNull();
    expect(getPublicFindingDetail("b.md", dir)?.finding.publicStatus).toMatchObject({ state: "published", publishable: true });
  });

  it("removes Sid-specific project fields and sections", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-finding-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(path.join(findingsDir, "20260615-video-by-shawnchee.md"), SAMPLE_FINDING);

    const [finding] = listPublicFindings(dir);
    const detail = getPublicFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(finding).not.toHaveProperty("targetProject");
    expect(finding).not.toHaveProperty("recommendedAction");
    expect(finding).not.toHaveProperty("verdict");
    expect(detail?.markdown).not.toContain("## Fit for Sid");
    expect(detail?.markdown).not.toContain("## Implementation Idea");
    expect(detail?.sections.research).toContain("reusable senior-dev prompt");
    expect(detail?.sections.kickstarter).toContain("copy the prompt");
  });

  it("removes private sections even when public content contains decoy template headings", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-decoy-headings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-decoy-heading.md"),
      [
        "# Ponytail agent rubric",
        "",
        "**Source:** instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)",
        "**Saved:** 20260615",
        "**Tags:** instagram, computerscience, skill, tech",
        "",
        "## TL;DR",
        "",
        "Ponytail is useful as operating-system guidance.",
        "",
        "## What the post showed",
        "",
        "> Caption: this skill mimics that senior dev review pattern",
        "",
        "## Implementation Idea",
        "",
        "This public transcript line should not decide where the real private section ends.",
        "",
        "## What it actually is",
        "",
        "- What: A reusable senior-dev prompt/rubric.",
        "",
        "## Links",
        "",
        "- Repo: https://github.com/example/ponytail",
        "",
        "## Fit for Sid",
        "",
        "- Target project: ai-memory",
        "",
        "## Implementation Idea",
        "",
        "Add this to Sid's shared rubric.",
        "",
        "## Follow-ups",
        "",
        "- Private follow-up task.",
        "",
      ].join("\n"),
    );

    const detail = getPublicFindingDetail("20260615-decoy-heading.md", dir);

    expect(detail?.markdown).not.toContain("Add this to Sid's shared rubric");
    expect(detail?.markdown).not.toContain("Private follow-up task");
    expect(detail?.markdown).not.toContain("## Implementation Idea");
    expect(detail?.markdown).not.toContain("## Follow-ups");
    expect(detail?.sections.research).toContain("reusable senior-dev prompt");
  });

  it("keeps nested public-named headings and standalone proposals inside the owner block", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-owner-boundary-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    const body = SAMPLE_FINDING.replace("## What the post showed", "## Source coverage\n\nOCR returned text for 1 of 3 listed media items.\n\n## What the post showed")
      + "\n## Links\nOwner-only reference.\n## Source coverage\nOwner-only notes.\n### Standalone build idea (brainstorm)\nBuild: private prototype.\n## Follow-ups\nOwner-only question.";
    fs.writeFileSync(path.join(findingsDir, "example.md"), body);
    const detail = getPublicFindingDetail("example.md", dir);
    expect(JSON.stringify(detail)).not.toMatch(/Owner-only|private prototype/);
    expect(detail?.finding.captureCoverage).toEqual({ listed: 3, withText: 1 });
    expect(detail?.finding.publicStatus.state).toBe("needs_verification");
    expect(detail?.finding.triage.retryable).toBe(true);
    expect(parseFindingMarkdown("example.md", body).recommendedAction).toBe("Retry");
    const recovered = body.replace("OCR returned text for 1 of 3 listed media items.", "On November 26 the extractor listed 3 media items and returned OCR text for 1.");
    expect(parseFindingMarkdown("example.md", recovered).captureCoverage).toEqual({ listed: 3, withText: 1 });
  });

  it("publishes a dated factual correction after private follow-ups without exposing private sections", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-correction-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(path.join(findingsDir, "20260615-video-by-shawnchee.md"), SAMPLE_FINDING + [
      "", "## Follow-ups", "", "- Private next step for Sid.", "",
      "## Unlisted private notes", "", "- Keep this owner-only note hidden.", "",
      "## Correction — 2026-09-12", "", "The verified project is Egonex-AI/Understand-Anything.", "",
    ].join("\n"));
    const detail = getPublicFindingDetail("20260615-video-by-shawnchee.md", dir);
    expect(detail?.markdown).toContain("## Correction — 2026-09-12");
    expect(detail?.markdown).toContain("Egonex-AI/Understand-Anything");
    expect(detail?.markdown).not.toContain("Private next step");
    expect(detail?.markdown).not.toContain("owner-only note");
    expect(detail?.markdown).not.toContain("## Fit for Sid");
    expect(detail?.markdown).not.toContain("## Implementation Idea");
  });

  it("keeps public-safe retry and extraction diagnostics in public detail", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-diagnostics-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING.replace(
        "On-screen text / OCR:\nToken usage down\nsmallest useful diff",
        [
          "On-screen text / OCR:",
          "not captured",
          "",
          "Extraction warnings:",
          "- Vision OCR skipped: provider key is not configured",
        ].join("\n"),
      ) + [
        "",
        "## Retry history",
        "",
        "- Updated: 2026-07-06",
        "- Previous filename: `20260615-video-by-shawnchee.md`",
        "- Generated filename: `20260706-new-title.md`",
        "",
      ].join("\n"),
    );

    const detail = getPublicFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.finding.retry?.generatedFilename).toBe("20260706-new-title.md");
    expect(detail?.finding.diagnostics.extractionWarnings).toEqual(["Vision OCR skipped: provider key is not configured"]);
    expect(detail?.sections.retryHistory).toContain("Generated filename");
    expect(detail?.sections.extractionWarnings).toContain("Vision OCR skipped");
    expect(detail?.markdown).not.toContain("## Fit for Sid");
    expect(detail?.markdown).not.toContain("## Implementation Idea");
  });

  it("removes private project references from public retry and diagnostic metadata", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-diagnostics-private-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING.replace(
        "On-screen text / OCR:\nToken usage down\nsmallest useful diff",
        [
          "On-screen text / OCR:",
          "not captured",
          "",
          "Extraction warnings:",
          "- Cross-Tax local screenshot path was unavailable",
          "- Public-safe warning remains",
        ].join("\n"),
      ) + [
        "",
        "## Retry history",
        "",
        "- Updated: 2026-07-06",
        "- Previous filename: `20260706-cross-tax-private.md`",
        "- Generated filename: `20260706-public-tool.md`",
        "",
      ].join("\n"),
    );

    const detail = getPublicFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.finding.retry?.previousFilename).toBe(null);
    expect(detail?.finding.retry?.generatedFilename).toBe("20260706-public-tool.md");
    expect(detail?.finding.diagnostics.extractionWarnings).toEqual(["Public-safe warning remains"]);
    expect(JSON.stringify(detail)).not.toContain("Cross-Tax");
    expect(JSON.stringify(detail)).not.toContain("cross-tax");
  });

  it("removes embedded private decision blocks from public detail text", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-embedded-private-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    const markdown = SAMPLE_FINDING
      .replace(
        "Read the repo and copy the prompt into your agent instructions.",
        [
          "Read the repo and copy the prompt into your agent instructions.",
          "",
          "- This is directly relevant because Sid runs tech-radar-api.",
          "- Verdict: `#try-soon`",
          "",
          "## Palmier as a tech-radar-api workflow accelerator",
          "",
          "Use this in Cross-Tax and Sid's video workflow.",
        ].join("\n"),
      )
      .replace(
        "Add this to Sid's shared rubric.",
        "## Private implementation heading\n\nUse this in Cross-Tax and Sid's video workflow.",
      );
    fs.writeFileSync(path.join(findingsDir, "20260619-palmier.md"), markdown);

    const detail = getPublicFindingDetail("20260619-palmier.md", dir);

    expect(detail?.sections.kickstarter).toContain("Read the repo");
    expect(detail?.sections.kickstarter).not.toContain("Sid");
    expect(detail?.sections.kickstarter).not.toContain("Verdict");
    expect(detail?.sections.kickstarter).not.toContain("Cross-Tax");
    expect(detail?.markdown).not.toContain("Target project");
    expect(detail?.markdown).not.toContain("Verdict");
    expect(detail?.markdown).not.toContain("Sid");
    expect(detail?.markdown).not.toContain("Cross-Tax");
  });

  it("removes private-only decision keys from public detail payloads", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-private-keys-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING + [
        "",
        "## What it actually is",
        "",
        "- recommendedAction: Create task",
        "- targetProject: ai-memory",
        "- verdict: #try-soon",
        "- followups: private queue",
      ].join("\n"),
    );

    const detail = getPublicFindingDetail("20260615-video-by-shawnchee.md", dir);
    const serialized = JSON.stringify(detail);

    expect(serialized).not.toContain("recommendedAction");
    expect(serialized).not.toContain("targetProject");
    expect(serialized).not.toContain("verdict");
    expect(serialized).not.toContain("followups");
    expect(serialized).not.toContain("implementation");
    expect(serialized).not.toContain("fit");
  });

  it("removes private verdict scoring reasons from public finding quality", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-skip-quality-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#skip`"),
    );
    const privateFinding = parseFindingMarkdown(
      "20260615-video-by-shawnchee.md",
      SAMPLE_FINDING
        .replace("- Target project: ai-memory", "- Target project: none")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#skip`"),
    );

    const [publicFinding] = listPublicFindings(dir);

    expect(privateFinding.quality.reasons).toContain("skip verdict");
    expect(publicFinding.quality.reasons).not.toContain("skip verdict");
    expect(publicFinding.quality.reasons).not.toContain("triage skip");
    expect(publicFinding.quality.score).toBeGreaterThan(privateFinding.quality.score);
  });

  it("recomputes public triage from public quality instead of leaking private triage", () => {
    const finding = parseFindingMarkdown(
      "20260707-public-triage.md",
      SAMPLE_FINDING
        .replace("Key claims from transcript:\nIt helps save tokens and make better architecture decisions.\n\n", "")
        .replace("On-screen text / OCR:\nToken usage down\nsmallest useful diff\n\n", "")
        .replace("- Verdict: `#try-soon`", "- Verdict: `#watch`"),
    );

    const publicFinding = toPublicFinding(finding);

    expect(finding.quality.level).toBe("review");
    expect(finding.triage).toMatchObject({ kind: "repo_backed", retryable: false });
    expect(publicFinding.quality.level).toBe("weak");
    expect(publicFinding.triage).toMatchObject({
      kind: "repo_backed",
      retryable: true,
      reasons: expect.arrayContaining(["repo_found_source_weak"]),
    });
  });

  it("removes standalone private project references from public guidance", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-project-reference-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "20260615-video-by-shawnchee.md"),
      SAMPLE_FINDING.replace(
        "Read the repo and copy the prompt into your agent instructions.",
        [
          "Read the repo and copy the prompt into your agent instructions.",
          "",
          "Drop-in swap in Cross-Tax or StockBot.",
          "",
          "Use the public README example first.",
        ].join("\n"),
      ),
    );

    const detail = getPublicFindingDetail("20260615-video-by-shawnchee.md", dir);

    expect(detail?.sections.kickstarter).toContain("Read the repo");
    expect(detail?.sections.kickstarter).toContain("public README");
    expect(detail?.sections.kickstarter).not.toContain("Cross-Tax");
    expect(detail?.sections.kickstarter).not.toContain("StockBot");
    expect(detail?.markdown).not.toContain("Cross-Tax");
    expect(detail?.markdown).not.toContain("StockBot");
  });
});

describe("listFindings()", () => {
  it("reads findings from an ai-memory checkout newest first", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(path.join(findingsDir, "20260615-video-by-shawnchee.md"), SAMPLE_FINDING);
    fs.writeFileSync(
      path.join(findingsDir, "20260501-low-confidence.md"),
      SAMPLE_FINDING.replace("**Saved:** 20260615", "**Saved:** 20260501").replace("On-screen text / OCR:", "No visual text:"),
    );

    const findings = listFindings(dir);

    expect(findings).toHaveLength(2);
    expect(findings[0].saved).toBe("2026-06-15");
    expect(findings[1].saved).toBe("2026-05-01");
  });

  it("clusters duplicate findings by normalized source URL around one canonical finding", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "duplicate-source-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/dupe/?utm_source=ig"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Same source, different title")
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/dupe/"),
    );

    const findings = listFindings(dir);

    expect(findings.map((finding) => finding.diagnostics.duplicateGroup?.count)).toEqual([2, 2]);
    expect(findings[0].diagnostics.duplicateGroup?.reason).toBe("same source URL");
    expect(findings.map((finding) => finding.diagnostics.duplicateGroup?.canonicalFindingId)).toEqual(["a.md", "a.md"]);
    expect(listClusteredFindings(dir).map((finding) => finding.id)).toEqual(["a.md"]);
    expect(listPublicFindings(dir).map((finding) => finding.id)).toEqual(["a.md"]);
    expect(listPublicFindings(dir)[0].diagnostics.duplicateGroup?.count).toBe(2);
  });

  it("canonicalizes known Instagram permalink variants by media identity", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "instagram-variant-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/AbC123/?igsh=one"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Same Instagram media")
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://instagram.com/p/AbC123/?utm_source=two"),
    );

    const findings = listFindings(dir);

    expect(findings.map((finding) => finding.diagnostics.duplicateGroup?.canonicalFindingId)).toEqual(["a.md", "a.md"]);
    expect(listPublicFindings(dir)).toHaveLength(1);
  });

  it.each([
    ["YouTube", "https://youtu.be/Video123?si=share", "https://www.youtube.com/shorts/Video123?feature=share"],
    ["TikTok", "https://www.tiktok.com/@creator/video/1234567890?is_from_webapp=1", "https://m.tiktok.com/v/1234567890.html?share_app_id=1"],
    ["X", "https://x.com/creator/status/12345?s=20", "https://mobile.twitter.com/another/status/12345?ref_src=twsrc"],
  ])("canonicalizes known %s permalink variants by post identity", (_platform, firstUrl, secondUrl) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "social-variant-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(path.join(findingsDir, "a.md"), SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", firstUrl));
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING.replace("Ponytail agent rubric", "Same social post").replace("https://www.instagram.com/reel/DZmyMFoqCRm/", secondUrl),
    );

    expect(listPublicFindings(dir).map((finding) => finding.id)).toEqual(["a.md"]);
  });

  it("does not collapse source URLs that differ by identity-bearing query parameters", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "identity-query-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.youtube.com/watch?v=alpha&utm_source=x"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Different video")
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.youtube.com/watch?v=beta&utm_source=x")
        .replace("https://github.com/example/ponytail", "https://github.com/example/different-video"),
    );

    const findings = listFindings(dir);

    expect(findings.map((finding) => finding.diagnostics.duplicateGroup)).toEqual([undefined, undefined]);
  });

  it("does not cluster the same tool title from distinct source posts", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "distinct-source-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/first-post/"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/second-post/")
        .replace("https://github.com/example/ponytail", "https://github.com/example/other-ponytail"),
    );

    const findings = listFindings(dir);

    expect(findings.map((finding) => finding.diagnostics.duplicateGroup)).toEqual([undefined, undefined]);
    expect(listPublicFindings(dir)).toHaveLength(2);
  });

  it("does not cluster generic GitHub pages as public artifacts", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "generic-github-page-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/github-topic-one/")
        .replace("https://github.com/example/ponytail", "https://github.com/topics/ai"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Different topic post")
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/github-topic-two/")
        .replace("https://github.com/example/ponytail", "https://github.com/topics/ai"),
    );

    expect(listFindings(dir).map((finding) => finding.diagnostics.duplicateGroup)).toEqual([undefined, undefined]);
  });

  it("keeps a multi-repository collection visible alongside a single-repo finding", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "collection-dedupe-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(path.join(findingsDir, "single.md"), SAMPLE_FINDING);
    fs.writeFileSync(path.join(findingsDir, "collection.md"), SAMPLE_FINDING
      .replace("Ponytail agent rubric", "Three open-source resources")
      .replace("DZmyMFoqCRm", "collection")
      .replace("- Repo: https://github.com/example/ponytail",
        "- [First](https://github.com/example/ponytail)\n- [Second](https://github.com/example/two)\n- [Third](https://github.com/example/three)"));
    fs.writeFileSync(path.join(findingsDir, "slides.md"), SAMPLE_FINDING
      .replace("Ponytail agent rubric", "Two tools featured in slides")
      .replace("DZmyMFoqCRm", "carousel")
      .replace("## Links", "## Source coverage\n\n- Slide 1: https://github.com/example/ponytail\n- Slide 2: https://github.com/example/other\n\n## Links"));
    expect(listPublicFindings(dir).map(finding => finding.filename).sort()).toEqual(["collection.md", "single.md", "slides.md"]);
  });

  it("clusters distinct source posts that resolve to the same public artifact", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "duplicate-artifact-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING.replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/first-artifact-post/"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("Ponytail agent rubric", "Ponytail agent workflow")
        .replace("https://www.instagram.com/reel/DZmyMFoqCRm/", "https://www.instagram.com/reel/second-artifact-post/")
        .replace("https://github.com/example/ponytail", "https://github.com/Example/Ponytail#readme"),
    );

    const findings = listFindings(dir);

    expect(findings.map((finding) => finding.diagnostics.duplicateGroup?.reason)).toEqual(["same public artifact", "same public artifact"]);
    expect(findings.map((finding) => finding.diagnostics.duplicateGroup?.canonicalFindingId)).toEqual(["a.md", "a.md"]);
    expect(listPublicFindings(dir).map((finding) => finding.id)).toEqual(["a.md"]);
  });

  it("annotates duplicate findings by normalized title, creator, and platform when source URL is missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "duplicate-title-findings-"));
    const findingsDir = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(
      path.join(findingsDir, "a.md"),
      SAMPLE_FINDING
        .replace("**Source:** instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)", "**Source:** instagram · Shawn")
        .replace("## Links\n\n- Repo: https://github.com/example/ponytail", "## Links\n\n- (no links found)"),
    );
    fs.writeFileSync(
      path.join(findingsDir, "b.md"),
      SAMPLE_FINDING
        .replace("**Source:** instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)", "**Source:** instagram · Shawn")
        .replace("## Links\n\n- Repo: https://github.com/example/ponytail", "## Links\n\n- (no links found)"),
    );

    const findings = listFindings(dir);

    expect(findings[0].diagnostics.duplicateGroup).toMatchObject({
      count: 2,
      reason: "same title and creator",
    });
    expect(findings[0].diagnostics.duplicateGroup?.id).toBe(findings[1].diagnostics.duplicateGroup?.id);
  });
});

describe("source-aware evidence scoring", () => {
  const parse = (body: string) => parseFindingMarkdown("example.md", body);
  const direct = SAMPLE_FINDING.replace("instagram · [Shawn](https://www.instagram.com/reel/DZmyMFoqCRm/)", "other · [Repo](https://github.com/example/ponytail)");

  it("does not penalize direct text artifacts or count a platform label as a direct source", () => {
    const textOnly = direct.replace(/## What the post showed[\s\S]*?## What it actually is/, "## What it actually is");
    const finding = toPublicFinding(parse(textOnly));
    expect(finding.quality.reasons).toEqual(["repo", "source-backed"]);
    expect(finding.quality.level).toBe("review");
    expect(finding.triage.retryable).toBe(false);
    const mislabeled = parse(textOnly.replace("other · [Repo](https://github.com/example/ponytail)", "github · [Search](https://github.com/search?q=example)"));
    expect(mislabeled.quality.reasons).not.toContain("source-backed");
  });

  it("recalculates public coverage before clamping private ownership adjustments", () => {
    const neutral = (body: string) => body.replace("Target project: ai-memory", "Target project: unknown").replace("#skip", "#watch");
    const sparse = "# A post\n\n## Fit for Sid\n\n- Target project: none\n- Verdict: `#skip`";
    expect(parse(direct).quality.score).toBe(100);
    expect(parse(sparse).quality.score).toBe(0);
    for (const body of [direct, sparse]) {
      expect(toPublicFinding(parse(body)).quality).toEqual(toPublicFinding(parse(neutral(body))).quality);
    }
  });

  it("ignores private URLs, uncertainty and shortlinks when scoring source material", () => {
    const baseline = SAMPLE_FINDING.replace("- Repo: https://github.com/example/ponytail", "");
    const annotated = baseline + "\n- Repo: https://github.com/owner/private\n- Docs: https://example.com\nUnverified. https://t.co/secret\n";
    const a = toPublicFinding(parse(baseline));
    const b = toPublicFinding(parse(annotated));
    expect(b.evidence).toEqual(a.evidence);
    expect(b.quality).toEqual(a.quality);
    expect(b.triage).toEqual(a.triage);
  });

  it.each([
    ["- Identity: unresolved · Basis: unresolved", "source uncertainty"],
    ["- reported: It works (evidence: none)", "claims without citations"],
    ["https://t.co/pending", "unresolved shortlink"],
    ["## Source coverage\n\nOCR returned text for 1 of 3 listed media items.", "incomplete capture"],
  ])("limits a rich capture with %s", (line, reason) => {
    const finding = parse(SAMPLE_FINDING.replace("## Kickstarter guide", line + "\n\n## Kickstarter guide"));
    for (const row of [finding, toPublicFinding(finding)]) {
      expect(row.quality.level).not.toBe("strong");
      expect(row.quality.reasons).toContain(reason);
      if (reason !== "claims without citations") expect(row.triage.retryable).toBe(true);
    }
    if (reason !== "claims without citations") {
      expect(finding.recommendedAction).toBe("Retry");
      expect(toPublicFinding(finding).publicStatus.state).toBe("needs_verification");
    }
  });

  it("does not confuse positive star counts ending in zero with zero stars", () => {
    const replace = (count: number) => parse(SAMPLE_FINDING.replace("GitHub stars: 120", count + " GitHub stars"));
    expect(replace(120).quality.reasons).not.toContain("low repo signal");
    expect(replace(0).quality.reasons).toContain("low repo signal");
    expect(toPublicFinding(replace(0)).quality).toEqual(toPublicFinding(replace(120)).quality);
  });
});

describe("public reading copy", () => {
  const repeated = SAMPLE_FINDING
    .replace("Ponytail is useful as operating-system guidance, not a replacement for Superpowers.",
      "A reusable senior-dev prompt/rubric. It improves signal-to-noise in AI code review.")
    .replace("- GitHub stars:", "- How it compares to alternatives:\n  - (none identified)\n- GitHub stars:")
    .replace("- Repo: https://github.com/example/ponytail", "- (no links found)");

  function readBoth(markdown: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-copy-"));
    try {
      const findings = path.join(dir, "tech-radar", "findings");
      fs.mkdirSync(findings, { recursive: true });
      fs.writeFileSync(path.join(findings, "example.md"), markdown);
      return { detail: getPublicFindingDetail("example.md", dir), original: getFindingDetail("example.md", dir) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("removes exact repeats and placeholders after scoring without changing the archive", () => {
    const { detail, original } = readBoth(repeated);
    expect(original?.markdown).toBe(repeated);
    expect(detail?.finding.quality.reasons).toContain("source uncertainty");
    expect(detail?.sections.tldr).toBe(original?.sections.tldr);
    expect(detail?.sections.shown).toBe(original?.sections.shown);
    expect(detail?.sections.research).toContain("GitHub stars: 120");
    expect(detail?.sections.kickstarter).toBe(original?.sections.kickstarter);
    expect(detail?.markdown).not.toMatch(/^- What:|Why it matters:|How it compares|none identified|no links found|## Links/m);
  });

  it("keeps evidence, extra links and differences in wording", () => {
    const { detail } = readBoth(repeated
      .replace("- Why it matters: It improves", "- Why it matters: No evidence it improves")
      .replace("- (no links found)", "- (no links found)\n- Docs: https://example.com")
      .replace("## Kickstarter guide", "## Research evidence\n\n- reported: No local test (evidence: none)\n\n## Kickstarter guide"));
    expect(detail?.sections.research).toContain("No evidence it improves");
    expect(detail?.sections.links).toContain("https://example.com");
    expect(detail?.markdown).toContain("- reported: No local test (evidence: none)");
  });

  it("leaves ambiguous template headings in source material alone", () => {
    const { detail } = readBoth(repeated.replace("Token usage down", "## Links\nToken usage down"));
    expect(detail?.sections.research).toContain("Why it matters:");
    expect(detail?.markdown).toContain("- (no links found)");
  });
});
