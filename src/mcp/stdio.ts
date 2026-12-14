#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createRadarMcpServer } from "./radarMcp.js";

/**
 * Local entrypoint for Claude Code / Codex:
 *   claude mcp add ask-my-radar -- npx tsx /path/to/tech-radar-api/src/mcp/stdio.ts
 * Reads AI_MEMORY_LOCAL_DIR, else ~/.ai-memory (the symlink ai-memory/setup.sh creates).
 * stdout is the MCP channel, so all logging goes to stderr.
 */
function resolveAiMemoryDir(): string {
  const configured = process.env["AI_MEMORY_LOCAL_DIR"]?.trim();
  if (configured) return path.resolve(configured.replace(/^~(?=$|\/)/, os.homedir()));
  return path.join(os.homedir(), ".ai-memory");
}

const aiMemoryDir = resolveAiMemoryDir();
if (!fs.existsSync(path.join(aiMemoryDir, "tech-radar", "findings"))) {
  console.error(`[ask-my-radar] warning: no tech-radar/findings under ${aiMemoryDir}. Set AI_MEMORY_LOCAL_DIR to your ai-memory checkout.`);
}

const server = createRadarMcpServer({ aiMemoryDir });
await server.connect(new StdioServerTransport());
console.error(`[ask-my-radar] ready (stdio) reading ${aiMemoryDir}`);
