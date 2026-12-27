/**
 * What Claude gets to know about an entry of the Security page before it asks anything (docs/design.md
 * §16.6): the entry as the page shows it, what its sources did in all logs, for SSH the server's logon
 * log, and for outdated software who depends on it. The entry is found again by its key, so the browser
 * cannot put words into it.
 */
import type { SecFinding } from "@opsnav/shared/security";
import type { DtClient } from "../dt/client.js";
import { readDependents, SERVICES_CAP, type Dependents } from "../dt/dependents.js";
import type { Links } from "../dt/links.js";
import { readLogs, type LogRead, type LogRecord } from "../dt/logs.js";
import type { LifecycleDates } from "./lifecycleDates.js";
import { readLifecycle } from "./lifecycle.js";
import type { EvidenceSection } from "./nodeEvidence.js";
import { anyOf, readSecurity, SSH_LOGS } from "./security.js";
import { accessLines, count, logonHits, type AccessLine } from "./securitySignals.js";
import { settle } from "./settle.js";

export type SignalEvidence = { finding: SecFinding; sections: EvidenceSection[] };
type Window = { from: string; to: string };

/** The API refuses more than about ten ORs. */
const SOURCES = 8;
const LINES_CAP = 5000;
const ROWS = 15;
const minute = (at: number) => `${new Date(at).toISOString().slice(0, 16)}Z`;
const clip = (text: string, size = 160) => (text.length > size ? `${text.slice(0, size)}…` : text);
const cutNote = ({ records, total, truncated }: LogRead) => (truncated ? [`Only the newest ${records.length} of ${total} lines were read, back to ${minute(records.at(-1)!.at)}.`] : []);
const listed = (values: string[], rows = ROWS) => {
  const all = count(values);
  return all.slice(0, rows).map(({ name, count: n }) => `${n}x ${name}`).join("; ") + (all.length > rows ? `; and ${all.length - rows} more` : "");
};
const where = ({ host, source }: LogRecord) => `${source || "unknown log"} on ${host || "unknown host"}`;

/** Which 2xx answers are not of the usual size: the first thing to settle, and lost in a long list. */
const sizesLine = (answered: AccessLine[]): string => {
  const usual = Number(count(answered.map(({ bytes }) => String(bytes)))[0]!.name);
  const odd = answered.filter(({ bytes }) => Math.abs(bytes - usual) > 0.05 * Math.max(bytes, usual));
  const near = `${answered.length - odd.length} of ${answered.length} within 5% of ${usual} bytes`;
  if (odd.length === 0) return `Sizes of the 2xx answers: ${near}.`;
  return `Sizes of the 2xx answers: ${near}. The others: ${listed(odd.map(({ target, bytes, agent }) => `${clip(target)} ${bytes} bytes to "${clip(agent, 60)}"`))}`;
};

/** What the most frequent sources did, wherever it was logged. */
export const sourceSection = (ips: string[], read: LogRead): EvidenceSection => {
  // The search ignores punctuation: "1.2.3.4" also finds "1-2-3-4".
  const pattern = new RegExp(`(?<![\\w.:])(?:${ips.map((ip) => ip.replace(/[.]/g, "\\.")).join("|")})(?![\\w:]|\\.\\d)`);
  const records = read.records.filter(({ content }) => pattern.test(content));
  const requests = accessLines(records);
  const line = ({ method, target, status, bytes }: AccessLine) => `${method} ${clip(target)} -> ${status}, ${bytes} bytes`;
  const inWeb = new Set(requests.map(({ record }) => record));
  const other = records.filter((record) => !inWeb.has(record));
  const answered = requests.filter(({ status, bytes }) => status >= 200 && status < 300 && bytes > 0);
  const rest = requests.filter((request) => !answered.includes(request));
  return {
    title: `What ${ips.length === 1 ? "the source" : `the ${ips.length} most frequent sources`} did in all collected logs`,
    lines: [
      ...cutNote(read),
      records.length === 0 ? "No line of any log names them." : `Lines per log: ${listed(records.map(where))}`,
      ...(requests.length > 0 ? [
        `Web requests: ${requests.length} (one that passed two proxies is there twice), ${minute(Math.min(...requests.map(({ record }) => record.at)))} to ${minute(Math.max(...requests.map(({ record }) => record.at)))}; answers: ${listed(requests.map(({ status }) => String(status)))}`,
        ...(answered.length > 0 ? [`Answered 2xx with a body: ${listed(answered.map(line))}`, sizesLine(answered)] : ["None was answered 2xx with a body."]),
        ...(rest.length > 0 ? [`Other answers: ${listed(rest.map(line))}`] : []),
        `User agents: ${listed(requests.map(({ agent }) => clip(agent) || "none"), 5)}`,
      ] : ["No web request of theirs is in the collected access logs."]),
      ...(other.length > 0 ? [`Other lines, numbers replaced: ${listed(other.map(({ content }) => shapeOf(content)))}`] : []),
    ],
  };
};

