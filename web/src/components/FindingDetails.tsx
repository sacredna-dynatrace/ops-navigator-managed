import React, { useState } from "react";
import { Button } from "@dynatrace/strato-components/buttons";
import { Chip } from "@dynatrace/strato-components/content";
import { TextInput } from "@dynatrace/strato-components/forms";
import { TRIAGE_STATUSES, triageState, type Counted, type SecFinding, type SecSeverity, type Triage, type TriageStatus } from "@opsnav/shared/security";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { shortTime } from "../lib/shortTime";

const SEVERITY: Record<SecSeverity, { label: string; color: "critical" | "warning" | "neutral" }> = {
  high: { label: "높음", color: "critical" }, medium: { label: "중간", color: "warning" }, low: { label: "낮음", color: "neutral" },
};
const TRIAGE: Record<TriageStatus, { label: string; color: "neutral" | "primary" | "warning" | "success" }> = {
  new: { label: "미확인", color: "neutral" }, ack: { label: "확인함", color: "primary" }, working: { label: "조치 중", color: "warning" },
  done: { label: "조치 완료", color: "success" }, normal: { label: "정상(오탐)", color: "success" },
};

export const SeverityChip = ({ severity }: { severity: SecSeverity }) => <Chip size="condensed" color={SEVERITY[severity].color}>{SEVERITY[severity].label}</Chip>;

export const TriageChip = ({ triage, finding }: { triage: Triage | undefined; finding: SecFinding }) => {
  if (triageState(triage, finding) === "returned") return <Chip size="condensed" color="critical">다시 발생</Chip>;
  const { label, color } = TRIAGE[triage?.status ?? "new"];
  return <Chip size="condensed" color={color}>{label}</Chip>;
};

const SHOWN = 8;
/** The most frequent ones with their counts, and how many there are in all. */
const CountedList = ({ items, total }: { items: Counted[]; total: number }) => {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return <dd>
    {shown.map(({ name, count }) => `${name} (${count.toLocaleString()})`).join(", ")}
    {total > shown.length && ` 외 ${(total - shown.length).toLocaleString()}개`}
    {items.length > SHOWN && <> <Button size="condensed" onClick={() => setAll(!all)}>{all ? "접기" : `${items.length}개까지 보기`}</Button></>}
  </dd>;
};

/** Read again after every change: `at` is the last one's time. */
const History = ({ findingKey, at }: { findingKey: string; at: string }) => {
  const { data, error, isLoading } = useApi(() => api.securityTriageHistory(findingKey), { key: `${findingKey}|${at}`, keepPrevious: true });
  if (error) return <p className="security-note" role="alert">처리 이력을 읽지 못했습니다: {error}</p>;
  if (!data) return isLoading ? <p className="security-note">처리 이력을 읽는 중…</p> : null;
  if (data.changes.length === 0) return null;
  return <div className="security-history">
    <p className="security-evidence-title"><strong>처리 이력</strong>{data.truncated.length > 0 && <span className="security-note"> · 최근 {data.changes.length}건만 표시</span>}</p>
    <ol className="security-history-list">
      {data.changes.map((change) => <li key={change.at}>{shortTime(change.at)} · {change.by} · {TRIAGE[change.previous].label} → <strong>{TRIAGE[change.status].label}</strong>{change.note && ` · ${change.note}`}</li>)}
    </ol>
  </div>;
};

/** One signal: why it is there, what to do, the log lines, and who handled it. */
export const FindingDetails = ({ finding, triage, onSave }: { finding: SecFinding; triage: Triage | undefined; onSave: (status: TriageStatus, note: string) => Promise<void> }) => {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (status: TriageStatus) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(status, note);
      setNote("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };
  const current = triage?.status ?? "new";
  return <section className="security-details" aria-label="신호 상세">
    <header>
      <div className="security-details-title">
        <SeverityChip severity={finding.severity} />
        <h2>{finding.title}</h2>
        <TriageChip triage={triage} finding={finding} />
      </div>
      <p className="security-subject">{finding.subject} · {finding.count.toLocaleString()}건 · {shortTime(finding.first)} ~ {shortTime(finding.last)}</p>
    </header>
    <dl className="security-facts">
      <dt>근거</dt><dd>{finding.why}</dd>
      <dt>조치</dt><dd>{finding.action}</dd>
      <dt>호스트</dt><dd>{finding.hosts.map(({ name, link }, index) => <React.Fragment key={name}>{index > 0 && ", "}{link ? <a href={link} target="_blank" rel="noopener noreferrer">{name}</a> : name || "-"}</React.Fragment>)}</dd>
      {finding.ips.length > 0 && <><dt>출발지 IP</dt><CountedList items={finding.ips} total={finding.ipCount} /></>}
      {finding.accounts.length > 0 && <><dt>계정</dt><CountedList items={finding.accounts} total={finding.accountCount} /></>}
      {finding.paths.length > 0 && <><dt>경로</dt><CountedList items={finding.paths} total={finding.pathCount} /></>}
      {finding.statuses.length > 0 && <><dt>응답 코드</dt><dd>{finding.statuses.join(", ")}</dd></>}
      <dt>로그</dt><dd>{finding.source || "-"}</dd>
    </dl>
    <div className="security-evidence">
      <p className="security-evidence-title"><strong>원본 로그</strong> <span className="security-note">최근 {finding.samples.length}건</span></p>
      <ol className="security-evidence-lines">
        {finding.samples.map(({ at, host, line }, index) => <li key={index}><span className="security-evidence-meta">{shortTime(at)} · {host}</span><span className="security-evidence-content">{line}</span></li>)}
      </ol>
    </div>
    <div className="security-triage">
      <p className="security-triage-label">처리 상태</p>
      <TextInput value={note} onChange={setNote} maxLength={1000} placeholder="메모 (선택): 차단 티켓, 담당자, 판단 근거" aria-label="처리 메모" />
      <div className="security-triage-buttons">
        {TRIAGE_STATUSES.filter((status) => status !== "new" || current !== "new").map((status) => <Button key={status} size="condensed" variant={current === status ? "emphasized" : "default"} disabled={saving} onClick={() => void save(status)}>{TRIAGE[status].label}</Button>)}
      </div>
      {error && <p className="security-note" role="alert">저장하지 못했습니다: {error}</p>}
      <p className="security-note">처리 상태는 모든 사용자에게 보입니다. 조치 완료·정상으로 둔 신호가 그 뒤에 또 잡히면 &quot;다시 발생&quot;으로 표시됩니다.</p>
      <History findingKey={finding.key} at={triage?.at ?? ""} />
    </div>
  </section>;
};
