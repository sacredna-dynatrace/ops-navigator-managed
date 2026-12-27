/**
 * Software lifecycle (S/W 수명주기) of the Security screen: which runtimes and OS versions running now
 * are past their end of support, or reach it within a year (docs/design.md §16.5).
 */
import { SEC_LIST_CAP, type LifecycleKind, type LifecycleResponse, type SecFinding, type SecSeverity } from "@opsnav/shared/security";
import type { DtClient } from "../dt/client.js";
import type { Links } from "../dt/links.js";
import { readOsHosts, readRuntimeProcesses, type OsHost, type RuntimeProcess } from "../dt/runtimes.js";
import type { LifecycleDates } from "./lifecycleDates.js";
import { cycleOf, daysTo, displayVersion, labelOf, osOf, productOf, PRODUCTS, RUNTIME_NAMES, supportedCycles, type LifecycleTable } from "./lifecycleTable.js";

/**
 * "Running now", whatever the page's timeframe: a longer window also returns processes that an upgrade has
 * already replaced. A running one was seen at most five minutes ago, so half an hour misses none.
 */
const NOW_MS = 30 * 60_000;
/** Within a year: medium within six months, low before that. Past its end: high. */
const DUE_DAYS = 365;
const SOON_DAYS = 180;
const DAY = 86_400_000;

/** A runtime another product keeps up to date: the OS's own Python (dnf, efs-watchdog), Dynatrace's own Java. */
const isKeptByOther = (type: string, { exe, container }: RuntimeProcess) =>
  /[\\/]dynatrace[\\/]/i.test(exe) || (type === "PYTHON" && !container && /^\/usr\/(bin|libexec|lib)\/(platform-)?python/.test(exe));

/** Its runtimes, each once. OneAgent lists one several times, with and without its version. */
const runtimesOf = ({ technologies }: RuntimeProcess) => Object.keys(RUNTIME_NAMES).flatMap((type) => {
  const entries = technologies.filter((item) => item.type === type);
  if (entries.length === 0) return [];
  const best = entries.find(({ version, edition }) => version && edition) ?? entries.find(({ version }) => version);
  return [{ type, version: best?.version ?? "", edition: best?.edition || (entries.find(({ edition }) => edition)?.edition ?? "") }];
});

type Entry = { kind: LifecycleKind; product: string; cycle: string; isOs: boolean; fallback: boolean; group: string; hosts: Map<string, OsHost>; versions: Map<string, Set<string>>; processes: { host: string; line: string; entityId: string }[] };

const words = (entry: Entry, table: LifecycleTable, asOf: string, now: number): (Pick<SecFinding, "severity" | "title" | "subject" | "why" | "action" | "last"> & { eos: string | null; daysLeft: number | null }) | null => {
  const { kind, product, cycle, isOs } = entry;
  if (kind === "lifecycle_unknown") {
    const name = RUNTIME_NAMES[product]!;
    return {
      severity: "low", title: "버전 미확인 런타임", subject: `${name} (버전 미확인)`, last: "", eos: null, daysLeft: null,
      why: `OneAgent가 ${name} 프로세스를 감지했지만 버전을 알려 주지 않았습니다. 컨테이너 안의 앱이면 이미지에 든 런타임의 버전입니다.`,
      action: "서버나 컨테이너 이미지에서 버전을 확인하세요(java -version, dotnet --list-runtimes, python --version). 지원이 끝난 버전이면 올리세요. 해당 기술의 OneAgent deep monitoring을 켜면 버전이 잡힐 수 있습니다.",
    };
  }
  const subject = PRODUCTS[product] ? labelOf(product, cycle) : cycle;
  if (kind === "lifecycle_unlisted") {
    return {
      severity: "low", title: "기준표에 없는 버전", subject, last: "", eos: null, daysLeft: null,
      why: `지원 종료일 기준표(endoflife.date, ${asOf})에 없는 버전입니다. 표가 만들어진 뒤에 나온 새 버전이거나, 표에 없는 제품이나 아주 오래된 버전입니다.`,
      action: "공급사의 수명주기 페이지에서 지원 종료일을 확인하세요. 아주 오래된 버전이면 지원이 끝난 것으로 보고 올리세요.",
    };
  }
  const [eos, extended] = table[product]![cycle]!;
  if (eos === null) return null;
  const daysLeft = daysTo(eos, now);
  if (daysLeft > DUE_DAYS) return null;
  const ended = daysLeft < 0;
  const { basis, note, extended: extendedName } = PRODUCTS[product]!;
  const targets = supportedCycles(table[product]!, now, DUE_DAYS).map((item) => labelOf(product, item));
  const upgrade = targets.length > 0 ? ` 1년 넘게 지원되는 버전: ${targets.join(", ")}.` : "";
  const severity: SecSeverity = ended ? "high" : daysLeft <= SOON_DAYS ? "medium" : "low";
  return {
    severity, subject, eos, daysLeft,
    title: `${ended ? "지원이 끝난" : "지원 종료 임박"} ${isOs ? "OS" : "S/W"}`,
    last: ended ? new Date(Date.parse(eos) + DAY).toISOString() : "",
    why: [
      ended ? `${basis} 기준으로 ${subject}의 지원은 ${eos}에 끝났습니다. 지원이 끝난 버전에는 보안 패치가 나오지 않아, 새 취약점이 알려져도 고칠 수 없습니다.`
        : `${basis} 기준으로 ${subject}의 지원이 ${eos}에 끝납니다(${daysLeft === 0 ? "오늘" : `${daysLeft}일 남음`}).`,
      extended && `연장 지원(${extendedName ?? "Extended"})은 ${extended}까지입니다.`,
      note,
      entry.fallback && "공급사별 기준이 없는 Java 빌드라 Eclipse Temurin의 날짜로 판단했습니다. 공급사(Debian, Red Hat, Azul, Microsoft 등)의 날짜는 다를 수 있습니다.",
    ].filter(Boolean).join(" "),
    action: ended ? `지원되는 버전으로 올리세요.${upgrade} 당장 못 올리면 연장 지원 계약이나 대체 통제(접근 제한, WAF)를 확인하고, 처리 메모에 예외 사유와 예정일을 남기세요.`
      : `지원 종료일 전에 업그레이드 일정을 잡으세요.${upgrade} 일정이 정해지면 처리 메모에 남기세요.`,
  };
};

