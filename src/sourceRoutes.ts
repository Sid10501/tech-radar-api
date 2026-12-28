import type { projectResearch } from "./projectResearch.js";
import { currentBudget } from "./automationBudget.js";
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { SourceInbox, NewsletterBatch, MailCheck } from "./sourceInbox.js";
import { sendSourceDigest } from "./sourceDigest.js";

function matches(header: string | undefined, token: string) {
  if (!token || !header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7));
  const secret = Buffer.from(token);
  return given.length === secret.length && timingSafeEqual(given, secret);
}

export function registerSourceRoutes(
  app: FastifyInstance,
  inbox: SourceInbox,
  dir: string,
  authorized: (req: FastifyRequest) => boolean,
  research?: () => Promise<ReturnType<typeof projectResearch>>,
) {
  app.post(
    "/api/intake/newsletters",
    {
      bodyLimit: 96 * 1024,
      onRequest: async (req, reply) => {
        if (!matches(req.headers.authorization, inbox.config.bridge))
          return reply.code(401).send({ error: "Unauthorized" });
      },
    },
    async (req, reply) => {
      const input = NewsletterBatch.safeParse(req.body);
      if (!input.success)
        return reply
          .code(400)
          .send({ error: "Provide 1–20 newsletter previews." });
      try {
        inbox.ingest(input.data);
        // A write-only credential must not reveal the allowlist or whether a specific issue exists.
        return reply.code(202).send({ received: true });
      } catch {
        return reply.code(503).send({ error: "Could not save issues." });
      }
    },
  );

  app.post("/api/intake/newsletters/check", {
    bodyLimit: 512,
    onRequest: async (req, reply) => {
      if (!matches(req.headers.authorization, inbox.config.bridge))
        return reply.code(401).send({ error: "Unauthorized" });
    },
  }, async (req, reply) => {
    const check = MailCheck.safeParse(req.body);
    if (!check.success) return reply.code(400).send({ error: "Invalid check." });
    try {
      inbox.recordMailCheck(check.data);
      return reply.code(202).send({ received: true });
    } catch {
      return reply.code(503).send({ error: "Could not save check." });
    }
  });

  const owner = {
    onRequest: async (
      req: FastifyRequest,
      reply: import("fastify").FastifyReply,
    ) => {
      if (!authorized(req))
        return reply
          .code(401)
          .send({ error: "Unlock the owner workspace first." });
    },
  };
  app.get("/api/lab/inbox", owner, async (_req, reply) => {
    try {
      reply.header("Cache-Control", "private, no-store");
      const preview = inbox.preview();
      const groups = preview.groups.map(group => ({
        ...group,
        items: group.items.map(item => {
          if (item.kind !== "email" || !item.mailbox || !item.gmailId) return item;
          const account = item.mailbox === "personal"
            ? process.env.RADAR_GMAIL_PERSONAL
            : process.env.RADAR_GMAIL_PROFESSIONAL;
          if (!account || !z.string().email().safeParse(account).success) return item;
          // Same account-aware permalink Gmail provides for this specific message.
          const url = "https://mail.google.com/mail/u/?authuser=" +
            encodeURIComponent(account) + "#all/" + item.gmailId;
          return { ...item, url };
        })
      }));
      return { ...preview, groups, researchEnabled: !!research, budget: currentBudget().summary() };
    } catch {
      return reply
        .code(503)
        .send({ error: "Could not open the private inbox." });
    }
  });
  // Keep the reader available if the memory checkout is slow or offline.
  app.get("/api/lab/inbox/research", owner, async (_req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    if (!research) return { status: "off", suggestions: [] };
    try {
      return await research();
    } catch {
      return reply.code(503).send({ error: "Project matches are unavailable. Check the memory checkout." });
    }
  });
  app.post("/api/lab/inbox/dismiss", owner, async (req, reply) => {
    const input = z
      .object({
        ids: z
          .array(z.string().regex(/^[a-f0-9]{64}$/))
          .min(1)
          .max(300),
      })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      return reply.code(400).send({ error: "Choose the issues to dismiss." });
    try {
      inbox.dismiss(input.data.ids);
      return { ok: true };
    } catch {
      return reply.code(503).send({ error: "Could not update inbox." });
    }
  });
  app.post("/api/lab/inbox/search", owner, async (req, reply) => {
    const input = z
      .object({ topic: z.string().trim().max(60) })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      return reply.code(400).send({ error: "Choose a public search topic." });
    try {
      const status = await inbox.research(input.data.topic);
      if (status === "complete") return { status };
      const errors = {
        budget: [429, "X paused. Check the monthly automation budget."],
        disabled: [503, "Check X settings before searching."],
        invalid: [400, "Use one to six plain words without search operators."],
        limit: [429, "Today's X request was already used."],
        failed: [
          502,
          "X did not return a usable response. Check API access. Today's slot is used.",
        ],
      } as const;
      const [code, error] = errors[status];
      return reply.code(code).send({ error });
    } catch {
      return reply
        .code(503)
        .send({ error: "Check the inbox before retrying." });
    }
  });

  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      inbox.prune();
      if (inbox.config.daily) await inbox.research(inbox.nextTopic());
      if (process.env.SOURCE_DIGEST_HOUR_UTC)
        await sendSourceDigest(dir, inbox.preview().groups);
    } catch {
      app.log.error(
        "Private inbox sync failed. Check storage and integration settings.",
      );
    } finally {
      busy = false;
    }
  }
  let timer: NodeJS.Timeout | undefined;
  app.addHook("onListen", async () => {
    timer = setInterval(() => void tick(), 3600_000);
    timer.unref();
    void tick();
  });
  app.addHook("onClose", async () => clearInterval(timer));
}
