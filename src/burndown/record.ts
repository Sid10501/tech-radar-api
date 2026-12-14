import fs from "node:fs";
import { getAppliedMapPath, type AppliedEntry } from "../applied.js";
import type { BurndownResult } from "./execute.js";
import type { BurndownPlan } from "./plan.js";
import type { LabSnapshot } from "./pick.js";

type Fetch = typeof fetch;

export interface LabClientOptions { baseUrl: string; token: string; fetchImpl?: Fetch }

export class LabClient {
  private readonly fetchImpl: Fetch;
  constructor(private readonly options: LabClientOptions) { this.fetchImpl = options.fetchImpl ?? fetch; }

  async request<T>(method: string, pathname: string, body?: unknown): Promise<T> {
    const response = await this.fetchImpl(new URL(pathname, this.options.baseUrl), {
      method, headers: { authorization: `Bearer ${this.options.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`Lab ${method} ${pathname} failed (${response.status}): ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }

  state(): Promise<LabSnapshot> { return this.request("GET", "/api/lab"); }
}

interface Review { findingId: string; decision: string; projectSlug: string | null; briefId: string | null; updatedAt: string }
interface Brief { id: string; createdAt: string; updatedAt: string; [key: string]: unknown }

/**
 * Saves a Try review (keeping any existing project link), creates or reuses the
 * finding's experiment, then completes it with the run's result and evidence URL.
 */
export async function recordExperiment(client: LabClient, plan: BurndownPlan, result: BurndownResult, evidenceUrl: string): Promise<Brief> {
  const id = encodeURIComponent(plan.findingId);
  const current = await client.request<{ review: Review | null }>("GET", `/api/lab/reviews/${id}`);
  if (current.review?.decision !== "Try") {
    await client.request("PUT", `/api/lab/reviews/${id}`, {
      decision: "Try", rationale: "Picked by the weekly try-soon burndown bot to test its kickstarter.",
      projectSlug: current.review?.projectSlug ?? null, expectedUpdatedAt: current.review?.updatedAt ?? null });
  }
  const { brief } = await client.request<{ brief: Brief }>("POST", `/api/lab/reviews/${id}/experiment`,
    { question: plan.plan.question, successCriteria: plan.plan.successCriteria });
  const { id: briefId, createdAt: _created, updatedAt, ...fields } = brief;
  const updated = await client.request<{ brief: Brief }>("PATCH", `/api/lab/briefs/${briefId}`, {
    ...fields, expectedUpdatedAt: updatedAt,
    experiment: { question: plan.plan.question, successCriteria: plan.plan.successCriteria, status: result.status,
      result: result.summary, evidenceUrls: [evidenceUrl] } });
  return updated.brief;
}

export function appliedEntryFor(plan: BurndownPlan, result: BurndownResult, evidenceUrl: string): AppliedEntry {
  return { appliedAt: result.finishedAt.slice(0, 10), link: evidenceUrl,
    note: `[burndown bot] Kickstarter smoke test passed: ${plan.plan.successCriteria}`.slice(0, 500) };
}

/** Adds a passed run to tech-radar/applied.json. Never overwrites a human entry. Returns true when the file changed. */
export function writeAppliedEntry(aiMemoryDir: string, findingId: string, entry: AppliedEntry): boolean {
  const file = getAppliedMapPath(aiMemoryDir);
  const map = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown> : {};
  if (map[findingId]) return false;
  map[findingId] = entry;
  fs.writeFileSync(file, `${JSON.stringify(map, null, 2)}\n`);
  return true;
}
