import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { NewsletterBatch } from "../src/sourceInbox.js";

const read = (file: string) =>
  readFileSync(
    new URL("../integrations/newsletters/" + file, import.meta.url),
    "utf8",
  );
const code = read("Code.gs");
const sender = "digest@news.example";
const alias = "digest+tools@news.example";
const token = "x".repeat(32);
const now = Date.parse("2026-06-15T10:10:00Z");
const week = 7 * 86400000;

function message(
  from = sender,
  date = now,
  subject = "New tools, Better storage, API changes",
  snippet = "This week in software",
) {
  return {
    internalDate: String(date),
    snippet,
    payload: {
      headers: [
        { name: "FrOm", value: from },
        { name: "SUBJECT", value: subject },
        { name: "To", value: "private@recipient.example" },
      ],
      body: { data: "private body" },
    },
  };
}

function bridge(
  rows: ReturnType<typeof message>[],
  config: Record<string, string | undefined> = {},
) {
  const properties: Record<string, string | undefined> = {
    NEWSLETTER_SENDERS: "DIGEST@news.example,\n" + alias + "," + sender,
    NEWSLETTER_TOKEN: token,
    RADAR_URL: "https://radar.example/",
    ...config,
  };
  const list = vi.fn((_user: string, _options: object) => ({
    messages: rows.map((_, i) => ({ id: "private-" + i })),
  }));
  const get = vi.fn(
    (
      _user: string,
      id: string,
      options: { fields: string; metadataHeaders?: string[] },
    ) => {
      if (options.fields === "snippet")
        return { snippet: "Five tips from this release" };
      const row = rows[Number(id.slice(8))];
      const headers = row.payload.headers.filter((h) =>
        options.metadataHeaders?.some(
          (name) => name.toLowerCase() === h.name.toLowerCase(),
        ),
      );
      return {
        ...(options.fields.includes("internalDate") && {
          internalDate: row.internalDate,
        }),
        ...(options.fields.includes("snippet") && { snippet: row.snippet }),
        payload: { headers },
      };
    },
  );
  const fetch = vi.fn((_url: string, _options: { payload: string }) => ({
    getResponseCode: (): number => 202,
  }));
  const log = vi.fn();
  const api = runInNewContext(
    code + "\n({previewNewsletters, syncNewsletters})",
    {
      Gmail: { Users: { Messages: { list, get } } },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (key: string) => properties[key],
        }),
      },
      UrlFetchApp: { fetch },
      console: { log },
      Date: class extends Date {
        static now() {
          return now;
        }
      },
    },
  ) as { previewNewsletters: () => unknown; syncNewsletters: () => unknown };
  return { list, get, fetch, log, ...api };
}

