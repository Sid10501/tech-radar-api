import { describe, it, expect } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const FIXTURE_DIR = path.resolve(fileURLToPath(import.meta.url), "../fixtures");

const extractFixture = JSON.parse(
  fs.readFileSync(path.join(FIXTURE_DIR, "extract_youtube.json"), "utf8"),
);

const researchFixture = {
  what: "Zod 4 is a TypeScript-first schema validation library with improved performance.",
  who: "Colin McDonnell (@colinhacks)",
  status: "stable" as const,
  why: "Faster parsing, smaller bundle, better TypeScript inference over Zod 3.",
  comparisons: ["Valibot", "Yup", "io-ts"],
  links: {
    github: "https://github.com/colinhacks/zod",
    docs: "https://zod.dev",
    npm: "https://www.npmjs.com/package/zod",
  },
  kickstarter: "Install with `npm install zod@^4.0.0`. Import `z` and define schemas.",
  viability_signals: {
    github_stars: 32000,
    last_pushed: "2026-04-01T00:00:00Z",
    open_issues: 42,
    license: "MIT",
    archived: false,
  },
};

const implementationFixture = {
  fit_for_owner: "Zod 4 is a direct upgrade for Cross-Tax, which already uses Zod 3.",
  target_project: "Cross-Tax" as const,
  implementation_idea_markdown: "Upgrade the Cross-Tax API input validation layer from Zod 3 to Zod 4. The new `.parse()` is 14x faster and tree-shaking reduces bundle size.\n\n```typescript\nimport { z } from 'zod';\nconst schema = z.object({ amount: z.number() });\n```\n",
  follow_ups: ["Check current Zod version in Cross-Tax", "Run codemods for breaking changes"],
};

