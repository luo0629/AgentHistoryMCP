<div align="center">

# AgentHistoryMCP

**跨 AI Coding Agent 的统一本地历史检索与无缝上下文交接 MCP Server**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MCP](https://img.shields.io/badge/Protocol-MCP%20STDIO-8A2BE2)](https://modelcontextprotocol.io/)
[![Zero Native Deps](https://img.shields.io/badge/Native%20Compile-Zero%20node--gyp-brightgreen)](#核心特性)

**简体中文** · [English](./README.en.md)

</div>

---

## 为什么做 AgentHistoryMCP？

当你在一个项目上同时使用多个 AI Coding Agent —— 比如先在 **Codex CLI** 里讨论架构、改完第一轮代码，接着切到 **Claude Code**、**Cursor**、**Gemini CLI**、**Antigravity** 或 **Pi** 继续开发时，每个工具的对话历史都各自锁在私有目录和不同格式里，上下文瞬间断层。

**AgentHistoryMCP** 提供**一个统一、纯本地、只读原始数据的 MCP Server**：

- 所有客户端接入**同一套 6 个 MCP 工具**，不用为每个工具单独折腾同步脚本。
- 切换工具后只需一句：**“接手我刚才在 Codex 里关于这个项目的工作继续开发”**，当前 Agent 就能自动拿到高信噪比的交接上下文包（初始需求、最新几轮对话、改动过的文件清单与精确溯源），无缝续写。

---

## 架构一览

```mermaid
flowchart TB
    subgraph Clients["MCP Clients (STDIO)"]
        direction LR
        C1[Codex CLI]
        C2[Claude Code]
        C3[Cursor]
        C4[Gemini CLI]
        C5[Antigravity]
        C6[Pi / OpenCode / Cline ...]
    end

    subgraph Server["AgentHistoryMCP Server"]
        Tools["6 Unified Read-Only MCP Tools + Diagnostic CLI"]
        Core["Registry · Project Resolver · Progressive Lazy Sync · FTS5 Search · Handoff"]
        Base["4 Adapter Archetypes: JSONL Stream · JSON Document · SQLite Read-Only · Markdown"]
        Adapters["15+ Local Agent Adapters"]
    end

    Sources[("Local Agent Histories\n(Live Read-Only Source Files)")]
    Cache[("~/.agent-history/index.db\n(Lightweight Project Catalog + Pure-Dialog FTS5)")]

    Clients <-->|MCP STDIO| Tools
    Tools --> Core --> Base --> Adapters
    Adapters -.->|Live Dialog Read| Sources
    Core <-->|Project Tags & FTS5| Cache
```

---

## 核心特性

- **零正文副本、不存 `tool_result`**：`~/.agent-history/index.db` **不复制完整聊天正文、彻底丢弃冗长 `tool_result`**，只保存极轻的“项目标签目录卡片”（哪个文件属于哪个项目）与纯对话 FTS5 倒排索引；`get_handoff_context` 与 `read_session` 直接按卡片定位原始文件**现场直读**最新纯对话。
- **一处接入，全工具打通**：内置 4 大可复用存储原型基类，原生适配 **15+ 主流 CLI 与 IDE Coding Agent**。
- **专为“切换工具”打造的交接能力**：`get_handoff_context` 自动排除当前工具（`exclude_agent`），按字符预算精准提取其他工具里同一项目的初始目标、最新对话与修改文件列表。
- **中英文 + 代码标识符混合检索**：利用 Node 原生 `Intl.Segmenter("zh-CN")` 分词 + 驼峰/下划线标识符切分 + SQLite FTS5 BM25 相关性与时间衰减排序。
- **零 C++ 编译依赖、秒级启动**：基于 Node.js 22.5+ 内置 `node:sqlite`、原生 `Intl.Segmenter` 与纯 JS `fzstd`（透明解压 Codex `.jsonl.zst`），Windows / macOS / Linux 跨平台运行零 `node-gyp` 坑。
- **GB 级历史库也不超时**：采用**最新优先 + 时间预算的增量同步（Progressive Lazy Sync）**，并针对近 GB 级 Cursor `state.vscdb` 使用主键 B-Tree 范围查询，避免全表扫描。
- **隐私与安全优先**：纯本地离线运行、原始会话绝对只读、内置常见 API Key/Token 自动脱敏、自动跳过本 MCP 自身调用防止套娃污染，并用 `<historical_session_data>` 明确隔离不可信历史内容。

---

## 支持的 AI Coding Agent 矩阵

| 分类 | 工具 | `agent_id` | 存储原型 | 支持说明 |
| :--- | :--- | :--- | :--- | :--- |
| **CLI 主力** | **Codex CLI** | `codex` | JSONL Stream | 完整解析 `sessions/` & `archived_sessions/`，透明解压 `.jsonl.zst` / `.gz` |
| | **Claude Code** | `claude` | JSONL Stream | 完整解析主会话与 `subagents/*.jsonl`，保留树状关系与编码路径校验 |
| | **Gemini CLI** | `gemini` | JSON / JSONL | 兼容 `chats/*.json`、`chats/*.jsonl`、`logs.json` 及 `projects.json` 映射 |
| | **Pi** | `pi` | JSONL Stream | 完整保留 DAG 树状多分支与 `branch_summary`，支持按分支读取 |
| | **OpenCode** | `opencode` | SQLite Read-Only | 只读白名单表（`project/session/message/part/session_entry`），绝不触碰凭据表 |
| | **Aider** | `aider` | Markdown | 自动关联已发现项目根目录下的 `.aider.chat.history.md` |
| | **GitHub Copilot CLI** | `copilot_cli` | JSONL Stream | 解析 `~/.copilot/session-state/` 下 `workspace.yaml` 与 `events.jsonl` |
| **IDE / 桌面端** | **Cursor** | `cursor` | SQLite Read-Only | B-Tree 索引直查 `state.vscdb`（`composerData` / `bubbleId`）并关联工作区路径 |
| | **Antigravity** | `antigravity` | JSONL Stream | 解析 `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl` |
| | **VS Code Copilot Chat** | `vscode_copilot` | JSONL / JSON | 解析 `workspaceStorage/*/chatSessions/` 并通过 `workspace.json` 反查项目 |
| | **Cline** | `cline` | JSON Document | 支持 VS Code / Cursor / Windsurf 多宿主 `saoudrizwan.claude-dev/tasks/` |
| | **Roo Code** | `roo_code` | JSON Document | 同构支持 `rooveterinaryinc.roo-cline/tasks/` |
| | **Kiro IDE** | `kiro` | JSONL / JSON | 双版本解析链：同时兼容 1.x `messages.jsonl` 与旧版哈希执行 JSON |
| | **Augment / Auggie** | `augment` | JSON / JSONL | 探测 `~/.augment/sessions/` 并支持导出兼容 |
| | **Windsurf Cascade** | `windsurf` | Import Only | 诚实探测加密 `.pb` 文件（AES-256-GCM 不可离线解密），自动索引导入目录的 Markdown 导出 |
| **通用兜底** | **Universal Import** | `universal_import` | MD / JSON / HTML | 将任意工具的导出文件放入 `~/.agent-history/imports/` 即可统一检索 |

---

## 快速开始

> **环境要求**：Node.js `>= 22.5.0`（使用内置 `node:sqlite`，无需安装任何数据库或构建工具）

### 方式一：通过 `npx` 直接接入（推荐）

#### 通用 JSON MCP 客户端（Cursor / Antigravity / Gemini CLI / Cline / Windsurf）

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

#### Claude Code CLI

```bash
claude mcp add agent-history -- npx -y agent-history-mcp
```

#### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.agent-history]
command = "npx"
args = ["-y", "agent-history-mcp"]
```

### 方式二：从源码本地构建与注册

```bash
git clone https://github.com/luo0629/AgentHistoryMCP.git
cd AgentHistoryMCP
npm install
npm run build
npm link
```

随后可在客户端配置中直接使用 `"command": "agent-history-mcp"`，或运行 `agent-history-mcp print-config` 获取现成配置片段。

---

## MCP 工具列表（6 个统一只读工具）

| 工具名 | 用途 | 常用场景 |
| :--- | :--- | :--- |
| **`get_handoff_context`** | 一键组装目标项目的跨 Agent 交接上下文包 | 刚切到新工具：“接手我刚才在别的工具里的工作进度” |
| **`search_history`** | 跨工具中英文 + 代码标识符全文检索 | “搜一下我们之前是怎么定鉴权和缓存方案的” |
| **`list_sessions`** | 按项目 / Agent / 时间查看历史会话列表 | “列出 Arclight 最近一周在各个工具里的会话” |
| **`read_session`** | 按项目卡片定位原始文件，**现场直读**分页或指定分支的纯对话 | 针对某条搜索结果或交接摘要展开完整对话上下文 |
| **`list_projects`** | 列出本机所有已聚合项目及活跃工具分布 | “我本机有哪些项目留下过 AI 会话历史？” |
| **`get_agents_status`** | 五维探测所有适配器健康状态并支持手动刷新 | 排查某个工具是否被识别、目录权限和索引进度 |

---

## 内置诊断 CLI

无参数运行时默认启动 **STDIO MCP Server**；传入子命令即可作为本地诊断与检索 CLI 使用：

```bash
# 1. 一键体检：扫描所有 15+ 工具的目录、文件数、解析状态与索引统计
agent-history-mcp doctor

# 2. 对超大历史库执行一次全量离线索引
agent-history-mcp sync --full

# 3. 查看已自动聚合的本地项目列表
agent-history-mcp projects

# 4. 本地实测中英文 + 代码混合检索
agent-history-mcp search "VideoPipeline 工作流" --project "D:/Project/Arclight"

# 5. 预览某个项目的跨工具交接包
agent-history-mcp handoff "D:/Project/Arclight" --exclude claude

# 6. 打印各客户端标准配置片段
agent-history-mcp print-config
```

---

## 高级配置与隐私控制

<details>
<summary>点击展开 <code>~/.agent-history/config.json</code> 配置示例（默认零配置开箱即用）</summary>

空字符串的 `dataDir` 表示启用自动发现（不会被当作当前工作目录）。

```json
{
  "general": {
    "databasePath": "~/.agent-history/index.db",
    "autoDiscover": true,
    "readOnlySources": true,
    "syncDebounceSeconds": 3,
    "maxContextChars": 20000,
    "maxToolResultIndexChars": 1500
  },
  "agents": {
    "codex": { "enabled": true, "dataDir": "" },
    "claude": { "enabled": true, "dataDir": "" },
    "cursor": { "enabled": true, "dataDir": "" },
    "universal_import": { "enabled": true, "dataDir": "~/.agent-history/imports" }
  },
  "privacy": {
    "redactSecrets": true,
    "excludeProjects": [],
    "excludePatterns": ["*.env", "*secret*", "*credential*"]
  }
}
```

</details>

### 安全与只读保证
1. **原始文件零修改**：仅以只读方式读取各 Agent 会话；`~/.agent-history/index.db` 仅为可随时删除重建的本地缓存。
2. **敏感信息自动脱敏**：返回给客户端前自动遮蔽常见 API Key、GitHub Token、Bearer Token、数据库连接串密码及私钥块。
3. **凭据文件黑名单**：文件扫描器与 SQLite 适配器严格跳过 `.env`、`auth.json`、`oauth_creds.json` 以及数据库认证表。
4. **Prompt Injection 边界隔离**：历史正文统一包裹在 `<historical_session_data ...>` 标签内并附带不可信数据提示。

---

## 开发与测试

```bash
npm run typecheck   # TypeScript 严格类型检查
npm run build       # 编译输出 dist/
npm test            # 运行全部单元测试与真实 STDIO MCP 集成测试
```

## License

本项目基于 [MIT License](./LICENSE) 开源。
