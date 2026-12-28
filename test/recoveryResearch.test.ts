import { it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { registerRecoveryResearch } from "../src/recoveryResearchRoutes.js";
import { RecoveryResearchStore } from "../src/recoveryResearch.js";
import { ProviderCreditsError } from "../src/agents/anthropicClient.js";

it("requires owner access, uses current evidence and persists idempotent success, failure and concurrent attempts", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "recovery-research-"));
  const item = { id:"a", evidenceHash:"h1", filename:"a.md", title:"t", caption:"archived caption", slides:[], failure:"credit", failureDate:"2026-11-27", sourceUrl:"https://example.com" };
  let finish!: (text:string) => void;
  const model = vi.fn(async () => new Promise<string>(resolve => { finish = resolve; }));
  const store = new RecoveryResearchStore(root, model), app = Fastify();
  const lookup = vi.fn(async () => [item]);
  registerRecoveryResearch(app, store, req => req.headers.authorization === "owner", lookup);
  const url = "/api/recoveries/a/research", headers = {authorization:"owner"};
  const actionId = randomUUID();
  const post = (id:string, hash:string) => app.inject({method:"POST",url,headers,payload:{actionId:id,evidenceHash:hash}});
  try {
    expect((await app.inject({url})).statusCode).toBe(401);
    expect((await app.inject({method:"POST",url})).statusCode).toBe(401);
    expect(lookup).not.toHaveBeenCalled();
    expect((await post(actionId,"stale")).statusCode).toBe(409);
    expect((await post("invalid","h1")).statusCode).toBe(400);
    const first = post(actionId,"h1").then(r => r.json());
    await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(1));
    expect((await post(actionId,"h1")).json().attempt.status).toBe("running");
    expect((await post(randomUUID(),"h1")).statusCode).toBe(409);
    finish("Private research");
    expect((await first).attempt.result).toBe("Private research");
    const reopened = new RecoveryResearchStore(root, model);
    expect((await reopened.retry(item, actionId, "h1")).result).toBe("Private research");
    expect(model).toHaveBeenCalledTimes(1);
    item.evidenceHash = "h2";
    expect((await post(actionId,"h1")).statusCode).toBe(409);
    expect((await post(actionId,"h2")).statusCode).toBe(409);
    model.mockRejectedValueOnce(new ProviderCreditsError());
    const failedId = randomUUID();
    expect((await post(failedId,"h2")).json().attempt.error).toContain("credits");
    expect((await post(failedId,"h2")).json().attempt.status).toBe("failed");
    expect(model).toHaveBeenCalledTimes(2);
    expect((await app.inject({url,headers})).headers["cache-control"]).toContain("no-store");
    expect(fs.statSync(path.join(root,fs.readdirSync(root)[0])).mode & 0o777).toBe(0o600);
  } finally { await app.close(); fs.rmSync(root,{recursive:true,force:true}); }
});

it("charges the recovery budget and sends only archived evidence to the configured model", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recovery-budget-"));
  const {researchSavedEvidence} = await import("../src/recoveryResearch.js");
  const {currentBudget} = await import("../src/automationBudget.js");
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  try {
    vi.stubEnv("LAB_STATE_DIR", dir);
    vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://model.invalid");
    vi.stubEnv("RADAR_MODEL", "claude-sonnet-4-6");
    vi.stubEnv("AUTOMATION_MONTHLY_CENTS", "25");
    const call = vi.spyOn(Anthropic.Messages.prototype, "create").mockResolvedValue({
      type:"message", stop_reason:"end_turn", content:[{type:"text", text:"Private suggestion."}],
    } as never);
    const source = {id:"a", filename:"private-path.md", sourceUrl:"https://source.invalid", title:"Archived title", caption:"Archived caption", slides:[{index:1,topic:"Subject",text:"Archived slide"}], failureDate:"2026-11-27", failure:"private failure reason", evidenceHash:"abc"};
    expect(await researchSavedEvidence(source)).toBe("Private suggestion.");
    expect(call).toHaveBeenCalledTimes(1);
    const body = JSON.stringify(call.mock.calls[0][0]);
    expect(body).toContain("Archived caption");
    expect(body).toContain("Archived slide");
    expect(body).not.toMatch(/private failure reason|private-path|source\.invalid|"tools":/);
    expect(currentBudget().summary().holds.recovery).toBe(25);
    await expect(researchSavedEvidence(source)).rejects.toThrow("budget");
    expect(call).toHaveBeenCalledTimes(1);
  } finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(dir,{recursive:true,force:true}); }
});
