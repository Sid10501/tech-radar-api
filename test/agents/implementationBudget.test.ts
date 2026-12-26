import { describe, it, expect, vi } from "vitest";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));
vi.mock("../../src/tools/ai_memory.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/tools/ai_memory.js")>(),
  readAiMemory: vi.fn(async () => "memory"),
  listRecentSessions: vi.fn(async () => []),
  readProjectManifests: vi.fn(async () => []),
}));

const FIXTURE_DIR = path.resolve(fileURLToPath(import.meta.url), "../../fixtures");
const extract = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "extract_youtube.json"), "utf8"));
const research = {
  what: "Tool", who: "Someone", status: "stable", why: "Because", comparisons: [], kickstarter: "Try it.",
  links: { github: null, docs: null, npm: null },
  viability_signals: { github_stars: null, last_pushed: null, open_issues: null, license: null, archived: null },
};
const answer = {
  fit_for_owner: "Fits.", target_project: "Cross-Tax",
  implementation_idea_markdown: "## Implementation Idea\n\nDo it.\n", follow_ups: ["One"],
};
const toolTurn = (i: number) => ({
  content: [{ type: "tool_use", id: `t${i}`, name: "read_ai_memory", input: { path: "GLOBAL_MEMORY.md" } }],
  stop_reason: "tool_use", usage: {},
});

describe("implementation agent step budget", () => {
  it("switches tools off after the budget and still returns an answer", async () => {
    let call = 0;
    create.mockImplementation(async (params: { tool_choice?: { type: string } }) => {
      call++;
      if (params.tool_choice?.type === "none") return { content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", usage: {} };
      return toolTurn(call);
    });
    const { runImplementation } = await import("../../src/agents/implementation.js");
    const result = await runImplementation(extract, research as never, "/tmp");
    expect(result.target_project).toBe("Cross-Tax");
    expect(create).toHaveBeenCalledTimes(7);
    const last = create.mock.calls.at(-1)![0];
    expect(last.messages.at(-1).role).toBe("user");
  });

  it("recovers from a truncated answer without sending an assistant-last conversation", async () => {
    create.mockReset();
    create
      .mockResolvedValueOnce({ content: [{ type: "text", text: '{"fit_for_owner": "cut' }], stop_reason: "max_tokens", usage: {} })
      .mockResolvedValueOnce({ content: [{ type: "text", text: JSON.stringify(answer) }], stop_reason: "end_turn", usage: {} });
    const { runImplementation } = await import("../../src/agents/implementation.js");
    await runImplementation(extract, research as never, "/tmp");
    const second = create.mock.calls[1][0];
    expect(second.messages.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("cut off") });
  });

  it("keeps a failed optional memory lookup out of the saved error and completes the analysis", async () => {
    const { readAiMemory } = await import("../../src/tools/ai_memory.js");
    vi.mocked(readAiMemory).mockRejectedValueOnce(new Error("ENOENT /private/secret-file"));
    create.mockReset().mockResolvedValueOnce(toolTurn(1)).mockResolvedValueOnce({
      stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }],
    });
    const { runImplementation } = await import("../../src/agents/implementation.js");
    expect((await runImplementation(extract, research as never, "/tmp")).target_project).toBe("Cross-Tax");
    const feedback = create.mock.calls[1][0].messages[2].content[0];
    expect(feedback).toMatchObject({ type: "tool_result", tool_use_id: "t1", is_error: true });
    expect(feedback.content).not.toContain("secret-file");
  });
});
