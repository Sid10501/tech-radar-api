import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { buildServer } from "../src/server.js";
import { projectNames, recommend } from "../src/projectResearch.js";

const memory = [
  "## Private notes",
  "| Other | omitted | Active |",
  "## Active Projects",
  "",
  "| Project | Stack | Status |",
  "| --- | --- | --- |",
  "| Demo Tool | PRIVATE STACK | Active — PRIVATE STATUS |",
  "| Previous | JS | Inactive |",
  "| Check | JS | Paused |",
  "| Bad/Path | JS | Active |",
  "## Other",
  "| Deleted | JS | Active |",
].join("\n");

it("reads only active project names, tolerating the older two-column table", () => {
  expect([...projectNames(memory).values()]).toEqual(["Demo Tool"]);
  expect([
    ...projectNames(
      "## Active Projects\n| Project | Stack |\n| --- | --- |\n| Demo | JS |",
    ).keys(),
  ]).toEqual(["demo"]);
  expect(
    projectNames(memory.replace("## Active Projects", "## More")).size,
  ).toBe(0);
  expect(
    projectNames(memory.replace("Stack | Status", "Unsupported | Notes")).size,
  ).toBe(0);
});

const story = {
  id: "a",
  kind: "email" as const,
  source: "example.org",
  title: "Coding agents in practice",
  date: "2026-03-01T00:00:00Z",
  excerpt: "A story",
};
const finding = {
  findingId: "agent.md",
  project: "Demo Tool",
  title: "Coding agents",
  summary: "Example.",
};

it("deduplicates domains and repeated headlines, ignores X queries and proposed tests, and prioritizes multiple sources", () => {
  const inputs = [
    { ...story, id: "b", source: "test.org", title: "Higgsfield demo" },
    story,
    { ...story, id: "c", title: "A second issue about coding agents" },
    { ...story, id: "d", source: "example.net" },
    {
      ...story,
      id: "e",
      kind: "x" as const,
      source: "@elsewhere",
      excerpt: "A different subject",
    },
    {
      ...story,
      id: "f",
      source: "mail.test",
      title: "Another story",
      nextStep: "Try coding agents",
    },
    {
      ...story,
      id: "g",
      kind: "x" as const,
      source: "@author",
      excerpt: "Our experience with code review",
    },
  ];
  const ideas = recommend(inputs, [
    finding,
    { ...finding, title: "Higgsfield", findingId: "demo.md" },
  ]);
  expect(ideas.map((i) => i.sources)).toEqual([2, 1]);
  expect(ideas[0]).toMatchObject({
    slug: "demo-tool",
    stories: [
      { id: "a", term: "Coding agents" },
      { id: "g", term: "code review" },
    ],
  });
  expect(recommend(inputs, [])).toEqual([]);
  expect(recommend([{ ...story, title: "Irrelevant" }], [finding])).toEqual([]);
});

const cleanup: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of cleanup.splice(0))
    fs.rmSync(dir, { force: true, recursive: true });
});

const owner = { authorization: "Bearer owner" };
const bridge = { authorization: "Bearer " + "x".repeat(40) };
const url = "/api/lab/inbox/research";
function setup(mode = "local") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "projects-"));
  cleanup.push(dir);
  vi.stubEnv("AI_MEMORY_LOCAL_DIR", dir);
  vi.stubEnv("LAB_STATE_DIR", path.join(dir, "lab"));
  vi.stubEnv("AI_MEMORY_REPO", "");
  vi.stubEnv("AUTH_TOKEN", "owner");
  vi.stubEnv("NEWSLETTER_SENDERS", "sender@example.org");
  vi.stubEnv("NEWSLETTER_TOKEN", "x".repeat(40));
  vi.stubEnv("PROJECT_RESEARCH_MODE", mode);
  return { dir, app: buildServer() };
}

it("requires owner access and explicit opt in, with no dependency on memory when off", async () => {
  const { app } = setup("off");
  try {
    for (const headers of [{}, bridge])
      expect((await app.inject({ url, headers })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: owner })).json()).toEqual({
      status: "off",
      suggestions: [],
    });
  } finally {
    await app.close();
  }
});

it("matches an active project with a published finding and an inbox story, failing safely and respecting dismissals", async () => {
  const { dir, app } = setup();
  try {
    const read = () => app.inject({ url, headers: owner });
    const unavailable = await read();
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.body).not.toContain(dir);
    expect(
      (await app.inject({ url: "/api/lab/inbox", headers: owner })).statusCode,
    ).toBe(200);
    const file = path.join(dir, "GLOBAL_MEMORY.md");
    fs.writeFileSync(file, memory);
    const archive = path.join(dir, "tech-radar", "findings");
    fs.mkdirSync(archive, { recursive: true });
    const source = path.join(archive, "agent.md");
    const sample =
      "# Coding agents\n\n**Source:** github · [Demo](https://github.com/demo/repo)\n\n## TL;DR\nBuild coding agents for reversible changes, backed by a local test suite.\n\n## Links\n- Repo: https://github.com/demo/repo\n- Docs: https://example.org/guide\n\n- Target project: demo tool\n- Verdict: #try-soon";
    fs.writeFileSync(source, sample);
    const response = await app.inject({
      method: "POST",
      url: "/api/intake/newsletters",
      headers: bridge,
      payload: {
        issues: [
          {
            sender: "sender@example.org",
            subject: "One useful tool",
            summary: "Private preview",
            insight: "Coding agents complete a task.",
            receivedAt: new Date().toISOString(),
          },
        ],
      },
    });
    expect(response.statusCode).toBe(202);
    const result = await read();
    expect(result.headers["cache-control"]).toContain("no-store");
    expect(result.json().suggestions[0]).toMatchObject({
      project: "Demo Tool",
      finding: { id: "agent.md" },
      sources: 1,
    });
    for (const value of [
      "PRIVATE STACK",
      "PRIVATE STATUS",
      "Private preview",
      "sender@example.org",
    ])
      expect(result.body).not.toContain(value);
    for (const endpoint of ["/api/public/lab", "/lab"])
      expect((await app.inject(endpoint)).body).not.toContain("Demo Tool");
    fs.writeFileSync(source, sample.replace("demo tool", "previous"));
    expect((await read()).json().suggestions).toEqual([]);
    fs.writeFileSync(source, sample);
    const id = result.json().suggestions[0].stories[0].id;
    const dismiss = await app.inject({
      method: "POST",
      url: "/api/lab/inbox/dismiss",
      headers: owner,
      payload: { ids: [id] },
    });
    expect(dismiss.statusCode).toBe(200);
    expect((await read()).json().suggestions).toEqual([]);
  } finally {
    await app.close();
  }
});
