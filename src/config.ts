import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { AppConfig } from "./models/types.js";
import { expandHome } from "./utils/paths.js";
import { logger } from "./utils/logger.js";

const AgentConfigSchema = z.object({
  enabled: z.boolean().default(true),
  dataDir: z.string().default("")
});

const ConfigSchema = z.object({
  general: z
    .object({
      databasePath: z.string().default("~/.agent-history/index.db"),
      autoDiscover: z.boolean().default(true),
      readOnlySources: z.boolean().default(true),
      syncDebounceSeconds: z.number().min(0).max(3600).default(3),
      maxContextChars: z.number().int().min(1000).max(200000).default(20000),
      maxToolResultIndexChars: z.number().int().min(0).max(50000).default(1500)
    })
    .default({}),
  agents: z.record(AgentConfigSchema).default({}),
  privacy: z
    .object({
      redactSecrets: z.boolean().default(true),
      excludeProjects: z.array(z.string()).default([]),
      excludePatterns: z
        .array(z.string())
        .default(["*.env", "*secret*", "*credential*"])
    })
    .default({})
});

export const ALL_AGENT_IDS = [
  "codex",
  "claude",
  "gemini",
  "pi",
  "opencode",
  "aider",
  "copilot_cli",
  "vscode_copilot",
  "cursor",
  "antigravity",
  "cline",
  "roo_code",
  "kiro",
  "augment",
  "windsurf",
  "universal_import"
] as const;

export function getDefaultConfigPath(): string {
  return (
    process.env.AGENT_HISTORY_CONFIG ??
    path.join(os.homedir(), ".agent-history", "config.json")
  );
}

export function createDefaultConfig(): AppConfig {
  const agents: Record<string, { enabled: boolean; dataDir: string }> = {};
  for (const id of ALL_AGENT_IDS) {
    agents[id] = {
      enabled: true,
      dataDir: id === "universal_import" ? "~/.agent-history/imports" : ""
    };
  }
  return {
    general: {
      databasePath: "~/.agent-history/index.db",
      autoDiscover: true,
      readOnlySources: true,
      syncDebounceSeconds: 3,
      maxContextChars: 20000,
      maxToolResultIndexChars: 1500
    },
    agents,
    privacy: {
      redactSecrets: true,
      excludeProjects: [],
      excludePatterns: ["*.env", "*secret*", "*credential*"]
    }
  };
}

export function loadConfig(configPath = getDefaultConfigPath()): AppConfig {
  const defaults = createDefaultConfig();
  const resolvedPath = expandHome(configPath);

  if (!fs.existsSync(resolvedPath)) {
    return resolveConfigPaths(defaults);
  }

  try {
    const raw = fs.readFileSync(resolvedPath, "utf8");
    const parsedJson = JSON.parse(raw) as unknown;
    const validated = ConfigSchema.parse(parsedJson);
    const merged: AppConfig = {
      general: { ...defaults.general, ...validated.general },
      agents: { ...defaults.agents, ...validated.agents },
      privacy: { ...defaults.privacy, ...validated.privacy }
    };
    return resolveConfigPaths(merged);
  } catch (err) {
    logger.warn(`Failed to parse config at ${resolvedPath}; falling back to defaults`, err);
    return resolveConfigPaths(defaults);
  }
}

function resolveConfigPaths(cfg: AppConfig): AppConfig {
  const dbPath =
    process.env.AGENT_HISTORY_DB ?? expandHome(cfg.general.databasePath);
  const agents: AppConfig["agents"] = {};
  for (const [id, entry] of Object.entries(cfg.agents)) {
    agents[id] = {
      enabled: entry.enabled,
      // Empty string means auto-discover; never interpret as current working directory.
      dataDir: entry.dataDir.trim() ? expandHome(entry.dataDir.trim()) : ""
    };
  }
  return {
    ...cfg,
    general: {
      ...cfg.general,
      databasePath: dbPath
    },
    agents
  };
}
