import type {
  AppConfig,
  HandoffContext,
  HandoffSessionSummary,
  Message
} from "../models/types.js";
import type { HistoryRepository } from "../storage/repositories.js";
import type { IndexingService } from "./indexing-service.js";
import type { ProjectResolver } from "./project-resolver.js";
import { normalizePath } from "../utils/paths.js";
import { redactSecrets, truncateText } from "../utils/redaction.js";

export interface GetHandoffParams {
  projectPath: string;
  excludeAgent?: string;
  sourceAgents?: string[];
  maxSessions?: number;
  maxContextChars?: number;
}

export class HandoffService {
  constructor(
    private readonly repo: HistoryRepository,
    private readonly indexing: IndexingService,
    private readonly projectResolver: ProjectResolver,
    private readonly config: AppConfig
  ) {}

  /**
   * Assemble a high-signal handoff context pack for switching from one Coding Agent to another
   * on the same project. Never invokes external LLMs; strictly respects character budget.
   */
  async getHandoffContext(params: GetHandoffParams): Promise<HandoffContext> {
    await this.indexing.sync();

    const normalizedProjectPath = normalizePath(params.projectPath);
    const projectId = this.projectResolver.resolveQueryProjectId(params.projectPath);
    const excludeAgents = params.excludeAgent ? [params.excludeAgent] : [];
    const maxSessions = Math.min(Math.max(params.maxSessions ?? 3, 1), 10);
    const budgetChars = Math.min(
      Math.max(params.maxContextChars ?? this.config.general.maxContextChars, 1000),
      100_000
    );

    const sessions = this.repo.listSessions({
      projectId,
      agents: params.sourceAgents,
      excludeAgents,
      sort: "updated_desc",
      limit: maxSessions
    });

    const shouldRedact = this.config.privacy.redactSecrets;
    const summaries: HandoffSessionSummary[] = [];
    const includedAgents = new Set<string>();
    let usedChars = 0;
    let truncated = false;

    const perSessionBudget = Math.max(
      Math.floor(budgetChars / Math.max(sessions.length, 1)),
      1500
    );

    for (const ses of sessions) {
      if (usedChars >= budgetChars) {
        truncated = true;
        break;
      }

      includedAgents.add(ses.agent_id);

      // Prefer active branch if tree session has one
      const activeBranch =
        typeof ses.branch_metadata?.active_branch_id === "string"
          ? ses.branch_metadata.active_branch_id
          : undefined;

      // Read core conversation messages (skip noisy tool_result by default)
      const { messages: coreMsgs } = this.repo.getMessages({
        sessionId: ses.id,
        branchId: activeBranch,
        includeToolCalls: true,
        includeToolResults: false,
        offset: 0,
        limit: 400
      });

      const firstUser = coreMsgs.find(
        (m) => m.role === "user" && m.message_type === "text" && m.content.trim().length > 0
      );
      const initialRequest = firstUser
        ? truncateText(redactSecrets(firstUser.content, shouldRedact), 1200)
        : null;

      // Budget remaining for this session
      const sessionBudget = Math.min(perSessionBudget, budgetChars - usedChars);
      let sessionChars = (initialRequest?.length ?? 0) + (ses.title?.length ?? 0) + 200;

      // Prioritize the latest turns working backwards from the end of the session
      const selected: Message[] = [];
      for (let i = coreMsgs.length - 1; i >= 0; i--) {
        const m = coreMsgs[i]!;
        if (firstUser && m.id === firstUser.id) continue;

        const maxSingleMsg = m.message_type === "tool_call" ? 400 : 2200;
        const text = truncateText(redactSecrets(m.content, shouldRedact), maxSingleMsg);
        if (sessionChars + text.length > sessionBudget && selected.length >= 2) {
          truncated = true;
          break;
        }
        selected.push({ ...m, content: text });
        sessionChars += text.length;
      }

      selected.reverse();

      const keptCount = selected.length + (firstUser ? 1 : 0);
      const omittedMiddle = Math.max(0, coreMsgs.length - keptCount);
      if (omittedMiddle > 0) truncated = true;

      usedChars += sessionChars;

      summaries.push({
        session_id: ses.id,
        native_session_id: ses.native_session_id,
        agent_id: ses.agent_id,
        title: ses.title,
        created_at: ses.created_at,
        updated_at: ses.updated_at,
        source_path: ses.source_path,
        message_count: ses.message_count,
        touched_files: ses.touched_files.slice(0, 30),
        initial_request: initialRequest,
        recent_messages: selected.map((m) => ({
          message_id: m.id,
          seq: m.seq,
          role: m.role,
          message_type: m.message_type,
          tool_name: m.tool_name,
          timestamp: m.timestamp,
          content: m.content
        })),
        omitted_middle_messages: omittedMiddle
      });
    }

    return {
      project_id: projectId,
      project_path: normalizedProjectPath,
      excluded_agents: excludeAgents,
      included_agents: [...includedAgents].sort(),
      sessions: summaries,
      total_chars: usedChars,
      truncated,
      read_hint:
        "Use `read_session(agent, session_id, offset, limit)` to inspect omitted middle turns or tool outputs, or `search_history(query, project_path)` to locate specific decisions."
    };
  }
}
