<div align="center">

# AgentHistoryMCP

**Unified Local MCP Server for Cross-AI Coding Agent Session Search & Seamless Context Handoff**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20STDIO-8A2BE2)](https://modelcontextprotocol.io/)
[![Zero Native Deps](https://img.shields.io/badge/Native%20Compile-Zero%20node--gyp-brightgreen)](#key-features)

[简体中文](./README.md) · **English**

</div>

---

## Why AgentHistoryMCP?

When switching between AI Coding Agents on the same repository — e.g. designing architecture in **Codex CLI**, then switching to **Claude Code**, **Cursor**, **Gemini CLI**, **Antigravity**, or **Pi** — conversation history stays siloed in incompatible local formats.

**AgentHistoryMCP** provides **one unified, local-first, read-only STDIO MCP server**:
- Every client connects to the **same 6 read-only MCP tools**.
- Ask your new agent *"Pick up where I left off on this project in Codex"* and it pulls a compact, provenance-backed handoff context pack (initial goal, recent turns, touched files) within a strict character budget.

---

## Key Features

- **Zero Message-Body Copies & No `tool_result` Bloat**: `~/.agent-history/index.db` stores only lightweight project-tag catalog cards plus a pure-dialog FTS5 index (no copied message table, no verbose `tool_result`). `get_handoff_context` and `read_session` read pure user/assistant dialog **live** directly from original session files.
- **15+ Coding Agents, One Interface**: Built on 4 reusable adapter archetypes (JSONL Stream, JSON Document, Read-Only SQLite, Markdown) covering Codex CLI (incl. `.jsonl.zst`), Claude Code (incl. subagents), Gemini CLI, Pi (DAG branches), OpenCode, Aider, GitHub Copilot CLI, VS Code Copilot Chat, Cursor (`state.vscdb`), Antigravity, Cline, Roo Code, Kiro IDE, Augment / Auggie, Windsurf (encrypted `.pb` detection + Markdown import), and Universal Import.
- **Built for Serial Tool Switching (`get_handoff_context`)**: Automatically excludes the active agent (`exclude_agent`) and prioritizes the latest sessions for the target repository.
- **Chinese + English + Code Identifier Search**: Powered by Node's native `Intl.Segmenter("zh-CN")`, camelCase/snake_case splitting, and SQLite FTS5 BM25 with recency decay.
- **Zero Native Compilation**: Uses Node.js 22.5+ built-in `node:sqlite`, `Intl.Segmenter`, and pure-JS `fzstd` — no `node-gyp`, no external database daemon.
- **Fast on Multi-GB Histories**: Progressive newest-first Lazy Sync with time budgets and B-Tree range queries on large Cursor `state.vscdb` files.
- **Private & Read-Only**: Never modifies original agent files, redacts common secrets/tokens before returning results, skips self-MCP tool logs to avoid recursion, and wraps untrusted history in `<historical_session_data>` tags.

---

## Quick Start

> **Requires**: Node.js `>= 22.5.0`

### Universal JSON MCP Clients (Cursor / Antigravity / Gemini CLI / Cline / Windsurf)
```json
{
  "mcpServers": {
    "agent-history": {
      "command": "npx",
      "args": ["-y", "agent-history-mcp"]
    }
  }
}
```

### Claude Code CLI
```bash
claude mcp add agent-history -- npx -y agent-history-mcp
```

### Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.agent-history]
command = "npx"
args = ["-y", "agent-history-mcp"]
```

### Local Build & Link
```bash
git clone https://github.com/luo0629/AgentHistoryMCP.git
cd AgentHistoryMCP
npm install
npm run build
npm link
```

---

## MCP Tools (6 Unified Read-Only Tools)

| Tool | Purpose |
| :--- | :--- |
| **`get_handoff_context`** | Assemble a budgeted cross-agent handoff context pack for a project (`exclude_agent` supported). |
| **`search_history`** | Full-text search across all indexed agents (Chinese + English + code identifiers). |
| **`list_sessions`** | List sessions filtered by project path and/or agents, sorted by activity. |
| **`read_session`** | Read paginated pure dialog **live** from the original file (supports tree `branch_id`) |
| **`list_projects`** | List all discovered local projects with canonical root paths and active agents. |
| **`get_agents_status`** | Inspect 5-dimension adapter health (`installed`, `data_found`, `readable`, `supported`, `indexed`). |

---

## Built-in Diagnostic CLI

```bash
agent-history-mcp doctor                                      # Check all 15+ local adapters & stats
agent-history-mcp sync --full                                 # Full index rebuild across all history
agent-history-mcp projects                                    # List discovered local projects
agent-history-mcp search "VideoPipeline" --project "/my/app"  # Local search test
agent-history-mcp handoff "/my/app" --exclude claude          # Preview handoff context pack
agent-history-mcp print-config                                # Print ready-to-paste client configs
```

## License

Licensed under the [MIT License](./LICENSE).
