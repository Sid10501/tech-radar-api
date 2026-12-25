import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { registerLabRoutes } from "../src/labRoutes.js";
import { LabConflictError, LabStore } from "../src/lab.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { executePlan } from "../src/burndown/execute.js";
import { attemptedFindingIds, listBurndownCandidates, sectionText } from "../src/burndown/pick.js";
import { planExperiment, type BurndownPlan } from "../src/burndown/plan.js";
import { LabClient, recordExperiment } from "../src/burndown/record.js";

const finding = (title: string, saved: string, verdict: string, kickstarter: string) => `# ${title}

**Source:** other · [x](https://github.com/test/example-${title})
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

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function aiMemory(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burndown-mem-"));
  dirs.push(dir);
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

  it("keeps published #try-soon guides with concrete commands, oldest first", () => {
    const dir = aiMemory({
      "new.md": finding("New", "20261201", "#try-soon", commands),
      "old.md": finding("Old", "20250101", "#try-soon", commands),
      "prose.md": finding("Prose", "20240101", "#try-soon", prose),
      "skip.md": finding("Skip", "20240101", "#skip", commands),
      "short.md": finding("Short", "20240101", "#try-soon", "npm i"),
    });
    expect(listBurndownCandidates(dir, new Set()).map(c => c.filename)).toEqual(["old.md", "new.md"]);
    expect(listBurndownCandidates(dir, new Set(["old.md"])).map(c => c.filename)).toEqual(["new.md"]);
  });

  it("excludes private, superseded, ambiguous, templated and weak guides", () => {
    const dir = aiMemory({
      "private.md": finding("Private", "20260101", "#try-soon", commands) + "\n**Visibility:** private",
      "old.md": finding("Old", "20260101", "#try-soon", commands) + "\nThis correction supersedes the earlier instructions.",
      "mixed.md": finding("Mixed", "20260101", "#try-soon", commands) + "- Verdict: #skip",
      "template.md": finding("Template", "20260101", "#try-soon", "Pseudocode / untested proposal. " + commands),
      "weak.md": finding("Weak", "20260101", "#try-soon", commands).replace("github.com/test/example-Weak", "example.com"),
      "secret.md": finding("Secret", "20260101", "#try-soon", commands + " https://example.org/?token=SECRET"),
    });
    expect(listBurndownCandidates(dir, new Set())).toEqual([]);
  });

  it("requires matching public content before planning and sends no token to the public route", async () => {
    const [candidate] = listBurndownCandidates(aiMemory({ "a.md": finding("A", "20260101", "#try-soon", commands) }), new Set());
    const details = { finding: { filename: "a.md", isPrivate: false, applied: null, displayTitle: candidate.title,
      publicStatus: { state: "published", publishable: true } }, sections: { kickstarter: commands } };
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json(details));
    const client = new LabClient({ baseUrl: "https://example.org", token: "token", fetchImpl });
    expect(await client.published(candidate)).toBe(true);
    expect(fetchImpl.mock.calls[0][1]?.headers).toBeUndefined();
    expect(await client.published({ ...candidate, kickstarter: "Unpublished instructions" })).toBe(false);
    details.finding.publicStatus.state = "needs_verification";
    expect(await client.published(candidate)).toBe(false);
    await expect(client.state()).rejects.toThrow();
  });

  it("protects owner decisions, dangling links, planned and independently linked briefs", () => {
    const review = { decision: "Try", briefId: null, updatedAt: new Date().toISOString() };
    const done = attemptedFindingIds({
      reviews: [{ ...review, findingId: "a.md", decision: "Dismiss" }, { ...review, findingId: "b.md", decision: "Bookmark" },
        { ...review, findingId: "c.md", briefId: "1" }, { ...review, findingId: "d.md", briefId: "missing" },
        { ...review, findingId: "free.md" }],
      briefs: [{ findingIds: ["c.md", "e.md"] }],
    });
    expect([...done].sort()).toEqual(["a.md", "b.md", "c.md", "d.md", "e.md"]);
  });

  it("reads a section up to the next heading", () => {
    expect(sectionText("## A\none\n## Kickstarter guide\ntwo\nthree\n## Next\nx", "Kickstarter guide")).toBe("two\nthree");
  });
});

describe("planning", () => {
  it("validates the model's JSON and wraps the kickstarter as untrusted", async () => {
    const create = vi.fn().mockResolvedValue({ content: [{ type: "text", text: JSON.stringify(plan().plan) }] });
    const result = await planExperiment({ filename: "a.md", title: "A", saved: null, kickstarter: "npm i thing", commandHints: 1 },
      { client: { messages: { create } } as never, model: "m" });
    expect(result.plan.check?.run).toBe("grep -q hi hello.txt");
    expect(create.mock.calls[0][0].messages[0].content).toContain("UNTRUSTED");
  });

  it("rejects a runnable plan without a check", async () => {
    const create = vi.fn().mockResolvedValue({ content: [{ type: "text", text: JSON.stringify({ ...plan().plan, check: null }) }] });
    await expect(planExperiment({ filename: "a.md", title: "A", saved: null, kickstarter: "k", commandHints: 0 },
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
  const evidenceUrl = "https://github.com/o/r/actions/runs/1";
  const result = { findingId: "a.md", status: "passed" as const, summary: "Passed",
    startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), steps: [] };
  const payload = { expectedUpdatedAt: null, question: "Does it work?", successCriteria: "It works",
    status: "passed", result: "Passed", evidenceUrl };
  const review = { decision: "Try", rationale: "Owner", projectSlug: "radar", expectedUpdatedAt: null };
  const article = finding("A", "20260101", "#try-soon", "Run `npm test` inside the demo folder to confirm it works.");

  it("records exactly one private result through the authenticated endpoint and leaves applied alone", async () => {
    const dir = aiMemory({ "a.md": article });
    vi.stubEnv("AI_MEMORY_LOCAL_DIR", dir);
    const store = new LabStore(dir);
    const app = Fastify();
    registerLabRoutes(app, store, req => req.headers.authorization === "Bearer token", undefined,
      async () => ({ title: "A", summary: "Summary" }));
    const url = "/api/lab/reviews/a.md/burndown";
    const headers = { authorization: "Bearer token" };
    const fetchImpl = vi.fn(async (url: URL, init: RequestInit) => {
      const response = await app.inject({ url: url.pathname, method: init.method as "GET" | "POST",
        headers: init.headers as Record<string, string>, payload: init.body as string });
      return new Response(response.body, { status: response.statusCode });
    });
    const client = new LabClient({ baseUrl: "https://radar.example", token: "token", fetchImpl: fetchImpl as never });
    try {
      expect((await app.inject({ url, method: "POST", payload })).statusCode).toBe(401);
      expect((await app.inject({ url, headers, method: "POST", payload: { ...payload, visibility: "public" } })).statusCode).toBe(400);
      const candidate = listBurndownCandidates(dir, new Set())[0];
      const planned = plan();
      const guard = client.guard(planned, candidate, await client.state());
      expect(await recordExperiment(client, planned, result, evidenceUrl, candidate, guard)).toBe(true);
      expect((await app.inject({ url, headers, method: "POST", payload })).statusCode).toBe(409);
      expect(store.read().briefs).toMatchObject([{ visibility: "private", experiment: { status: "passed", result: "[burndown bot] Passed", evidenceUrls: [evidenceUrl] } }]);
      expect(store.publicFeed().briefs).toEqual([]);
      expect(fs.existsSync(path.join(dir, "tech-radar", "applied.json"))).toBe(false);
      fs.writeFileSync(path.join(dir, "tech-radar", "findings", "a.md"), article + "\nVisibility: private");
      expect((await app.inject({ url, headers, method: "POST", payload })).statusCode).toBe(409);
    } finally { await app.close(); }
  });

  it("skips an owner edit during execution, even when their decision is still Try", async () => {
    const dir = aiMemory({ "a.md": article });
    const store = new LabStore(dir);
    const candidate = listBurndownCandidates(dir, new Set())[0];
    const fetchImpl = vi.fn(async () => Response.json(store.read()));
    const client = new LabClient({ baseUrl: "https://radar.example", token: "token", fetchImpl });
    const planned = plan();
    const before = store.saveReview("a.md", review);
    const guard = client.guard(planned, candidate, store.read());
    store.saveReview("a.md", { ...review, expectedUpdatedAt: before.updatedAt, rationale: "Changed" });
    expect(await recordExperiment(client, planned, result, evidenceUrl, candidate, guard)).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(() => store.recordBurndown("a.md", { title: "A", summary: "" },
      { ...payload, expectedUpdatedAt: before.updatedAt })).toThrow(LabConflictError);
  });

  it("refuses to reuse a planned experiment or reverse a protected decision", () => {
    const store = new LabStore(aiMemory({}));
    const finding = { title: "A", summary: "" };
    for (const decision of ["Dismiss", "Bookmark", "Try"]) {
      const id = decision + ".md";
      store.saveReview(id, { ...review, decision });
      if (decision === "Try") store.createFindingExperiment(id, { title: "Test", problem: "Owner", question: "Q", successCriteria: "S" });
      const before = store.read();
      expect(() => store.recordBurndown(id, finding, { ...payload, expectedUpdatedAt: store.review(id)?.updatedAt })).toThrow(LabConflictError);
      expect(store.read()).toEqual(before);
    }
  });
});
