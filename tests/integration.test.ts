import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createDefaultConfig } from "../src/config.js";
import { AgentHistoryRuntime } from "../src/runtime.js";
import { CodexAdapter } from "../src/adapters/agents/codex.js";
import { ClaudeAdapter } from "../src/adapters/agents/claude.js";

let tmpRoot = "";

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ah-e2e-"));
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("End-to-end Lazy Sync, Cross-Agent Search, Handoff & STDIO MCP", () => {
  it("supports cross-agent Chinese search, handoff with exclude_agent, secret redaction, and incremental updates", async () => {
    const codexDir = path.join(tmpRoot, "codex");
    const claudeDir = path.join(tmpRoot, "claude");
    const projectDir = path.join(tmpRoot, "Arclight");
    fs.mkdirSync(codexDir, { recursive: true });
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(projectDir, { recursive: true });

    const codexFile = path.join(codexDir, "rollout-2026-06-06T10-00-00-c1.jsonl");
    fs.writeFileSync(
      codexFile,
      [
        JSON.stringify({
          timestamp: "2026-06-06T10:00:00Z",
          type: "session_meta",
          payload: { id: "c1", cwd: projectDir }
        }),
        JSON.stringify({
          timestamp: "2026-06-06T10:01:00Z",
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "帮我设计视频生成工作流，密钥是 sk-proj-supersecret1234567890abcd" }]
          }
        }),
        JSON.stringify({
          timestamp: "2026-06-06T10:02:00Z",
          type: "response_item",
          payload: {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "建议采用队列解耦 FFmpeg 渲染节点，并在 VideoPipeline 中做重试。" }]
          }
        }),
        JSON.stringify({
          timestamp: "2026-06-06T10:02:30Z",
          type: "response_item",
          payload: {
            type: "function_call_output",
            call_id: "c_noisy",
            output: "VERBOSE_TOOL_RESULT_NOISE_TOKEN_99999"
          }
        })
      ].join("\n")
    );

    const claudeFile = path.join(claudeDir, "proj", "cl1.jsonl");
    fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
    fs.writeFileSync(
      claudeFile,
      JSON.stringify({
        type: "user",
        uuid: "u1",
        parentUuid: null,
        sessionId: "cl1",
        cwd: projectDir,
        timestamp: "2026-06-06T11:00:00Z",
        message: { role: "user", content: "刚切到 Claude Code 准备接手" }
      })
    );

    const cfg = createDefaultConfig();
    cfg.general.databasePath = path.join(tmpRoot, "index.db");
    cfg.general.syncDebounceSeconds = 0;

    const runtime = new AgentHistoryRuntime({
      config: cfg,
      adapters: [
        new CodexAdapter({ enabled: true, dataDir: codexDir }),
        new ClaudeAdapter({ enabled: true, dataDir: claudeDir })
      ]
    });

    try {
      // 0. Verify Schema v3 stores NO `messages` body copy table and drops tool_result noise
      const tables = runtime.indexDb.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      expect(tables.map((t) => t.name)).not.toContain("messages");

      // 1. Search in Chinese + camelCase code identifier
      const searchRes = await runtime.search.search({
        query: "视频生成 VideoPipeline",
        projectPath: projectDir
      });
      expect(searchRes.total_returned).toBeGreaterThan(0);
      expect(searchRes.results[0]!.agent_id).toBe("codex");
      // Verify secret redaction
      const allContent = searchRes.results.map((r) => r.content).join("\n");
      expect(allContent).not.toContain("supersecret1234567890abcd");

      // Verify tool_result noise is completely excluded from search & live reads
      const noiseSearch = await runtime.search.search({
        query: "VERBOSE_TOOL_RESULT_NOISE_TOKEN_99999",
        projectPath: projectDir
      });
      expect(noiseSearch.total_returned).toBe(0);

      // 1b. Live source reading: append a new turn to the original file and read_session immediately sees it
      fs.appendFileSync(
        codexFile,
        "\n" +
          JSON.stringify({
            timestamp: "2026-06-06T10:05:00Z",
            type: "response_item",
            payload: {
              type: "message",
              role: "user",
              content: [{ type: "input_text", text: "实时追加的最新原始对话轮次" }]
            }
          })
      );
      const liveRead = await runtime.session.readSession({
        agent: "codex",
        sessionId: "c1"
      });
      expect(liveRead.messages.some((m) => m.content.includes("实时追加的最新原始对话轮次"))).toBe(true);
      expect(liveRead.messages.some((m) => m.content.includes("VERBOSE_TOOL_RESULT_NOISE_TOKEN_99999"))).toBe(false);

      // 2. Handoff when switching into Claude Code (exclude_agent = 'claude')
      const handoff = await runtime.handoff.getHandoffContext({
        projectPath: projectDir,
        excludeAgent: "claude"
      });
      expect(handoff.included_agents).toEqual(["codex"]);
      expect(handoff.sessions).toHaveLength(1);
      expect(handoff.sessions[0]!.initial_request).toContain("视频生成工作流");
      expect(handoff.sessions[0]!.initial_request).not.toContain("supersecret1234567890abcd");

      // 3. Incremental sync picks up newly added session file automatically
      const newCodexFile = path.join(codexDir, "rollout-2026-06-06T12-00-00-c2.jsonl");
      fs.writeFileSync(
        newCodexFile,
        [
          JSON.stringify({
            timestamp: "2026-06-06T12:00:00Z",
            type: "session_meta",
            payload: { id: "c2", cwd: projectDir }
          }),
          JSON.stringify({
            timestamp: "2026-06-06T12:01:00Z",
            type: "response_item",
            payload: {
              type: "message",
              role: "user",
              content: [{ type: "input_text", text: "新增增量会话测试关键词 量子缓存器" }]
            }
          })
        ].join("\n")
      );

      const searchAfterAdd = await runtime.search.search({
        query: "量子缓存器",
        projectPath: projectDir
      });
      expect(searchAfterAdd.total_returned).toBe(1);

      // 4. Deleting source file removes stale session from index
      fs.unlinkSync(newCodexFile);
      const searchAfterDelete = await runtime.search.search({
        query: "量子缓存器",
        projectPath: projectDir
      });
      expect(searchAfterDelete.total_returned).toBe(0);
    } finally {
      runtime.close();
    }
  });

  it("communicates cleanly over STDIO MCP protocol with 6 registered tools", async () => {
    const distCli = path.resolve(process.cwd(), "dist", "cli.js");
    if (!fs.existsSync(distCli)) {
      throw new Error("dist/cli.js missing — run `npm run build` before running integration test.");
    }

    const dbPath = path.join(tmpRoot, "mcp-stdio-test.db");
    const cfgPath = path.join(tmpRoot, "config.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        general: { databasePath: dbPath },
        agents: {
          codex: { enabled: true, dataDir: path.join(tmpRoot, "empty-codex") },
          claude: { enabled: false, dataDir: "" },
          gemini: { enabled: false, dataDir: "" },
          pi: { enabled: false, dataDir: "" },
          opencode: { enabled: false, dataDir: "" },
          aider: { enabled: false, dataDir: "" },
          copilot_cli: { enabled: false, dataDir: "" },
          vscode_copilot: { enabled: false, dataDir: "" },
          cursor: { enabled: false, dataDir: "" },
          antigravity: { enabled: false, dataDir: "" },
          cline: { enabled: false, dataDir: "" },
          roo_code: { enabled: false, dataDir: "" },
          kiro: { enabled: false, dataDir: "" },
          augment: { enabled: false, dataDir: "" },
          windsurf: { enabled: false, dataDir: "" },
          universal_import: { enabled: false, dataDir: "" }
        }
      })
    );

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [distCli],
      env: {
        ...process.env,
        AGENT_HISTORY_CONFIG: cfgPath,
        AGENT_HISTORY_DB: dbPath
      }
    });

    const client = new Client(
      { name: "test-client", version: "1.0.0" },
      { capabilities: {} }
    );

    await client.connect(transport);
    try {
      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "get_agents_status",
        "get_handoff_context",
        "list_projects",
        "list_sessions",
        "read_session",
        "search_history"
      ]);

      const statusResp = await client.callTool({
        name: "get_agents_status",
        arguments: { refresh: true }
      });
      expect(statusResp.isError).not.toBe(true);
    } finally {
      await client.close();
    }
  });
});
