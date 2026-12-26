/** Security signals, software near or past its end of support, and who handled them, as the BFF answers them and the Security page shows them. */
import type { Truncation } from "./api-types.js";

export type SecSeverity = "high" | "medium" | "low";
export type SecCategory = "web" | "denied" | "logon" | "lifecycle";
/** The signals read from logs. */
export type LogKind = "scanner_tool" | "injection" | "probe_path" | "auth_denied" | "ssh_fail" | "root_login" | "sudo_fail" | "auth_injection";
/** unlisted: a version the table does not have; unknown: a runtime without a version. */
export type LifecycleKind = "lifecycle_software" | "lifecycle_os" | "lifecycle_unlisted" | "lifecycle_unknown";
export type SecKind = LogKind | LifecycleKind;
export const SEC_CATEGORIES: SecCategory[] = ["web", "denied", "logon", "lifecycle"];

export type Counted = { name: string; count: number };

export type SecFinding = {
  /** Stable across windows (no counts in it): the triage is kept under it. */
  key: string;
  kind: SecKind;
  category: SecCategory;
  severity: SecSeverity;
  title: string;
  /** What it is about: an IP, a /24, an account, a product and its version. */
  subject: string;
  /** The host group of the hosts it was seen on; "" without one. */
  group: string;
  hosts: { name: string; link: string | null }[];
  /** The container or the log it was read from. */
  source: string;
  /** Requests, or connections for SSH: one connection leaves several lines. Lifecycle: processes, or hosts for an OS. */
  count: number;
  /** Any public address among the sources; null when no line names an address. */
  external: boolean | null;
  /** Most frequent first, at most SEC_LIST_CAP; `ipCount` and the like are how many there are. */
  ips: Counted[];
  ipCount: number;
  accounts: Counted[];
  accountCount: number;
  paths: Counted[];
  pathCount: number;
  statuses: string[];
  /** "" for lifecycle. */
  first: string;
  /** Lifecycle: the day after support ended, "" before it. A state set earlier opens again then. */
  last: string;
  /** Raw log lines, newest first, at most SEC_SAMPLES. Lifecycle: processes (no time), at most SEC_LIST_CAP. */
  samples: { at: string; host: string; line: string; /** Of the process, for lifecycle. */ entityId?: string }[];
  why: string;
  action: string;
  /** Lifecycle only. `unit`: what `count` counts. `eos`: the last day of support (YYYY-MM-DD), null when not known; `versions` with their hosts. */
  lifecycle?: { unit: "process" | "host"; eos: string | null; daysLeft: number | null; versions: Counted[] };
};
export const SEC_LIST_CAP = 30;
export const SEC_SAMPLES = 10;

/** One read of the logs. `total` is how many lines matched; fewer were read when the cap cut it, the newest ones, back to `readFrom`. */
export type SecScan = { part: string; lines: number; total: number; readFrom: string | null };

export type SecurityResponse = {
  from: string;
  to: string;
  findings: SecFinding[];
  scans: SecScan[];
  failed: { part: string; message: string }[];
  truncated: Truncation[];
};

/** Which end-of-support dates were used. `failed`: products the last fetch did not get; they keep their earlier dates. */
export type LifecycleReferenceInfo = { source: "bundled" | "endoflife.date"; asOf: string; failed: string[]; error: string | null; refreshing: boolean; canRefresh: boolean };
export type LifecycleResponse = {
  from: string;
  to: string;
  findings: SecFinding[];
  /** `excluded`: runtimes another product keeps up to date - the OS's own Python, Dynatrace's own Java. */
  stats: { processes: number; hosts: number; excluded: number };
  reference: LifecycleReferenceInfo;
  truncated: Truncation[];
};

export type TriageStatus = "new" | "ack" | "working" | "done" | "normal";
export const TRIAGE_STATUSES: TriageStatus[] = ["new", "ack", "working", "done", "normal"];
export type Triage = { status: TriageStatus; note: string; by: string; at: string };
export type TriageChange = Triage & { previous: TriageStatus };
export type TriageResponse = { triage: Record<string, Triage>; truncated: Truncation[] };
export type TriageHistoryResponse = { changes: TriageChange[]; truncated: Truncation[] };

/** Done or normal, unless the signal was seen again after it was marked. */
export type TriageState = "open" | "closed" | "returned";
export const triageState = (triage: Triage | undefined, finding: Pick<SecFinding, "last">): TriageState => {
  if (!triage || (triage.status !== "done" && triage.status !== "normal")) return "open";
  return Date.parse(finding.last) > Date.parse(triage.at) ? "returned" : "closed";
};
