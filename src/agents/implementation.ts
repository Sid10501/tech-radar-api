import { photoCapture } from "../lib/captureCoverage.js";
import Anthropic from "@anthropic-ai/sdk";
import { readAiMemory, listRecentSessions, readProjectManifests, defaultMemoryDir } from "../tools/ai_memory.js";
import { wrapAsUntrusted } from "../lib/untrustedContent.js";
import { parseAgentOutput } from "../lib/validateAgentOutput.js";
import {
  ImplementationOutputSchema,
  type ImplementationOutput,
} from "../schemas/implementationOutput.js";
import { IMPLEMENTATION_SYSTEM_PROMPT } from "./prompts.js";
import { parseJsonObjectFromModelText } from "./json.js";
import { createMessageWithFallback } from "./anthropicClient.js";
import type { ExtractResult } from "../extract.js";
import type { ResearchOutput } from "./research.js";

export { ImplementationOutputSchema, type ImplementationOutput };

// Backward-compat: accept old `fit_for_sid` key from callers/tests that haven't migrated
export function normalizeImplementationOutput(raw: Record<string, unknown>): Record<string, unknown> {
  if (!("fit_for_owner" in raw) && "fit_for_sid" in raw) {
    return { ...raw, fit_for_owner: raw["fit_for_sid"] };
  }
  return raw;
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: "read_ai_memory",
    description: "Read a file from Sid's ai-memory knowledge base. Allowed paths: GLOBAL_MEMORY.md, domains/<file>.md, sessions/<file>.md",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description: "Relative path within ai-memory, e.g. GLOBAL_MEMORY.md or domains/webdev.md",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "list_recent_sessions",
    description: "List the n most recent session log filenames from sessions/ (sorted newest-first).",
    input_schema: {
      type: "object" as const,
      properties: {
        n: {
          type: "number",
          description: "Number of sessions to list (default 5)",
        },
      },
      required: [],
    },
  },
];

async function executeTool(
  name: string,
  input: Record<string, unknown>,
  memoryDir: string,
): Promise<string> {
  if (name === "read_ai_memory") {
    const filePath = input["path"] as string;
    const content = await readAiMemory(filePath, memoryDir);
    return wrapAsUntrusted(content, { label: `ai-memory file ${filePath}` });
  }
  if (name === "list_recent_sessions") {
    const n = (input["n"] as number | undefined) ?? 5;
    const sessions = await listRecentSessions(n, memoryDir);
    return wrapAsUntrusted(JSON.stringify(sessions), { label: "session index listing" });
  }
  return wrapAsUntrusted(JSON.stringify({ error: `Unknown tool: ${name}` }), {
    label: "tool error",
  });
}

function buildImplementationUserMessage(
  extract: ExtractResult,
  research: ResearchOutput,
  ownerName: string,
  manifests: unknown[],
): string {
  const title =
    extract.title_for_llm ??
    (extract.title?.trim()
      ? wrapAsUntrusted(extract.title, { label: "post title" })
      : "unknown");

  const researchSummary = wrapAsUntrusted(
    [
      `What: ${research.what}`,
      `Who: ${research.who}`,
      `Status: ${research.status}`,
      `Why it matters: ${research.why}`,
      `Kickstarter: ${research.kickstarter}`,
      `GitHub stars: ${research.viability_signals.github_stars}`,
    ].join("\n"),
    { label: "validated research summary" },
  );

  return [
    `Produce an implementation recommendation for ${ownerName} based on the following technology.`,
    "",
    `URL (reference only): ${extract.url}`,
    "",
    "Post title:",
    title,
    "",
    researchSummary,
    wrapAsUntrusted(JSON.stringify({ capture: photoCapture(extract), claims: research.claims, evidence: research.evidence }), { label: "capture coverage and retrieved evidence" }),
    "If the source does not identify the promised tools or skills, explain the evidence gap and defer recommendations that depend on their identity. Distinguish an independent brainstorm from advice attributed to this post.",
    "",
    wrapAsUntrusted(JSON.stringify(manifests), { label: "dated project source snapshots, with age in days; not proof of current or deployed state" }),
    "Use package facts only as of checkedAt and report snapshot age; confirm versions before proposing a version-specific migration. If no dated snapshot is available, state that the project stack is unconfirmed. All proposed code is pseudocode, not locally tested.",
    "",
    "Read GLOBAL_MEMORY.md first, then domains/webdev.md, then call list_recent_sessions and read the 2 most recent session files. Then produce the JSON output.",
  ].join("\n");
}

