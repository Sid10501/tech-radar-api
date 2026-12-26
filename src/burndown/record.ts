import { createHmac } from "node:crypto";
import { z } from "zod";
import { LabBriefSchema, LabReviewSchema } from "../lab.js";
import type { BurndownResult } from "./execute.js";
import type { BurndownPlan } from "./plan.js";
import { attemptedFindingIds, type BurndownCandidate, type LabSnapshot } from "./pick.js";

export interface LabClientOptions { baseUrl: string; token: string; fetchImpl?: typeof fetch }

const SnapshotSchema = z.object({
  reviews: z.array(LabReviewSchema.pick({ findingId: true, decision: true, briefId: true, updatedAt: true }).strip()),
  briefs: z.array(z.object({ findingIds: LabBriefSchema.shape.findingIds })),
});

export class LabClient {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly options: LabClientOptions) { this.fetchImpl = options.fetchImpl ?? fetch; }

  private async request(pathname: string, body?: unknown) {
    const response = await this.fetchImpl(new URL(pathname, this.options.baseUrl), {
      method: body ? "POST" : "GET", redirect: "error",
      headers: { authorization: `Bearer ${this.options.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    if (body && response.status === 409) return null;
    if (!response.ok) throw new Error(`Lab request failed (${response.status})`);
    return response.json();
  }

  async state(): Promise<LabSnapshot> {
    return SnapshotSchema.parse(await this.request("/api/lab"));
  }

  async published(candidate: BurndownCandidate): Promise<boolean> {
    const response = await this.fetchImpl(new URL(`/api/public/findings/${encodeURIComponent(candidate.filename)}`, this.options.baseUrl),
      { redirect: "error", cache: "no-store" });
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`Public finding lookup failed (${response.status})`);
    const { finding, sections } = await response.json();
    return finding?.filename === candidate.filename && finding.isPrivate === false && finding.applied === null &&
      finding.publicStatus?.state === "published" && finding.publicStatus.publishable === true &&
      finding.displayTitle === candidate.title && sections?.kickstarter === candidate.kickstarter;
  }

  // Bind the plan to its original review and guide without disclosing Lab metadata
  // to the untrusted execution job. Token rotation invalidates outstanding plans.
  guard(plan: BurndownPlan, candidate: BurndownCandidate, snapshot: LabSnapshot): string {
    const version = snapshot.reviews.find(review => review.findingId === plan.findingId)?.updatedAt ?? null;
    return createHmac("sha256", this.options.token)
      .update(JSON.stringify(["burndown-v1", plan, candidate, version])).digest("hex");
  }

  async save(plan: BurndownPlan, result: BurndownResult, evidenceUrl: string, expectedUpdatedAt: string | null): Promise<boolean> {
    const saved = await this.request(`/api/lab/reviews/${encodeURIComponent(plan.findingId)}/burndown`, {
      expectedUpdatedAt, question: plan.plan.question, successCriteria: plan.plan.successCriteria,
      status: result.status, result: result.summary, evidenceUrl });
    if (saved === null) return false;
    z.object({ id: z.string().uuid() }).parse(saved);
    return true;
  }
}

export async function recordExperiment(client: LabClient, plan: BurndownPlan, result: BurndownResult,
  evidenceUrl: string, candidate: BurndownCandidate, guard: string): Promise<boolean> {
  if (result.findingId !== plan.findingId || candidate.filename !== plan.findingId) throw new Error("Finding mismatch");
  const state = await client.state();
  if (attemptedFindingIds(state).has(plan.findingId) || client.guard(plan, candidate, state) !== guard) return false;
  const review = state.reviews.find(review => review.findingId === plan.findingId);
  return client.save(plan, result, evidenceUrl, review?.updatedAt ?? null);
}