describe("standalone read-only Gmail bridge", () => {
  it("requests only read-only Gmail and external request permissions", () => {
    const manifest = JSON.parse(read("appsscript.json"));
    expect(manifest.oauthScopes).toEqual([
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/script.external_request",
    ]);
    expect(manifest.dependencies.enabledAdvancedServices).toEqual([
      { userSymbol: "Gmail", serviceId: "gmail", version: "v1" },
    ]);
  });

  it("previews sender counts without a token, destination, subjects, snippets or transmission", () => {
    const mock = bridge(
      [message(), message(alias), message("unrelated@example.org")],
      { NEWSLETTER_TOKEN: "", RADAR_URL: "" },
    );
    expect(mock.previewNewsletters()).toEqual([
      { sender, count: 1 },
      { sender: alias, count: 1 },
    ]);
    expect(mock.fetch).not.toHaveBeenCalled();
    for (const [, , options] of mock.get.mock.calls) {
      expect(options).toEqual({
        format: "metadata",
        metadataHeaders: ["From"],
        fields: "internalDate,payload(headers(name,value))",
      });
    }
    expect(mock.log).toHaveBeenCalledWith(
      "Matches in sender order (up to 100 messages): 1, 1",
    );
  });

  it("checks addresses and receipt dates locally, discarding aliases added by Gmail and repeated issues", () => {
    const duplicateFrom = message();
    duplicateFrom.payload.headers.push({ name: "From", value: alias });
    const mock = bridge([
      message("Weekly Brief <DIGEST@NEWS.EXAMPLE>"),
      message(sender),
      message(alias, now - week + 1, "More tips", ""),
      message(sender, now - week - 1),
      message(sender, now + 1),
      message(sender + ".invalid"),
      message("digest+unlisted@news.example"),
      message(sender + " <other@example.org>"),
      duplicateFrom,
      message("other@example.org, " + sender),
      message("other@example.org <" + sender + ">"),
    ]);
    expect(mock.syncNewsletters()).toEqual({ submitted: 2 });
    const options = mock.list.mock.calls[0][1];
    expect(options).toMatchObject({
      maxResults: 100,
      includeSpamTrash: false,
      fields: "messages(id)",
      q: expect.stringContaining("{from:" + sender + " from:" + alias + "}"),
    });
    expect(options).toMatchObject({
      q: expect.stringContaining("after:" + (now - week) / 1000),
    });
    expect(mock.get).toHaveBeenCalledWith("me", "private-2", {
      fields: "snippet",
    });
    const fromOnly = {
      format: "metadata",
      metadataHeaders: ["From"],
      fields: "internalDate,payload(headers(name,value))",
    };
    const details = {
      format: "metadata",
      metadataHeaders: ["From", "Subject"],
      fields: "snippet,payload(headers(name,value))",
    };
    expect(mock.get.mock.calls.slice(0, 7)).toEqual([
      ["me", "private-0", fromOnly],
      ["me", "private-0", details],
      ["me", "private-1", fromOnly],
      ["me", "private-1", details],
      ["me", "private-2", fromOnly],
      ["me", "private-2", details],
      ["me", "private-2", { fields: "snippet" }],
    ]);
    // Gmail may return near misses, aliases and old messages in a search.
    // No subject or snippet may be requested for any of those IDs.
    expect(mock.get.mock.calls.slice(7)).toEqual(
      Array.from({ length: 8 }, (_, i) => [
        "me",
        "private-" + (i + 3),
        fromOnly,
      ]),
    );
    expect(mock.fetch).toHaveBeenCalledTimes(1);
    expect(mock.fetch).toHaveBeenCalledWith(
      "https://radar.example/api/intake/newsletters",
      {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + token },
        followRedirects: false,
        muteHttpExceptions: true,
        payload: expect.any(String),
      },
    );
    expect(JSON.parse(mock.fetch.mock.calls[0][1].payload)).toEqual({
      issues: [
        {
          sender,
          subject: "New tools, Better storage, API changes",
          summary: "This week in software",
          receivedAt: new Date(now).toISOString(),
        },
        {
          sender: alias,
          subject: "More tips",
          summary: "Five tips from this release",
          receivedAt: new Date(now - week + 1).toISOString(),
        },
      ],
    });
    expect(mock.log).not.toHaveBeenCalled();
  });

  it("never fetches content for ambiguous, missing, malformed or unlisted senders", () => {
    const duplicate = message();
    duplicate.payload.headers.push({ name: "From", value: sender });
    const absent = message();
    absent.payload.headers.shift();
    const rows = [
      duplicate,
      absent,
      message("newsletter@news.example"),
      message("digest+elsewhere@news.example"),
      message("prefix" + sender),
      message(sender + ".evil"),
      message("Team <" + sender + ">, Others <" + alias + ">"),
      message("Team\r\n <" + sender + ">"),
      message("Team, others <" + sender + ">"),
    ];
    const mock = bridge(rows);
    expect(mock.syncNewsletters()).toEqual({ submitted: 0 });
    expect(mock.get).toHaveBeenCalledTimes(rows.length);
    for (const [, , options] of mock.get.mock.calls) {
      expect(options).toEqual({
        format: "metadata",
        metadataHeaders: ["From"],
        fields: "internalDate,payload(headers(name,value))",
      });
    }
    expect(mock.fetch).not.toHaveBeenCalled();
  });

  it("skips a preview when the second response has a different From address, even a listed alias", () => {
    const mock = bridge([message(alias)]);
    mock.get.mockReturnValueOnce({
      internalDate: String(now),
      payload: { headers: [{ name: "From", value: sender }] },
    });
    expect(mock.syncNewsletters()).toEqual({ submitted: 0 });
    expect(mock.get).toHaveBeenCalledTimes(2);
    expect(mock.fetch).not.toHaveBeenCalled();
  });

  it("drops links, personal headers, unsubscribe text and image tracking before truncation", () => {
    const mock = bridge([
      message(
        sender,
        now,
        "Update &amp; tools https://news.example/secret",
        [
          "View in browser <img src='https://tracker.example/a'>",
          "A [useful release](https://tracker.example/r) built for teams.",
          "www.tracker.example/a utm_source=campaign recipient&#64;private.example",
          "![secret](pixel) h\u200bttps://example.org/?id=123 Unsubscribe private recipient",
        ].join(" "),
      ),
      message(
        sender,
        now,
        "Second",
        "Hi Example Reader, Another tip Reply-To: private name",
      ),
      message(sender, now, "headline ".repeat(25), "short story ".repeat(100)),
      message(sender, now, "Only ads", "Unsubscribe from this newsletter"),
      message(sender, now, "Account", "Your verification code is 123456"),
      message(sender, now - 1, "SECOND", "Resent"),
      message(sender, now, "Re: Private note", "Personal content"),
    ]);
    expect(mock.syncNewsletters()).toEqual({ submitted: 3 });
    const issues = JSON.parse(mock.fetch.mock.calls[0][1].payload).issues;
    expect(issues[0]).toMatchObject({
      subject: "Update & tools",
      summary: "A useful release built for teams.",
    });
    expect(issues[1].summary).toBe("Another tip");
    expect(issues[2].subject.length).toBeLessThanOrEqual(180);
    expect(issues[2].summary.length).toBeLessThanOrEqual(500);
  });

  it("bounds the sweep and POST batch sizes", () => {
    const mock = bridge(
      Array.from({ length: 60 }, (_, i) =>
        message(sender, now - i, "Edition " + i),
      ),
    );
    expect(mock.syncNewsletters()).toEqual({ submitted: 50 });
    expect(mock.get).toHaveBeenCalledTimes(100);
    expect(
      mock.fetch.mock.calls.map(
        ([, options]) =>
          NewsletterBatch.parse(JSON.parse(options.payload)).issues.length,
      ),
    ).toEqual([20, 20, 10]);
  });

  it.each([
    { NEWSLETTER_SENDERS: "" },
    { NEWSLETTER_SENDERS: sender + " OR is:starred" },
    { NEWSLETTER_SENDERS: "*@news.example" },
    { RADAR_URL: "http://radar.example" },
    { RADAR_URL: "https://trusted.example@other.example" },
    { RADAR_URL: "https://radar.example/path?private=secret" },
    { NEWSLETTER_TOKEN: token.slice(1) },
    { NEWSLETTER_TOKEN: token + "\r\nX: secret" },
  ])("rejects unsafe settings before reading Gmail", (config) => {
    const mock = bridge([message()], config);
    expect(mock.syncNewsletters).toThrow(
      /Script Properties|NEWSLETTER_SENDERS/,
    );
    expect(mock.list).not.toHaveBeenCalled();
    expect(mock.fetch).not.toHaveBeenCalled();
  });

  it("does not send empty sweeps or expose service errors and stops on redirected POST", () => {
    const mock = bridge([]);
    expect(mock.syncNewsletters()).toEqual({ submitted: 0 });
    expect(mock.fetch).not.toHaveBeenCalled();
    mock.list.mockImplementationOnce(() => {
      throw new Error("private query");
    });
    expect(mock.syncNewsletters).toThrow(
      /^Could not read newsletter metadata\. Check Gmail access and sender configuration\.$/,
    );
    const rejected = bridge(
      Array.from({ length: 21 }, (_, i) =>
        message(sender, now - i, "Edition " + i),
      ),
    );
    rejected.fetch.mockReturnValueOnce({ getResponseCode: () => 302 });
    expect(rejected.syncNewsletters).toThrow(
      /^Newsletter delivery returned HTTP 302\.$/,
    );
    expect(rejected.fetch).toHaveBeenCalledTimes(1);
    rejected.fetch.mockImplementationOnce(() => {
      throw new Error("private token");
    });
    expect(rejected.syncNewsletters).toThrow(
      /^Newsletter delivery failed\. Check the destination\.$/,
    );
    expect(rejected.log).not.toHaveBeenCalled();
  });
});
