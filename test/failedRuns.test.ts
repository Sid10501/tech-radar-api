import { describe, it, expect } from "vitest";
import { classifyFailure, stillFailingFromInbox } from "../src/failedRuns.js";

const INBOX = `# Tech Radar Inbox
| Date | URL | Status | Finding | Error |
|------|-----|--------|---------|-------|
| 2026-05-30 | https://a.example/1 | failed |  | 400 {"type":"error","error":{"message":"Your credit balance is too low to access the Anth |
| 2026-05-31 | https://a.example/1 | processed | one.md |  |
| 2026-11-24 | https://a.example/2 | failed |  |  |
| 2026-06-28 | https://vt.tiktok.com/x | failed |  | extract failed: ERROR: Unsupported URL: https://www.tiktok.com/@someone/photo/7656153667501870358 |
| 2026-06-21 | https://a.example/3 | processed | three.md |  |
| 2026-06-21 | https://a.example/3 | failed |  | Research agent exceeded 10 iterations without finishing |
| 2026-06-20 | https://a.example/4 | processed | four.md |  |
| 2026-06-23 | https://a.example/4 | failed |  | 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}} |
<!-- new rows inserted above this line -->
`;

describe("stillFailingFromInbox", () => {
  it("keeps only URLs whose latest row (by date, then file order) is failed", () => {
    const rows = stillFailingFromInbox(INBOX);
    expect(rows.map((r) => [r.url, r.reason])).toEqual([
      ["https://a.example/3", "agent_budget"],
      ["https://a.example/4", "provider_unavailable"],
      ["https://vt.tiktok.com/x", "tiktok_photo"],
      ["https://a.example/2", "unrecorded"],
    ]);
  });
});

describe("classifyFailure", () => {
  it("recognises the new runner categories", () => {
    expect(classifyFailure("Anthropic credit balance is too low. Top up the account, then retry failed runs.")).toBe("provider_credits");
    expect(classifyFailure("Technology branch failed (insufficient provider credits)")).toBe("provider_credits");
    expect(classifyFailure("Technology branch failed (provider overloaded or unavailable)")).toBe("provider_unavailable");
    expect(classifyFailure("Technology branch failed (agent did not produce a valid answer)")).toBe("agent_budget");
    expect(classifyFailure("Technology branch failed")).toBe("other");
  });
});