describe("composeFinding()", () => {
  it("keeps multi-line Instagram metadata out of the heading and index", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const finding = composeFinding({ extract: { ...extractFixture, title: "Creator | Topic\n## Links\n" + "a".repeat(1600) },
      research: researchFixture, implementation: implementationFixture });
    expect(finding.body.split("\n").slice(0,2)).toEqual(["# Creator | Topic", ""]);
  });
  it("redacts credential URLs before deriving the public filename", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const result = composeFinding({
      extract: { ...extractFixture, title: "https://x.test/?token=syntheticsecret" },
      research: researchFixture, implementation: implementationFixture,
    });
    expect(result.filename).not.toContain("syntheticsecret");
    expect(result.body).not.toContain("syntheticsecret");
    expect(result.filename).toContain("redacted");
  });

  it("does not persist URL credentials from source links or extraction warnings", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const url = "https://www.youtube.com/watch?v=lesson&t=42&mcp_token=synthetic-persist-secret";
    const extract = { ...extractFixture, url, extraction_warnings: [`Failed: ${url}`], source_links: [url] };
    const { body } = composeFinding({ extract, research: researchFixture, implementation: implementationFixture });
    expect(body).not.toContain("synthetic-persist-secret");
    expect(body).toContain("v=lesson&t=42");
    expect(extract.url).toBe(url);
  });

  it("produces a markdown file with all required sections", async () => {
    const { composeFinding } = await import("../src/compose.js");

    const { filename, body } = composeFinding({
      extract: extractFixture,
      research: researchFixture,
      implementation: implementationFixture,
    });

    // filename should be date-prefixed and slugified
    expect(filename).toMatch(/^\d{4}-\d{2}-\d{2}-/);
    expect(filename).toMatch(/\.md$/);

    // All template sections must be present
    expect(body).toContain("## TL;DR");
    expect(body).toContain("## What the post showed");
    expect(body).toContain("## What it actually is");
    expect(body).toContain("## Links");
    expect(body).toContain("## Kickstarter guide");
    expect(body).toMatch(/## Fit for /);
    expect(body).toContain("## Implementation Idea");
    expect(body).toContain("## Follow-ups");

    // Section order: Implementation Idea must come after Fit for …
    const fitIdx = body.search(/## Fit for /);
    const implIdx = body.indexOf("## Implementation Idea");
    const followIdx = body.indexOf("## Follow-ups");
    expect(implIdx).toBeGreaterThan(fitIdx);
    expect(followIdx).toBeGreaterThan(implIdx);

    // Content must come from fixtures
    expect(body).toContain("Zod 4 is a TypeScript-first schema validation library");
    expect(body).toContain("Cross-Tax");
    expect(body).toContain("32,000"); // stars formatted

    // Source metadata
    expect(body).toContain("@colinhacks");
    expect(body).toContain("youtube");

    // Enriched learning evidence
    expect(body).toContain("Extraction path:");
    expect(body).toContain("- yt-dlp:metadata");
    expect(body).toContain("- yt-dlp:subtitles");
    expect(body).toContain("Learning chapters:");
    expect(body).toContain("- 00:00 Why Zod 4 matters");
    expect(body).toContain("- 00:24 Migration notes");
    expect(body).toContain("Source links found:");
    expect(body).toContain("- https://github.com/colinhacks/zod");
    expect(body).toContain("Linked artifacts:");
    expect(body).toContain("- github_repo · linked GitHub repository: https://github.com/colinhacks/zod");
    expect(body).toContain("- docs · documentation site: https://zod.dev/");
    expect(body).not.toContain("## Workflow Audit");
    expect(body).toContain("Top comments:");
    expect(body).toContain("@viewer");
    expect(body).toContain("migration notes");
  });

  it("filename slug is derived from the title", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const { filename } = composeFinding({
      extract: extractFixture,
      research: researchFixture,
      implementation: implementationFixture,
    });
    // Title: "Introducing Zod 4: TypeScript-first schema validation"
    // should produce something like 2026-04-28-introducing-zod-4-typescript-first-schema-validation.md
    expect(filename.toLowerCase()).toContain("zod");
  });

  it("does not let extractor upload_date escape the generated finding filename", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const { filename } = composeFinding({
      extract: {
        ...extractFixture,
        upload_date: "../../INBOX",
      },
      research: researchFixture,
      implementation: implementationFixture,
    });

    expect(filename).toMatch(/^\d{4}-\d{2}-\d{2}-/);
    expect(filename).not.toContain("/");
    expect(filename).not.toContain("..");
  });

  it("preserves extraction warnings in the source-evidence section", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const { body } = composeFinding({
      extract: {
        ...extractFixture,
        visual_text: null,
        extraction_warnings: [
          "Vision OCR skipped: OPENAI_API_KEY is not configured",
          "Only carousel metadata was available",
        ],
      },
      research: researchFixture,
      implementation: implementationFixture,
    });

    expect(body).toContain("Extraction warnings:");
    expect(body).toContain("- Vision OCR skipped: OPENAI_API_KEY is not configured");
    expect(body).toContain("- Only carousel metadata was available");
  });

  it("persists shortlink expansion status, final host, and reason", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const { body } = composeFinding({
      extract: {
        ...extractFixture,
        shortlink_expansions: [{
          sourceUrl: "https://t.co/abc123",
          expandedUrl: "https://github.com/acme/tool",
          finalHost: "github.com",
          status: "resolved",
          reason: "expanded",
          redirectCount: 1,
        }],
      },
      research: researchFixture,
      implementation: implementationFixture,
    });

    expect(body).toContain("Shortlink expansions:");
    expect(body).toContain("- resolved · github.com · expanded · 1 redirect: https://t.co/abc123 → https://github.com/acme/tool");
  });

  it("adds a workflow audit section for agent workflow artifacts", async () => {
    const { composeFinding } = await import("../src/compose.js");

    const { body } = composeFinding({
      extract: {
        ...extractFixture,
        linked_artifacts: [
          {
            url: "https://github.com/kunchenguid/no-mistakes",
            type: "validation_gate",
            role: "pre-push validation gate",
          },
          {
            url: "https://github.com/kunchenguid/lavish-axi",
            type: "interactive_planning",
            role: "interactive planning artifact",
          },
        ],
      },
      research: researchFixture,
      implementation: implementationFixture,
    });

    expect(body).toContain("## Workflow Audit");
    expect(body).toContain("Workflow type: agentic engineering workflow");
    expect(body).toContain("Validation gates:");
    expect(body).toContain("Planning artifacts:");
  });
});

