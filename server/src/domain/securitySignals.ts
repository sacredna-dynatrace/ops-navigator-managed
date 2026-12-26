/**
 * Security signals from log lines: web access lines and Linux logon lines in, findings out
 * (docs/design.md §16). The rules are the SaaS app's (legacy/ui/app/securitySignals.ts); what differs:
 *
 * - SSH counts connections, not lines. One refused connection leaves "Invalid user x from ip port n"
 *   and "Connection closed by invalid user x ip port n"; one as an existing user (root) that never got
 *   to a password leaves only "Connection closed by authenticating user root ip port n".
 * - A default page is told by nearly equal sizes. RUM injection makes them vary: easyTrade answered
 *   /.env, /.git/config and /.git/HEAD with 870, 872 and 898 bytes.
 * - A request two proxies logged is one request, and the line that knows the public address is kept.
 */
import { SEC_LIST_CAP, SEC_SAMPLES, type Counted, type SecFinding, type LogKind, type SecSeverity } from "@opsnav/shared/security";
import type { LogRecord } from "../dt/logs.js";
import { DEFAULT_PAGE_ACTION, KINDS, NOT_SERVED_ACTION, NOTES, type Note } from "./securityText.js";

const SEVERITY_ORDER: Record<SecSeverity, number> = { high: 0, medium: 1, low: 2 };
const lower = (severity: SecSeverity): SecSeverity => (severity === "high" ? "medium" : "low");

/** RFC 1918, loopback, link-local and CGNAT ranges: addresses that cannot come from the internet. */
export const isInternalIp = (ip: string): boolean => {
  const mapped = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  if (mapped.includes(":")) return /^(f[cd]|fe[89ab]|::1$)/i.test(mapped);
  const [a = 0, b = 0] = mapped.split(".").map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
};

/** One request or one connection. */
type Hit = { kind: LogKind; record: LogRecord; line: string; ip: string; account: string; path: string; status: number | null; /** Of the answer's body. */ bytes: number };

export const count = (values: string[]): Counted[] => {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

const groupBy = <T,>(items: T[], keyOf: (item: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
};

type LinkOf = (id: string) => string | null;
const finding = (hits: Hit[], linkOf: LinkOf, own: { key: string; subject: string; severity: SecSeverity; notes: Note[]; action?: string }): SecFinding => {
  const { kind, record } = hits[0]!;
  const text = KINDS[kind];
  const ips = count(hits.map((hit) => hit.ip));
  const accounts = count(hits.map((hit) => hit.account));
  const paths = count(hits.map((hit) => hit.path));
  const newest = [...hits].sort((a, b) => b.record.at - a.record.at);
  return {
    key: own.key, kind, category: text.category, severity: own.severity, title: text.title, subject: own.subject, group: record.group,
    hosts: [...new Map(hits.map((hit) => [hit.record.host, hit.record.hostId]))].map(([name, id]) => ({ name, link: linkOf(id) })).sort((a, b) => a.name.localeCompare(b.name)),
    source: count(hits.map((hit) => hit.record.source)).map(({ name }) => name).join(", "),
    count: hits.length, external: ips.length > 0 ? ips.some(({ name }) => !isInternalIp(name)) : null,
    ips: ips.slice(0, SEC_LIST_CAP), ipCount: ips.length, accounts: accounts.slice(0, SEC_LIST_CAP), accountCount: accounts.length, paths: paths.slice(0, SEC_LIST_CAP), pathCount: paths.length,
    statuses: count(hits.map((hit) => (hit.status === null ? "" : String(hit.status)))).map(({ name }) => name).sort(),
    first: new Date(newest.at(-1)!.record.at).toISOString(), last: new Date(newest[0]!.record.at).toISOString(),
    samples: newest.slice(0, SEC_SAMPLES).map((hit) => ({ at: new Date(hit.record.at).toISOString(), host: hit.record.host, line: hit.line.slice(0, 500) })),
    why: [text.why, ...own.notes.map((note) => NOTES[note])].join(" "), action: own.action ?? text.action,
  };
};

// ---- Web access lines --------------------------------------------------------------------------

/** nginx and Apache, common and combined: `ip - user [time] "GET /path HTTP/1.1" 200 870 …`. */
const ACCESS = /"([A-Z]{3,10}) (\S+) HTTP\/[\d.]+" (\d{3}) (\d+|-)/;
const ADDRESS = /(?<![\w.:])(?:\d{1,3}(?:\.\d{1,3}){3}|(?:[\da-f]{0,4}:){2,7}[\da-f]{0,4})(?![\w.])/gi;
const TOOLS = /sqlmap|nikto|nmap scripting|masscan|zgrab|nuclei|wpscan|dirbuster|gobuster|fuzz faster|acunetix|nessus|openvas/;
const SURVEY = /zgrab|masscan/;
/** They sign their probes: an audit, perhaps the company's own. */
const VULNERABILITY_SCANNERS = /nessus|tenable|qualys|rapid7|openvas/i;
const INJECTION = /\.\.[/\\]|union(?:\s|\+|\/\*.*?\*\/)+(?:all\s+)?select|<script|\$\{(?:jndi|lower|upper|env|::-)|\/bin\/sh|cmd\.exe|etc\/passwd|information_schema|\bsleep\(|' or (?:'1'='1|1=1)/;
const PROBE = /\/\.(?:env|git|aws|svn)(?![a-z])|\/\.ds_store|\/web\.config|wp-login\.php|\/wp-admin|xmlrpc\.php|phpmyadmin|actuator\/(?:env|heapdump)|\/server-status|\/cgi-bin\/|phpunit|\/boaform|\/hnap1/;
/** Dynatrace's own RUM beacon: its query string carries the page's addresses. */
const BEACON = /^\/rb_[\w-]+/;

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
};

/** The caller's address: the line's first, or behind a proxy the last public one of a trailing X-Forwarded-For. */
const clientOf = (line: string, request: number): string => {
  const first = line.slice(0, request).match(ADDRESS)?.[0] ?? "";
  if (first && !isInternalIp(first)) return first;
  const forwarded = /"([^"]*)"\s*$/.exec(line)?.[1] ?? "";
  const chain = /^[\da-f.:, ]+$/i.test(forwarded) ? forwarded.match(ADDRESS) ?? [] : [];
  return chain.filter((ip) => !isInternalIp(ip)).at(-1) ?? first;
};

