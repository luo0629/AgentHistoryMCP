import type {
  IndexedFileRecord,
  Message,
  MessageRole,
  MessageType,
  Project,
  SearchHit,
  Session
} from "../models/types.js";
import type { IndexDatabase } from "./database.js";
import { tokenizeForFts } from "../utils/tokenizer.js";
import { truncateText } from "../utils/redaction.js";

export interface UpsertProjectInput {
  project_id: string;
  display_name: string;
  canonical_root_path: string | null;
  compare_key: string | null;
  git_remote_urls: string[];
  worktree_paths: string[];
}

export class HistoryRepository {
  constructor(
    private readonly indexDb: IndexDatabase,
    private readonly maxToolResultIndexChars = 1500
  ) {}

  get db() {
    return this.indexDb.db;
  }

  upsertProject(proj: UpsertProjectInput): void {
    const existing = proj.compare_key
      ? (this.db
          .prepare(
            "SELECT project_id, git_remote_urls_json, worktree_paths_json FROM projects WHERE compare_key = ?"
          )
          .get(proj.compare_key) as
          | {
              project_id: string;
              git_remote_urls_json: string;
              worktree_paths_json: string;
            }
          | undefined)
      : undefined;

    const mergedRemotes = new Set<string>(proj.git_remote_urls);
    const mergedWorktrees = new Set<string>(proj.worktree_paths);
    if (existing) {
      for (const r of safeJsonArray<string>(existing.git_remote_urls_json)) {
        mergedRemotes.add(r);
      }
      for (const w of safeJsonArray<string>(existing.worktree_paths_json)) {
        mergedWorktrees.add(w);
      }
    }

    this.db
      .prepare(
        `INSERT INTO projects (
          project_id, display_name, canonical_root_path, compare_key,
          git_remote_urls_json, worktree_paths_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET
          display_name = excluded.display_name,
          canonical_root_path = COALESCE(excluded.canonical_root_path, projects.canonical_root_path),
          git_remote_urls_json = excluded.git_remote_urls_json,
          worktree_paths_json = excluded.worktree_paths_json,
          updated_at = excluded.updated_at`
      )
      .run(
        existing?.project_id ?? proj.project_id,
        proj.display_name,
        proj.canonical_root_path,
        proj.compare_key,
        JSON.stringify([...mergedRemotes]),
        JSON.stringify([...mergedWorktrees]),
        new Date().toISOString()
      );
  }

  getIndexedFilesByAgent(agentId: string): Map<string, IndexedFileRecord> {
    const rows = this.db
      .prepare("SELECT * FROM indexed_files WHERE agent_id = ?")
      .all(agentId) as Array<{
      source_key: string;
      agent_id: string;
      source_path: string;
      file_size: number;
      mtime_ms: number;
      session_ids_json: string;
      status: "ok" | "error";
      error_message: string | null;
      indexed_at: string;
    }>;

    const map = new Map<string, IndexedFileRecord>();
    for (const r of rows) {
      map.set(r.source_key, {
        source_key: r.source_key,
        agent_id: r.agent_id,
        source_path: r.source_path,
        file_size: r.file_size,
        mtime_ms: r.mtime_ms,
        session_ids: safeJsonArray<string>(r.session_ids_json),
        status: r.status,
        error_message: r.error_message,
        indexed_at: r.indexed_at
      });
    }
    return map;
  }

