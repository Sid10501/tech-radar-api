import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("../src/git.js", () => ({
  setupSshKey: vi.fn(() => "/tmp/mock-key"),
  withAiMemoryRepoMutation: vi.fn(async (operation: () => Promise<unknown>) => operation()),
  AiMemoryRepo: vi.fn().mockImplementation(function () { return { init: vi.fn(async () => {}), pullLatest: vi.fn(async () => {}) }; }),
}));

const { createRadarMcpServer, tokenize } = await import("../src/mcp/radarMcp.js");

function finding(opts: { title: string; display: string; saved: string; project: string; verdict: string; tags: string; body: string }): string {
  return `# ${opts.title}

**Source:** instagram · [Someone](https://www.instagram.com/reel/abc/)
**Saved:** ${opts.saved}
**Tags:** ${opts.tags}
**Display:** ${opts.display}

## TL;DR

${opts.body}

## What it actually is

- What: ${opts.body}

## Links

- Repo: https://github.com/example/${opts.title.toLowerCase().replace(/\s+/g, "-")}

## Fit for Sid

- Target project: ${opts.project}
- Verdict: \`${opts.verdict}\`

## Implementation Idea

Wire it into ${opts.project}.
`;
}

let memoryDir: string;
let client: Client;

beforeAll(async () => {
  memoryDir = fs.mkdtempSync(path.join(os.tmpdir(), "radar-mcp-"));
  const findingsDir = path.join(memoryDir, "tech-radar", "findings");
  fs.mkdirSync(findingsDir, { recursive: true });
  fs.writeFileSync(path.join(findingsDir, "2026-12-01-tailscale.md"), finding({
    title: "Video by agentic.james", display: "Tailscale — Private mesh VPN for self-hosted apps", saved: "20261201",
    project: "StockBot", verdict: "#try-soon", tags: "instagram, tailscale, networking", body: "Tailscale is a mesh VPN built on WireGuard.",
  }));
  fs.writeFileSync(path.join(findingsDir, "2026-11-02-postgres-mcp.md"), finding({
    title: "Postgres MCP server", display: "Postgres MCP — Query databases from agents", saved: "20261102",
    project: "tech-radar-api", verdict: "#skip", tags: "instagram, mcp, postgres", body: "An MCP server that exposes Postgres tables to coding agents.",
  }));
  fs.mkdirSync(path.join(memoryDir, "domains"));
  fs.mkdirSync(path.join(memoryDir, "sessions"));
  fs.writeFileSync(path.join(memoryDir, "GLOBAL_MEMORY.md"), "# Global\n\n- Prefer Railway for small services.\n");
  fs.writeFileSync(path.join(memoryDir, "domains", "webdev.md"), "# Webdev\n\nUse an MCP server for shared agent context.\n");
  fs.writeFileSync(path.join(memoryDir, "sessions", "2026-12-10.md"), "# Session\n\nDeployed to Railway.\n");
  fs.writeFileSync(path.join(memoryDir, "secret.md"), "do not expose");

  const server = createRadarMcpServer({ aiMemoryDir: memoryDir });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
});

afterAll(async () => {
  await client.close();
  fs.rmSync(memoryDir, { recursive: true, force: true });
});

function json(result: any): any {
  return JSON.parse(result.content[0].text);
}

