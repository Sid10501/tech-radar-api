import { currentBudget } from "../automationBudget.js";
import type Anthropic from "@anthropic-ai/sdk";

/**
 * Shared Claude call policy for the research and implementation agents.
 *
 * - The primary and fallback models are configurable (RADAR_MODEL, RADAR_FALLBACK_MODEL).
 * - When the primary model is overloaded, rate limited, failing server-side or unknown,
 *   the same request is retried once on the fallback model. The SDK already retries
 *   transient errors on the same model before this point.
 * - An exhausted credit balance is not retried: another model on the same account
 *   cannot succeed, so it becomes a ProviderCreditsError the runner can classify.
 */
export const DEFAULT_PRIMARY_MODEL = "claude-sonnet-4-6";
export const DEFAULT_FALLBACK_MODEL = "claude-haiku-4-5";

export function primaryModel(): string {
  return process.env["RADAR_MODEL"]?.trim() || DEFAULT_PRIMARY_MODEL;
}

/** Empty or "none" disables the fallback. */
export function fallbackModel(): string | null {
  const configured = process.env["RADAR_FALLBACK_MODEL"];
  if (configured === undefined) return DEFAULT_FALLBACK_MODEL;
  const value = configured.trim();
  return !value || value.toLowerCase() === "none" ? null : value;
}

export class ProviderCreditsError extends Error {
  readonly code = "provider_credits";
  constructor(cause?: unknown) {
    super("Anthropic credit balance is too low. Top up the account, then retry failed runs.");
    this.name = "ProviderCreditsError";
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

const CREDIT_PATTERN = /credit balance is too low|insufficient[ _-]credits?|out of credits/i;

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

export function isCreditError(error: unknown): boolean {
  if (error instanceof ProviderCreditsError) return true;
  const status = statusOf(error);
  return (status === 400 || status === 402 || status === 403) && CREDIT_PATTERN.test(messageOf(error));
}

/** Errors where a different model can plausibly succeed (SDK retries on the same model have already run). */
export function isFallbackEligible(error: unknown): boolean {
  if (isCreditError(error)) return false;
  const status = statusOf(error);
  if (status === undefined) return error instanceof Error && error.name === "APIConnectionError";
  // 429 rate limit, 404 retired/unknown model, 5xx incl. 529 overloaded
  return status === 429 || status === 404 || status >= 500;
}

export type MessageCreator = Pick<Anthropic["messages"], "create">;

export interface CreateResult {
  message: Anthropic.Message;
  model: string;
  usedFallback: boolean;
}

/**
 * Create a message on the primary model, falling back once to the fallback model.
 * `onFallback` lets callers record a warning so findings show which model answered.
 */
export async function createMessageWithFallback(
  client: MessageCreator,
  params: Omit<Anthropic.MessageCreateParamsNonStreaming, "model">,
  onFallback?: (info: { from: string; to: string; reason: string }) => void,
  automaticGithub: boolean | "recovery" = false,
): Promise<CreateResult> {
  const create = (model:string) => {
    const request = { ...params, model, stream:false as const };
    if (!automaticGithub) return client.create(request);
    currentBudget().reserveClaude(automaticGithub === "recovery" ? "recovery" : "github", model, request);
    return client.create(request, {maxRetries:0});
  };
  const primary = primaryModel();
  try {
    const message = await create(primary);
    return { message, model: primary, usedFallback: false };
  } catch (error) {
    if (isCreditError(error)) throw new ProviderCreditsError(error);
    const fallback = fallbackModel();
    if (!fallback || fallback === primary || !isFallbackEligible(error)) throw error;
    onFallback?.({ from: primary, to: fallback, reason: describeError(error) });
    try {
      const message = await create(fallback);
      return { message, model: fallback, usedFallback: true };
    } catch (fallbackError) {
      if (isCreditError(fallbackError)) throw new ProviderCreditsError(fallbackError);
      throw fallbackError;
    }
  }
}

export function describeError(error: unknown): string {
  const status = statusOf(error);
  if (status === 529) return "overloaded (529)";
  if (status === 429) return "rate limited (429)";
  if (status === 404) return "model not found (404)";
  if (status !== undefined) return `HTTP ${status}`;
  return error instanceof Error ? error.name : "unknown error";
}