export type AccessLine = { record: LogRecord; line: string; ip: string; method: string; target: string; status: number; bytes: number; agent: string };
/** The requests in the lines, without the RUM beacons. */
export const accessLines = (records: LogRecord[]): AccessLine[] => records.flatMap((record) => record.content.split(/\r?\n/).flatMap((line): AccessLine[] => {
  const match = ACCESS.exec(line);
  if (!match) return [];
  const [, method = "", target = "", code, size] = match;
  if (BEACON.test(target)) return [];
  const agent = (line.match(/"([^"]*)"/g)?.[2] ?? "").replace(/^"|"$/g, "");
  return [{ record, line, ip: clientOf(line, match.index), method, target, status: Number(code), bytes: Number(size) || 0, agent }];
}));

export const webHits = (records: LogRecord[]): Hit[] => {
  const seen: { hit: Hit; same: string }[] = [];
  for (const { record, line, ip, method, target, status, bytes, agent } of accessLines(records)) {
    const text = `${line}\n${decoded(target)}`.toLowerCase();
    const path = target.split("?")[0]!;
    const kind: LogKind | null = TOOLS.test(text) ? "scanner_tool" : INJECTION.test(text) ? "injection" : PROBE.test(decoded(path).toLowerCase()) ? "probe_path" : status === 401 || status === 403 ? "auth_denied" : null;
    if (kind) seen.push({ same: [record.host, method, target, status, agent].join("|"), hit: { kind, record, line, ip, account: "", path, status, bytes } });
  }
  return [...groupBy(seen, ({ same }) => same).values()].flatMap(withoutRepeats);
};

/** A proxy and the server behind it write the request within the same second or two; the inner one knows only the proxy's address. */
const withoutRepeats = (items: { hit: Hit }[]): Hit[] => {
  const hits = items.map(({ hit }) => hit);
  const outer = hits.filter((hit) => hit.ip && !isInternalIp(hit.ip));
  const free = new Set(outer);
  return [...outer, ...hits.filter((hit) => !outer.includes(hit)).filter((hit) => {
    const twin = [...free].find((other) => other.record.process !== hit.record.process && Math.abs(other.record.at - hit.record.at) <= 2000);
    if (twin) free.delete(twin);
    return !twin;
  })];
};

