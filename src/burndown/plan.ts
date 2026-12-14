import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { parseJsonObjectFromModelText } from "../agents/json.js";
import { wrapAsUntrusted } from "../lib/untrustedContent.js";
import type { BurndownCandidate } from "./pick.js";

const command = z.object({ name: z.string().trim().min(1).max(120), run: z.string().trim().min(1).max(4_000) }).strict();

export const ModelPlanSchema = z.object({
  runnable: z.boolean(),
  skipReason: z.string().trim().max(600).nullable(),
  question: z.string().trim().min(1).max(600),
  successCriteria: z.string().trim().min(1).max(600),
  steps: z.array(command).max(12),
  check: command.nullable(),
}).strict().superRefine((value, ctx) => {
  if (value.runnable && (!value.steps.length || !value.check))
    ctx.addIssue({ code: "custom", message: "A runnable plan needs at least one step and a check" });
  if (!value.runnable && !value.skipReason)
    ctx.addIssue({ code: "custom", message: "An unrunnable plan needs a skipReason" });
});

export const BurndownPlanSchema = z.object({
  findingId: z.string().regex(/^[a-zA-Z0-9_-]+\.md$/),
  title: z.string().min(1).max(200),
  createdAt: z.string().datetime(),
  model: z.string(),
  plan: ModelPlanSchema,
}).strict();

export type ModelPlan = z.infer<typeof ModelPlanSchema>;
export type BurndownPlan = z.infer<typeof BurndownPlanSchema>;

export const PLAN_SYSTEM_PROMPT = `You turn a "Kickstarter guide" from a tech finding into a smoke test that a bot runs unattended.

Environment (fixed): a fresh GitHub Actions ubuntu-latest runner. The working directory is an empty, freshly "git init"-ed throwaway repo. Node 24, Python 3.12, git, curl, docker and passwordless sudo are available. There are NO secrets, API keys, logins, browsers, GPUs, phones or TVs. No human will answer prompts. Each step has a 10 minute limit; the whole run has 40 minutes.

Rules:
- Follow the kickstarter as literally as the environment allows. Prefer the smallest version that proves the tool installs and does its core thing (e.g. install, scaffold, run a --help or hello-world, run its tests).
- Every command must be non-interactive (use --yes, -y, CI=1, piped input). Never use --dangerously-skip-permissions or anything that needs credentials.
- If the core claim cannot be exercised without an account, API key, paid service, specific hardware, GUI or mobile device, set runnable=false and explain in skipReason. Do not fake a pass with a trivial command.
- "check" is the single command whose exit code decides pass/fail. It must verify the outcome (a file exists, output contains text, a test passes), not merely that install finished.
- question: what the experiment answers, in one sentence. successCriteria: what the check proves, in one sentence.

Reply with JSON only:
{"runnable": boolean, "skipReason": string|null, "question": string, "successCriteria": string,
 "steps": [{"name": string, "run": string}], "check": {"name": string, "run": string} | null}`;

export function buildPlanPrompt(candidate: BurndownCandidate): string {
  return [
    `Finding: ${candidate.title} (${candidate.filename})`,
    wrapAsUntrusted(candidate.kickstarter, { label: "kickstarter guide from a saved finding", maxChars: 6_000 }),
    "Produce the smoke-test plan JSON now.",
  ].join("\n\n");
}

export const DEFAULT_PLAN_MODEL = "claude-sonnet-4-6";

export async function planExperiment(candidate: BurndownCandidate, options: { client?: Pick<Anthropic, "messages">; model?: string } = {}): Promise<BurndownPlan> {
  const client = options.client ?? new Anthropic();
  const model = options.model ?? process.env["BURNDOWN_MODEL"]?.trim() ?? DEFAULT_PLAN_MODEL;
  const response = await client.messages.create({ model, max_tokens: 2_048, system: PLAN_SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildPlanPrompt(candidate) }] });
  const text = response.content.map(block => block.type === "text" ? block.text : "").join("");
  const plan = ModelPlanSchema.parse(parseJsonObjectFromModelText(text));
  return BurndownPlanSchema.parse({ findingId: candidate.filename, title: candidate.title.slice(0, 200), createdAt: new Date().toISOString(), model, plan });
}
