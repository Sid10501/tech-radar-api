import { describe, expect, it } from "vitest";
import { redactUrlSecrets } from "../src/urlPrivacy.js";

describe("redactUrlSecrets", () => {
  it.each([
    "https://example.com/?mcp_token=synthetic-secret&v=lesson&t=42",
    "https://example.com/?ACCESS_TOKEN=synthetic-secret&access_token=other-secret",
    "https://example.com/?%61pi%5fkey=synthetic-secret",
    "https://example.com/?access_to&#107;en=synthetic-secret",
    "https://example.com/?v=lesson&amp;client_secret=synthetic-secret",
    "https://example.com/#access_token=synthetic-secret",
    "https://example.com/?X-Amz-Signature=synthetic-secret&X-Amz-Credential=other-secret",
    "https://example.com/?redirect=https%3A%2F%2Fexample.com%2F%3Ftoken%3Dsynthetic-secret",
    "https://example.com/?redirect=https://example.com/?token=synthetic-secret",
    "https://user:synthetic-secret@example.com/?v=lesson",
    "[source](https://example.com/?token=synthetic-secret)",
    "Failed: ?session_id=synthetic-secret",
  ])("removes credentials from %s", input => {
    const result = redactUrlSecrets(input);
    expect(result).not.toContain("synthetic-secret");
    expect(result).not.toContain("other-secret");
    expect(redactUrlSecrets(result)).toBe(result);
  });

  it.each([
    "https://www.youtube.com/watch?v=abc_123&t=42&list=PL123#chapter",
    "https://github.com/owner/repo?tab=readme-ov-file#usage",
    "[docs](https://example.com/?q=hello%20world&page=2)",
    "https://example.com/?token_count=400&max_tokens=1200",
    "https://example.com?email=person@example.org",
    "A token budget is useful; no URL credentials here.",
  ])("preserves ordinary links and text byte-for-byte: %s", input => {
    expect(redactUrlSecrets(input)).toBe(input);
  });
});
