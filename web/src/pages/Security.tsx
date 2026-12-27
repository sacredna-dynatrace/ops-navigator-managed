import React, { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "@dynatrace/strato-components/buttons";
import { Chip } from "@dynatrace/strato-components/content";
import type { Timeframe } from "@dynatrace/strato-components/core";
import { TimeframeSelector, TIMEFRAME_SELECTOR_PRESETS } from "@dynatrace/strato-components/filters";
import { ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { DataTable, type DataTableColumnDef } from "@dynatrace/strato-components/tables";
import { SEC_CATEGORIES, triageState, type SecCategory, type SecFinding, type SecScan, type LifecycleResponse, type SecurityResponse, type Triage, type TriageStatus } from "@opsnav/shared/security";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { countLabel, FindingDetails, SeverityChip, TriageChip } from "../components/FindingDetails";
import { RefreshControl } from "../components/RefreshControl";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { shortTime } from "../lib/shortTime";
import { resolveTimeframe } from "../lib/timeframe";
import { paletteVars } from "../theme/colors";

type StatusFilter = "open" | "closed" | "all";
type LevelFilter = "important" | "all";

const CATEGORY_TITLES: Record<SecCategory, string> = { web: "웹 공격 시도", denied: "접근 거부 반복", logon: "로그온 실패·특권 로그온", lifecycle: "S/W 수명주기" };
const LEVELS = ["high", "medium", "low"];

const initialTimeframe: Timeframe = {
  from: { value: "now()-6h", absoluteDate: "", type: "expression" },
  to: { value: "now()", absoluteDate: "", type: "expression" },
};

/** open: high and medium not closed yet, the work left. high, medium, low: everything in the window. */
type Counts = { high: number; medium: number; low: number; open: number; openHigh: number };
const countFindings = (items: SecFinding[], triage: Record<string, Triage>): Counts => {
  const counts: Counts = { high: 0, medium: 0, low: 0, open: 0, openHigh: 0 };
  for (const finding of items) {
    counts[finding.severity]++;
    if (finding.severity === "low" || triageState(triage[finding.key], finding) === "closed") continue;
    counts.open++;
    if (finding.severity === "high") counts.openHigh++;
  }
  return counts;
};

const CountLines = ({ counts }: { counts: Counts }) => <>
  <span className="security-open">
    <strong>{counts.open}</strong>
    <span>{counts.open === 0 && counts.high + counts.medium > 0 ? "모두 처리됨" : "미처리"}</span>
  </span>
  <span className="security-counts"><span className={counts.openHigh > 0 ? "security-high" : undefined}>높음 {counts.high}</span> · 중간 {counts.medium}</span>
  <span className="security-note">낮음 {counts.low}</span>
</>;

const NO_GROUP = "호스트 그룹 없음";
const groupOf = (finding: SecFinding) => finding.group || NO_GROUP;

/** Fewer lines than matched, though no cap cut them: seen once while logs were still coming in. */
const isShort = (scan: SecScan) => scan.readFrom === null && scan.lines < scan.total;

/** What stops the page from being complete: a part that failed, a read that was cut. */
const Gaps = ({ data, triageError, triageCut }: { data: SecurityResponse | null; triageError: string | null; triageCut: boolean }) => <>
  {data && data.failed.length > 0 && <div className="query-message" role="alert">읽지 못한 로그: {data.failed.map(({ part, message }) => `${part} (${message})`).join(" · ")}</div>}
  {data && data.truncated.length > 0 && <div className="query-message" role="status">
    로그가 많아 최근 것부터 일부만 읽었습니다: {data.scans.filter(({ readFrom }) => readFrom).map((scan) => `${scan.part} ${scan.lines.toLocaleString()}/${scan.total.toLocaleString()}줄, ${shortTime(scan.readFrom!)} 이후`).join(" · ")}. 그 전의 신호와 건수는 빠져 있으니 기간을 줄여 보세요.
  </div>}
  {data && data.scans.some(isShort) && <div className="query-message" role="status">
    Dynatrace가 일부 줄을 돌려주지 않았습니다: {data.scans.filter(isShort).map((scan) => `${scan.part} ${scan.lines.toLocaleString()}/${scan.total.toLocaleString()}줄`).join(" · ")}. 로그가 들어오는 중일 수 있으니 잠시 뒤 새로 고쳐 보세요.
  </div>}
  {triageError && <div className="query-message" role="alert">처리 상태를 읽지 못했습니다: {triageError}</div>}
  {triageCut && <div className="query-message" role="status">처리 상태가 많아 최근에 바뀐 5,000개만 읽었습니다.</div>}
</>;

/** What the lifecycle was judged from, and by which dates. */
const LifecycleLine = ({ data, onRefreshed }: { data: LifecycleResponse; onRefreshed: () => void }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { reference, stats } = data;
  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      setError((await api.refreshLifecycleDates()).error);
      onRefreshed();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const failure = error ?? reference.error;
  return <div className="security-scans">
    S/W 수명주기: 조회 기간이 아니라 지금 실행 중인 S/W를 봅니다(최근 30분에 확인된 프로세스 {stats.processes.toLocaleString()}개, 호스트 {stats.hosts.toLocaleString()}대).
    {stats.excluded > 0 && ` OS나 Dynatrace에 딸린 런타임 ${stats.excluded.toLocaleString()}개는 뺐습니다.`}
    {" "}지원 종료일은 {reference.source === "bundled" ? `앱에 들어 있는 표(${reference.asOf})` : `endoflife.date에서 ${reference.asOf}에 받은 표`}를 씁니다.
    {reference.failed.length > 0 && ` 받지 못해 이전 날짜를 쓰는 제품: ${reference.failed.join(", ")}.`}
    {failure && <span role="alert"> 종료일을 새로 받지 못했습니다: {failure}.</span>}
    {reference.canRefresh && <> <Button size="condensed" disabled={busy} onClick={() => void refresh()}>{busy ? "받는 중…" : "종료일 새로 받기"}</Button></>}
  </div>;
};

/** Security signals from the logs, and software past or near its end of support: attacks on web servers, repeated denials, failed logons, and who handled what. */
export const Security = () => {
  const [timeframe, setTimeframe] = useState<Timeframe>(initialTimeframe);
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const window = useMemo(() => resolveTimeframe(timeframe, refreshedAt), [timeframe, refreshedAt]);
  const refresh = useCallback(() => setRefreshedAt(Date.now()), []);
  const { intervalMs, nextAt, setIntervalMs } = useAutoRefresh(refreshedAt, refresh);
  const key = JSON.stringify([window, refreshedAt]);
  const signals = useApi(() => api.securitySignals(window), { key, keepPrevious: true });
  // What runs now, whatever the timeframe: only a refresh reads it again.
  const lifecycle = useApi(api.securityLifecycle, { key: String(refreshedAt), keepPrevious: true });
  const stored = useApi(api.securityTriage, { key, keepPrevious: true });
  /** Saved here since the last read of the stored states. */
  const [saved, setSaved] = useState<Record<string, Triage>>({});
  const triage = useMemo(() => {
    const all = { ...stored.data?.triage };
    for (const [finding, change] of Object.entries(saved)) if (!all[finding] || all[finding].at < change.at) all[finding] = change;
    return all;
  }, [stored.data, saved]);

  const [category, setCategory] = useState<SecCategory | null>(null);
  const [group, setGroup] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>("open");
  const [level, setLevel] = useState<LevelFilter>("important");
  // The selected signal is in the address, so a link or a reload opens the same one.
  const [params, setParams] = useSearchParams();
  const selected = params.get("finding");
  const select = (finding: string | null) => setParams(finding ? { finding } : {}, { replace: true });

  const findings = useMemo(() => [...(signals.data?.findings ?? []), ...(lifecycle.data?.findings ?? [])]
    .sort((a, b) => LEVELS.indexOf(a.severity) - LEVELS.indexOf(b.severity)), [signals.data, lifecycle.data]);
  const isReading = signals.isLoading || lifecycle.isLoading;
  const partOf = (item: SecCategory) => (item === "lifecycle" ? lifecycle : signals);
  const groups = useMemo(() => [...new Set(findings.map(groupOf))].sort().map((name) => ({ name, counts: countFindings(findings.filter((finding) => groupOf(finding) === name), triage) })), [findings, triage]);
  // A group that is gone after a refresh must not hide everything.
  const activeGroup = groups.some(({ name }) => name === group) ? group : null;
  const inGroup = useMemo(() => findings.filter((finding) => activeGroup === null || groupOf(finding) === activeGroup), [findings, activeGroup]);
  const shown = useMemo(() => inGroup.filter((finding) => {
    if ((category && finding.category !== category) || (level === "important" && finding.severity === "low")) return false;
    const closed = triageState(triage[finding.key], finding) === "closed";
    return status === "all" || closed === (status === "closed");
  }), [inGroup, category, level, status, triage]);
  // Marking a signal takes it out of the list; its details stay open.
  const active = findings.find((finding) => finding.key === selected) ?? null;
  const hiddenLow = level === "important" ? inGroup.filter((finding) => finding.severity === "low" && (!category || finding.category === category)).length : 0;

  const save = async (finding: SecFinding, next: TriageStatus, note: string) => {
    const change = await api.saveSecurityTriage({ key: finding.key, status: next, note });
    setSaved((current) => ({ ...current, [finding.key]: change }));
  };

  const columns = useMemo<DataTableColumnDef<SecFinding>[]>(() => [
    { id: "severity", header: "심각도", width: 90, accessor: (row) => LEVELS.indexOf(row.severity), cell: ({ rowData }) => <DataTable.DefaultCell><SeverityChip severity={rowData.severity} /></DataTable.DefaultCell> },
    { id: "title", header: "신호", accessor: "title", width: "1fr", minWidth: 140 },
    { id: "subject", header: "대상", accessor: "subject", width: "1fr", minWidth: 150 },
    { id: "hosts", header: "호스트", accessor: (row) => row.hosts.map(({ name }) => name).join(", "), width: "1fr", minWidth: 140, cell: ({ rowData }) => <DataTable.DefaultCell>{rowData.hosts.length > 1 ? `${rowData.hosts.length}대` : rowData.hosts[0]?.name || "-"}</DataTable.DefaultCell> },
    { id: "count", header: "건수", accessor: "count", alignment: "right", width: 130, cell: ({ rowData }) => <DataTable.DefaultCell>{countLabel(rowData)}</DataTable.DefaultCell> },
    category === "lifecycle"
      ? { id: "eos", header: "지원 종료일", accessor: (row) => row.lifecycle?.eos ?? "", width: 120, cell: ({ rowData }) => <DataTable.DefaultCell>{rowData.lifecycle?.eos ?? "-"}</DataTable.DefaultCell> }
      : { id: "last", header: "마지막", accessor: (row) => row.lifecycle?.eos ?? row.last, width: 150, cell: ({ rowData }) => <DataTable.DefaultCell>{!rowData.lifecycle ? shortTime(rowData.last) : rowData.lifecycle.eos ? `종료 ${rowData.lifecycle.eos}` : "-"}</DataTable.DefaultCell> },
    { id: "triage", header: "처리", accessor: (row) => triage[row.key]?.status ?? "new", width: 110, cell: ({ rowData }) => <DataTable.DefaultCell><TriageChip triage={triage[rowData.key]} finding={rowData} /></DataTable.DefaultCell> },
  ], [triage, category]);

  const empty = isReading ? "읽는 중…" : findings.length === 0 ? (signals.error || lifecycle.error ? "읽지 못한 항목이 있습니다. 위의 안내를 확인하세요." : "이 기간에는 신호가 없습니다.")
    : hiddenLow > 0 ? `조건에 맞는 신호가 없습니다. '낮음' ${hiddenLow}건은 '낮음 포함'에서 보입니다.` : "조건에 맞는 신호가 없습니다.";

  return <main className="dashboard-page" style={paletteVars as React.CSSProperties}>
    <section className="dashboard-heading">
      <div>
        <p className="eyebrow">SECURITY / SIGNALS &amp; LIFECYCLE</p>
        <h1>Security signals</h1>
        <p className="dashboard-description">웹 접근 로그와 Linux 로그온 로그에서 공격 시도, 접근 거부, 로그온 실패를 찾고, 실행 중인 S/W와 OS의 지원 종료일을 확인합니다. 누가 어떻게 처리했는지 함께 남깁니다.</p>
      </div>
      <div className="dashboard-actions">
        <TimeframeSelector value={timeframe} onChange={(value) => { if (value) { setTimeframe(value); refresh(); } }}>
          <TimeframeSelector.Presets>{TIMEFRAME_SELECTOR_PRESETS.map((preset) => <TimeframeSelector.PresetItem key={`${preset.from}-${preset.to}`} value={preset} />)}</TimeframeSelector.Presets>
        </TimeframeSelector>
        <RefreshControl intervalMs={intervalMs} nextAt={nextAt} refreshedAt={refreshedAt} onIntervalChange={setIntervalMs} onRefresh={refresh} isRefreshing={isReading} />
      </div>
    </section>

    <div className="security-page">
      {signals.error && <div className="query-message" role="alert">로그를 읽지 못했습니다: {signals.error}</div>}
      {lifecycle.error && <div className="query-message" role="alert">실행 중인 S/W를 읽지 못했습니다: {lifecycle.error}</div>}
      {lifecycle.data && lifecycle.data.truncated.length > 0 && <div className="query-message" role="status">프로세스나 호스트가 많아 일부만 확인했습니다: {lifecycle.data.truncated.map(({ kind, count }) => `${kind} ${count.toLocaleString()}`).join(" · ")}. 빠진 S/W가 있을 수 있습니다.</div>}
      <Gaps data={signals.data} triageError={stored.error} triageCut={(stored.data?.truncated.length ?? 0) > 0} />
      <div className="security-tiles">
        {SEC_CATEGORIES.map((item) => {
          const counts = countFindings(inGroup.filter((finding) => finding.category === item), triage);
          return <button key={item} type="button" className={`security-tile${category === item ? " security-tile-active" : ""}${counts.openHigh > 0 ? " security-tile-high" : ""}`} onClick={() => setCategory(category === item ? null : item)} aria-pressed={category === item}>
            <span className="security-tile-title">{CATEGORY_TITLES[item]}{item === "lifecycle" && <span className="security-tile-scope"> · 현재 기준</span>}</span>
            {partOf(item).data ? <CountLines counts={counts} /> : <span className="security-note">{partOf(item).isLoading ? "읽는 중…" : "-"}</span>}
          </button>;
        })}
      </div>

      <div className="security-controls">
        <ToggleButtonGroup value={level} onChange={(value: string) => setLevel(value as LevelFilter)} aria-label="심각도">
          <ToggleButtonGroup.Item value="important">높음·중간</ToggleButtonGroup.Item>
          <ToggleButtonGroup.Item value="all">낮음 포함</ToggleButtonGroup.Item>
        </ToggleButtonGroup>
        <ToggleButtonGroup value={status} onChange={(value: string) => setStatus(value as StatusFilter)} aria-label="처리 상태">
          <ToggleButtonGroup.Item value="open">미처리</ToggleButtonGroup.Item>
          <ToggleButtonGroup.Item value="closed">처리됨</ToggleButtonGroup.Item>
          <ToggleButtonGroup.Item value="all">전체</ToggleButtonGroup.Item>
        </ToggleButtonGroup>
        {category && <Button size="condensed" onClick={() => setCategory(null)}>{CATEGORY_TITLES[category]} 필터 해제</Button>}
      </div>

      <div className="security-body">
        <div className="security-main">
          {groups.length > 0 && <section className="security-groups" aria-label="호스트 그룹별 현황">
            <h2>호스트 그룹별 현황</h2>
            <div className="security-group-list">
              {groups.map(({ name, counts }) => <button key={name} type="button" className={`security-group${activeGroup === name ? " security-group-mine" : ""}`} aria-pressed={activeGroup === name} onClick={() => setGroup(activeGroup === name ? null : name)}>
                <strong>{name}</strong>
                <CountLines counts={counts} />
              </button>)}
            </div>
          </section>}
          <DataTable data={shown} columns={columns} rowId={(row) => row.key} sortable fullWidth resizable interactiveRows activeRow={active?.key ?? null}
            // The table clears its active row (no event) whenever its data is rebuilt; only a click or a key closes the panel.
            onActiveRowChange={(row, event) => { if (row !== null || event !== undefined) select(row); }} loading={isReading && findings.length === 0} variant={{ verticalDividers: true }}>
            <DataTable.EmptyState>{empty}</DataTable.EmptyState>
            <DataTable.Pagination defaultPageSize={25} pageSizeOptions={[10, 25, 50, 100]} />
          </DataTable>
          {signals.data && <p className="security-scans">읽은 로그: {signals.data.scans.map(({ part, lines }) => `${part} ${lines.toLocaleString()}줄`).join(" · ")}. nginx·Apache 접근 로그와 Linux SSH·sudo 로그를 봅니다. 로그를 수집하지 않는 호스트의 신호는 나오지 않습니다.</p>}
          {lifecycle.data && <LifecycleLine data={lifecycle.data} onRefreshed={refresh} />}
        </div>
        <aside className="security-side">
          {active
            ? <FindingDetails key={active.key} finding={active} window={(active.lifecycle ? lifecycle.data : signals.data)!} triage={triage[active.key]} onSave={(next, note) => save(active, next, note)} />
            : <section className="security-details security-details-empty"><p>{selected && !isReading ? "주소에 있는 신호가 지금은 없습니다. 로그 신호라면 기간을 넓혀 보세요." : "표에서 신호를 고르면 근거, 조치, 원본 로그와 처리 상태가 여기에 나옵니다."}</p></section>}
        </aside>
      </div>
      {isReading && findings.length > 0 && <Chip size="condensed" color="neutral">읽는 중…</Chip>}
    </div>
  </main>;
};