/** A log line without what differs from one to the next. */
const shapeOf = (content: string) => clip(content.split("\n")[0]!.replace(/\d+(?:\.\d+){3}/g, "#ip").replace(/((?:invalid|authenticating) user) \S+(?= )/gi, "$1 #").replace(/(user|for) \S+ from/gi, "$1 # from").replace(/\d+/g, "#"));

/** The SSH log of the one server a logon signal is about. */
export const logonSection = (host: string, read: LogRead, end: number): EvidenceSection => {
  const failures = logonHits(read.records).filter(({ kind }) => kind === "ssh_fail");
  const failing = new Set(failures.map(({ ip }) => ip));
  const accepted = read.records.flatMap(({ at, content }) => {
    const match = /Accepted (\S+) for (\S+) from (\S+) port/.exec(content);
    return match ? [{ at, method: match[1]!, account: match[2]!, ip: match[3]! }] : [];
  });
  const hours = new Map<string, number>();
  for (const { record } of failures) hours.set(minute(record.at).slice(0, 13), (hours.get(minute(record.at).slice(0, 13)) ?? 0) + 1);
  const names = (from: (item: { ip: string }) => boolean) => accepted.filter(from).slice(0, ROWS).map(({ at, method, account }) => `${minute(at)} ${account} by ${method}`).join("; ");
  const last = Math.max(...failures.map(({ record }) => record.at));
  const bad = accepted.filter(({ ip }) => failing.has(ip)), good = accepted.filter(({ ip }) => !failing.has(ip));
  return {
    title: `SSH log of ${host}`,
    lines: [
      ...cutNote(read),
      `Failed connections: ${failures.length} from ${failing.size} addresses. Per hour (UTC): ${[...hours].sort().map(([hour, n]) => `${hour.slice(5)}h ${n}`).join(", ") || "-"}`,
      ...(failures.length > 0 ? [`Last failed connection: ${minute(last)}, ${Math.max(0, Math.round((end - last) / 60_000))} minutes before the end of the window. ${rhythm(failures.map(({ record }) => record.at))}`] : []),
      bad.length > 0 ? `ACCEPTED logons from an address that also failed: ${bad.length}: ${names(({ ip }) => failing.has(ip))}` : "No accepted logon from an address that also failed.",
      good.length > 0 ? `Accepted logons from other addresses: ${good.length}: ${names(({ ip }) => !failing.has(ip))}` : "No accepted logon from any other address.",
      `Lines with a refused password ("Failed password"): ${read.records.filter(({ content }) => content.includes("Failed password")).length}. Zero of them while connections close before authentication suggests that the server takes keys only; it does not prove it.`,
      `Kinds of lines, names and numbers replaced: ${listed(read.records.map(({ content }) => shapeOf(content)))}`,
    ],
  };
};

/** Against which a silence at the end can be judged. */
const rhythm = (times: number[]): string => {
  const sorted = [...times].sort((a, b) => a - b);
  if (sorted.length < 3) return "Too few to tell a usual gap.";
  return `Longest gap between two of them before that: ${Math.round(Math.max(...sorted.slice(1).map((at, index) => at - sorted[index]!)) / 60_000)} minutes.`;
};

/** Who depends on outdated software, over the last 24 hours. */
export const dependentsSection = ({ processes, services, truncated }: Dependents, names: Map<string, string>): EvidenceSection => {
  const nameOf = (id: string) => names.get(id) ?? id;
  const callerText = ({ id, name, application, callers }: Dependents["services"][number]["callers"][number]): string =>
    `${application ? "web application " : ""}${name} (${id})${callers.length > 0 ? `, itself called by ${callers.map(callerText).join(" and ")}` : ""}`;
  const serving = new Set(services.flatMap(({ runsOn }) => runsOn));
  const idle = [...names.keys()].filter((id) => !serving.has(id));
  return {
    title: "What depends on it (last 24 hours, most requests first)",
    lines: [
      ...(truncated ? [`Not everything was read: at most ${SERVICES_CAP} services and as many callers.`] : []),
      ...services.map(({ id, name, runsOn, requests, callers, callerCount }) => `Service ${name} (${id}) in ${runsOn.map(nameOf).join(", ") || "?"}: ${requests === null ? "requests not read" : `${requests} requests`}; called by ${callers.map(callerText).join("; ") || "nothing that Dynatrace sees"}${callerCount > callers.length ? `; and ${callerCount - callers.length} more` : ""}`),
      ...(idle.length > 0 && !truncated ? [`No service seen in: ${idle.map(nameOf).join(", ")}`] : []),
      ...(processes.length > 0 ? [
        `Ports and Dynatrace's own mark for public traffic: ${processes.map(({ id, ports, publicTraffic }) => `${nameOf(id)}: ${ports.length > 0 ? `port ${ports.join(", ")}` : "no listening port reported"}, ${publicTraffic === null ? "mark unknown" : publicTraffic ? "public traffic seen" : "no public traffic seen"}`).join("; ")}`,
        "That mark stays \"no\" for a container or a server behind a proxy even if the internet reaches it. A web application among the callers, directly or through another service, means that browsers of real users reach it.",
      ] : []),
    ],
  };
};

