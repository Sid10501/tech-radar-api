import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run } from "../src/runner.js";

const { commits, lookup, media } = vi.hoisted(() => ({
  commits: vi.fn(async (_message: string) => {}),
  lookup: vi.fn(async (repo: string) => ({ evidence: { excerpt: repo } })),
  media: vi.fn(async (url: string) => ({
    url, title: "parent", caption: "Parent", platform: "other", status: "ok",
    source_links: ["https://docs.example.dev/", "https://github.com/owner/one",
      "https://github.com/owner/two", "https://github.com/owner/three"],
  })),
}));

vi.mock("../src/githubGrounding.js", () => ({ lookupGithubGrounded: lookup }));
vi.mock("../src/extract.js", () => ({ extract: media }));
vi.mock("../src/linkEnrichment.js", () => ({ enrichLinksFromExtract: async () => null }));
vi.mock("../src/agents/research.js", () => ({
  runResearch: async (input: { title: string; source_links: string[] }) => {
    if (input.title !== "parent") input.source_links.push("https://github.com/owner/grandchild");
    return {};
  },
}));
vi.mock("../src/agents/implementation.js", () => ({ runImplementation: async () => ({ target_project: "none" }) }));
vi.mock("../src/compose.js", () => ({
  composeFinding: ({ extract }: { extract: { title: string; url: string } }) => ({
    filename: extract.title.replace("/", "-") + ".md", body: `**Source:** other · [tool](${extract.url})`,
  }),
}));
vi.mock("../src/git.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/git.js")>();
  return { ...actual, AiMemoryRepo: class extends actual.AiMemoryRepo {
    async init() { Object.assign(this, { git: { add: async () => {} } }); }
    async pullLatest() {}
    commitAndPush = commits;
  }};
});

