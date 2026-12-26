/**
 * Log lines from the Managed log API (docs/managed-api-notes.md §17).
 *
 * `/logs/export`, not `/logs/search`: search stops at 1,000 records without saying that there are
 * more. The query language finds words, not substrings: punctuation is ignored ("/.env" is "env"),
 * a wildcard in the content is an error, and more than about ten ORs are refused. So a query only
 * narrows down the lines, and the caller judges each line itself.
 */
import type { DtClient } from "./client.js";

export type LogRecord = { at: number; content: string; host: string; hostId: string; group: string; source: string; process: string };
export type LogRead = { records: LogRecord[]; total: number; truncated: boolean };

type Raw = { timestamp: number; content?: string; additionalColumns?: Record<string, string[] | undefined> };

const PAGE_SIZE = 1000;
export const LOG_CAP = 20_000;

/** Newest first, so a cut read has lost the oldest lines. */
export const readLogs = async (dt: DtClient, window: { from: string; to: string }, query: string, cap = LOG_CAP): Promise<LogRead> => {
  const page = await dt.pages<Raw>("/api/v2/logs/export", { ...window, query, sort: "-timestamp", pageSize: PAGE_SIZE }, "results", cap);
  const records = page.items.map(({ timestamp, content = "", additionalColumns = {} }): LogRecord => {
    const column = (name: string) => additionalColumns[name]?.[0] ?? "";
    return {
      at: timestamp, content, host: column("host.name"), hostId: column("dt.entity.host"), group: column("dt.host_group.id"),
      source: column("container.name") || column("journald.unit") || column("log.source"), process: column("dt.entity.process_group_instance"),
    };
  });
  return { records, total: page.totalCount ?? records.length, truncated: page.truncated };
};
