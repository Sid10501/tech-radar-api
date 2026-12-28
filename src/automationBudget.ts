import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const ledgerSchema = z
  .object({
    recovery: z.number().int().nonnegative().default(0),
    ideas: z.number().int().nonnegative(),
    x: z.number().int().nonnegative(),
    github: z.number().int().nonnegative(),
  })
  .strict();
type Ledger = z.infer<typeof ledgerSchema>;

export function labStateDirectory() {
  return (
    process.env.LAB_STATE_DIR?.trim() ||
    path.join(process.env.RUN_STATE_DIR ?? os.tmpdir(), "lab")
  );
}

export class BudgetError extends Error {
  constructor() {
    super(
      "Automation paused. Check the monthly budget, storage and model pricing in the owner Lab.",
    );
    this.name = "BudgetError";
  }
}

// Same single-writer volume as the Lab. Commit the reservation synchronously
// before each provider call. Timeouts and failed requests keep their reserve.
export class AutomationBudget {
  constructor(
    private readonly dir: string,
    private readonly limit = process.env.AUTOMATION_MONTHLY_CENTS ?? "2000",
    private readonly now = () => new Date(),
  ) {}

  private read(month: string) {
    const file = path.join(this.dir, month + ".json");
    try {
      return ledgerSchema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT")
        return { recovery: 0, ideas: 0, x: 0, github: 0 };
      throw new BudgetError();
    }
  }

  summary() {
    const month = this.now().toISOString().slice(0, 7);
    const limit = /^\d{1,4}$/.test(this.limit)
      ? Math.min(2000, Number(this.limit))
      : 0;
    const holds = this.read(month);
    const reserved = holds.ideas + holds.github + holds.x + holds.recovery;
    return {
      month,
      limit,
      holds,
      reserved,
      remaining: Math.max(0, limit - reserved),
    };
  }

  private reserve(kind: keyof Ledger, cents: number) {
    const { month, remaining, holds } = this.summary();
    if (!Number.isSafeInteger(cents) || cents < 1 || cents > remaining)
      throw new BudgetError();
    holds[kind] += cents;
    const file = path.join(this.dir, month + ".json");
    const temp = file + "." + randomUUID();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(temp, JSON.stringify(holds), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    fs.renameSync(temp, file);
  }

  reserveX() {
    // One page, 10 posts + at most 10 expanded authors. No pagination.
    this.reserve("x", 25);
  }

  reserveClaude(
    kind: "github" | "ideas" | "recovery",
    model: string,
    request: { max_tokens: number },
  ) {
    if (
      ![
        "claude-sonnet-4-6",
        "claude-haiku-4-5",
        "claude-haiku-4-5-20251001",
      ].includes(model) ||
      !Number.isSafeInteger(request.max_tokens) ||
      request.max_tokens < 1 ||
      request.max_tokens > 4096
    )
      throw new BudgetError();
    // Text-only inputs. Pad serialized UTF-8 bytes with 8192 tokens for framing
    // and tool schemas. Reserve at $6/M input including cache writes, $20/M output.
    const input = Buffer.byteLength(JSON.stringify(request)) + 8192;
    const cents = Math.ceil((input * 6 + request.max_tokens * 20) / 10000);
    this.reserve(kind, Math.max(25, cents));
  }
}

export function currentBudget() {
  return new AutomationBudget(
    path.join(labStateDirectory(), "automation-budget"),
  );
}
