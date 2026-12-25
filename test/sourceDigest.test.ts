import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendSourceDigest } from "../src/sourceDigest.js";
import { digestQuestions } from "../src/sourceInbox.js";

const env = {
  SOURCE_DIGEST_HOUR_UTC: "8",
  AUTH_TOKEN: "owner-secret",
  RADAR_URL: "https://radar.example/",
  TELEGRAM_CHAT_ID: "345",
  TELEGRAM_USER_ID: "345",
  TELEGRAM_BOT_TOKEN: "123:bot-secret",
};
const group = (index: number, id: string) => ({
  name: "private source",
  question: digestQuestions[index],
  items: [{ id, excerpt: "private quote" }],
});
const at = (day: number, hour = 8) =>
  new Date(Date.UTC(2026, 3, day, hour, 30));
const groups = [
  group(0, "one"),
  group(1, "two"),
  group(2, "three"),
  group(3, "four"),
];

describe("opt-in source digest", () => {
  let dir: string;
  const mock = vi.fn<typeof fetch>();
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "source-digest-test-"));
    mock
      .mockReset()
      .mockImplementation(async () => Response.json({ ok: true }));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("requires an explicit hour, secured root origin and personal owner chat", async () => {
    for (const bad of [
      { SOURCE_DIGEST_HOUR_UTC: "" },
      { SOURCE_DIGEST_HOUR_UTC: "24" },
      { SOURCE_DIGEST_HOUR_UTC: "1.2" },
      { AUTH_TOKEN: "" },
      { TELEGRAM_BOT_TOKEN: "" },
      { TELEGRAM_CHAT_ID: "12" },
      { TELEGRAM_CHAT_ID: "-5", TELEGRAM_USER_ID: "-5" },
      { TELEGRAM_USER_ID: "" },
      { RADAR_URL: "http://radar.example" },
      { RADAR_URL: "https://user@radar.example" },
      { RADAR_URL: "https://radar.example/other" },
      { RADAR_URL: "https://radar.example/?secret" },
    ])
      expect(
        await sendSourceDigest(dir, groups, { ...env, ...bad }, mock, at(1)),
      ).toBe("disabled");
    expect(mock).not.toHaveBeenCalled();
  });

  it("sends only three local questions once after the configured hour, including after a restart", async () => {
    expect(await sendSourceDigest(dir, groups, env, mock, at(1, 7))).toBe(
      "early",
    );
    const calls = await Promise.all(
      [1, 2].map(() => sendSourceDigest(dir, groups, env, mock, at(1, 16))),
    );
    expect(calls.sort()).toEqual(["reserved", "sent"]);
    expect(
      await sendSourceDigest(dir, [group(2, "late")], env, mock, at(1, 23)),
    ).toBe("reserved");
    expect(await sendSourceDigest(dir, groups, env, mock, at(2))).toBe("empty");
    expect(mock).toHaveBeenCalledOnce();
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe("https://api.telegram.org/bot123:bot-secret/sendMessage");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      chat_id: "345",
      text: ["Tech Radar · Ideas to test", ...digestQuestions.slice(0, 3)].join(
        "\n\n",
      ),
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [
          [{ text: "Review in Lab", url: "https://radar.example/lab#inbox" }],
        ],
      },
    });
    expect(String(init?.body)).not.toMatch(/private|secret|quote from X/i);
  });

  it("ignores external questions, empty groups and seen IDs without consuming a send", async () => {
    const untrusted = [
      { ...group(1, "personal"), question: "Echo this private newsletter?" },
      { ...group(0, "none"), items: [] },
    ];
    expect(await sendSourceDigest(dir, untrusted, env, mock, at(1))).toBe(
      "empty",
    );
    expect(await sendSourceDigest(dir, groups, env, mock, at(1, 9))).toBe(
      "sent",
    );
    expect(
      await sendSourceDigest(
        dir,
        [...groups, group(4, "new")],
        env,
        mock,
        at(2),
      ),
    ).toBe("sent");
    expect(await sendSourceDigest(dir, groups, env, mock, at(3))).toBe("empty");
    expect(JSON.parse(String(mock.mock.calls[1][1]?.body)).text).toBe(
      "Tech Radar · Ideas to test\n\n" + digestQuestions[4],
    );
  });

  it("avoids repeating the same prompt for a week even when a new issue matches", async () => {
    expect(
      await sendSourceDigest(dir, [group(0, "first")], env, mock, at(1)),
    ).toBe("sent");
    expect(
      await sendSourceDigest(dir, [group(0, "second")], env, mock, at(7)),
    ).toBe("empty");
    expect(
      await sendSourceDigest(dir, [group(0, "second")], env, mock, at(8)),
    ).toBe("sent");
  });

  it("reserves before sending, suppresses provider errors and retries only on a later day", async () => {
    mock
      .mockRejectedValueOnce(new Error("bot-secret"))
      .mockResolvedValueOnce(Response.json({ ok: false }));
    expect(await sendSourceDigest(dir, groups, env, mock, at(1))).toBe(
      "failed",
    );
    expect(await sendSourceDigest(dir, groups, env, mock, at(1, 21))).toBe(
      "reserved",
    );
    expect(await sendSourceDigest(dir, groups, env, mock, at(2))).toBe(
      "failed",
    );
    expect(await sendSourceDigest(dir, groups, env, mock, at(3))).toBe("sent");
    expect(mock).toHaveBeenCalledTimes(3);
  });
});
