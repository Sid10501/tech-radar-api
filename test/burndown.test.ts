import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { executePlan } from "../src/burndown/execute.js";
import { attemptedFindingIds, listBurndownCandidates, sectionText } from "../src/burndown/pick.js";
import { planExperiment, type BurndownPlan } from "../src/burndown/plan.js";
import { LabClient, appliedEntryFor, recordExperiment, writeAppliedEntry } from "../src/burndown/record.js";

const finding = (title: string, saved: string, verdict: string, kickstarter: string) => `# ${title}

**Source:** other · [x](https://example.com)
**Saved:** ${saved}
**Tags:** other

## TL;DR

Something.

## Kickstarter guide

${kickstarter}

## Fit for Sid

- Target project: tech-radar-api
- Verdict: \`${verdict}\`
`;

function aiMemory(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burndown-mem-"));
  fs.mkdirSync(path.join(dir, "tech-radar", "findings"), { recursive: true });
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, "tech-radar", "findings", name), body);
  return dir;
}

const plan = (overrides: Partial<BurndownPlan["plan"]> = {}): BurndownPlan => ({
  findingId: "a.md", title: "A", createdAt: new Date().toISOString(), model: "test",
  plan: { runnable: true, skipReason: null, question: "Does it work?", successCriteria: "hello.txt says hi",
    steps: [{ name: "write", run: "echo hi > hello.txt" }], check: { name: "read", run: "grep -q hi hello.txt" }, ...overrides },
});

describe("picking", () => {
  const prose = "Read the docs and think about how it fits your workflow before trying anything at all.";
  const commands = "Run `npx create-thing@latest demo` and then `npm test` inside the demo folder to confirm.";

  it("keeps plain #try-soon findings with a kickstarter, commands first then oldest", () => {
    const dir = aiMemory({
      "new.md": finding("New", "20261201", "#try-soon", commands),
      "old.md": finding("Old", "20250101", "#try-soon", commands),
      "prose.md": finding("Prose", "20240101", "#try-soon", prose),
      "skip.md": finding("Skip", "20240101", "#skip", commands),
      "short.md": finding("Short", "20240101", "#try-soon", "npm i"),
    });
    expect(listBurndownCandidates(dir, new Set()).map(c => c.filename)).toEqual(["old.md", "new.md", "prose.md"]);
    expect(listBurndownCandidates(dir, new Set(["old.md"])).map(c => c.filename)).toEqual(["new.md", "prose.md"]);
  });

  it("treats dismissed findings and finished experiments as attempted", () => {
    const done = attemptedFindingIds({
      reviews: [{ findingId: "a.md", decision: "Dismiss", briefId: null }, { findingId: "b.md", decision: "Try", briefId: "1" },
        { findingId: "c.md", decision: "Try", briefId: "2" }],
      briefs: [{ id: "1", experiment: { status: "failed" } }, { id: "2", experiment: { status: "planned" } }],
    });
    expect([...done].sort()).toEqual(["a.md", "b.md"]);
  });

  it("reads a section up to the next heading", () => {
    expect(sectionText("## A\none\n## Kickstarter guide\ntwo\nthree\n## Next\nx", "Kickstarter guide")).toBe("two\nthree");
  });
});

describe("planning", () => {
  it("validates the model's JSON and wraps the kickstarter as untrusted", async () => {
    const create = vi.fn().mockResolvedValue({ content: [{ type: "text", text: JSON.stringify(plan().plan) }] });
    const result = await planExperiment({ filename: "a.md", title: "A", saved: null, targetProject: "x", kickstarter: "npm i thing", commandHints: 1 },
      { client: { messages: { create } } as never, model: "m" });
    expect(result.plan.check?.run).toBe("grep -q hi hello.txt");
    expect(create.mock.calls[0][0].messages[0].content).toContain("UNTRUSTED");
  });

  it("rejects a runnable plan without a check", async () => {
    const create = vi.fn().mockResolvedValue({ content: [{ type: "text", text: JSON.stringify({ ...plan().plan, check: null }) }] });
    await expect(planExperiment({ filename: "a.md", title: "A", saved: null, targetProject: "x", kickstarter: "k", commandHints: 0 },
      { client: { messages: { create } } as never })).rejects.toThrow();
  });
});

