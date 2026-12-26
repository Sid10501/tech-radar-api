import { it, expect, vi, afterEach, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  AutomationBudget,
  BudgetError,
  currentBudget,
} from "../src/automationBudget.js";
import { createMessageWithFallback } from "../src/agents/anthropicClient.js";
import { SourceInbox, sourceConfig } from "../src/sourceInbox.js";
import { IdeaAgent, planIdea } from "../src/ideaAgent.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "automation-"));
  vi.stubEnv("LAB_STATE_DIR", dir);
  vi.stubEnv("RADAR_MODEL", "claude-sonnet-4-6");
  vi.stubEnv("RADAR_FALLBACK_MODEL", "claude-haiku-4-5");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("shares a persistent reserve and rolls over at UTC month boundaries", () => {
  let date = new Date("2026-12-31T23:59:59Z");
  const get = () => new AutomationBudget(dir, "75", () => date);
  get().reserveX();
  get().reserveClaude("ideas", "claude-haiku-4-5", { max_tokens: 950 });
  get().reserveClaude("github", "claude-sonnet-4-6", { max_tokens: 4096 });
  expect(get().summary()).toMatchObject({
    month: "2026-12",
    reserved: 75,
    remaining: 0,
  });
  expect(() => get().reserveX()).toThrow(BudgetError);
  date = new Date("2027-01-01T00:00:00Z");
  expect(get().summary().remaining).toBe(75);
});
it("caps oversized limits, fails closed on invalid ledgers or prices, and prices large inputs higher", () => {
  const budget = new AutomationBudget(dir, "9000");
  expect(budget.summary().limit).toBe(2000);
  expect(() => new AutomationBudget(dir, "-1").reserveX()).toThrow(BudgetError);
  expect(() =>
    budget.reserveClaude("ideas", "unknown", { max_tokens: 950 }),
  ).toThrow(BudgetError);
  const request = { max_tokens: 4096, content: "a".repeat(100000) };
  budget.reserveClaude("github", "claude-sonnet-4-6", request);
  expect(budget.summary().reserved).toBeGreaterThan(25);
  const file = path.join(dir, budget.summary().month + ".json");
  expect(fs.readFileSync(file, "utf8")).not.toContain("content");
  fs.writeFileSync(file, "{broken");
  expect(() => budget.reserveX()).toThrow(BudgetError);
});
it("reserves before each child request including fallback and blocks the next call", async () => {
  vi.stubEnv("AUTOMATION_MONTHLY_CENTS", "50");
  const create = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error("busy"), { status: 529 }))
    .mockResolvedValue({});
  const request = {
    max_tokens: 950,
    messages: [{ role: "user" as const, content: "sample" }],
  };
  const child = () =>
    createMessageWithFallback({ create } as never, request, undefined, true);
  expect((await child()).usedFallback).toBe(true);
  expect(create.mock.calls[0][1]).toEqual({ maxRetries: 0 });
  expect(currentBudget().summary().holds.github).toBe(50);
  await expect(child()).rejects.toThrow(BudgetError);
  expect(create).toHaveBeenCalledTimes(2);
  await createMessageWithFallback({ create } as never, request);
  expect(create).toHaveBeenCalledTimes(3);
});
it("rejects X and planning before any provider call without losing the daily slots", async () => {
  vi.stubEnv("AUTOMATION_MONTHLY_CENTS", "0");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  const config = sourceConfig({
    AUTH_TOKEN: "test",
    X_BEARER_TOKEN: "test",
    X_RESEARCH_MODE: "manual",
  });
  const inbox = new SourceInbox(dir, config);
  expect(await inbox.research("sample topic")).toBe("budget");
  expect(inbox.preview().x.used).toBe(false);
  const ideas = new IdeaAgent(
    path.join(dir, "ideas"),
    "manual",
    planIdea,
    () => [],
  );
  expect(await ideas.run({ idea: "Test a sample workflow" })).toBe("budget");
  expect(ideas.usedToday()).toBe(false);
  expect(network).not.toHaveBeenCalled();
});
