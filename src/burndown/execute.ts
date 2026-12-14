import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { BurndownPlan } from "./plan.js";

export const StepResultSchema = z.object({
  name: z.string(), run: z.string(), exitCode: z.number().int().nullable(), timedOut: z.boolean(),
  durationMs: z.number().int().nonnegative(), output: z.string(),
}).strict();

export const BurndownResultSchema = z.object({
  findingId: z.string(),
  status: z.enum(["passed", "failed", "inconclusive"]),
  summary: z.string().min(1).max(2_000),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  steps: z.array(StepResultSchema),
}).strict();

export type StepResult = z.infer<typeof StepResultSchema>;
export type BurndownResult = z.infer<typeof BurndownResultSchema>;

const OUTPUT_LIMIT = 12_000;
const tail = (text: string, limit = OUTPUT_LIMIT) => text.length > limit ? `…[truncated]\n${text.slice(-limit)}` : text;

export interface ExecuteOptions {
  workRoot?: string;
  stepTimeoutMs?: number;
  totalTimeoutMs?: number;
  /** Extra env (tests only). The parent environment is never inherited, so no secrets leak in. */
  env?: Record<string, string>;
}

/** Runs the plan's commands in a fresh git repo with a scrubbed environment. */
export function executePlan(plan: BurndownPlan, options: ExecuteOptions = {}): BurndownResult {
  const startedAt = new Date().toISOString();
  const finish = (status: BurndownResult["status"], summary: string, steps: StepResult[]) => BurndownResultSchema.parse({
    findingId: plan.findingId, status, summary: summary.slice(0, 2_000), startedAt, finishedAt: new Date().toISOString(), steps });

  if (!plan.plan.runnable || !plan.plan.check)
    return finish("inconclusive", `Not runnable unattended: ${plan.plan.skipReason ?? "no check command"}`, []);

  const workdir = fs.mkdtempSync(path.join(options.workRoot ?? os.tmpdir(), "burndown-"));
  const home = path.join(workdir, ".home");
  fs.mkdirSync(home);
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin", HOME: home, LANG: "C.UTF-8", CI: "1",
    DEBIAN_FRONTEND: "noninteractive", GIT_TERMINAL_PROMPT: "0", npm_config_yes: "true", ...options.env,
  };
  const stepTimeout = options.stepTimeoutMs ?? 10 * 60_000;
  const deadline = Date.now() + (options.totalTimeoutMs ?? 40 * 60_000);
  const run = (name: string, script: string): StepResult => {
    const begin = Date.now();
    const timeout = Math.max(1_000, Math.min(stepTimeout, deadline - begin));
    const child = spawnSync("bash", ["-eo", "pipefail", "-c", script], { cwd: workdir, env, encoding: "utf8", timeout,
      maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    const timedOut = child.error?.message.includes("ETIMEDOUT") ?? false;
    return { name, run: script, exitCode: child.status, timedOut, durationMs: Date.now() - begin,
      output: tail(`${child.stdout ?? ""}${child.stderr ? `\n[stderr]\n${child.stderr}` : ""}${child.error && !timedOut ? `\n[error] ${child.error.message}` : ""}`) };
  };

  const steps: StepResult[] = [run("init throwaway repo", "git init -q . && git config user.email bot@example.invalid && git config user.name burndown-bot")];
  for (const step of [...plan.plan.steps, plan.plan.check].map((value, index, all) => ({ ...value, isCheck: index === all.length - 1 }))) {
    if (Date.now() >= deadline) return finish("failed", `Ran out of time before "${step.name}".`, steps);
    const result = run(step.isCheck ? `check: ${step.name}` : step.name, step.run);
    steps.push(result);
    if (result.exitCode !== 0) {
      const why = result.timedOut ? "timed out" : `exited ${result.exitCode}`;
      const lastLines = result.output.trim().split("\n").slice(-6).join("\n");
      return finish("failed", `${step.isCheck ? "Check" : "Step"} "${step.name}" ${why}.\n${lastLines}`, steps);
    }
  }
  const minutes = ((Date.now() - Date.parse(startedAt)) / 60_000).toFixed(1);
  return finish("passed", `All ${plan.plan.steps.length} steps and the check ("${plan.plan.check.name}") succeeded in ${minutes} min. ${plan.plan.successCriteria}`, steps);
}

export function renderTranscript(plan: BurndownPlan, result: BurndownResult): string {
  const fence = "````";
  return [
    `# Burndown run: ${plan.title}`, "",
    `- Finding: \`${plan.findingId}\``, `- Status: **${result.status}**`, `- Question: ${plan.plan.question}`,
    `- Success criteria: ${plan.plan.successCriteria}`, `- Planned by: ${plan.model}`, "", "## Summary", "", result.summary, "",
    ...result.steps.flatMap(step => [`## ${step.name} (exit ${step.exitCode ?? "none"}${step.timedOut ? ", timed out" : ""}, ${step.durationMs} ms)`, "",
      `${fence}bash`, step.run, fence, "", `${fence}text`, step.output.trim() || "(no output)", fence, ""]),
  ].join("\n");
}