describe("executing", () => {
  it("passes when every step and the check succeed in a fresh git repo", () => {
    const result = executePlan(plan({ steps: [{ name: "git", run: "git rev-parse --is-inside-work-tree && echo hi > hello.txt" }] }));
    expect(result.status).toBe("passed");
    expect(result.steps).toHaveLength(3);
  });

  it("fails on the first failing step and does not leak parent env", () => {
    process.env["BURNDOWN_TEST_SECRET"] = "s3cret";
    const result = executePlan(plan({ steps: [{ name: "env", run: "test -z \"${BURNDOWN_TEST_SECRET:-}\" && exit 3" }] }));
    delete process.env["BURNDOWN_TEST_SECRET"];
    expect(result.status).toBe("failed");
    expect(result.summary).toContain("exited 3");
  });

  it("marks unrunnable plans inconclusive without running anything", () => {
    const result = executePlan(plan({ runnable: false, skipReason: "Needs a TV", steps: [], check: null }));
    expect(result).toMatchObject({ status: "inconclusive", steps: [] });
    expect(result.summary).toContain("Needs a TV");
  });

  it("times out long steps", () => {
    const result = executePlan(plan({ steps: [{ name: "slow", run: "sleep 5" }] }), { stepTimeoutMs: 1_000 });
    expect(result.status).toBe("failed");
    expect(result.steps[1].timedOut).toBe(true);
  });
});

describe("recording", () => {
  it("saves a Try review, creates the experiment and completes it with evidence", async () => {
    const brief = { id: "b1", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", title: "A", problem: "p",
      workarounds: [], disagreements: [], existingSolutions: [], projectSlug: null, findingIds: ["a.md"], evidenceIds: [], visibility: "private",
      experiment: { question: "q", successCriteria: "s", status: "planned", result: null, evidenceUrls: [] } };
    const calls: Array<{ method: string; url: string; body?: any }> = [];
    const fetchImpl = vi.fn(async (url: URL, init: RequestInit) => {
      calls.push({ method: init.method!, url: url.pathname, body: init.body ? JSON.parse(init.body as string) : undefined });
      const body = init.method === "GET" ? { review: null } : init.method === "POST" ? { brief } : init.method === "PATCH" ? { brief: { ...brief, updatedAt: "x" } } : { review: {} };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const client = new LabClient({ baseUrl: "https://radar.example", token: "t", fetchImpl: fetchImpl as never });
    const result = executePlan(plan());
    await recordExperiment(client, plan(), result, "https://github.com/o/r/actions/runs/1");
    expect(calls.map(c => c.method)).toEqual(["GET", "PUT", "POST", "PATCH"]);
    expect(calls[1].body).toMatchObject({ decision: "Try", expectedUpdatedAt: null });
    expect(calls[3].body).toMatchObject({ expectedUpdatedAt: brief.updatedAt, title: "A",
      experiment: { status: "passed", evidenceUrls: ["https://github.com/o/r/actions/runs/1"] } });
    expect(calls[3].body.id).toBeUndefined();
  });

  it("adds passes to applied.json without overwriting a human entry", () => {
    const dir = aiMemory({});
    const result = executePlan(plan());
    expect(writeAppliedEntry(dir, "a.md", appliedEntryFor(plan(), result, "https://e.example/1"))).toBe(true);
    expect(writeAppliedEntry(dir, "a.md", appliedEntryFor(plan(), result, "https://e.example/2"))).toBe(false);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, "tech-radar", "applied.json"), "utf8"));
    expect(saved["a.md"]).toMatchObject({ link: "https://e.example/1" });
    expect(saved["a.md"].note).toMatch(/^\[burndown bot\]/);
  });
});
