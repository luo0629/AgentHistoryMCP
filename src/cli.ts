#!/usr/bin/env node

// Suppress Node's ExperimentalWarning for built-in node:sqlite so STDIO JSON-RPC stays clean.
const originalEmitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
  const msg = typeof warning === "string" ? warning : warning.message;
  const type = typeof args[0] === "string" ? args[0] : "";
  if (type === "ExperimentalWarning" || msg.includes("SQLite is an experimental feature")) {
    return;
  }
  return (originalEmitWarning as (...a: unknown[]) => void)(warning, ...args);
}) as typeof process.emitWarning;

import { AgentHistoryRuntime } from "./runtime.js";
import { runStdioServer, SERVER_NAME, SERVER_VERSION } from "./server.js";
import { logger } from "./utils/logger.js";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];

  // No subcommand (or explicit "serve"): start STDIO MCP server
  if (!command || command === "serve") {
    logger.configure({ logToFile: true });
    await runStdioServer();
    return;
  }

  if (command === "-h" || command === "--help" || command === "help") {
    printHelp();
    return;
  }

  if (command === "-v" || command === "--version" || command === "version") {
    process.stdout.write(`${SERVER_NAME} v${SERVER_VERSION}\n`);
    return;
  }

  if (command === "print-config") {
    printClientConfigs();
    return;
  }

  const runtime = new AgentHistoryRuntime();
  try {
    if (command === "doctor") {
      await runDoctor(runtime, args.slice(1));
    } else if (command === "sync") {
      await runSync(runtime, args.slice(1));
    } else if (command === "projects") {
      const includeUnknown = args.includes("--include-unknown");
      const projects = await runtime.session.listProjects(includeUnknown);
      if (args.includes("--json")) {
        process.stdout.write(`${JSON.stringify(projects, null, 2)}\n`);
      } else {
        if (projects.length === 0) {
          process.stdout.write("No indexed projects found yet.\n");
        } else {
          for (const p of projects) {
            process.stdout.write(
              `${p.display_name} (${p.session_count} sessions | agents: ${p.agents.join(", ")}) -> ${p.canonical_root_path ?? "unknown"}\n`
            );
          }
        }
      }
    } else if (command === "search") {
      await runSearch(runtime, args.slice(1));
    } else if (command === "handoff") {
      await runHandoff(runtime, args.slice(1));
    } else {
      process.stderr.write(`Unknown command: ${command}\n\n`);
      printHelp();
      process.exitCode = 1;
    }
  } finally {
    runtime.close();
  }
}

