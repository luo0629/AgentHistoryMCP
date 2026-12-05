# AgentHistoryMCP

> A unified local MCP server that lets AI Coding Agents discover, search, and hand off project session history across tools — zero cloud, read-only sources, `npx -y agent-history-mcp` ready.

## Overview

**AgentHistoryMCP** provides a single local STDIO MCP interface so personal developers switching between AI Coding Agents (Codex CLI, Claude Code, Gemini CLI, Pi, OpenCode, Cursor, Antigravity, Cline / Roo Code, Kiro, Aider, GitHub Copilot CLI / Chat, Augment, Windsurf exports, etc.) can seamlessly continue work on the same project without losing context.

### Core Highlights
- **Single MCP, 15+ Tools**: One unified MCP server with 6 high-cohesion tools backed by 4 reusable adapter archetypes.
- **Seamless Handoff**: Built-in `get_handoff_context` designed specifically for serial tool switching.
- **Local-First & Read-Only**: Never modifies original agent session files or databases; SQLite FTS5 index is fully rebuildable.
- **Zero Native Compilation**: Built on TypeScript + Node.js (`node:sqlite`, `Intl.Segmenter`, `fzstd`) for smooth `npx -y agent-history-mcp` distribution across Windows, macOS, and Linux.

## Status
Repository initialized. Implementation in progress.

## License
This project is licensed under the [MIT License](./LICENSE).