const LEVELS: SecSeverity[] = ["high", "medium", "low"];

/** One finding per product cycle and host group (one upgrade). Supported for more than a year is no finding. */
export const lifecycleFindings = (processes: RuntimeProcess[], hosts: OsHost[], { table, asOf, now, link }: { table: LifecycleTable; asOf: string; now: number; link: (id: string) => string | null }): { findings: SecFinding[]; excluded: number } => {
  const hostOf = new Map(hosts.map((host) => [host.id, host]));
  const entries = new Map<string, Entry>();
  const add = (kind: LifecycleKind, product: string, cycle: string, isOs: boolean, host: OsHost, version: string, process: RuntimeProcess | null, fallback = false) => {
    const id = ["lifecycle", kind === "lifecycle_unknown" ? "unknown" : isOs ? "os" : "software", product, cycle, host.group].join("|");
    const entry: Entry = entries.get(id) ?? { kind, product, cycle, isOs, fallback: false, group: host.group, hosts: new Map(), versions: new Map(), processes: [] };
    entries.set(id, entry);
    entry.fallback ||= fallback;
    entry.hosts.set(host.id, host);
    entry.versions.set(version, (entry.versions.get(version) ?? new Set()).add(host.id));
    if (process !== null) entry.processes.push({ host: host.name, line: `${version || "버전 미확인"} · ${process.name}`, entityId: process.id });
  };

  let excluded = 0;
  for (const process of processes) {
    const host = hostOf.get(process.host) ?? { id: process.host, name: process.host, group: "", osVersion: "" };
    for (const { type, edition, version } of runtimesOf(process)) {
      if (isKeptByOther(type, process)) { excluded++; continue; }
      const product = version ? productOf(type, edition, version) : null;
      const found = product && cycleOf(product.product, version, table);
      if (!product || !found) add("lifecycle_unknown", type, "", false, host, displayVersion(version), process);
      else add(found.listed ? "lifecycle_software" : "lifecycle_unlisted", product.product, found.cycle, false, host, displayVersion(version), process, product.fallback);
    }
  }
  for (const host of hosts) {
    const version = host.osVersion.replace(/\s*\(kernel[^)]*\)/, "").trim();
    if (!version) continue;
    const os = osOf(version);
    if (os) add(table[os.product]?.[os.cycle] ? "lifecycle_os" : "lifecycle_unlisted", os.product, os.cycle, true, host, version, null);
    else add("lifecycle_unlisted", "os", version, true, host, version, null);
  }

  const findings = [...entries].flatMap(([key, entry]): SecFinding[] => {
    const text = words(entry, table, asOf, now);
    if (!text) return [];
    const { eos, daysLeft, ...shown } = text;
    return [{
      ...shown, key, kind: entry.kind, category: "lifecycle", group: entry.group, source: entry.isOs ? "호스트 OS" : "OneAgent 기술 감지",
      hosts: [...entry.hosts.values()].map(({ id, name }) => ({ name, link: link(id) })).sort((a, b) => a.name.localeCompare(b.name)),
      count: entry.isOs ? entry.hosts.size : entry.processes.length,
      external: null, ips: [], ipCount: 0, accounts: [], accountCount: 0, paths: [], pathCount: 0, statuses: [], first: "",
      samples: entry.processes.sort((a, b) => a.host.localeCompare(b.host) || a.line.localeCompare(b.line)).slice(0, SEC_LIST_CAP).map((process) => ({ at: "", ...process })),
      lifecycle: { unit: entry.isOs ? "host" : "process", eos, daysLeft, versions: [...entry.versions].filter(([version]) => version).map(([name, set]) => ({ name, count: set.size })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, SEC_LIST_CAP) },
    }];
  });
  return {
    findings: findings.sort((a, b) => LEVELS.indexOf(a.severity) - LEVELS.indexOf(b.severity) || (a.lifecycle!.eos ?? "9").localeCompare(b.lifecycle!.eos ?? "9") || b.count - a.count || a.key.localeCompare(b.key)),
    excluded,
  };
};

/** Without the hosts a finding has no group, and the group is part of its key: one list failing fails the read. */
export const readLifecycle = async ({ dt, links }: { dt: DtClient; links: Links }, dates: LifecycleDates, now: number): Promise<LifecycleResponse> => {
  const window = { from: new Date(now - NOW_MS).toISOString(), to: new Date(now).toISOString() };
  const [processes, hosts] = await Promise.all([readRuntimeProcesses(dt, window), readOsHosts(dt, window)]);
  const table = dates.table(), reference = dates.info();
  const { findings, excluded } = lifecycleFindings(processes.items, hosts.items, { table, asOf: reference.asOf, now, link: links.entity });
  return { ...window, findings, stats: { processes: processes.items.length, hosts: hosts.items.length, excluded }, reference, truncated: [...processes.truncated, ...hosts.truncated] };
};