export async function runImplementation(
  extract: ExtractResult,
  research: ResearchOutput,
  memoryDir?: string,
  automaticGithub = false,
): Promise<ImplementationOutput> {
  const client = new Anthropic();
  const ownerName = process.env["OWNER_NAME"] ?? "the developer";

  const resolvedMemoryDir = memoryDir ?? defaultMemoryDir();
  const manifests = await readProjectManifests(resolvedMemoryDir);

  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content: buildImplementationUserMessage(extract, research, ownerName, manifests),
    },
  ];

  const systemBlock: Anthropic.TextBlockParam & { cache_control: { type: "ephemeral" } } = {
    type: "text",
    text: IMPLEMENTATION_SYSTEM_PROMPT,
    cache_control: { type: "ephemeral" },
  };

  // Tool rounds are budgeted separately from answer attempts: the prompt asks for ~4 reads,
  // so the model gets a few spare rounds, then tools are switched off and it must answer.
  const MAX_TOOL_ROUNDS = 6;
  const MAX_ITERATIONS = 12;
  let toolRounds = 0;

  const tryParse = (text: string): ImplementationOutput | null => {
    try {
      const jsonPayload = JSON.stringify(
        normalizeImplementationOutput(parseJsonObjectFromModelText<Record<string, unknown>>(text)),
      );
      const validated = parseAgentOutput(jsonPayload, ImplementationOutputSchema, "implementation");
      return validated.ok ? validated.data : null;
    } catch {
      return null;
    }
  };

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    const toolsExhausted = toolRounds >= MAX_TOOL_ROUNDS;
    const { message: response } = await createMessageWithFallback(client.messages, {
      max_tokens: 4096,
      system: [systemBlock],
      tools: TOOLS,
      // Keep tool definitions so earlier tool_use blocks stay valid, but stop new calls once over budget.
      ...(toolsExhausted ? { tool_choice: { type: "none" as const } } : {}),
      messages,
    }, undefined, automaticGithub);

    if (response.stop_reason === "tool_use" && !toolsExhausted) {
      toolRounds++;
      messages.push({ role: "assistant", content: response.content });

      const toolUseBlocks = response.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
      );

      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const tool of toolUseBlocks) {
        try {
          const result = await executeTool(tool.name, tool.input as Record<string, unknown>, resolvedMemoryDir);
          toolResults.push({ type: "tool_result", tool_use_id: tool.id, content: result });
        } catch {
          // Optional context may be absent, oversized or outside the allowlist.
          // Never echo paths or raw filesystem errors back to the provider.
          toolResults.push({ type: "tool_result", tool_use_id: tool.id, is_error: true,
            content: "This optional memory source is unavailable. Continue with available evidence and label any assumptions." });
        }
      }
      const budgetNote = toolRounds >= MAX_TOOL_ROUNDS
        ? [{ type: "text" as const, text: "Tool budget reached. Using what you have read, output ONLY the final raw JSON object now." }]
        : [];
      messages.push({ role: "user", content: [...toolResults, ...budgetNote] });
      continue;
    }

    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    const parsed = text ? tryParse(text) : null;
    if (parsed) return parsed;

    // Never leave an assistant turn last: prefill is rejected on 4.6+ models.
    // A tool_use turn over budget cannot be echoed without results, so keep only its text.
    const echoed = response.content.filter((b) => b.type === "text");
    messages.push({ role: "assistant", content: echoed.length ? echoed : [{ type: "text", text: "(no output)" }] });
    messages.push({
      role: "user",
      content: response.stop_reason === "max_tokens"
        ? "Your answer was cut off. Output ONLY the complete raw JSON object again, more concisely."
        : "Your response was not valid JSON. Output ONLY the raw JSON object — no markdown, no code blocks, no explanation.",
    });
  }

  throw new Error(`Implementation agent did not return valid JSON after ${MAX_ITERATIONS} attempts (${toolRounds} tool rounds)`);
}