async function runDoctor(runtime: AgentHistoryRuntime, rest: string[]): Promise<void> {
  const agent = getFlagValue(rest, "--agent");
  const asJson = rest.includes("--json");
  const full = rest.includes("--full");
  const syncReport = await runtime.indexing.sync({
    force: true,
    agentFilter: agent,
    timeBudgetMs: full ? Number.POSITIVE_INFINITY : 6000
  });
  const detections = await runtime.registry.detectAll(runtime.repo, agent);
  const stats = runtime.repo.getAgentIndexStats();

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify({ sync: syncReport, agents: detections }, null, 2)}\n`
    );
    return;
  }

  const pendingNote =
    syncReport.pendingFiles > 0
      ? `, ${syncReport.pendingFiles} older file(s) pending (run 'sync --full' to index all)`
      : "";
  process.stdout.write(
    `AgentHistoryMCP Doctor (sync: ${syncReport.scannedFiles} files scanned, ${syncReport.updatedFiles} updated${pendingNote}, ${syncReport.errorFiles} errors in ${syncReport.durationMs}ms)\n`
  );
  process.stdout.write(`Index DB: ${runtime.indexDb.dbPath}\n\n`);

  const header = `${pad("AGENT", 16)} ${pad("STATUS", 22)} ${pad("FILES", 7)} ${pad("SESSIONS", 9)} ${pad("MSGS", 9)} ROOTS`;
  process.stdout.write(`${header}\n${"-".repeat(95)}\n`);

  for (const d of detections) {
    const st = stats.get(d.agent_id);
    const sessions = st?.sessionCount ?? 0;
    const msgs = st?.messageCount ?? 0;
    const roots = d.data_roots.length > 0 ? d.data_roots.join("; ") : "-";
    process.stdout.write(
      `${pad(d.agent_id, 16)} ${pad(d.adapter_status, 22)} ${pad(String(d.session_files_found), 7)} ${pad(String(sessions), 9)} ${pad(String(msgs), 9)} ${roots}\n`
    );
    for (const diag of d.diagnostics) {
      process.stdout.write(`   └─ ${diag}\n`);
    }
  }
}

async function runSync(runtime: AgentHistoryRuntime, rest: string[]): Promise<void> {
  const fullRebuild = rest.includes("--full");
  const agentFilter = getFlagValue(rest, "--agent");
  const report = await runtime.indexing.sync({
    force: true,
    fullRebuild,
    agentFilter,
    timeBudgetMs: Number.POSITIVE_INFINITY
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

async function runSearch(runtime: AgentHistoryRuntime, rest: string[]): Promise<void> {
  const projectPath = getFlagValue(rest, "--project");
  const agent = getFlagValue(rest, "--agent");
  const limitRaw = getFlagValue(rest, "--limit");
  const limit = limitRaw ? Number(limitRaw) : 15;
  const query = extractPositionalArgs(rest, ["--project", "--agent", "--limit"]).join(" ");

  if (!query) {
    process.stderr.write("Usage: agent-history-mcp search <query> [--project <path>] [--agent <id>] [--limit <n>]\n");
    process.exitCode = 1;
    return;
  }

  const res = await runtime.search.search({
    query,
    projectPath,
    agents: agent ? [agent] : undefined,
    limit
  });

  if (rest.includes("--json")) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  process.stdout.write(
    `Query: "${res.query}" (FTS: ${res.fts_query}) -> ${res.total_returned} hit(s)\n\n`
  );
  for (const hit of res.results) {
    process.stdout.write(
      `[${hit.agent_id}] (${hit.timestamp ?? "unknown"}) ${hit.session_title ?? hit.native_session_id} | score=${hit.score}\n`
    );
    process.stdout.write(`  Project: ${hit.project_path ?? "unknown"} | Session: ${hit.session_id}\n`);
    process.stdout.write(`  [${hit.role}/${hit.message_type}] ${hit.snippet}\n\n`);
  }
}

async function runHandoff(runtime: AgentHistoryRuntime, rest: string[]): Promise<void> {
  const excludeAgent = getFlagValue(rest, "--exclude");
  const maxRaw = getFlagValue(rest, "--max-sessions");
  const maxSessions = maxRaw ? Number(maxRaw) : 3;
  const projectPath = extractPositionalArgs(rest, ["--exclude", "--max-sessions"])[0];

  if (!projectPath) {
    process.stderr.write("Usage: agent-history-mcp handoff <project_path> [--exclude <agent>] [--max-sessions <n>]\n");
    process.exitCode = 1;
    return;
  }

  const ctx = await runtime.handoff.getHandoffContext({
    projectPath,
    excludeAgent,
    maxSessions
  });
  process.stdout.write(`${JSON.stringify(ctx, null, 2)}\n`);
}

function printClientConfigs(): void {
  const snippet = `
=== CLI One-Line Install (Always Latest) ===
# Claude Code
claude mcp add agent-history -s user -- npx -y agent-history-mcp@latest

# Codex CLI
codex mcp add agent-history -- npx -y agent-history-mcp@latest

# Gemini CLI
gemini mcp add -s user agent-history -- npx -y agent-history-mcp@latest

=== Universal JSON (Cursor / Antigravity / Windsurf / Cline / Roo Code / Kiro / Augment) ===
{
  "mcpServers": {
    "agent-history": {
      "command": "npx",
      "args": ["-y", "agent-history-mcp@latest"]
    }
  }
}

=== OpenCode (~/.config/opencode/opencode.json) ===
{
  "mcp": {
    "agent-history": {
      "type": "local",
      "command": ["npx", "-y", "agent-history-mcp@latest"],
      "enabled": true
    }
  }
}

=== VS Code / Copilot Chat (.vscode/mcp.json) ===
{
  "servers": {
    "agent-history": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "agent-history-mcp@latest"]
    }
  }
}
`.trimStart();
  process.stdout.write(snippet);
}

function printHelp(): void {
  process.stdout.write(
    `${SERVER_NAME} v${SERVER_VERSION} — Cross-AI Coding Agent session search & handoff MCP

Usage:
  agent-history-mcp                              Start STDIO MCP Server (default)
  agent-history-mcp doctor [--agent <id>]        Inspect all 15+ local agent adapters & index stats
  agent-history-mcp sync [--full] [--agent <id>] Trigger incremental or full index rebuild
  agent-history-mcp projects [--include-unknown] List discovered local projects
  agent-history-mcp search <query> [options]     Search indexed history across agents
  agent-history-mcp handoff <project_path>       Preview cross-agent handoff context pack
  agent-history-mcp print-config                 Print ready-to-paste MCP client configs
`
  );
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

function extractPositionalArgs(args: string[], valueFlags: string[]): string[] {
  const flagSet = new Set(valueFlags);
  const pos: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (flagSet.has(a)) {
      i++; // skip value
      continue;
    }
    if (a.startsWith("-")) continue;
    pos.push(a);
  }
  return pos;
}

function pad(str: string, len: number): string {
  return str.length >= len ? str.slice(0, len - 1) + " " : str.padEnd(len, " ");
}

main().catch((err) => {
  logger.error("Fatal error", err);
  process.exit(1);
});
