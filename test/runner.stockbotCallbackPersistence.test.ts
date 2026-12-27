import { afterEach, describe, expect, it, vi } from "vitest";

const gitMocks = vi.hoisted(() => ({
  options: [] as Array<Record<string, unknown>>,
  updateInbox: vi.fn(),
  setupSshKey: vi.fn(() => "/tmp/callback-deploy-key"),
}));

vi.mock("../src/git.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/git.js")>();
  return {
    ...actual,
    setupSshKey: gitMocks.setupSshKey,
    AiMemoryRepo: class {
      constructor(options: Record<string, unknown>) { gitMocks.options.push(options); }
      async init() {}
      async pullLatest() {}
      updateInbox = gitMocks.updateInbox;
      async commitAndPush() {}
    },
  };
});

import { applyStockBotCompletion, registerPipelineRun } from "../src/runner.js";

describe("StockBot callback persistence", () => {
  afterEach(() => {
    delete process.env["AI_MEMORY_REPO"];
    delete process.env["AI_MEMORY_LOCAL_DIR"];
    delete process.env["GIT_DEPLOY_KEY_B64"];
    gitMocks.options.length = 0;
    gitMocks.setupSshKey.mockClear();
    gitMocks.updateInbox.mockClear();
  });

  it.each([
    ["completed", "partial"],
    ["partial", "partial"],
    ["needs_review", "needs_review"],
    ["failed", "failed"],
    ["canceled", "skipped"],
  ] as const)("persists a %s callback on a mixed run with failed research", async (status, expected) => {
    process.env["AI_MEMORY_REPO"] = "fixture";
    process.env["AI_MEMORY_LOCAL_DIR"] = "/tmp/callback-ai-memory";
    const run = registerPipelineRun(`https://youtu.be/mixed-${status}-${Date.now()}`, { intent: "auto" });
    run.classification = { category: "mixed", confidence: 1, reasons: [] };
    run.processedBranches = ["finance"];
    run.status = "partial";
    run.downstreamAnalysisId = "mixed-analysis";
    run.error = "Technology branch failed (research agent did not produce a valid answer)";

    await applyStockBotCompletion({
      eventId: "mixed-event", runId: run.id, analysisId: "mixed-analysis", status, results: [],
    });

    expect(run).toMatchObject({ status: expected, downstreamStatus: status });
    expect(gitMocks.updateInbox).toHaveBeenCalledWith(expect.objectContaining({ status: expected }));
    if (status === "completed") {
      expect(gitMocks.updateInbox).toHaveBeenCalledWith(expect.objectContaining({
        error: "Technology branch failed (research agent did not produce a valid answer)",
      }));
    }
  });

  it("recognizes a technology failure restored from the inbox without branch metadata", async () => {
    const run = registerPipelineRun(`https://youtu.be/legacy-mixed-${Date.now()}`);
    run.status = "partial";
    run.downstreamAnalysisId = "legacy-analysis";
    run.error = "Technology branch failed (agent did not produce a valid answer)";
    await applyStockBotCompletion({
      eventId: "legacy-event", runId: run.id, analysisId: "legacy-analysis", status: "completed", results: [],
    });
    expect(run.status).toBe("partial");
  });

  it("configures the callback checkout with the deploy key", async () => {
    process.env["AI_MEMORY_REPO"] = "git@github.com:example/ai-memory.git";
    process.env["AI_MEMORY_LOCAL_DIR"] = "/tmp/callback-ai-memory";
    process.env["GIT_DEPLOY_KEY_B64"] = Buffer.from("private key").toString("base64");
    const run = registerPipelineRun(`https://youtu.be/callback-key-${Date.now()}`, { intent: "finance" });
    run.downstreamAnalysisId = "callback-key-analysis";
    run.status = "downstream_pending";

    await applyStockBotCompletion({
      eventId: "callback-key-event",
      runId: run.id,
      analysisId: "callback-key-analysis",
      status: "completed",
      detailUrl: null,
      results: [],
      error: null,
    });

    expect(gitMocks.setupSshKey).toHaveBeenCalledWith(process.env["GIT_DEPLOY_KEY_B64"]);
    expect(gitMocks.options).toContainEqual(expect.objectContaining({ sshKeyPath: "/tmp/callback-deploy-key" }));
  });
});
