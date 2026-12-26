/**
 * Weekly #try-soon burndown. Three stages, run as separate CI jobs so the stage
 * that executes kickstarter commands never sees a secret:
 *
 *   plan    --ai-memory DIR --out DIR      pick a finding, ask Claude for a smoke-test plan
 *   execute --in DIR --out DIR             run it in a throwaway git repo (no secrets)
 *   record  --in DIR --ai-memory DIR --evidence-url URL [--dry-run]
 *                                          save private bot results only
 *
 * Env: ANTHROPIC_API_KEY (plan), RADAR_URL + RADAR_AUTH_TOKEN (plan, record),
 * BURNDOWN_MODEL (optional), BURNDOWN_BATCH (runnable findings per run, default 1),
 * BURNDOWN_MAX_PLANS (candidates Claude may plan per run, default 3 x batch).
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { BurndownResultSchema, executePlan, renderTranscript, type BurndownResult } from "../src/burndown/execute.js";
import { attemptedFindingIds, listBurndownCandidates, burndownCandidate } from "../src/burndown/pick.js";
import { BurndownPlanSchema, planExperiment, type BurndownPlan } from "../src/burndown/plan.js";
import { LabClient, recordExperiment } from "../src/burndown/record.js";

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  "ai-memory": { type: "string" }, in: { type: "string" }, out: { type: "string" },
  "evidence-url": { type: "string" }, "dry-run": { type: "boolean", default: false },
} });

const required = (name: keyof typeof values) => {
  const value = values[name];
  if (typeof value !== "string" || !value) throw new Error(`--${name} is required`);
  return value;
};
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const labClient = () => {
  const baseUrl = process.env["RADAR_URL"]?.trim(); const token = process.env["RADAR_AUTH_TOKEN"]?.trim();
  if (!baseUrl || !token) throw new Error("RADAR_URL and RADAR_AUTH_TOKEN are required");
  return new LabClient({ baseUrl, token });
};

async function plan() {
  const aiMemory = required("ai-memory"); const out = required("out");
  const lab = labClient();
  const snapshot = await lab.state();
  const candidates = listBurndownCandidates(aiMemory, attemptedFindingIds(snapshot));
  const guards: string[] = [];
  console.log(`${candidates.length} #try-soon findings with a kickstarter remain in the queue`);
  const batch = z.coerce.number().int().positive().parse(process.env["BURNDOWN_BATCH"] || 1);
  const target = Math.min(batch, 10);
  const maxPlans = Math.min(30, z.coerce.number().int().nonnegative().parse(process.env["BURNDOWN_MAX_PLANS"] || target * 3));
  const plans: BurndownPlan[] = [];
  let runnable = 0;
  for (const candidate of candidates.slice(0, maxPlans)) {
    if (runnable >= target) break;
    if (!await lab.published(candidate)) continue;
    let planned: BurndownPlan;
    try { planned = await planExperiment(candidate); }
    catch (error) { console.warn(`${candidate.filename}: planning failed (${error instanceof Error ? error.message : error}); left in queue`); continue; }
    console.log(`${candidate.filename}: ${planned.plan.runnable ? "runnable" : `unrunnable (${planned.plan.skipReason})`}`);
    guards.push(lab.guard(planned, candidate, snapshot));
    plans.push(planned);
    if (planned.plan.runnable) runnable += 1;
  }
  writeJson(path.join(out, "plans.json"), plans);
  writeJson(path.join(out, "guards.json"), guards);
  console.log(`${runnable} runnable and ${plans.length - runnable} unrunnable plans`);
}

function execute() {
  const input = required("in"); const out = required("out");
  const plans = (readJson(path.join(input, "plans.json")) as unknown[]).map(value => BurndownPlanSchema.parse(value));
  const guards = z.array(z.string()).length(plans.length).parse(readJson(path.join(input, "guards.json")));
  const results: BurndownResult[] = [];
  for (const planned of plans) {
    const result = executePlan(planned);
    results.push(result);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, `${planned.findingId.replace(/\.md$/, "")}.transcript.md`), renderTranscript(planned, result));
    console.log(renderTranscript(planned, result));
  }
  writeJson(path.join(out, "results.json"), { plans, results, guards });
}

async function record() {
  const input = required("in"); const aiMemory = required("ai-memory"); const evidenceUrl = required("evidence-url");
  const { plans, results, guards } = z.object({ plans: z.array(BurndownPlanSchema), results: z.array(BurndownResultSchema),
    guards: z.array(z.string()) }).parse(readJson(path.join(input, "results.json")));
  if (plans.length !== results.length || plans.length !== guards.length) throw new Error("Mismatched results");
  const lab = values["dry-run"] ? null : labClient();
  const summary: string[] = [];
  for (const [index, planned] of plans.entries()) {
    const result = results[index];
    const candidate = burndownCandidate(aiMemory, planned.findingId);
    if (!candidate || (lab && !await recordExperiment(lab, planned, result, evidenceUrl, candidate, guards[index]))) {
      summary.push("- Skipped a stale or ineligible result.");
      continue;
    }
    summary.push(`- ${result.status.toUpperCase()} ${planned.findingId}`);
  }
  const text = summary.length ? summary.join("\n") : "- Nothing to record this week.";
  console.log(`${values["dry-run"] ? "[dry run] " : ""}Burndown results\n${text}`);
  if (process.env["GITHUB_STEP_SUMMARY"]) fs.appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `## Try-soon burndown\n\n${text}\n`);
}

const stages: Record<string, () => unknown> = { plan, execute, record };
const stage = stages[positionals[0] ?? ""];
if (!stage) { console.error("usage: burndown <plan|execute|record> [options]"); process.exit(2); }
Promise.resolve(stage()).catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