describe("INBOX lifecycle", () => {
  let root: string, inbox: string, findings: string;
  const pending = (url: string, id = "", error = "child of parent.md: github_repo") =>
    `| 2026-11-14 | ${url} | pending | ${id} | ${error} |`;
  const one = "https://github.com/owner/one";

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    root = fs.mkdtempSync(path.join(os.tmpdir(), "inbox-lifecycle-"));
    findings = path.join(root, "tech-radar", "findings");
    fs.mkdirSync(findings, { recursive: true });
    inbox = path.join(root, "tech-radar", "INBOX.md");
    fs.writeFileSync(inbox, "<!-- new rows inserted above this line -->\n");
    vi.stubEnv("MEDIA_UPLOAD_DIR", path.join(root, "uploads"));
    vi.stubEnv("RUN_STATE_DIR", path.join(root, "state"));
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("GIT_DEPLOY_KEY_B64", "");
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("claims a matching pending row once without touching prefixes, errors or independent callbacks", async () => {
    const { AiMemoryRepo } = await import("../src/git.js");
    const repo = new AiMemoryRepo({ localDir: root, remoteUrl: "", gitAuthor: { name: "test", email: "test" } });
    await repo.init();
    const other = [
      pending(one + "-other"), pending("https://example.org", "", one),
      `| 2026-11-14 | ${one} | downstream_pending | stockbot:123;run:other | |`,
    ];
    fs.writeFileSync(inbox, [...other, pending(one), pending(one + "/")].join("\n"));
    const row = { date: "2026-11-15", url: one, finding: "run:my-run" };
    await repo.updateInbox({ ...row, status: "pending" });
    await repo.updateInbox({ ...row, status: "pending" });
    await repo.updateInbox({ ...row, status: "processed", finding: "one.md" }, "my-run");
    expect(fs.readFileSync(inbox, "utf8").split("\n")).toEqual([...other, `| 2026-11-15 | ${one} | processed | one.md |  |`]);
    expect(await repo.updateInboxIfMissing({ ...row, url: one.slice(0,-1), status: "pending" })).toBe(true);
    expect(await repo.updateInboxIfMissing({ ...row, url: one + "| processed |", status: "pending" })).toBe(false);
  });

  it("recovers only one unresolved child and ignores completed or archived sources", async () => {
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", "1");
    const api = await import("../src/runner.js");
    fs.writeFileSync(path.join(findings, "one.md"), `**Source:** github · [Owner/One](https://github.com/Owner/One/)\n- Repo: ${one}-extra`);
    fs.writeFileSync(inbox, [
      pending(one), pending(one + "-extra"), pending(one + "-extra/"),
      pending("https://github.com/owner/path/issues"),
      pending("https://github.com.evil.example/owner/test"),
      pending("https://github.com/owner/other?token=x"),
      pending("https://github.com/owner/done"),
      "| 2026-11-12 | https://github.com/owner/done | processed | done.md | |",
      "| 2026-11-12 | https://instagram.com/reel/abc | processed | p.md | |",
      pending("https://www.instagram.com/reel/abc/?igsh=x", "", ""),
    ].join("\n"));
    api.hydrateRunsFromInbox(inbox);
    const queued: Run[] = [];
    expect(api.recoverAndEnqueueRuns({}, run => queued.push(run))).toBe(1);
    expect(queued[0]).toMatchObject({ url: one + "-extra", childIntake: "child of parent.md: github_repo" });
  });

  it.each([["", 0], ["2", 2]] as const)("bounds unclaimed backlog at startup for %s", async (limit, count) => {
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", limit);
    const api = await import("../src/runner.js");
    fs.writeFileSync(inbox, [
      pending(one), pending(one + "-2"), pending(one + "-3"),
      pending(one + "-claimed", "run:claimed"),
      pending("https://docs.example.org", "", "child of parent.md: docs"),
      pending(one + "-manual", "", ""),
    ].join("\n"));
    fs.mkdirSync(path.join(root, "state"));
    fs.writeFileSync(path.join(root, "state", "legacy.json"), JSON.stringify({
      id: "legacy", status: "pending", url: one, error: "child of parent.md: github_repo",
    }));
    api.hydrateRunsFromInbox(inbox);
    const queued: Run[] = [];
    expect(api.recoverAndEnqueueRuns({}, run => queued.push(run))).toBe(3 + count);
    expect(queued.map(run => run.url)).toEqual([
      ...[one, one + "-2"].slice(0, count), one + "-claimed", "https://docs.example.org", one + "-manual",
    ]);
    expect(queued.some(run => run.id === "claimed")).toBe(true);
    expect(api.registerPipelineRun(one + "-3").status).toBe("pending");
  });

  it("resumes a named legacy run and ignores an orphaned snapshot", async () => {
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", "3");
    const api = await import("../src/runner.js");
    fs.writeFileSync(inbox, [pending(one), pending(one, "run:existing", "")].join("\n"));
    fs.mkdirSync(path.join(root, "state"));
    for (const [id, url] of [["existing", one], ["orphan", one + "-removed"]]) {
      fs.writeFileSync(path.join(root, "state", id + ".json"), JSON.stringify({
        id, status: "pending", url, error: "child of parent.md: github_repo",
      }));
    }
    api.hydrateRunsFromInbox(inbox);
    const queued: Run[] = [];
    expect(api.recoverAndEnqueueRuns({}, run => queued.push(run))).toBe(1);
    expect(queued[0]).toMatchObject({ id: "existing", childIntake: "child of parent.md: github_repo" });
  });

  it("never spends a lookup on a repository already found in the checkout", async () => {
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", "1");
    fs.writeFileSync(path.join(findings, "one.md"), `**Source:** github · [Owner/One](${one})`);
    const { runPipeline, listRuns } = await import("../src/runner.js");
    await runPipeline("https://example.com/parent", { localDir: root });
    await vi.waitFor(() => expect(listRuns().find(run => run.url === one)?.status).toBe("skipped"));
    expect(lookup).not.toHaveBeenCalled();
  });

  it("dispatches only the configured number of GitHub children after commit, without recursion", async () => {
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", "2");
    const { runPipeline } = await import("../src/runner.js");
    const result = await runPipeline("https://example.com/parent", { localDir: root });
    await vi.waitFor(() => expect(commits.mock.calls.filter(([m]) => m.includes("processed"))).toHaveLength(3));
    expect(commits.mock.calls[1][0]).toContain(result.runId);
    expect(commits.mock.invocationCallOrder[1]).toBeLessThan(lookup.mock.invocationCallOrder[0]);
    expect(lookup.mock.calls.map(([repo]) => repo)).toEqual(["owner/one", "owner/two"]);
    expect(media).toHaveBeenCalledTimes(1);
    const content = fs.readFileSync(inbox, "utf8");
    expect(content).toContain(`| ${one} | processed | owner-one.md |`);
    expect(content).toContain("| https://github.com/owner/three | pending |");
    expect(content).not.toContain("grandchild");
  });

  it.each([undefined, "4", "true", "2.5"])("does not run children for limit %s", async limit => {
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", limit);
    const { runPipeline, listRuns } = await import("../src/runner.js");
    await runPipeline("https://example.com/parent", { localDir: root });
    expect(listRuns()).toHaveLength(1);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("does not start a child if the final parent push fails", async () => {
    vi.stubEnv("TECH_RADAR_AUTO_GITHUB_CHILDREN", "1");
    commits.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("push failed"));
    const { runPipeline, listRuns } = await import("../src/runner.js");
    await expect(runPipeline("https://example.com/parent", { localDir: root })).rejects.toThrow("push failed");
    expect(listRuns()).toHaveLength(1);
    expect(lookup).not.toHaveBeenCalled();
  });
});