describe("composeFinding() display header", () => {
  it("writes a Display header when research provides display fields", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const { body } = composeFinding({
      extract: extractFixture,
      research: {
        ...researchFixture,
        display_name: "Zod 4 — schema validation",
        display_summary: "TypeScript-first validation library with faster parsing than Zod 3.",
      },
      implementation: implementationFixture,
    });
    expect(body).toContain(
      "**Display:** Zod 4 — schema validation — TypeScript-first validation library with faster parsing than Zod 3.",
    );
  });

  it("omits the Display header when research display fields are absent", async () => {
    const { composeFinding } = await import("../src/compose.js");
    const { body } = composeFinding({
      extract: extractFixture,
      research: researchFixture,
      implementation: implementationFixture,
    });
    expect(body).not.toContain("**Display:**");
  });
});

it('persists unknown metrics, evidence provenance, and pseudocode labels without upgrading legacy claims', async () => {
  const { composeFinding } = await import('../src/compose.js');
  const { body } = composeFinding({ extract: extractFixture, implementation: implementationFixture,
    research: { ...researchFixture, viability_signals: { ...researchFixture.viability_signals, github_stars: null, archived: null }, claims: [{ statement: 'Runs on Python.', status: 'source_verified', evidence_ids: ['readme'], quoted_text: 'Runs on Python.' }], evidence: [{ id: 'readme', kind: 'readme', url: 'https://github.com/acme/tool/blob/main/README.md', retrieved_at: '2026-09-12T00:00:00Z', published_at: null, excerpt: 'Runs on Python.' }] } });
  expect(body).toContain('GitHub stars: unknown'); expect(body).toContain('Archived: unknown');
  expect(body).toContain('source_verified'); expect(body).toContain('retrieved 2026-09-12');
  expect(body).toContain('Pseudocode / untested proposal'); expect(body).toContain('General descriptions are reported');
});

it("preserves ordered slide evidence and a separate private brainstorm", async () => {
  const { composeFinding } = await import("../src/compose.js");
  const { body } = composeFinding({
    extract: { ...extractFixture, platform: "instagram", url: "https://www.instagram.com/p/example/?img_index=7",
      instagram_capture: { kind: "enumerated", slides: [{ index: 1, status: "ocr", text: "Humanizer" }, { index: 2, status: "unavailable", text: null }] } },
    research: researchFixture, implementation: { ...implementationFixture, standalone_idea: { title: "Compare edits", problem: "Draft reviews take time.", prototype: "Review one draft", question: "Does it save time?", successCriteria: "Save five minutes." } },
  });
  expect(body).toContain("1 of 2 listed media items");
  expect(body).toContain("[Slide 2](https://www.instagram.com/p/example/?img_index=2)");
  expect(body).toContain("### Standalone build idea");
});

it("renders TikTok photo ordinals without inventing Instagram-style slide links", async () => {
  const { composeFinding } = await import("../src/compose.js");
  const { body } = composeFinding({
    extract: { ...extractFixture, platform: "tiktok", url: "https://vt.tiktok.com/example",
      photo_capture: { kind: "enumerated", slides: [{ index: 1, status: "ocr", text: "ERPNext" }] } },
    research: researchFixture, implementation: implementationFixture,
  });
  expect(body).toContain("OCR returned text for 1 of 1 listed media items.");
  expect(body).toContain("- Slide 1 · ocr: ERPNext");
  expect(body).not.toContain("img_index");
});

