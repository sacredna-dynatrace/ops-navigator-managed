/** The Security screen: reads the logs that can carry a signal and turns them into findings (docs/design.md §16). */
import type { SecurityResponse, SecScan } from "@opsnav/shared/security";
import type { DtClient } from "../dt/client.js";
import type { Links } from "../dt/links.js";
import { LOG_CAP, readLogs, type LogRead, type LogRecord } from "../dt/logs.js";
import { logonFindings, logonHits, sortFindings, webFindings, webHits } from "./securitySignals.js";
import { settle, type Settled } from "./settle.js";

export const anyOf = (words: string[]) => `(${words.map((word) => JSON.stringify(word)).join(" OR ")})`;

/** Words of the strings securitySignals.ts looks for, in batches the API accepts. */
const ATTACK_WORDS = [
  ["/.env", "/.git", "/.aws", "/.svn", "/.DS_Store", "web.config", "wp-login.php", "wp-admin"],
  [".git-credentials", "xmlrpc.php", "phpmyadmin", "actuator", "server-status", "cgi-bin", "phpunit", "boaform"],
  ["HNAP1", "sqlmap", "nikto", "nmap", "masscan", "zgrab", "nuclei", "wpscan"],
  ["dirbuster", "gobuster", "fuzz faster", "acunetix", "nessus", "openvas", "union select", "information_schema"],
  ["jndi", "script", "passwd", "cmd.exe", "bin/sh", "sleep", "3cscript", "2e2e"],
];
export const SSH_LOGS = '(journald.unit="ssh*" OR log.source="/var/log/secure" OR log.source="/var/log/auth.log")';

const PARTS: { part: string; queries: string[] }[] = [
  { part: "웹 공격", queries: ATTACK_WORDS.map((words) => `"HTTP" AND ${anyOf(words)}`) },
  { part: "접근 거부(401/403)", queries: [`"HTTP" AND ${anyOf(["401", "403"])}`] },
  { part: "SSH 로그온 실패", queries: [`${SSH_LOGS} AND ${anyOf(["Invalid user", "authenticating user", "Failed password", "Failed publickey", "authentication failure"])}`] },
  { part: "SSH 로그온·공격 문자열", queries: [`${SSH_LOGS} AND ${anyOf(["Accepted", "jndi"])}`] },
  { part: "sudo", queries: [anyOf(["NOT in sudoers", "incorrect password attempts", "incorrect password attempt"])] },
];

/** A line that two queries found is one line; the same line twice in one query happened twice. */
const merge = (reads: LogRead[]): LogRecord[] => {
  const seen = new Set<string>();
  return reads.flatMap(({ records }) => {
    const fresh = records.map((record) => ({ record, id: `${record.at}|${record.process}|${record.content}` })).filter(({ id }) => !seen.has(id));
    fresh.forEach(({ id }) => seen.add(id));
    return fresh.map(({ record }) => record);
  });
};

export const readSecurity = async ({ dt, links }: { dt: DtClient; links: Links }, window: { from: string; to: string }): Promise<SecurityResponse> => {
  const parts: Settled<LogRead[]>[] = await Promise.all(PARTS.map(({ part, queries }) => settle(part, Promise.all(queries.map((query) => readLogs(dt, window, query))))));
  const linesOf = (...indexes: number[]) => merge(indexes.flatMap((index) => parts[index]!.value ?? []));
  const hours = (Date.parse(window.to) - Date.parse(window.from)) / 3_600_000;
  const cut = parts.flatMap(({ value }, index) => (value ?? []).filter((read) => read.truncated).map((read) => ({ part: PARTS[index]!.part, read })));
  return {
    ...window,
    findings: sortFindings([...webFindings(webHits(linesOf(0, 1)), hours, links.entity), ...logonFindings(logonHits(linesOf(2, 3, 4)), links.entity)]),
    scans: parts.flatMap(({ value }, index): SecScan[] => (value ? [{
      part: PARTS[index]!.part, lines: value.reduce((sum, read) => sum + read.records.length, 0), total: value.reduce((sum, read) => sum + read.total, 0),
      // Several queries may be cut at different times: complete only from the latest of them.
      readFrom: value.some((read) => read.truncated) ? new Date(Math.max(...value.filter((read) => read.truncated).map((read) => read.records.at(-1)!.at))).toISOString() : null,
    }] : [])),
    failed: parts.flatMap(({ failed }) => (failed ? [failed] : [])),
    truncated: cut.map(({ part, read }) => ({ kind: part, count: read.records.length, cap: LOG_CAP })),
  };
};
