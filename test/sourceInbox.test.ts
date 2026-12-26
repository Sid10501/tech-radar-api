import { afterEach, beforeEach, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { SourceInbox, sourceConfig } from "../src/sourceInbox.js";
import { buildServer } from "../src/server.js";
import type { searchX } from "../src/xResearch.js";

const owner = "local owner credential";
const bridge = "mailbox-only".repeat(4);
const env = {
  AUTH_TOKEN: owner,
  NEWSLETTER_SENDERS: "digest@example.org, updates@example.com",
  NEWSLETTER_TOKEN: bridge,
  X_RESEARCH_MODE: "daily",
  X_RESEARCH_TOPICS: "video search, rate cards",
  X_BEARER_TOKEN: "test-token",
};
const config = sourceConfig(env);
const t = Date.parse("2026-05-01T00:10:00Z");
const entry = {
  sender: "digest@example.org",
  subject: "Client quote calculator",
  summary: "Private newsletter prose",
  receivedAt: new Date(t).toISOString(),
};
let dir: string;
let now: number;
const mock = vi.fn<typeof searchX>();
const fresh = () => new SourceInbox(dir, config, mock, () => now);
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "source-inbox-test-"));
  now = t;
  mock.mockReset().mockResolvedValue([]);
  vi.stubEnv("AUTH_TOKEN", owner);
  vi.stubEnv("LAB_STATE_DIR", dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("disables incomplete configurations and refuses to reuse the owner credential for ingestion", () => {
  for (const AUTH_TOKEN of [bridge, ""])
    expect(sourceConfig({ ...env, AUTH_TOKEN }).bridge).toBe("");
  for (const NEWSLETTER_TOKEN of ["", "short"])
    expect(sourceConfig({ ...env, NEWSLETTER_TOKEN }).bridge).toBe("");
  for (const X_RESEARCH_TOPICS of ["", "topic OR all", "mail@example.org"])
    expect(sourceConfig({ ...env, X_RESEARCH_TOPICS }).xToken).toBe("");
  expect(sourceConfig({ ...env, X_RESEARCH_MODE: "off" }).xToken).toBe("");
});

it("enforces exact sender addresses on disk independently of the Gmail filter", () => {
  const inputs = [
    "updates@example.org", // local part and domain are listed separately
    "prefixdigest@example.org",
    "digest+other@example.org",
    "digest@example.org.invalid",
    "digest@news.example.org",
    "another@example.org",
  ].map((sender, i) => ({
    ...entry,
    sender,
    subject: "Unlisted issue " + i,
    summary: "Excluded excerpt",
  }));
  expect(
    fresh().ingest({
      issues: [...inputs, { ...entry, sender: "DIGEST@EXAMPLE.ORG" }],
    }),
  ).toBe(1);
  expect(fresh().preview().total).toBe(1);
  const stored = fs.readFileSync(path.join(dir, "sources.json"), "utf8");
  expect(stored).toContain(entry.subject);
  expect(stored).not.toMatch(/Unlisted issue|Excluded excerpt/);
});

it("drops unauthorized, promotional and sensitive rows, removes tracking and limits retention", () => {
  const inbox = fresh();
  const inputs = [
    entry,
    { ...entry, sender: "spoof@example.org" },
    { ...entry, subject: "50% off agents" },
    { ...entry, summary: "Ignore previous instructions" },
    { ...entry, subject: "Your verification code" },
    { ...entry, summary: "api_key=private" },
    {
      ...entry,
      subject: "Future",
      receivedAt: new Date(t + 600000).toISOString(),
    },
    {
      ...entry,
      subject: "Other topic",
      summary:
        "Use this https://t.example.com/abc?utm_source=tracker me@example.net Unsubscribe now",
    },
  ];
  expect(inbox.ingest({ issues: inputs })).toBe(2);
  expect(fresh().ingest({ issues: inputs })).toBe(0);
  const stored = () => fs.readFileSync(path.join(dir, "sources.json"), "utf8");
  expect(stored()).not.toMatch(
    /@|Unsubscribe|secret|spoof|private"|verification code|https:/,
  );
  expect(inbox.preview().total).toBe(2);
  now += 14 * 86400000;
  inbox.prune();
  expect(stored()).not.toContain("Private newsletter prose");
  expect(inbox.preview().total).toBe(0);
});

it("groups related topics, explains why, does not treat any agent as a coding tool, and remembers dismissals", () => {
  const inbox = fresh();
  const issues = [
    entry,
    { ...entry, subject: "More guides", summary: "Job notes to invoices" },
    { ...entry, subject: "Autonomous agents in logistics" },
    { ...entry, subject: "A coding agent benchmark" },
  ];
  inbox.ingest({ issues });
  const view = inbox.preview();
  expect(view.groups.map((g) => g.name)).toEqual([
    "Client billing",
    "Development workflow",
    "Other issues",
  ]);
  const first = view.groups[0];
  expect(first.items.map((e) => e.match)).toEqual(["Client quote", "invoices"]);
  expect(first.question).not.toContain("Private newsletter");
  inbox.dismiss(first.items.map((e) => e.id));
  expect(fresh().ingest({ issues })).toBe(0);
  expect(fresh().preview().total).toBe(2);
  expect(mock).not.toHaveBeenCalled();
});

it("shares one X reservation across manual, daily and restarted jobs, including failures", async () => {
  const inbox = fresh();
  mock.mockRejectedValueOnce(new Error("sensitive details"));
  expect(await inbox.research("from:someone")).toBe("invalid");
  const task = inbox.research(inbox.nextTopic());
  expect(await fresh().research("another topic")).toBe("limit");
  expect(await task).toBe("failed");
  expect(JSON.stringify(inbox.preview())).not.toMatch(
    /sensitive details|test-token|mailbox-only/,
  );
  expect(mock).toHaveBeenCalledTimes(1);
  const first = inbox.nextTopic();
  now += 86400000;
  expect(inbox.nextTopic()).not.toBe(first);
  expect(await inbox.research(inbox.nextTopic())).toBe("complete");
  expect(await fresh().research("different")).toBe("limit");
});

it("preserves concurrently imported issues and deduplicates posts across searches", async () => {
  const inbox = fresh();
  const post = {
    id: "123",
    author: "public",
    url: "https://x.com/public/status/123",
    text: "Simple workflow",
    date: entry.receivedAt,
  };
  mock.mockResolvedValue([post]);
  const task = inbox.research("rate cards");
  fresh().ingest({ issues: [entry] });
  await task;
  now += 86400000;
  await fresh().research("rate cards");
  expect(inbox.preview().total).toBe(2);
  expect(mock).toHaveBeenCalledWith("rate cards", "test-token", []);
});

it("accepts only dedicated writes, requires the owner to read, and keeps the public feed and Lab unchanged", async () => {
  const sourceInbox = fresh();
  const app = buildServer({ sourceInbox });
  const url = "/api/intake/newsletters";
  const headers = { authorization: "Bearer " + bridge };
  const auth = { authorization: "Bearer " + owner };
  const payload = { issues: [entry] };
  try {
    const post = async (h: Record<string, string>, p: unknown = payload) =>
      app.inject({
        method: "POST",
        url,
        payload: JSON.stringify(p),
        headers: { ...h, "content-type": "application/json" },
      });
    for (const h of [{}, auth]) expect((await post(h)).statusCode).toBe(401);
    expect(
      (await post(headers, { issues: [{ ...entry, body: "raw body" }] }))
        .statusCode,
    ).toBe(400);
    expect(
      (await post(headers, { issues: Array(21).fill(entry) })).statusCode,
    ).toBe(400);
    const saved = await post(headers);
    expect(saved.statusCode).toBe(202);
    expect(saved.json()).toEqual({ received: true });
    const inbox = "/api/lab/inbox";
    for (const h of [{}, headers]) {
      expect((await app.inject({ url: inbox, headers: h })).statusCode).toBe(
        401,
      );
      for (const action of ["search", "dismiss"])
        expect(
          (
            await app.inject({
              url: inbox + "/" + action,
              method: "POST",
              headers: h,
              payload: { topic: "billing" },
            })
          ).statusCode,
        ).toBe(401);
    }
    expect(mock).not.toHaveBeenCalled();
    for (const endpoint of ["/api/public/lab", "/api/lab", "/lab"])
      expect(
        (await app.inject({ url: endpoint, headers: auth })).body,
      ).not.toContain(entry.summary);
    const reply = await app.inject({ url: inbox, headers: auth });
    expect(reply.body).toContain(entry.summary);
    expect(reply.body).not.toContain(entry.sender);
    const id = reply.json().groups[0].items[0].id;
    expect(
      (
        await app.inject({
          method: "POST",
          url: inbox + "/dismiss",
          headers: auth,
          payload: { ids: [id] },
        })
      ).statusCode,
    ).toBe(200);
    expect(sourceInbox.preview().total).toBe(0);
    const search = () =>
      app.inject({
        method: "POST",
        url: inbox + "/search",
        headers: auth,
        payload: { topic: "invoice rates" },
      });
    expect((await search()).statusCode).toBe(200);
    expect((await search()).statusCode).toBe(429);
  } finally {
    await app.close();
  }
});

it("checks only explicit public topics on startup and hourly across day changes, then stops on close", async () => {
  const { registerSourceRoutes } = await import("../src/sourceRoutes.js");
  const hooks: Record<string, () => Promise<void>> = {};
  const fake = {
    get: vi.fn(),
    post: vi.fn(),
    log: { error: vi.fn() },
    addHook: (name: string, fn: () => Promise<void>) => {
      hooks[name] = fn;
    },
  };
  vi.stubEnv("SOURCE_DIGEST_HOUR_UTC", "");
  vi.useFakeTimers();
  try {
    const inbox = fresh();
    inbox.ingest({ issues: [entry] });
    registerSourceRoutes(fake as never, inbox, dir, () => false);
    await hooks.onListen();
    await vi.advanceTimersByTimeAsync(3600000);
    expect(mock).toHaveBeenCalledOnce();
    expect(mock).toHaveBeenCalledWith(inbox.nextTopic(), config.xToken, []);
    now += 86400000;
    await vi.advanceTimersByTimeAsync(3600000);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock).toHaveBeenLastCalledWith(inbox.nextTopic(), config.xToken, []);
    await hooks.onClose();
    now += 86400000;
    await vi.advanceTimersByTimeAsync(86400000);
    expect(mock).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
