/**
 * Conversations and what they cost (docs/design.md §6.7), in the SQLite that Node has built in.
 * One process, one file: the calls are synchronous and short.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type Anthropic from "@anthropic-ai/sdk";
import type { AiTokens } from "@opsnav/shared/api-types";

export type Messages = Anthropic.Beta.Messages.BetaMessageParam[];

export type Conversation = {
  id: string;
  kind: string;
  subject: string;
  user: string;
  createdAt: string;
  updatedAt: string;
  messages: Messages;
  /** The timeframe a node analysis is about; null for a problem, which has its own. */
  window: { from: string; to: string } | null;
};

export type RunUsage = { usage: AiTokens; costUsd: number; toolCalls: number };

type Row = Record<string, string | number | null>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT NOT NULL, user TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, messages_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS conversations_subject ON conversations (kind, subject, created_at);
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY, conversation_id TEXT NOT NULL, user TEXT NOT NULL, at TEXT NOT NULL, model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  tool_calls INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ai_usage_at ON ai_usage (at);
`;

export class Store {
  private readonly db: DatabaseSync;

  /** `:memory:` for tests. */
  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
    // Added later: a database from before gets the column.
    if (!this.db.prepare("PRAGMA table_info(conversations)").all().some((column) => column.name === "window_json")) this.db.exec("ALTER TABLE conversations ADD COLUMN window_json TEXT");
  }

  close() {
    this.db.close();
  }

  createConversation(conversation: Conversation) {
    this.db.prepare("INSERT INTO conversations (id, kind, subject, user, created_at, updated_at, messages_json, window_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      conversation.id, conversation.kind, conversation.subject, conversation.user,
      conversation.createdAt, conversation.updatedAt, JSON.stringify(conversation.messages), conversation.window && JSON.stringify(conversation.window),
    );
  }

  saveMessages(id: string, messages: Messages, at: string) {
    this.db.prepare("UPDATE conversations SET messages_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(messages), at, id);
  }

  conversation(id: string): Conversation | null {
    return conversationOf(this.db.prepare("SELECT * FROM conversations WHERE id = ?").get(id) as Row | undefined);
  }

  latest(kind: string, subject: string, since: string): Conversation | null {
    return conversationOf(this.db.prepare("SELECT * FROM conversations WHERE kind = ? AND subject = ? AND created_at >= ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(kind, subject, since) as Row | undefined);
  }

  /** A run counts from its start, so runs at the same time see each other in the limits. */
  startRun(conversationId: string, user: string, model: string, at: string): number {
    return Number(this.db.prepare("INSERT INTO ai_usage (conversation_id, user, at, model) VALUES (?, ?, ?, ?)").run(conversationId, user, at, model).lastInsertRowid);
  }

  updateRun(run: number, { usage, costUsd, toolCalls }: RunUsage) {
    this.db.prepare("UPDATE ai_usage SET input_tokens = ?, cache_read_tokens = ?, cache_write_tokens = ?, output_tokens = ?, tool_calls = ?, cost_usd = ? WHERE id = ?")
      .run(usage.input, usage.cacheRead, usage.cacheWrite, usage.output, toolCalls, costUsd, run);
  }

  /** Runs and cost since `since`, of one user or of everyone. */
  spent(since: string, user?: string): { runs: number; costUsd: number } {
    const sql = "SELECT COUNT(*) AS runs, COALESCE(SUM(cost_usd), 0) AS cost FROM ai_usage WHERE at >= ?";
    const row = (user === undefined ? this.db.prepare(sql).get(since) : this.db.prepare(`${sql} AND user = ?`).get(since, user)) as Row;
    return { runs: Number(row.runs), costUsd: Number(row.cost) };
  }

  conversationCost(id: string): number {
    return Number((this.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS cost FROM ai_usage WHERE conversation_id = ?").get(id) as Row).cost);
  }
}

const conversationOf = (row: Row | undefined): Conversation | null => (row ? {
  id: String(row.id), kind: String(row.kind), subject: String(row.subject), user: String(row.user),
  createdAt: String(row.created_at), updatedAt: String(row.updated_at), messages: JSON.parse(String(row.messages_json)) as Messages,
  window: row.window_json ? JSON.parse(String(row.window_json)) as Conversation["window"] : null,
} : null);