it("retains a bounded owner-only capture beyond the public excerpt", async () => {
  const { composeFinding } = await import("../src/compose.js");
  const { getFindingDetail, getPublicFindingDetail } = await import("../src/findings.js");
  const { tmpdir } = await import("node:os");
  const transcript = "x".repeat(410) + "\n## Retry history\nPRIVATE_TRANSCRIPT" + "z".repeat(16000);
  const { filename, body } = composeFinding({
    extract: { ...extractFixture, transcript, transcript_source: "subs" },
    research: researchFixture, implementation: implementationFixture,
  });
  const root = fs.mkdtempSync(path.join(tmpdir(), "extended-capture-"));
  try {
    const findingsDir = path.join(root, "tech-radar", "findings");
    fs.mkdirSync(findingsDir, { recursive: true });
    fs.writeFileSync(path.join(findingsDir, filename), body);
    const privateDetail = getFindingDetail(filename, root);
    expect(privateDetail?.sections.extendedCapture).toContain("PRIVATE_TRANSCRIPT");
    expect(privateDetail?.sections.extendedCapture).toContain("16000 of " + transcript.length);
    const publicDetail = getPublicFindingDetail(filename, root);
    expect(publicDetail).toBeTruthy();
    expect(JSON.stringify(publicDetail)).not.toContain("PRIVATE_TRANSCRIPT");
    const historical = body.split("## Fit for ")[0] + "\n## Retry history\n\nPrevious attempt.\n\n## Extended capture\n\n> PRIVATE_TRANSCRIPT";
    fs.writeFileSync(path.join(findingsDir, filename), historical);
    const recovered = getPublicFindingDetail(filename, root);
    expect(recovered?.sections.retryHistory).toContain("Previous attempt");
    expect(JSON.stringify(recovered)).not.toContain("PRIVATE_TRANSCRIPT");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("uses one sentence for identical what and why fields and omits empty alternatives", async () => {
  const { composeFinding } = await import("../src/compose.js");
  const { body } = composeFinding({
    extract: extractFixture,
    research: { ...researchFixture, why: "  " + researchFixture.what, comparisons: [" "] },
    implementation: implementationFixture,
  });
  expect(body.split("## TL;DR")[1].split("## What the post showed")[0].trim()).toBe(researchFixture.what);
  expect(body).not.toMatch(/How it compares to alternatives|none identified/);
  expect(body).toContain("GitHub stars: 32,000");
  expect(body).toContain("This trial has not been run.");
});

it("does not conflate a claim with its limitation or drop sourced alternatives", async () => {
  const { composeFinding } = await import("../src/compose.js");
  const { body } = composeFinding({
    extract: extractFixture,
    research: { ...researchFixture, what: "The demo shows subtitles.", why: "The demo shows subtitles. It does not measure delay." },
    implementation: implementationFixture,
  });
  expect(body.split("## TL;DR")[1].split("## What the post showed")[0]).toContain("It does not measure delay.");
  expect(body).toContain("- How it compares to alternatives:\n  - Valibot\n  - Yup\n  - io-ts\n- GitHub stars:");
});

it("shows independent options without crediting them to the creator or changing source quality",async()=>{
  const {composeFinding}=await import("../src/compose.js");
  const {getPublicFindingDetail,parseFindingMarkdown}=await import("../src/findings.js");
  const os=await import("node:os");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"radar-alternative-"));
  const folder=path.join(dir,"tech-radar","findings");
  const url="https://github.com/example/other-tool";
  const input={
    extract:{...extractFixture, platform:"instagram",url:"https://www.instagram.com/reel/demo/",title:"Video by demo",caption:"Comment SKILLS and I'll DM you the link",transcript:"Find agent skills in a directory",visual_text:null,source_links:[],linked_artifacts:[]},
    research:{...researchFixture,links:{github:null,docs:null,npm:null},comparisons:[],kickstarter:"Compare the first three results."},
    implementation:implementationFixture,
  };
  try{
    fs.mkdirSync(folder,{recursive:true});
    const {filename,body}=composeFinding({...input,publicAlternatives:[{name:"Public guide",url,reason:"A similar workflow."}]});
    const baseline=parseFindingMarkdown(filename,composeFinding(input).body);
    const actual=parseFindingMarkdown(filename,body);
    expect(actual.evidence).toEqual(baseline.evidence);
    expect(actual.quality).toEqual(baseline.quality);
    expect(actual.triage).toEqual(baseline.triage);
    expect(actual.diagnostics.publicArtifactKey).toBeUndefined();
    expect(actual.evidence.repo).toBe(false);
    fs.writeFileSync(path.join(folder,filename),body);
    const detail=getPublicFindingDetail(filename,dir)!;
    expect(detail.sections.publicAlternatives).toContain(url);
    expect(detail.sections.kickstarter).not.toContain(url);
    expect(detail.sections.links).not.toContain(url);
    expect(detail.markdown).not.toContain("Cross-Tax");
    fs.writeFileSync(path.join(folder,filename),body.replace("## Fit for", "## Extended capture\n\n## Public alternatives\nprivate text\n\n## Fit for"));
    expect(getPublicFindingDetail(filename,dir)?.markdown).not.toContain("private text");
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
