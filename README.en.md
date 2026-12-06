<div align="center">

# agent-history-mcp

**Unified Local MCP Server for Cross-AI Coding Agent Session Search & Seamless Context Handoff**

[![npm version](https://img.shields.io/npm/v/agent-history-mcp?color=cb3837&logo=npm&logoColor=white)](https://www.npmjs.com/package/agent-history-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20STDIO-8A2BE2)](https://modelcontextprotocol.io/)
[![Zero Native Deps](https://img.shields.io/badge/Native%20Compile-Zero%20node--gyp-brightgreen)](#key-features)

[简体中文](./README.md) · **English**

<br />

<img src="./assets/demo.gif" alt="agent-history-mcp Cross-Agent Handoff Demo" width="100%" />

</div>

---

## Why agent-history-mcp?

When switching between AI Coding Agents on the same repository — e.g. designing architecture in **Codex CLI**, then switching to **Claude Code**, **Cursor**, **Gemini CLI**, **Antigravity**, or **Pi** — conversation history stays siloed in incompatible local formats.

**agent-history-mcp** provides **one unified, local-first, read-only STDIO MCP server**:
- Every client connects to the **same 6 read-only MCP tools**.
- Ask your new agent *"Pick up where I left off on this project in Codex"* and it locates the project's sessions in milliseconds, reads pure user/assistant dialog live from the original files, and hands off a clean, budgeted context pack.

> **Prefer a zero-overhead Agent Skill instead of an always-on MCP server?** Check out the standalone **[agent-history-skills](https://github.com/luo0629/agent-history-skills)** — bundled as a single zero-dependency script, installable in one command via `npx skills add luo0629/agent-history-skills`.

---

## Architecture

<p align="center">
  <img src="./assets/architecture.svg" alt="AgentHistoryMCP Architecture" width="100%" />
</p>

---

## Real-World Benchmark

<p align="center">
  <img src="./assets/benchmark.svg" alt="AgentHistoryMCP Real-World Benchmark" width="100%" />
</p>

Measured on a real Windows developer machine (**1,540 session files** across 6 active tools, including **1.7 GB Codex JSONL/ZST** and a **965 MB Cursor `state.vscdb`**):

| Metric | Before (Message Copy + `LIKE` Scan) | After (Catalog + Live Read + B-Tree) | Improvement |
| :--- | :--- | :--- | :--- |
| **965 MB Cursor DB Access** | `LIKE` full-table scan (>30s timeout) | Primary-key B-Tree range + `O(1)` read | **Zero timeout, ms lookup** |
| **Cold-Start Throughput** | 10 files in 10.8s | **33 files in 6.0s** (105 sessions) | **3.3× throughput** |
| **Cursor Signal-to-Noise** | 15,569 msgs (incl. `tool_result`) | **3,372** pure dialog turns (92 chats) | **-78.3% bloat** |
| **Local Cache Footprint** | Full copied `messages` table | **Zero `messages` table / `tool_result`** | **Lightweight & rebuildable** |

---

## Key Features

- **Zero Message-Body Copies & No `tool_result` Bloat**: `~/.agent-history/index.db` stores only lightweight project-tag catalog cards plus a pure-dialog FTS5 index. `get_handoff_context` and `read_session` read pure user/assistant dialog **live** from original session files.
- **15+ Coding Agents, One Interface**: Built on 4 reusable adapter archetypes covering major CLI and IDE agents.
- **Built for Serial Tool Switching**: `get_handoff_context` automatically excludes the active agent (`exclude_agent`) and prioritizes the latest sessions for the target repository.
- **Chinese + English + Code Search**: Uses Node's built-in `Intl.Segmenter("zh-CN")`, camelCase/snake_case splitting, and SQLite FTS5 BM25 with recency decay.
- **Zero Native Compilation**: Powered by Node.js 22.5+ built-in `node:sqlite`, `Intl.Segmenter`, and pure-JS `fzstd` — no `node-gyp`.
- **Private & Read-Only**: Never modifies original files, redacts secrets/tokens, skips self-MCP tool logs, and wraps untrusted history in `<historical_session_data>` tags.

---

## Supported AI Coding Agents

### CLI Agents

| Tool | `agent_id` | Highlights |
| :--- | :--- | :--- |
| **Codex CLI** | `codex` | JSONL stream parsing with transparent `.jsonl.zst` / `.gz` decompression |
| **Claude Code** | `claude` | Main + `subagents` JSONL parsing, tree lineage, encoded path resolution |
| **Gemini CLI** | `gemini` | Checkpoint JSON, streaming JSONL, `logs.json`, and `projects.json` mapping |
| **Pi** | `pi` | Preserves DAG tree branches and `branch_summary` with per-branch reading |
| **OpenCode** | `opencode` | Read-only whitelisted SQLite tables (never reads auth/token tables) |
| **Aider** | `aider` | Auto-discovers `.aider.chat.history.md` across known project roots |
| **GitHub Copilot CLI** | `copilot_cli` | Parses `workspace.yaml` and `events.jsonl` session streams |

### IDE & Desktop Agents

| Tool | `agent_id` | Highlights |
| :--- | :--- | :--- |
| **Cursor** | `cursor` | B-Tree range scan on `state.vscdb` + `O(1)` live single-session read |
| **Antigravity** | `antigravity` | Direct parsing of compact `transcript.jsonl` under `brain/<id>` |
| **VS Code Copilot Chat** | `vscode_copilot` | Supports JSONL & legacy JSON with `workspace.json` project mapping |
| **Cline** | `cline` | Multi-editor task history support (VS Code, Cursor, Windsurf) |
| **Roo Code** | `roo_code` | Multi-editor task history support matching Cline schema |
| **Kiro IDE** | `kiro` | Dual-version parser chain: 1.x `messages.jsonl` & legacy execution JSON |
| **Augment / Auggie** | `augment` | Detects local `sessions/` JSON/JSONL with export fallback |
| **Windsurf Cascade** | `windsurf` | Honestly detects encrypted `.pb` files and ingests Markdown exports |

### Universal Fallback

| Tool | `agent_id` | Highlights |
| :--- | :--- | :--- |
| **Universal Import** | `universal_import` | Drop MD / JSON / JSONL / HTML exports into `~/.agent-history/imports/` |

---

## Quick Start

> **Requires**: Node.js `>= 22.5.0` (uses built-in `node:sqlite`, zero external DB or native compilation)

### CLI One-Line Install (Always Latest)

```bash
# Claude Code (user-wide)
claude mcp add agent-history -s user -- npx -y agent-history-mcp@latest

# Codex CLI (writes to ~/.codex/config.toml)
codex mcp add agent-history -- npx -y agent-history-mcp@latest

# Gemini CLI (user-wide)
gemini mcp add -s user agent-history -- npx -y agent-history-mcp@latest
```

### Universal `mcpServers` JSON (Cursor / Antigravity / Windsurf / Cline / Roo Code / Kiro / Augment)

```json
{
  "mcpServers": {
    "agent-history": {
      "command": "npx",
      "args": ["-y", "agent-history-mcp@latest"]
    }
  }
}
```

<details>
<summary>OpenCode / VS Code / Codex Manual Configs</summary>

#### OpenCode (`~/.config/opencode/opencode.json`)
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "agent-history": {
      "type": "local",
      "command": ["npx", "-y", "agent-history-mcp@latest"],
      "enabled": true
    }
  }
}
```

#### VS Code / GitHub Copilot Chat (`.vscode/mcp.json`)
```json
{
  "servers": {
    "agent-history": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "agent-history-mcp@latest"]
    }
  }
}
```

#### Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.agent-history]
command = "npx"
args = ["-y", "agent-history-mcp@latest"]
```

</details>

<details>
<summary>Build from source (local development)</summary>

```bash
git clone https://github.com/luo0629/agent-history-mcp.git
cd agent-history-mcp
npm install && npm run build && npm link
```

</details>

---

## MCP Tools (6 Unified Read-Only Tools)

| Tool | Purpose |
| :--- | :--- |
| **`get_handoff_context`** | Assemble a budgeted cross-agent handoff context pack (live pure dialog read) |
| **`search_history`** | Full-text search across pure dialog turns (Chinese + English + code identifiers) |
| **`list_sessions`** | List sessions filtered by project path and/or agents, sorted by activity |
| **`read_session`** | Read paginated pure dialog **live** from the original file (supports `branch_id`) |
| **`list_projects`** | List all discovered local projects with canonical root paths and active agents |
| **`get_agents_status`** | Inspect 5-dimension adapter health and trigger incremental sync on demand |

---

## Built-in Diagnostic CLI

```bash
npx -y agent-history-mcp@latest doctor                                      # Inspect all 15+ local adapters & stats
npx -y agent-history-mcp@latest sync --full                                 # Full index rebuild across all history
npx -y agent-history-mcp@latest projects                                    # List discovered local projects
npx -y agent-history-mcp@latest search "VideoPipeline" --project "/my/app"  # Local search test
npx -y agent-history-mcp@latest handoff "/my/app" --exclude claude          # Preview handoff context pack
npx -y agent-history-mcp@latest print-config                                # Print ready-to-paste client configs
```

## Related Project: agent-history-skills

If you use agents that support the **Agent Skills** standard (Claude Code, Codex CLI, Cursor, Antigravity, Pi, OpenCode, etc.) and prefer **zero always-on MCP tool schema overhead** with a built-in handoff workflow, try the standalone **[agent-history-skills](https://github.com/luo0629/agent-history-skills)** (single-file zero-dependency engine with isolated storage under `~/.agent-history-skill/`):

```bash
npx skills add luo0629/agent-history-skills
```

| When to choose | agent-history-mcp (this repo) | [agent-history-skills](https://github.com/luo0629/agent-history-skills) |
| :--- | :--- | :--- |
| **Best for** | Clients without shell access, `readOnlyHint` auto-approval, or MCP-only setups | Progressive disclosure (zero idle context cost) and built-in handoff SOP |

## Community & Acknowledgments

Special thanks to the **[LINUX DO](https://linux.do/)** community for its open-source spirit, feedback, and support.

## License

Licensed under the [MIT License](./LICENSE).

---

<p align="center">
  Building and maintaining adapters for 15+ fast-moving AI coding tools takes real effort — if this project saves you time, please consider giving it a ⭐ <strong>Star</strong>! It means a lot and keeps updates coming.
</p>