const entityOf = (link: string | null) => /[A-Z_]+-[0-9A-F]{16}/.exec(link ?? "")?.[0];
/** The ids Claude needs to look further. */
const entitySection = ({ hosts, samples, count: total }: SecFinding): EvidenceSection => {
  const processes = samples.filter(({ entityId }) => entityId);
  return {
    title: "Entities",
    lines: [
      `Hosts: ${hosts.slice(0, ROWS).map(({ name, link }) => `${name} (${entityOf(link) ?? "id unknown"})`).join("; ")}${hosts.length > ROWS ? `; and ${hosts.length - ROWS} more` : ""}`,
      ...(processes.length > 0 ? [`Processes${total > processes.length ? ` (${processes.length} of ${total})` : ""}: ${processes.map(({ line, host, entityId }) => `${line} on ${host} (${entityId})`).join("; ")}`] : []),
    ],
  };
};

const DAY = 86_400_000;
const DEPENDENTS_OF = 30;
const notRead = (what: string): EvidenceSection => ({ title: "Not read", lines: [`This application did not read ${what}: query it yourself.`] });
const ADDRESS = /^[\da-f.:]+$/i;

export const readSignalEvidence = async (source: { dt: DtClient; links: Links }, dates: LifecycleDates, key: string, window: Window): Promise<SignalEvidence | null> => {
  if (key.startsWith("lifecycle|")) {
    const finding = (await readLifecycle(source, dates, Date.now())).findings.find((item) => item.key === key);
    if (!finding) return null;
    // An operating system has no processes in its entry: there it is the services on its hosts.
    const names = new Map(finding.lifecycle?.unit === "host"
      ? finding.hosts.flatMap(({ name, link }) => { const id = entityOf(link); return id ? [[id, name] as const] : []; })
      : finding.samples.flatMap(({ entityId, line, host }) => (entityId ? [[entityId, `${line} on ${host}`] as const] : [])));
    const now = Date.now();
    const dependents = names.size > 0 ? await settle("dependents", readDependents(source.dt, [...names.keys()].slice(0, DEPENDENTS_OF), { from: new Date(now - DAY).toISOString(), to: new Date(now).toISOString() })) : null;
    return {
      finding,
      sections: [
        entitySection(finding),
        ...(dependents?.value ? [dependentsSection(dependents.value, new Map([...names].slice(0, DEPENDENTS_OF)))] : []),
        ...(names.size > DEPENDENTS_OF ? [notRead(`what depends on ${names.size - DEPENDENTS_OF} more of them`)] : []),
        ...(dependents?.failed ? [notRead("the services on it and their callers")] : []),
      ],
    };
  }
  const finding = (await readSecurity(source, window)).findings.find((item) => item.key === key);
  if (!finding) return null;
  const ips = finding.ips.map(({ name }) => name).filter((ip) => ADDRESS.test(ip)).slice(0, SOURCES);
  const host = finding.category === "logon" ? finding.hosts[0]?.name : undefined;
  const [sources, logons] = await Promise.all([
    ips.length > 0 ? settle("sources", readLogs(source.dt, window, anyOf(ips), LINES_CAP)) : null,
    host ? settle("logons", readLogs(source.dt, window, `${SSH_LOGS} AND host.name=${JSON.stringify(host)}`, LINES_CAP)) : null,
  ]);
  const unread = [sources?.failed && "what its sources did elsewhere", logons?.failed && "the server's SSH log"].filter(Boolean);
  return {
    finding,
    sections: [
      entitySection(finding),
      ...(sources?.value ? [sourceSection(ips, sources.value)] : []),
      ...(logons?.value ? [logonSection(host!, logons.value, Date.parse(window.to))] : []),
      ...(unread.length > 0 ? [notRead(unread.join(" and "))] : []),
    ],
  };
};
