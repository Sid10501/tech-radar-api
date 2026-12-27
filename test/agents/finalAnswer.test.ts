import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runResearch } from "../../src/agents/research.js";
import { runImplementation } from "../../src/agents/implementation.js";
import { readAiMemory } from "../../src/tools/ai_memory.js";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));
vi.mock("../../src/tools/ai_memory.js", () => ({
  readAiMemory: vi.fn(async () => "fixture context"),
  defaultMemoryDir: () => "test/fixtures/ai_memory_min",
  readProjectManifests: async () => [],
}));
vi.mock("../../src/githubGrounding.js", () => ({
  lookupGithubGrounded: async (repo: string) => ({
    repo, signals: { github_stars: 7, last_pushed: null, open_issues: null, license: null, archived: null },
    evidence: { id: "metadata", kind: "metadata", url: "https://github.com/colinhacks/zod",
      retrieved_at: "2026-12-27T00:00:00Z", published_at: null, excerpt: "Metadata only" },
  }),
}));

const extract = JSON.parse(fs.readFileSync(new URL("../fixtures/extract_youtube.json", import.meta.url), "utf8"));
const research = {
  what: "Zod validates input.", who: "unknown", status: "stable" as const, why: "Reject bad data.",
  comparisons: [], links: { github: "https://github.com/colinhacks/zod", docs: null, npm: null },
  kickstarter: "Check one sample.",
  viability_signals: { github_stars: 999, last_pushed: null, open_issues: null, license: null, archived: null },
};
const implementation = {
  fit_for_owner: "Useful.", target_project: "StockBot", implementation_idea_markdown: "Test a sample.", follow_ups: [],
};
const invalid = { stop_reason: "end_turn", content: [{ type: "text", text: '{"private":"details"}' }] };
const tool = (name: string, input: unknown) => ({ type: "tool_use", id: "tool_" + name, name, input });
const use = (...content: ReturnType<typeof tool>[]) => ({ stop_reason: "tool_use", content });
const runImpl = () => runImplementation(extract, research, "/tmp");

describe("structured answer recovery", () => {
  beforeEach(() => { create.mockReset(); vi.clearAllMocks(); });

  it("recovers invalid research via the draft schema and grounds claims against collected evidence", async () => {
    create.mockResolvedValueOnce(use(tool("github_lookup", { repo: "colinhacks/zod" })))
      .mockResolvedValueOnce(invalid)
      .mockResolvedValueOnce(use(tool("submit_research", { ...research, claims: [
        { statement: "Fast", status: "source_verified", quoted_text: "Fast", evidence_ids: ["metadata"] },
      ] }))).mockResolvedValue(invalid);
    const result = await runResearch(extract);
    expect(result.viability_signals.github_stars).toBe(7);
    expect(result.claims?.[0].status).toBe("reported");
    expect(create).toHaveBeenCalledTimes(3);
    const request = create.mock.calls[2][0];
    expect(request.tool_choice).toMatchObject({ type: "tool", name: "submit_research", disable_parallel_tool_use: true });
    expect(request.tools).toContainEqual(expect.objectContaining({
      name: "submit_research", input_schema: expect.objectContaining({ required: expect.arrayContaining(["what", "links"]) }),
    }));
    expect(request.messages.at(-1).role).toBe("user");
  });

  it("recovers when the fresh, tool-free reply after an empty turn is also malformed", async () => {
    create.mockResolvedValueOnce({ stop_reason: "end_turn", content: [] })
      .mockResolvedValueOnce(invalid)
      .mockResolvedValueOnce(use(tool("submit_research", research)));
    expect((await runResearch(extract)).what).toBe(research.what);
    expect(create.mock.calls[1][0].tools).toBeUndefined();
    expect(create.mock.calls[2][0].tool_choice.name).toBe("submit_research");
  });

  it("retries truncated implementation without replaying partial tools or executing mixed answer calls", async () => {
    const memory = tool("read_ai_memory", { path: "GLOBAL_MEMORY.md" });
    const final = tool("submit_implementation", implementation);
    create.mockResolvedValueOnce(use(memory))
      .mockResolvedValueOnce({ ...use(tool("partial", {})), stop_reason: "max_tokens" })
      .mockResolvedValueOnce(use(memory, { ...final, input: { ...implementation, target_project: "wrong" } }))
      .mockResolvedValueOnce(use(final)).mockResolvedValue(invalid);
    expect(await runImpl()).toEqual(implementation);
    expect(readAiMemory).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(4);
    const request = create.mock.calls[2][0];
    expect(request.tool_choice).toMatchObject({ type: "tool", name: final.name, disable_parallel_tool_use: true });
    expect(request.tools).toContainEqual(expect.objectContaining({
      name: final.name, input_schema: expect.objectContaining({ required: expect.arrayContaining(["fit_for_owner"]) }),
    }));
    expect(JSON.stringify(request.messages)).toContain("fixture context");
    expect(JSON.stringify(request.messages)).not.toContain("tool_partial");
    expect(request.messages.at(-1).role).toBe("user");
  });

  it.each([
    ["Research", () => runResearch(extract), "submit_research"],
    ["Implementation", runImpl, "submit_implementation"],
  ] as const)("%s rejects invalid structured answers within two retries", async (stage, run, name) => {
    create.mockResolvedValueOnce(invalid).mockResolvedValue(use(tool(name, { private: "secret" })));
    await expect(run()).rejects.toThrow(new RegExp(stage + " agent did not return valid JSON"));
    expect(create).toHaveBeenCalledTimes(3);
  });

  it.each([() => runResearch(extract), runImpl])("stops on refusal without retrying or using its content", async (run) => {
    create.mockResolvedValue({ stop_reason: "refusal", content: [{ type: "text", text: JSON.stringify(implementation) }] });
    await expect(run()).rejects.toThrow(/refus/i);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