/** A 2xx without a body (a HEAD request) gave nothing away. */
const answered = (hit: Hit) => hit.status !== null && hit.status >= 200 && hit.status < 300 && hit.bytes > 0;
const NEAR = 0.05;
/** "/.git/config" and "/.git/HEAD" are one family: two copies of one leaked file must not vouch for each other. */
const family = (path: string) => /^\/*(\.?[\w]+)/.exec(path)?.[1]?.toLowerCase() ?? path;

/** Whether a host gave this answer's size, give or take 5%, to another family of paths as well. */
const defaultPages = (hits: Hit[]) => {
  const byHost = groupBy(hits.filter(answered), (hit) => hit.record.host);
  return (hit: Hit) => (byHost.get(hit.record.host) ?? []).some((other) =>
    family(other.path) !== family(hit.path) && Math.abs(other.bytes - hit.bytes) <= NEAR * Math.max(other.bytes, hit.bytes));
};

/** Denials per hour from one public address: 300 and up is a machine, 50 and up a pattern, fewer expired tokens. */
const DENIED_HIGH_PER_HOUR = 300;
const DENIED_MEDIUM_PER_HOUR = 50;
/** Fewer in the whole window are users mistyping. */
const DENIED_MIN = 50;

const subnetOf = (ip: string) => (ip && !isInternalIp(ip) && !ip.includes(":") ? `${ip.split(".").slice(0, 3).join(".")}.0/24` : null);

export const webFindings = (hits: Hit[], hours: number, linkOf: LinkOf): SecFinding[] => {
  const isDefault = defaultPages(hits);
  // A scan comes from several addresses of one subnet at once: one finding per public /24.
  const groups = groupBy(hits, (hit) => [hit.kind, hit.record.group || hit.record.host, hit.record.source, subnetOf(hit.ip) ?? hit.ip].join("|"));
  return [...groups].flatMap(([key, items]) => {
    const { kind } = items[0]!;
    if (kind === "auth_denied" && items.length < DENIED_MIN) return [];
    const ips = [...new Set(items.map((hit) => hit.ip))];
    const internal = ips.every((ip) => !ip || isInternalIp(ip));
    const subject = ips.length > 1 ? `${subnetOf(ips[0]!)} (${ips.length} IP)` : ips[0] || "IP 없음";
    const served = items.filter(answered);
    let severity = KINDS[kind].severity;
    const notes: Note[] = [];
    let action: string | undefined;
    if (kind === "auth_denied") {
      const perHour = items.length / Math.max(1, hours);
      severity = internal ? "low" : perHour >= DENIED_HIGH_PER_HOUR ? "high" : perHour >= DENIED_MEDIUM_PER_HOUR ? "medium" : "low";
      if (internal) notes.push("internal");
    } else {
      const harmless = served.every(isDefault);
      if (kind === "scanner_tool") {
        const note = items.every((hit) => SURVEY.test(hit.line.toLowerCase())) ? "survey" : items.every((hit) => VULNERABILITY_SCANNERS.test(hit.line)) ? "vuln_scanner" : null;
        if (note) notes.push(note);
        if (note && harmless) severity = "medium";
      } else if (harmless) severity = lower(severity);
      if (served.length === 0) {
        notes.push(items.some((hit) => hit.status !== null && hit.status >= 300 && hit.status < 400) ? "redirected" : items.some((hit) => hit.status !== null && hit.status < 300) ? "no_body" : "refused");
        action = NOT_SERVED_ACTION;
      } else if (harmless) {
        notes.push("default_page");
        action = DEFAULT_PAGE_ACTION;
      } else notes.push("answered");
      if (internal) notes.push("proxy");
    }
    return [finding(items, linkOf, { key, subject, severity, notes, action })];
  });
};

// ---- Linux logon lines -------------------------------------------------------------------------