  saveIndexedFileSessions(
    fileRecord: IndexedFileRecord,
    sessionsWithMessages: Array<{ session: Session; messages: Message[] }>
  ): void {
    this.indexDb.withTransaction(() => {
      // Remove any stale sessions previously produced by this source_key
      const oldSessions = this.db
        .prepare("SELECT id FROM sessions WHERE source_key = ?")
        .all(fileRecord.source_key) as Array<{ id: string }>;

      const delFts = this.db.prepare("DELETE FROM messages_fts WHERE session_id = ?");
      const delMsg = this.db.prepare("DELETE FROM messages WHERE session_id = ?");
      const delSes = this.db.prepare("DELETE FROM sessions WHERE id = ?");

      for (const old of oldSessions) {
        delFts.run(old.id);
        delMsg.run(old.id);
        delSes.run(old.id);
      }

      const insertSession = this.db.prepare(
        `INSERT INTO sessions (
          id, agent_id, native_session_id, project_id, title, cwd,
          created_at, updated_at, source_path, source_format, source_key,
          message_count, touched_files_json, branch_metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          project_id = excluded.project_id,
          title = excluded.title,
          cwd = excluded.cwd,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          source_path = excluded.source_path,
          source_format = excluded.source_format,
          source_key = excluded.source_key,
          message_count = excluded.message_count,
          touched_files_json = excluded.touched_files_json,
          branch_metadata_json = excluded.branch_metadata_json`
      );

      const insertMessage = this.db.prepare(
        `INSERT INTO messages (
          id, session_id, agent_id, seq, role, message_type, content,
          tool_name, parent_id, branch_id, timestamp, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          seq = excluded.seq,
          role = excluded.role,
          message_type = excluded.message_type,
          content = excluded.content,
          tool_name = excluded.tool_name,
          parent_id = excluded.parent_id,
          branch_id = excluded.branch_id,
          timestamp = excluded.timestamp,
          metadata_json = excluded.metadata_json`
      );

      const insertFts = this.db.prepare(
        `INSERT INTO messages_fts (
          message_id, session_id, agent_id, project_id, role, message_type,
          title_tokens, content_tokens
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const { session, messages } of sessionsWithMessages) {
        // Also clear if same session id existed from another source_key
        delFts.run(session.id);
        delMsg.run(session.id);

        insertSession.run(
          session.id,
          session.agent_id,
          session.native_session_id,
          session.project_id,
          session.title,
          session.cwd,
          session.created_at,
          session.updated_at,
          session.source_path,
          session.source_format,
          fileRecord.source_key,
          messages.length,
          JSON.stringify(session.touched_files),
          JSON.stringify(session.branch_metadata)
        );

        const titleTokens = session.title ? tokenizeForFts(session.title) : "";

        for (const msg of messages) {
          insertMessage.run(
            msg.id,
            msg.session_id,
            msg.agent_id,
            msg.seq,
            msg.role,
            msg.message_type,
            msg.content,
            msg.tool_name,
            msg.parent_id,
            msg.branch_id,
            msg.timestamp,
            JSON.stringify(msg.metadata)
          );

          // Tiered indexing: full text for chat messages, truncated for tool_result
          let indexableText = msg.content;
          if (msg.message_type === "tool_result") {
            if (this.maxToolResultIndexChars <= 0) {
              indexableText = "";
            } else {
              indexableText = truncateText(msg.content, this.maxToolResultIndexChars);
            }
          } else if (msg.message_type === "tool_call" && msg.tool_name) {
            indexableText = `${msg.tool_name} ${truncateText(msg.content, 1000)}`;
          }

          const contentTokens = tokenizeForFts(indexableText);
          if (contentTokens || (msg.seq === 0 && titleTokens)) {
            insertFts.run(
              msg.id,
              msg.session_id,
              msg.agent_id,
              session.project_id ?? "",
              msg.role,
              msg.message_type,
              msg.seq === 0 ? titleTokens : "",
              contentTokens
            );
          }
        }
      }

      this.db
        .prepare(
          `INSERT INTO indexed_files (
            source_key, agent_id, source_path, file_size, mtime_ms,
            session_ids_json, status, error_message, indexed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(source_key) DO UPDATE SET
            file_size = excluded.file_size,
            mtime_ms = excluded.mtime_ms,
            session_ids_json = excluded.session_ids_json,
            status = excluded.status,
            error_message = excluded.error_message,
            indexed_at = excluded.indexed_at`
        )
        .run(
          fileRecord.source_key,
          fileRecord.agent_id,
          fileRecord.source_path,
          fileRecord.file_size,
          fileRecord.mtime_ms,
          JSON.stringify(fileRecord.session_ids),
          fileRecord.status,
          fileRecord.error_message,
          fileRecord.indexed_at
        );
    });
  }

  deleteIndexedFile(sourceKey: string): void {
    this.indexDb.withTransaction(() => {
      const oldSessions = this.db
        .prepare("SELECT id FROM sessions WHERE source_key = ?")
        .all(sourceKey) as Array<{ id: string }>;

      const delFts = this.db.prepare("DELETE FROM messages_fts WHERE session_id = ?");
      const delMsg = this.db.prepare("DELETE FROM messages WHERE session_id = ?");
      const delSes = this.db.prepare("DELETE FROM sessions WHERE id = ?");

      for (const old of oldSessions) {
        delFts.run(old.id);
        delMsg.run(old.id);
        delSes.run(old.id);
      }

      this.db.prepare("DELETE FROM indexed_files WHERE source_key = ?").run(sourceKey);
    });
  }

  listProjects(includeUnknown = false): Project[] {
    const rows = this.db
      .prepare(
        `SELECT
          p.project_id,
          p.display_name,
          p.canonical_root_path,
          p.git_remote_urls_json,
          p.worktree_paths_json,
          COUNT(s.id) AS session_count,
          MAX(COALESCE(s.updated_at, s.created_at)) AS last_active_at,
          GROUP_CONCAT(DISTINCT s.agent_id) AS agents_csv
        FROM projects p
        INNER JOIN sessions s ON s.project_id = p.project_id
        GROUP BY p.project_id
        ORDER BY last_active_at DESC`
      )
      .all() as Array<{
      project_id: string;
      display_name: string;
      canonical_root_path: string | null;
      git_remote_urls_json: string;
      worktree_paths_json: string;
      session_count: number;
      last_active_at: string | null;
      agents_csv: string | null;
    }>;

    const projects: Project[] = rows.map((r) => ({
      project_id: r.project_id,
      display_name: r.display_name,
      canonical_root_path: r.canonical_root_path,
      git_remote_urls: safeJsonArray<string>(r.git_remote_urls_json),
      worktree_paths: safeJsonArray<string>(r.worktree_paths_json),
      session_count: r.session_count,
      agents: r.agents_csv ? r.agents_csv.split(",").filter(Boolean).sort() : [],
      last_active_at: r.last_active_at
    }));

    if (includeUnknown) {
      const unk = this.db
        .prepare(
          `SELECT
            COUNT(id) AS session_count,
            MAX(COALESCE(updated_at, created_at)) AS last_active_at,
            GROUP_CONCAT(DISTINCT agent_id) AS agents_csv
          FROM sessions
          WHERE project_id IS NULL OR project_id = 'unknown'`
        )
        .get() as
        | {
            session_count: number;
            last_active_at: string | null;
            agents_csv: string | null;
          }
        | undefined;

      if (unk && unk.session_count > 0) {
        projects.push({
          project_id: "unknown",
          display_name: "Unknown Project",
          canonical_root_path: null,
          git_remote_urls: [],
          worktree_paths: [],
          session_count: unk.session_count,
          agents: unk.agents_csv ? unk.agents_csv.split(",").filter(Boolean).sort() : [],
          last_active_at: unk.last_active_at
        });
      }
    }

    return projects;
  }

  getAllKnownProjectRoots(): string[] {
    const rows = this.db
      .prepare(
        "SELECT canonical_root_path FROM projects WHERE canonical_root_path IS NOT NULL"
      )
      .all() as Array<{ canonical_root_path: string }>;
    return rows.map((r) => r.canonical_root_path);
  }

  findProjectIdByCompareKey(compareKey: string): string | null {
    const row = this.db
      .prepare("SELECT project_id FROM projects WHERE compare_key = ?")
      .get(compareKey) as { project_id: string } | undefined;
    return row?.project_id ?? null;
  }

  listSessions(params: {
    projectId?: string | null;
    agents?: string[];
    excludeAgents?: string[];
    sort?: "updated_desc" | "updated_asc" | "created_desc";
    limit?: number;
    offset?: number;
  }): Session[] {
    const where: string[] = [];
    const args: Array<string | number> = [];

    if (params.projectId) {
      where.push("project_id = ?");
      args.push(params.projectId);
    }

    if (params.agents && params.agents.length > 0 && !params.agents.includes("all")) {
      where.push(`agent_id IN (${params.agents.map(() => "?").join(",")})`);
      args.push(...params.agents);
    }

    if (params.excludeAgents && params.excludeAgents.length > 0) {
      where.push(`agent_id NOT IN (${params.excludeAgents.map(() => "?").join(",")})`);
      args.push(...params.excludeAgents);
    }

    const orderBy =
      params.sort === "updated_asc"
        ? "COALESCE(updated_at, created_at) ASC"
        : params.sort === "created_desc"
          ? "COALESCE(created_at, updated_at) DESC"
          : "COALESCE(updated_at, created_at) DESC";

    const limit = Math.min(Math.max(params.limit ?? 30, 1), 200);
    const offset = Math.max(params.offset ?? 0, 0);

    const sql = `
      SELECT * FROM sessions
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `;
    args.push(limit, offset);

    const rows = this.db.prepare(sql).all(...args) as unknown as SessionRow[];
    return rows.map(rowToSession);
  }

  getSession(agentId: string | undefined, sessionId: string): Session | null {
    // Allow either composite "{agent}:{native}" or bare native_session_id
    const compositeId =
      agentId && !sessionId.startsWith(`${agentId}:`)
        ? `${agentId}:${sessionId}`
        : sessionId;

    const row = (this.db
      .prepare("SELECT * FROM sessions WHERE id = ?")
      .get(compositeId) ??
      (agentId
        ? this.db
            .prepare(
              "SELECT * FROM sessions WHERE agent_id = ? AND native_session_id = ?"
            )
            .get(agentId, sessionId)
        : this.db
            .prepare("SELECT * FROM sessions WHERE native_session_id = ? LIMIT 1")
            .get(sessionId))) as SessionRow | undefined;

    return row ? rowToSession(row) : null;
  }

  getMessages(params: {
    sessionId: string;
    branchId?: string;
    includeToolCalls?: boolean;
    includeToolResults?: boolean;
    offset?: number;
    limit?: number;
  }): { messages: Message[]; total: number } {
    const where: string[] = ["session_id = ?"];
    const args: Array<string | number> = [params.sessionId];

    if (params.branchId) {
      where.push("(branch_id = ? OR branch_id IS NULL)");
      args.push(params.branchId);
    }

    const excludedTypes: string[] = [];
    if (params.includeToolCalls === false) excludedTypes.push("tool_call");
    if (params.includeToolResults === false) excludedTypes.push("tool_result");
    if (excludedTypes.length > 0) {
      where.push(`message_type NOT IN (${excludedTypes.map(() => "?").join(",")})`);
      args.push(...excludedTypes);
    }

    const whereClause = where.join(" AND ");
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE ${whereClause}`)
      .get(...args) as { cnt: number };

    const limit = Math.min(Math.max(params.limit ?? 50, 1), 500);
    const offset = Math.max(params.offset ?? 0, 0);

    const rows = this.db
      .prepare(
        `SELECT * FROM messages WHERE ${whereClause} ORDER BY seq ASC LIMIT ? OFFSET ?`
      )
      .all(...args, limit, offset) as unknown as MessageRow[];

    return {
      messages: rows.map(rowToMessage),
      total: countRow?.cnt ?? 0
    };
  }

  searchFts(params: {
    ftsQuery: string;
    projectId?: string | null;
    agents?: string[];
    roles?: string[];
    includeToolResults?: boolean;
    limit?: number;
  }): SearchHit[] {
    if (!params.ftsQuery) return [];

    const where: string[] = ["messages_fts MATCH ?"];
    const args: Array<string | number> = [params.ftsQuery];

    if (params.projectId) {
      where.push("messages_fts.project_id = ?");
      args.push(params.projectId);
    }

    if (params.agents && params.agents.length > 0 && !params.agents.includes("all")) {
      where.push(`messages_fts.agent_id IN (${params.agents.map(() => "?").join(",")})`);
      args.push(...params.agents);
    }

    if (params.roles && params.roles.length > 0) {
      where.push(`messages_fts.role IN (${params.roles.map(() => "?").join(",")})`);
      args.push(...params.roles);
    }

    if (!params.includeToolResults) {
      where.push("messages_fts.message_type != 'tool_result'");
    }

    // Fetch a slightly wider pool to apply recency decay re-ranking in JS
    const rawLimit = Math.min(Math.max((params.limit ?? 20) * 3, 30), 150);
    args.push(rawLimit);

    const sql = `
      SELECT
        m.id AS message_id,
        m.session_id,
        s.native_session_id,
        m.agent_id,
        s.project_id,
        p.canonical_root_path AS project_path,
        s.title AS session_title,
        m.role,
        m.message_type,
        m.tool_name,
        m.content,
        COALESCE(m.timestamp, s.updated_at, s.created_at) AS timestamp,
        s.source_path,
        bm25(messages_fts, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 3.0, 1.0) AS rank_score
      FROM messages_fts
      INNER JOIN messages m ON m.id = messages_fts.message_id
      INNER JOIN sessions s ON s.id = m.session_id
      LEFT JOIN projects p ON p.project_id = s.project_id
      WHERE ${where.join(" AND ")}
      ORDER BY rank_score ASC
      LIMIT ?
    `;

    const rows = this.db.prepare(sql).all(...args) as Array<{
      message_id: string;
      session_id: string;
      native_session_id: string;
      agent_id: string;
      project_id: string | null;
      project_path: string | null;
      session_title: string | null;
      role: MessageRole;
      message_type: MessageType;
      tool_name: string | null;
      content: string;
      timestamp: string | null;
      source_path: string;
      rank_score: number;
    }>;

    const nowMs = Date.now();
    const hits: SearchHit[] = rows.map((r) => {
      // bm25 in SQLite FTS5 is negative (more negative = better match)
      const baseRelevance = Math.abs(r.rank_score || 0.1);
      const tsMs = r.timestamp ? Date.parse(r.timestamp) : NaN;
      const ageDays = Number.isNaN(tsMs) ? 30 : Math.max(0, (nowMs - tsMs) / 86_400_000);
      // Gentle recency boost: recent sessions get up to 1.5x boost
      const recencyBoost = 1 + 0.5 / (1 + ageDays / 14);
      const typeBoost =
        r.message_type === "text" || r.message_type === "summary"
          ? 1.2
          : r.message_type === "tool_call"
            ? 0.85
            : 0.5;

      const score = Number((baseRelevance * recencyBoost * typeBoost).toFixed(4));
      return {
        message_id: r.message_id,
        session_id: r.session_id,
        native_session_id: r.native_session_id,
        agent_id: r.agent_id,
        project_id: r.project_id,
        project_path: r.project_path,
        session_title: r.session_title,
        role: r.role,
        message_type: r.message_type,
        tool_name: r.tool_name,
        content: r.content,
        snippet: truncateText(r.content.replace(/\s+/g, " ").trim(), 400),
        timestamp: r.timestamp,
        source_path: r.source_path,
        score
      };
    });

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, params.limit ?? 20);
  }

  getAgentIndexStats(): Map<
    string,
    { sessionCount: number; messageCount: number; lastIndexedAt: string | null; errorCount: number }
  > {
    const result = new Map<
      string,
      { sessionCount: number; messageCount: number; lastIndexedAt: string | null; errorCount: number }
    >();

    const sesRows = this.db
      .prepare(
        `SELECT agent_id, COUNT(*) AS session_count, SUM(message_count) AS msg_count
         FROM sessions GROUP BY agent_id`
      )
      .all() as Array<{ agent_id: string; session_count: number; msg_count: number | null }>;

    for (const r of sesRows) {
      result.set(r.agent_id, {
        sessionCount: r.session_count,
        messageCount: r.msg_count ?? 0,
        lastIndexedAt: null,
        errorCount: 0
      });
    }

    const fileRows = this.db
      .prepare(
        `SELECT agent_id, MAX(indexed_at) AS last_indexed_at,
                SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error_count
         FROM indexed_files GROUP BY agent_id`
      )
      .all() as Array<{
      agent_id: string;
      last_indexed_at: string | null;
      error_count: number;
    }>;

    for (const r of fileRows) {
      const cur = result.get(r.agent_id) ?? {
        sessionCount: 0,
        messageCount: 0,
        lastIndexedAt: null,
        errorCount: 0
      };
      cur.lastIndexedAt = r.last_indexed_at;
      cur.errorCount = r.error_count;
      result.set(r.agent_id, cur);
    }

    return result;
  }
}

interface SessionRow {
  id: string;
  agent_id: string;
  native_session_id: string;
  project_id: string | null;
  title: string | null;
  cwd: string | null;
  created_at: string | null;
  updated_at: string | null;
  source_path: string;
  source_format: string;
  message_count: number;
  touched_files_json: string;
  branch_metadata_json: string;
}

interface MessageRow {
  id: string;
  session_id: string;
  agent_id: string;
  seq: number;
  role: MessageRole;
  message_type: MessageType;
  content: string;
  tool_name: string | null;
  parent_id: string | null;
  branch_id: string | null;
  timestamp: string | null;
  metadata_json: string;
}

function rowToSession(r: SessionRow): Session {
  return {
    id: r.id,
    agent_id: r.agent_id,
    native_session_id: r.native_session_id,
    project_id: r.project_id,
    title: r.title,
    cwd: r.cwd,
    created_at: r.created_at,
    updated_at: r.updated_at,
    source_path: r.source_path,
    source_format: r.source_format,
    message_count: r.message_count,
    touched_files: safeJsonArray<string>(r.touched_files_json),
    branch_metadata: safeJsonObject(r.branch_metadata_json)
  };
}

function rowToMessage(r: MessageRow): Message {
  return {
    id: r.id,
    session_id: r.session_id,
    agent_id: r.agent_id,
    seq: r.seq,
    role: r.role,
    message_type: r.message_type,
    content: r.content,
    tool_name: r.tool_name,
    parent_id: r.parent_id,
    branch_id: r.branch_id,
    timestamp: r.timestamp,
    metadata: safeJsonObject(r.metadata_json)
  };
}

function safeJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function safeJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
