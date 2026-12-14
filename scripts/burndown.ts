/**
 * Weekly #try-soon burndown. Three stages, run as separate CI jobs so the stage
 * that executes kickstarter commands never sees a secret:
 *
 *   plan    --ai-memory DIR --out DIR      pick a finding, ask Claude for a smoke-test plan
 *   execute --in DIR --out DIR             run it in a throwaway git repo (no secrets)
 *   record  --in DIR --ai-memory DIR --evidence-url URL [--dry-run]
 *                                          write the Lab experiment; passes go to applied.json
 *
 * Env: ANTHROPIC_API_KEY (plan), RADAR_URL + RADAR_AUTH_TOKEN (plan, record),
 * BURNDOWN_MODEL (optional), BURNDOWN_BATCH (runnable findings per run, default 1),
 * BURNDOWN_MAX_PLANS (candidates Claude may plan per run, default 3 x batch).
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadAppliedMap } from "../src/applied.js";
import { BurndownResultSchema, executePlan, renderTranscript, type BurndownResult } from "../src/burndown/execute.js";
import { attemptedFindingIds, listBurndownCandidates, type LabSnapshot } from "../src/burndown/pick.js";
import { BurndownPlanSchema, planExperiment, type BurndownPlan } from "../src/burndown/plan.js";
import { LabClient, appliedEntryFor, recordExperiment, writeAppliedEntry } from "../src/burndown/record.js";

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
  return baseUrl && token ? new LabClient({ baseUrl, token }) : null;
};

async function plan() {
  const aiMemory = required("ai-memory"); const out = required("out");
  const lab = labClient();
  const snapshot: LabSnapshot = lab ? await lab.state() : {};
  if (!lab) console.warn("[warn] RADAR_URL/RADAR_AUTH_TOKEN not set; picking without Lab history");
  const skip = new Set([...Object.keys(loadAppliedMap(aiMemory)), ...attemptedFindingIds(snapshot)]);
  const candidates = listBurndownCandidates(aiMemory, skip);
  console.log(`${candidates.length} #try-soon findings with a kickstarter remain in the queue`);
  const batch = Math.max(1, Math.min(10, Number(process.env["BURNDOWN_BATCH"] || 1)));
  const maxPlans = Number(process.env["BURNDOWN_MAX_PLANS"] || batch * 3);
  const plans: BurndownPlan[] = [];
  let runnable = 0;
  for (const candidate of candidates.slice(0, maxPlans)) {
    if (runnable >= batch) break;
    let planned: BurndownPlan;
    try { planned = await planExperiment(candidate); }
    catch (error) { console.warn(`${candidate.filename}: planning failed (${error instanceof Error ? error.message : error}); left in queue`); continue; }
    console.log(`${candidate.filename}: ${planned.plan.runnable ? "runnable" : `unrunnable (${planned.plan.skipReason})`}`);
    plans.push(planned);
    if (planned.plan.runnable) runnable += 1;
  }
  writeJson(path.join(out, "plans.json"), plans);
  console.log(`${runnable} runnable and ${plans.length - runnable} unrunnable plans`);
}

function execute() {
  const input = required("in"); const out = required("out");
  const plans = (readJson(path.join(input, "plans.json")) as unknown[]).map(value => BurndownPlanSchema.parse(value));
  const results: BurndownResult[] = [];
  for (const planned of plans) {
    const result = executePlan(planned);
    results.push(result);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, `${planned.findingId.replace(/\.md$/, "")}.transcript.md`), renderTranscript(planned, result));
    console.log(renderTranscript(planned, result));
  }
  writeJson(path.join(out, "results.json"), { plans, results });
}

async function record() {
  const input = required("in"); const aiMemory = required("ai-memory"); const evidenceUrl = required("evidence-url");
  const { plans, results } = readJson(path.join(input, "results.json")) as { plans: unknown[]; results: unknown[] };
  const lab = values["dry-run"] ? null : labClient();
  if (!values["dry-run"] && !lab) throw new Error("RADAR_URL and RADAR_AUTH_TOKEN are required to record (or pass --dry-run)");
  const summary: string[] = [];
  for (const [index, value] of plans.entries()) {
    const planned = BurndownPlanSchema.parse(value); const result = BurndownResultSchema.parse(results[index]);
    if (result.findingId !== planned.findingId) throw new Error("results.json does not match its plans");
    if (lab) await recordExperiment(lab, planned, result, evidenceUrl);
    let note = "";
    if (result.status === "passed") {
      if (values["dry-run"]) note = " (would add to applied.json)";
      else if (writeAppliedEntry(aiMemory, planned.findingId, appliedEntryFor(planned, result, evidenceUrl))) note = " (added to applied.json)";
    }
    summary.push(`- ${result.status.toUpperCase()} ${planned.findingId}${note}: ${result.summary.split("\n")[0]}`);
  }
  const text = summary.length ? summary.join("\n") : "- Nothing to record this week.";
  console.log(`${values["dry-run"] ? "[dry run] " : ""}Burndown results\n${text}`);
  if (process.env["GITHUB_STEP_SUMMARY"]) fs.appendFileSync(process.env["GITHUB_STEP_SUMMARY"], `## Try-soon burndown\n\n${text}\n`);
}

const stages: Record<string, () => unknown> = { plan, execute, record };
const stage = stages[positionals[0] ?? ""];
if (!stage) { console.error("usage: burndown <plan|execute|record> [options]"); process.exit(2); }
Promise.resolve(stage()).catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
