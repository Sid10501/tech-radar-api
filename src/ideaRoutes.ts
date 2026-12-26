import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { FindingIdSchema, type LabStore, LabConflictError } from "./lab.js";
import type { IdeaAgent } from "./ideaAgent.js";

const Input = z.union([
  z.object({ idea: z.string().trim().min(8).max(2000) }).strict(),
  z.object({ findingId: FindingIdSchema }).strict(),
  z.object({ next: z.literal(true) }).strict(),
]);

export function registerIdeaRoutes(
  app: FastifyInstance,
  agent: IdeaAgent,
  lab: LabStore,
  authorized: (request: FastifyRequest) => boolean,
  sync: () => Promise<void>,
) {
  const options = {
    preHandler: async (req: FastifyRequest, reply: import("fastify").FastifyReply) => {
      if (!authorized(req)) return reply.code(401).send({ error: "Unlock the owner workspace first." });
    },
  };
  app.get("/api/lab/ideas", options, async (_req, reply) => {
    try {
      await sync();
      return agent.preview();
    } catch {
      return reply
        .code(503)
        .send({ error: "Could not load the idea queue. Check the archive and Lab storage." });
    }
  });
  app.post("/api/lab/ideas", options, async (req, reply) => {
    const parsed = Input.safeParse(req.body);
    if (!parsed.success)
      return reply
        .code(400)
        .send({ error: "Choose a finding or enter an idea between 8 and 2,000 characters." });
    try {
      if (!("idea" in parsed.data)) await sync();
      const result = await agent.run(parsed.data);
      if (result === "ready") return reply.code(201).send({ status: result });
      const failures = {
        budget: [429, "Draft paused. Check the monthly automation budget and configured model."],
        disabled: [503, "Planning is disabled or the model key is missing."],
        limit: [429, "Today’s attempt has already been used. The next slot opens at midnight UTC."],
        duplicate: [409, "There is already a draft for this idea."],
        unavailable: [409, "This finding is no longer in the queue."],
        failed: [502, "The model did not return a usable draft. Today’s attempt has been used."],
      } as const;
      const [status, error] = failures[result];
      return reply.code(status).send({ error });
    } catch {
      return reply.code(503).send({ error: "Could not confirm the draft. Refresh before trying again." });
    }
  });

  app.post("/api/lab/ideas/accept", options, async (req, reply) => {
    const parsed = z
      .object({ date: z.string().date(), decision: z.literal("Try") })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Choose a dated draft and confirm Try." });
    try {
      await sync();
      const item = agent.forReview(parsed.data.date);
      if (!item) throw new LabConflictError("Draft is no longer eligible.");
      const { draft } = item;
      const brief = lab.createFindingExperiment(
        item.findingId,
        {
          title: draft.title,
          question: draft.question,
          problem: [draft.problem, "Compare with " + draft.baseline, draft.prototype].join("\n\n"),
          successCriteria: draft.successCriteria + "\n\nStop if " + draft.stopIf,
        },
        true,
      );
      return reply.code(201).send({ briefId: brief.id });
    } catch (error) {
      if (error instanceof LabConflictError)
        return reply
          .code(409)
          .send({ error: "The finding or review has changed. Check the existing decision." });
      return reply
        .code(503)
        .send({ error: "Could not confirm the save. Refresh the Lab before trying again." });
    }
  });

  if (agent.mode !== "daily" || !agent.configured) return;
  let checking = false;
  async function tick() {
    if (checking) return;
    checking = true;
    try {
      if (agent.usedToday()) return;
      await sync();
      const status = await agent.run({ next: true });
      app.log.info({ status }, "Daily idea planner");
    } catch {
      app.log.error("Daily idea planner could not check the archive or save its draft");
    } finally {
      checking = false;
    }
  }
  let timer: NodeJS.Timeout | undefined;
  app.addHook("onListen", async () => {
    timer = setInterval(() => void tick(), 60 * 60 * 1000);
    timer.unref();
    void tick();
  });
  app.addHook("onClose", async () => {
    clearInterval(timer);
  });
}