const ATTACK_STRING = /\$\{(?:jndi:|lower:|upper:|env:|::-)|\(\) \{ :;/i;
const IP = "(\\d{1,3}(?:\\.\\d{1,3}){3}|[\\da-f]*:[\\da-f:.]+)";
const FROM = new RegExp(`(?:from|user \\S*|for \\S+) ?${IP} port (\\d+)`, "i");
/** In the order they say the most: the account is the first group. A user name may be empty. */
const SSH_FAILS = [
  /Failed (?:password|publickey|keyboard-interactive\/pam|none) for (?:invalid user )?(\S*) from /,
  /Invalid user (\S*) ?from /,
  /(?:closed|reset) by (?:invalid|authenticating) user (\S*) ?[\da-f.:]+ port /,
  /Disconnected from (?:invalid|authenticating) user (\S*) ?[\da-f.:]+ port /,
  /Disconnecting (?:invalid|authenticating) user (\S*) ?[\da-f.:]+ port /,
  /maximum authentication attempts exceeded for (?:invalid user )?(\S*) from /,
];
/** Without sshd's own port the address is all there is: `authentication failure; … rhost=1.2.3.4  user=root`. */
const PAM_FAIL = new RegExp(`sshd:auth\\): authentication failure;.*rhost=${IP}(?:\\s+user=(\\S+))?`, "i");

/** Lines newest first, as read. */
export const logonHits = (records: LogRecord[]): Hit[] => {
  const hits: Hit[] = [];
  const connections = new Set<string>();
  const pam: Hit[] = [];
  const failedFrom = new Set<string>();
  for (const record of records) {
    for (const line of record.content.split(/\r?\n/)) {
      const [, ip = "", port = ""] = FROM.exec(line) ?? [];
      const add = (kind: LogKind, account = "", from = ip): Hit => ({ kind, record, line, ip: from, account, path: "", status: null, bytes: 0 });
      if (ATTACK_STRING.test(line)) {
        hits.push(add("auth_injection", "", ip || (line.match(ADDRESS)?.[0] ?? "")));
        continue;
      }
      if (/Accepted \S+ for root from /.test(line)) {
        hits.push(add("root_login", "root"));
        continue;
      }
      const sudo = /(?:^|sudo(?:\[\d+\])?: *)\s*(\S+) : (?:user NOT in sudoers|\d+ incorrect password attempts?)/.exec(line);
      if (sudo) {
        hits.push(add("sudo_fail", sudo[1]));
        continue;
      }
      const failed = SSH_FAILS.map((pattern) => pattern.exec(line)).find((match) => match !== null);
      if (failed && ip) {
        failedFrom.add(`${record.host}|${ip}`);
        const connection = `${record.host}|${ip}|${port}`;
        if (connections.has(connection)) continue;
        connections.add(connection);
        hits.push(add("ssh_fail", failed[1]));
        continue;
      }
      const auth = PAM_FAIL.exec(line);
      if (auth) pam.push(add("ssh_fail", auth[2], auth[1]));
    }
  }
  // PAM reports what sshd reports too; it counts only where sshd's own line is missing.
  return [...hits, ...pam.filter((hit) => !failedFrom.has(`${hit.record.host}|${hit.ip}`))];
};

export const logonFindings = (hits: Hit[], linkOf: LinkOf): SecFinding[] => {
  // SSH failures: per server, public and internal sources apart. The addresses and names change by the hour, the server does not.
  const identity = (hit: Hit) => {
    const reach = hit.ip && !isInternalIp(hit.ip) ? "external" : "internal";
    return hit.kind === "ssh_fail" ? reach : hit.kind === "sudo_fail" ? hit.account : hit.kind === "root_login" ? hit.ip : "";
  };
  return [...groupBy(hits, (hit) => [hit.kind, hit.record.host, identity(hit)].join("|"))].map(([key, items]) => {
    const { kind, account, ip } = items[0]!;
    const ips = new Set(items.map((hit) => hit.ip).filter(Boolean));
    const external = [...ips].some((address) => !isInternalIp(address));
    let severity = KINDS[kind].severity;
    const notes: Note[] = [];
    if (kind === "ssh_fail") severity = external || items.length >= 100 ? "high" : items.length < 5 ? "low" : "medium";
    if (kind === "auth_injection" && items.every((hit) => VULNERABILITY_SCANNERS.test(hit.line))) {
      severity = "medium";
      notes.push("vuln_scanner");
    }
    const from = ips.size === 1 ? [...ips][0]! : `${external ? "외부" : "내부"} IP ${ips.size}개`;
    const subject = kind === "sudo_fail" ? account : kind === "root_login" ? `root ← ${ip}` : from;
    return finding(items, linkOf, { key, subject, severity, notes });
  });
};

export const sortFindings = (findings: SecFinding[]) =>
  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.count - a.count || a.key.localeCompare(b.key));
