import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { RecoveryConflict, RecoveryResearchStore } from "./recoveryResearch.js";
import type { listSavedRecoveries } from "./savedRecoveries.js";

export function registerRecoveryResearch(app: FastifyInstance, store: RecoveryResearchStore,
  authorized: (req: FastifyRequest) => boolean, recoveries: () => Promise<Awaited<ReturnType<typeof listSavedRecoveries>>>) {
  const url = "/api/recoveries/:id/research";
  const options = { preHandler: async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    if (!authorized(req)) return reply.code(401).send({error:"Unlock the owner workspace first."});
  }};
  app.get<{Params:{id:string}}>(url, options, async (req, reply) => {
    if (!(await recoveries()).some(r => r.id === req.params.id)) return reply.code(404).send({error:"Saved recovery unavailable."});
    return {attempt:store.latest(req.params.id)};
  });
  app.post<{Params:{id:string}}>(url, options, async (req, reply) => {
    const parsed = z.object({actionId:z.string().uuid(), evidenceHash:z.string().min(1).max(128)}).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:"Supply a new action ID and the saved evidence hash."});
    const recovery = (await recoveries()).find(r => r.id === req.params.id);
    if (!recovery) return reply.code(404).send({error:"Saved recovery unavailable."});
    try {
      return {attempt:await store.retry(recovery, parsed.data.actionId, parsed.data.evidenceHash)};
    } catch (err) {
      if (err instanceof RecoveryConflict) return reply.code(409).send({error:err.message});
      throw err;
    }
  });
}