describe("ask-my-radar MCP server", () => {
  it("lists the four read-only tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_finding", "list_findings", "read_note", "search_radar"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("tokenizes queries without duplicates or punctuation", () => {
    expect(tokenize("MCP, mcp server!  a")).toEqual(["mcp", "server"]);
  });

  it("ranks the finding whose title matches above notes that mention the term", async () => {
    const out = json(await client.callTool({ name: "search_radar", arguments: { query: "mcp postgres" } }));
    expect(out.hits[0]).toMatchObject({ kind: "finding", id: "2026-11-02-postgres-mcp.md", verdict: "#skip" });
    expect(out.hits.some((h: any) => h.kind === "note" && h.id === "domains/webdev.md")).toBe(true);
  });

  it("filters search by project and scope", async () => {
    const byProject = json(await client.callTool({ name: "search_radar", arguments: { query: "mcp vpn", project: "stockbot" } }));
    expect(byProject.hits.map((h: any) => h.id)).toEqual(["2026-12-01-tailscale.md"]);
    const notesOnly = json(await client.callTool({ name: "search_radar", arguments: { query: "railway", scope: "notes" } }));
    expect(notesOnly.hits.map((h: any) => h.id).sort()).toEqual(["GLOBAL_MEMORY.md", "sessions/2026-12-10.md"]);
    expect(JSON.stringify(notesOnly)).not.toContain("do not expose");
  });

  it("lists findings newest first with verdict filter", async () => {
    const all = json(await client.callTool({ name: "list_findings", arguments: {} }));
    expect(all.findings.map((f: any) => f.id)).toEqual(["2026-12-01-tailscale.md", "2026-11-02-postgres-mcp.md"]);
    const trySoon = json(await client.callTool({ name: "list_findings", arguments: { verdict: "try-soon" } }));
    expect(trySoon.total).toBe(1);
    expect(trySoon.findings[0].title).toContain("Tailscale");
  });

  it("gets a finding with sections and optional markdown", async () => {
    const detail = json(await client.callTool({ name: "get_finding", arguments: { id: "2026-12-01-tailscale.md", includeMarkdown: true } }));
    expect(detail.targetProject).toBe("StockBot");
    expect(detail.sections.tldr).toContain("WireGuard");
    expect(detail.markdown).toContain("# Video by agentic.james");
    const missing = await client.callTool({ name: "get_finding", arguments: { id: "nope.md" } });
    expect(missing.isError).toBe(true);
  });

  it("rejects path traversal in get_finding and read_note", async () => {
    const traversal = await client.callTool({ name: "get_finding", arguments: { id: "../secret.md" } });
    expect(traversal.isError).toBe(true);
    const note = await client.callTool({ name: "read_note", arguments: { path: "secret.md" } });
    expect(note.isError).toBe(true);
    const sneaky = await client.callTool({ name: "read_note", arguments: { path: "domains/../secret.md" } });
    expect(sneaky.isError).toBe(true);
  });

  it("reads and lists notes", async () => {
    const list = json(await client.callTool({ name: "read_note", arguments: {} }));
    expect(list.notes).toEqual(["GLOBAL_MEMORY.md", "domains/webdev.md", "sessions/2026-12-10.md"]);
    const note = await client.callTool({ name: "read_note", arguments: { path: "domains/webdev.md" } }) as any;
    expect(note.content[0].text).toContain("shared agent context");
  });
});

describe("POST /mcp", () => {
  const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  let app: any;
  const saved = { ...process.env };

  beforeAll(async () => {
    process.env["AI_MEMORY_LOCAL_DIR"] = memoryDir;
    process.env["MCP_TOKEN"] = "mcp-secret";
    delete process.env["AI_MEMORY_REPO"];
    const { buildServer } = await import("../src/server.js");
    app = buildServer();
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    process.env = saved;
  });

  it("requires a bearer token", async () => {
    const res = await app.inject({ method: "POST", url: "/mcp", headers, payload: initialize });
    expect(res.statusCode).toBe(401);
    const wrong = await app.inject({ method: "POST", url: "/mcp", headers: { ...headers, authorization: "Bearer nope" }, payload: initialize });
    expect(wrong.statusCode).toBe(401);
  });

  it("answers initialize and tools/call statelessly", async () => {
    const auth = { ...headers, authorization: "Bearer mcp-secret" };
    const init = await app.inject({ method: "POST", url: "/mcp", headers: auth, payload: initialize });
    expect(init.statusCode).toBe(200);
    expect(init.json().result.serverInfo.name).toBe("ask-my-radar");
    const call = await app.inject({
      method: "POST", url: "/mcp", headers: { ...auth, "mcp-protocol-version": "2025-06-18" },
      payload: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_findings", arguments: { project: "StockBot" } } },
    });
    expect(call.statusCode).toBe(200);
    expect(JSON.parse(call.json().result.content[0].text).total).toBe(1);
  });

  it("rejects GET with 405", async () => {
    const res = await app.inject({ method: "GET", url: "/mcp", headers: { authorization: "Bearer mcp-secret" } });
    expect(res.statusCode).toBe(405);
  });
});
