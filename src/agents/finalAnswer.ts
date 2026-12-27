import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { createMessageWithFallback, type MessageCreator } from "./anthropicClient.js";

type Stage = "Research" | "Implementation";

// The installed SDK predates the refusal stop reason.
export function checkRefusal(stage: Stage, stopReason: string | null): void {
  if (stopReason === "refusal") throw new Error(`${stage} agent refused the request`);
}

export function answerTool(name: string, schema: z.ZodObject): Anthropic.Tool {
  return {
    name,
    description: "Submit the complete final answer as structured data. No action will be executed.",
    input_schema: { ...z.toJSONSchema(schema), type: "object" },
  };
}

/** Replace up to two remaining text retries. Never replay invalid or incomplete tool blocks. */
export async function recoverFinalAnswer<T>(options: {
  stage: Stage;
  client: MessageCreator;
  system: Anthropic.TextBlockParam;
  messages: Anthropic.MessageParam[];
  previousTools: Anthropic.Tool[];
  answer: Anthropic.Tool;
  truncated: boolean;
  remaining: number;
  validate: (text: string) => T | null;
  onFallback?: Parameters<typeof createMessageWithFallback>[2];
  automaticGithub?: boolean;
}): Promise<T> {
  const { stage, answer, messages } = options;
  let truncated = options.truncated;
  for (let attempt = 0; attempt < Math.min(2, options.remaining); attempt++) {
    const reason = truncated ? "Your answer was cut off." : "Your answer did not match the schema.";
    const { message } = await createMessageWithFallback(options.client, {
      max_tokens: 4096,
      system: [options.system],
      // Keep tool definitions for completed calls in the history. Only the answer is selectable.
      tools: [...options.previousTools, answer],
      tool_choice: { type: "tool", name: answer.name, disable_parallel_tool_use: true },
      messages: [...messages, { role: "user", content: `${reason} Submit one concise, complete answer via ${answer.name} using only the evidence already available.` }],
    }, options.onFallback, options.automaticGithub);
    checkRefusal(stage, message.stop_reason);
    truncated = message.stop_reason === "max_tokens";
    const calls = message.content.filter(block => block.type === "tool_use");
    let text: string;
    if (message.stop_reason === "tool_use" && calls.length === 1 && calls[0].name === answer.name) {
      text = JSON.stringify(calls[0].input);
    } else if (message.stop_reason === "end_turn" && !calls.length) {
      text = message.content.filter(block => block.type === "text").map(block => block.text).join("");
    } else continue;
    const result = options.validate(text);
    if (result) return result;
  }
  throw new Error(`${stage} agent did not return valid JSON after structured answer retries`);
}
