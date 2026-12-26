import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleTelegramUpdate } from "../src/telegram.js";
import { DuplicateRunError, registerPipelineRun } from "../src/runner.js";

// Exercise the real public URL checks with no network traffic.
const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup }));

const owner = { message_id: 77, chat: { id: 100 }, from: { id: 200 } };
const send = vi.fn();
const start = vi.fn((_url: string) => new Promise<unknown>(() => {}));
const submit = (text: string) => handleTelegramUpdate({ message: { ...owner, text } }, { send, runPipeline: start });
const responses = () => send.mock.calls.map(([, text]) => text).join("\n");

describe("owner Telegram batch intake", () => {
  beforeEach(() => {
    vi.stubEnv("TELEGRAM_CHAT_ID", "100");
    vi.stubEnv("TELEGRAM_USER_ID", "200");
    lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it.each(["text", "caption"])("accepts an embedded social link in %s with the requested routing", async field => {
    const url = "https://youtu.be/VideoA";
    const entities = [{ type: "text_link", url }, { type: "text_link", url }];
    const message = { ...owner, [field]: "/stock watch this", [field === "text" ? "entities" : "caption_entities"]: entities };
    await handleTelegramUpdate({ message }, { send, runPipeline: start });
    expect(start).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ intent: "finance" }));
  });

  it.each(["https://youtu.be/second", "/batch run https://youtu.be/second", "/retry watch"])("never silently drops or force-runs an embedded link with %s", async text => {
    const message = { ...owner, text, entities: [{ type: "text_link", url: "https://youtu.be/first" }] };
    await handleTelegramUpdate({ message }, { send, runPipeline: start });
    expect(start).not.toHaveBeenCalled();
    expect(responses()).toContain("Nothing queued");
    expect(responses()).not.toContain("youtu.be");
  });

  it.each(["https://127.0.0.1/", "https://youtu.be/first?token=private", "https://x.com.invalid/a", "https://user:pass@youtu.be/first"])("ignores unsafe hidden targets %s", async url => {
    const message = { ...owner, text: "watch", entities: [{ type: "text_link", url }] };
    await handleTelegramUpdate({ message }, { send, runPipeline: start });
    expect(start).not.toHaveBeenCalled();
    expect(responses()).not.toContain(url);
  });

  it("previews canonical duplicates and invalid links without registering anything", async () => {
    await submit("/batch@RadarBot\nhttps://youtu.be/videoA?si=one\nhttps://www.youtube.com/watch?v=videoA\ninvalid");
    expect(start).not.toHaveBeenCalled();
    const text = responses();
    expect(text).toContain("Nothing queued");
    expect(text).toContain("Ready 1");
    expect(text).toContain("Already seen 1");
    expect(text).toContain("Invalid or private 1");
    expect(text).toContain("/batch run");
    expect(text).not.toMatch(/videoA|youtube|https:/);
  });

  it("recognizes an earlier auto run in preview without forcing a retry", async () => {
    vi.stubEnv("RUN_STATE_DIR", "");
    registerPipelineRun("https://example.com/prior", { intent: "auto" });
    await submit("/batch https://example.com/prior?utm_source=chat");
    expect(start).not.toHaveBeenCalled();
    expect(responses()).toContain("Already seen 1 (item 1)");
    expect(responses()).toContain("Ready 0");
  });

  it("sends a positional summary without waiting for jobs or leaking URLs and errors", async () => {
    const slide = "https://www.instagram.com/p/source/?img_index=4";
    start.mockImplementationOnce(() => { throw new DuplicateRunError({
      id: "private-run", url: "https://example.com/secret", status: "processed", startedAt: "2026-01-01",
    }); });
    start.mockImplementationOnce(() => { throw new Error("private error"); });
    await submit("/batch run https://example.com/one https://example.com/two bad " + slide + " https://instagram.com/p/source/");
    expect(start).toHaveBeenCalledTimes(3);
    expect(start).toHaveBeenLastCalledWith(slide, {
      intent: "auto", origin: { channel: "telegram", chatId: "100", messageId: "77" },
    });
    expect(send).toHaveBeenCalledTimes(1);
    const text = responses();
    expect(text).toContain("Queued 1 (item 4)");
    expect(text).toContain("Already seen 2 (items 1, 5)");
    expect(text).toContain("Invalid or private 1 (item 3)");
    expect(text).toContain("Failed to queue 1 (item 2)");
    expect(text).not.toMatch(/secret|example|instagram|private error|private-run|https:/);
  });

  it("does not expose an asynchronous failure or interrupt the other four jobs", async () => {
    start.mockRejectedValueOnce(new Error("https://example.com/hidden?token=secret"));
    await submit("/batch run\n" + [1, 2, 3, 4, 5].map(n => "https://example.com/" + n).join("\n"));
    expect(start).toHaveBeenCalledTimes(5);
    expect(responses()).toContain("Queued 5");
    expect(responses()).toContain("Batch item 1 failed after queueing");
    expect(responses()).not.toMatch(/example|hidden|token|secret/);
  });

  it("rejects non-public hosts, credentials and unsupported schemes before submission", async () => {
    lookup.mockResolvedValueOnce([{ address: "10.1.2.3", family: 4 }]);
    await submit("/batch run http://127.0.0.1/ https://example.com/ https://user:password@example.com/ https://example.com/?api_key=hidden file:///private");
    expect(start).not.toHaveBeenCalled();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(responses()).toContain("Invalid or private 5");
    expect(responses()).not.toMatch(/127|password|example|hidden|api_key/);
  });

  it.each(["/batch", "/batch run", "/batch-run https://example.com/", "/batch run " + "https://example.com/ ".repeat(6)])("rejects missing or excess URLs before lookup for %s", async (text) => {
    await submit(text);
    expect(start).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(responses()).toContain("Nothing queued");
  });

  it("checks owner identity before doing any batch work", async () => {
    vi.stubEnv("TELEGRAM_USER_ID", "999");
    await submit("/batch run https://example.com/");
    vi.stubEnv("TELEGRAM_USER_ID", "");
    vi.stubEnv("TELEGRAM_CHAT_ID", "-100");
    await handleTelegramUpdate({ message: { ...owner, chat: { id: -100 }, text: "/batch run https://example.com/" } }, { send, runPipeline: start });
    expect(start).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(responses().match(/Unauthorized/g)).toHaveLength(2);
  });

  it.each(["", "/tech ", "/stock ", "/retry "])("guides the sender instead of silently taking the first link with '%s'", async (prefix) => {
    await submit(prefix + "https://example.com/one\nhttps://example.com/two");
    expect(start).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(responses()).toContain("/batch");
    expect(responses()).not.toContain("example");
  });
});
