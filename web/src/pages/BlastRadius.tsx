import React, { useCallback, useMemo, useState } from "react";
import type { Timeframe } from "@dynatrace/strato-components/core";
import { TimeframeSelector, TIMEFRAME_SELECTOR_PRESETS } from "@dynatrace/strato-components/filters";
import { SearchInput, Select, ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { ExternalLinkIcon } from "@dynatrace/strato-icons";
import { Button } from "@dynatrace/strato-components/buttons";
import { useSearchParams } from "react-router";
import type { Truncation } from "@opsnav/shared/api-types";
import type { EntityRef, Problem } from "@opsnav/shared/problem";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { AiPanel, type AnalysisSubject } from "../components/AiPanel";
import { BlastRadiusGraph } from "../components/BlastRadiusGraph";
import { ProblemTrend, type TimeRange } from "../components/ProblemTrend";
import { RefreshControl } from "../components/RefreshControl";
import { StatusIcon } from "../components/StatusMark";
import { TagControl } from "../components/TagControl";
import { ZoneControl } from "../components/ZoneControl";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { resolveTimeframe } from "../lib/timeframe";
import { paletteVars } from "../theme/colors";
import { categoryLabel, entityKindKo, eventsLabel, exposedCount, formatDuration, formatWhen, koreanSummary, originLabel } from "./blastText";

const initialTimeframe: Timeframe = {
  from: { value: "now()-24h", absoluteDate: "", type: "expression" },
  to: { value: "now()", absoluteDate: "", type: "expression" },
};
const yesterdayPreset = { from: "now()-1d@d", to: "now()@d" };

type StatusFilter = "all" | "open" | "closed";
type ProblemSort = "newest" | "oldest" | "impact";
const SORT_OPTIONS: { value: ProblemSort; label: string; hint: string }[] = [
  { value: "newest", label: "Newest first", hint: "Most recent first" },
  { value: "oldest", label: "Oldest first", hint: "In the order they started" },
  { value: "impact", label: "Impact", hint: "Open first, then by affected entities" },
];
const startOf = (problem: Problem) => Date.parse(problem.start) || 0;
const COMPARE: Record<ProblemSort, (a: Problem, b: Problem) => number> = {
  newest: (a, b) => startOf(b) - startOf(a),
  oldest: (a, b) => startOf(a) - startOf(b),
  impact: (a, b) => Number(b.active) - Number(a.active) || b.affected.length - a.affected.length || startOf(b) - startOf(a),
};

/** The search box looks at the display id, the title, the origin and every affected entity's name. */
const matchesSearch = (problem: Problem, needle: string) =>
  !needle || [problem.displayId, problem.title, problem.originEntity?.name ?? "", ...problem.affected.map((entity) => entity.name)].some((value) => value.toLowerCase().includes(needle));

const EntityName = ({ entity }: { entity: EntityRef }) => entity.link
  ? <a className="blast-entity-link" href={entity.link} target="_blank" rel="noopener noreferrer" title={entity.id}>{entity.name}</a>
  : <span className="workload-process-name" title={entity.id}>{entity.name}</span>;

export const BlastRadius = () => {
  const [timeframe, setTimeframe] = useState<Timeframe>(initialTimeframe);
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const [zone, setZone] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<ProblemSort>("newest");
  /** A time range picked on the trend chart; it narrows the list, not the chart. */
  const [timeRange, setTimeRange] = useState<TimeRange | null>(null);
  // `?problem=P-…` opens on that problem.
  const [searchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get("problem"));

  const resolved = useMemo(() => resolveTimeframe(timeframe, refreshedAt), [timeframe, refreshedAt]);
  /** The problem the analysis panel is open for. Its own state: a refresh may change the selection under it. */
  const [analyzed, setAnalyzed] = useState<Problem | null>(null);
  const subject = useMemo<AnalysisSubject | null>(() => analyzed && {
    key: analyzed.problemId, title: analyzed.displayId, heading: analyzed.title,
    meta: `${analyzed.originEntity?.name ?? `엔티티 ${analyzed.affected.length}개`} · ${formatWhen(analyzed.start)}`,
    intro: "Claude가 Dynatrace의 문제, 지표, 이벤트, 로그를 조회해 원인을 찾습니다. 보통 1~3분 걸립니다. 패널을 닫아도 분석은 계속됩니다.",
    latest: () => api.latestAnalysis(analyzed.problemId),
    start: (options, onEvent) => api.analyze(analyzed.problemId, options, onEvent),
  }, [analyzed]);
  const config = useApi(api.config);
  const zones = useApi(api.zones);
  const tagOptions = useApi(api.tags);
  const request = { ...resolved, zone, tags };
  // refreshedAt is in the key so that a fixed timeframe is read again on a refresh too.
  const list = useApi(() => api.problems(request), { key: JSON.stringify([request, refreshedAt]), keepPrevious: true });
  const problems = useMemo(() => list.data?.problems ?? [], [list.data]);

  const refresh = useCallback(() => setRefreshedAt(Date.now()), []);
  const autoRefresh = useAutoRefresh(refreshedAt, refresh);

  const categories = useMemo(() => [...new Set(problems.map((problem) => problem.category))].sort(), [problems]);
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return problems.filter((problem) => (!category || problem.category === category)
      && (status === "all" || (status === "open") === problem.active)
      && matchesSearch(problem, needle));
  }, [category, problems, search, status]);
  const visible = useMemo(() => filtered
    .filter((problem) => !timeRange || (startOf(problem) >= timeRange.from && startOf(problem) < timeRange.to))
    .sort(COMPARE[sort]), [filtered, sort, timeRange]);
  const trendWindow = useMemo(() => ({ from: Date.parse(resolved.from), to: Date.parse(resolved.to) }), [resolved]);
  // A display id typed in full that is not in the list is outside the timeframe, not missing.
  const searchedId = /^p-\d+$/i.test(search.trim()) ? search.trim().toUpperCase() : null;

  const selected = visible.find((problem) => problem.displayId === selectedId) ?? visible[0];
  // An open problem changes while it is looked at, so a refresh reads it again.
  const selectedKey = selected ? `${selected.problemId}|${selected.active ? refreshedAt : ""}` : null;
  const detail = useApi(() => api.problem(selected!.problemId), { key: selectedKey });
  const graph = useApi(() => api.blastGraph(selected!.problemId), { key: selectedKey });

  const errors = ([["Problems", list.error], ["Dependency graph", graph.error], ["Problem detail", detail.error], ["Management zones", zones.error], ["Tags", tagOptions.error]] as const)
    .flatMap(([label, message]) => (message ? [{ label, message }] : []));
  const truncated: Truncation[] = [...(list.data?.truncated ?? []), ...(graph.data?.truncated ?? []), ...(zones.data?.truncated ?? [])];

  return <main className="dashboard-page" style={paletteVars as React.CSSProperties}>
    <section className="dashboard-heading">
      <div>
        <p className="eyebrow">DAVIS PROBLEMS / BLAST RADIUS</p>
        <h1>Blast radius</h1>
        <p className="dashboard-description">Pick a problem to see what is connected to its origin: Davis-confirmed impact in red, the rest of the dependencies muted. Click a node to open it in Dynatrace.</p>
      </div>
      <div className="dashboard-actions">
        <ZoneControl zones={zones.data?.zones ?? []} value={zone} onChange={(value) => { setZone(value); setSelectedId(null); }} />
        <TagControl options={tagOptions.data?.tags ?? []} value={tags} onChange={(value) => { setTags(value); setSelectedId(null); }} />
        <TimeframeSelector value={timeframe} onChange={(value) => { if (value) { setTimeframe(value); setRefreshedAt(Date.now()); setSelectedId(null); setTimeRange(null); } }}>
          <TimeframeSelector.Presets>{TIMEFRAME_SELECTOR_PRESETS.map((preset) => <TimeframeSelector.PresetItem key={`${preset.from}-${preset.to}`} value={preset} />)}<TimeframeSelector.PresetItem value={yesterdayPreset}>Yesterday</TimeframeSelector.PresetItem></TimeframeSelector.Presets>
        </TimeframeSelector>
        <RefreshControl intervalMs={autoRefresh.intervalMs} nextAt={autoRefresh.nextAt} refreshedAt={refreshedAt} onIntervalChange={autoRefresh.setIntervalMs} onRefresh={refresh} isRefreshing={list.isLoading} />
      </div>
    </section>
    {errors.length > 0 && <div className="query-message query-error" role="alert"><div className="query-error-list"><strong>{errors.length} of the page’s requests failed.</strong>{errors.map((item) => <span key={item.label}><b>{item.label}:</b> {item.message}</span>)}</div></div>}
    {truncated.length > 0 && <div className="query-message" role="status">Only part of the data was read ({truncated.map((item) => `${item.kind}: first ${item.count.toLocaleString()}`).join(", ")}), so the list or the rings may be incomplete. Narrow the timeframe.</div>}
    <ProblemTrend problems={filtered} timeframe={trendWindow} range={timeRange} onRange={(range) => { setTimeRange(range); setSelectedId(null); }} isLoading={list.isLoading && !list.data} />
    <section className="blast-grid">
      <aside className="graph-panel blast-list">
        <div className="panel-heading"><div><h2>Problems <span className="panel-badge">{visible.length}</span></h2><p>{SORT_OPTIONS.find((option) => option.value === sort)?.hint}</p></div></div>
        <div className="blast-controls">
          <SearchInput value={search} onChange={setSearch} placeholder="Search ID, title or entity" aria-label="Search problems" />
          <div className="blast-controls-row">
            <ToggleButtonGroup value={status} onChange={(value) => setStatus(value as StatusFilter)} aria-label="Filter by status">
              <ToggleButtonGroup.Item value="all">All</ToggleButtonGroup.Item>
              <ToggleButtonGroup.Item value="open">Open</ToggleButtonGroup.Item>
              <ToggleButtonGroup.Item value="closed">Closed</ToggleButtonGroup.Item>
            </ToggleButtonGroup>
            <Select name="problem-sort" aria-label="Sort problems" value={sort} onChange={(value) => { if (value) setSort(value); }}>
              <Select.Trigger />
              <Select.Content>
                {SORT_OPTIONS.map((option) => <Select.Option key={option.value} value={option.value}>{option.label}</Select.Option>)}
              </Select.Content>
            </Select>
          </div>
        </div>
        <div className="blast-filters" role="group" aria-label="Filter by category">
          <button type="button" className={category === null ? "is-active" : undefined} onClick={() => setCategory(null)}>All</button>
          {categories.map((value) => <button key={value} type="button" className={category === value ? "is-active" : undefined} onClick={() => setCategory(value)}>{categoryLabel(value)}</button>)}
        </div>
        <ol className="blast-problems">
          {visible.map((problem) => <li key={problem.problemId}>
            <button type="button" className={problem === selected ? "is-selected" : undefined} onClick={() => setSelectedId(problem.displayId)}>
              <span className="blast-problem-top"><StatusIcon problem={problem.active} /><b>{problem.title}</b></span>
              <span className="blast-problem-meta">{problem.displayId} · {categoryLabel(problem.category)} · {formatWhen(problem.start)}</span>
              <span className="blast-problem-meta">{originLabel(problem)} · {problem.affected.length} affected</span>
            </button>
          </li>)}
          {!list.isLoading && !list.error && visible.length === 0 && <li className="blast-empty">{searchedId
            ? `${searchedId} is not in the selected timeframe. Widen the timeframe to find it.`
            : problems.length > 0 ? "No problems match these filters."
            : zone || tags.length > 0 ? "No problems for the selected management zone and tags in this timeframe." : "No problems in this timeframe."}</li>}
        </ol>
      </aside>
      <div className="graph-panel blast-graph">
        {selected ? <>
          <div className="panel-heading"><div>
            <h2>{selected.title}</h2>
            <p>{selected.displayId} · {selected.active ? "Open" : "Closed"} · {formatWhen(selected.start)} · {formatDuration(selected, refreshedAt)}</p>
            <div className="panel-links blast-actions">
              <a href={selected.link} target="_blank" rel="noopener noreferrer">Open {selected.displayId} in Dynatrace <ExternalLinkIcon /></a>
              <span title={config.data?.aiOffReason ?? undefined}><Button variant="emphasized" size="condensed" disabled={!config.data?.aiEnabled} onClick={() => setAnalyzed(selected)}>Claude로 분석</Button></span>
            </div>
          </div></div>
          {graph.data ? <>
            {/* Keyed by problem so the rings unfold again on every selection. */}
            <BlastRadiusGraph key={selected.problemId} problem={selected} graph={graph.data} />
            {selected.originEntity && graph.data.nodes.length === 1 && <p className="blast-alone">연결된 서비스를 찾지 못했습니다. Dynatrace가 모니터링하는 서비스 중 이 엔티티를 호출하거나, 여기서 실행되거나, 이 엔티티가 호출하는 서비스가 없습니다.</p>}
            <Legend callees={graph.data.direction === "callees"} shared={graph.data.shared.length > 0} />
          </> : <div className="path-detail"><p>{graph.isLoading ? "Loading the dependency graph…" : "The dependency graph could not be read."}</p></div>}
        </> : <div className="path-detail"><p>{list.isLoading ? "Loading problems…" : problems.length === 0 ? "No problems in this timeframe - nothing to draw." : "Select a problem to draw its blast radius."}</p></div>}
      </div>
      <aside className="details-panel">
        {selected ? <div className="selected-detail">
          <div className="detail-type">{categoryLabel(selected.category)}</div>
          <strong>{typeof detail.data?.users === "number" ? `${detail.data.users.toLocaleString()} users` : `${selected.affected.length} ${selected.affected.length === 1 ? "entity" : "entities"}`}</strong>
          <span>{typeof detail.data?.users === "number" ? "affected, as estimated by Davis" : "confirmed affected by Davis"}</span>
          <hr />
          <div className="blast-root">
            <span>{selected.origin === "root" ? "Root cause" : "Origin"}</span>
            {selected.originEntity
              ? <><EntityName entity={selected.originEntity} />{selected.origin === "self" && <em>no root cause elsewhere: the problem is this entity's own</em>}</>
              : <b>None - concurrent events ({eventsLabel(selected)})</b>}
          </div>
          <div className="health-grid blast-stats">
            <div><span>Confirmed affected</span><b className={selected.affected.length > 0 ? "is-critical" : undefined}>{selected.affected.length}</b></div>
            <div><span>{graph.data?.direction === "callees" ? "Depends on" : "Exposed, not flagged"}</span><b>{graph.data ? exposedCount(graph.data) : "—"}</b></div>
            <div><span>Duration</span><b>{formatDuration(selected, refreshedAt)}</b></div>
          </div>
          <hr />
          <span>Confirmed affected</span>
          <div className="workload-pods">{selected.affected.map((entity) => <div className="workload-pod" key={entity.id}><StatusIcon problem /><EntityName entity={entity} /><b>{entityKindKo(entity.id)}</b></div>)}</div>
          <hr />
          <div className="blast-analysis-heading"><span>Davis 분석</span></div>
          <div className="blast-description">
            <ul className="blast-summary">{koreanSummary(selected, graph.data, detail.data?.users ?? null, refreshedAt).map((line) => <li key={line}>{line}</li>)}</ul>
            {detail.isLoading && <p>Davis 분석을 불러오는 중…</p>}
            {detail.data && detail.data.evidence.length > 0 && <details>
              <summary>Davis 근거 보기 ({detail.data.evidence.length}건, 영어 원문)</summary>
              {detail.data.evidence.map((item, index) => <div key={index}>
                <h4>{item.title}{item.rootCauseRelevant ? " (root cause)" : ""}</h4>
                {item.entity && <p><EntityName entity={item.entity} />{item.start ? ` · ${formatWhen(item.start)}` : ""}</p>}
                {item.description && <p>{item.description}</p>}
              </div>)}
            </details>}
            {detail.data && detail.data.comments.length > 0 && <details>
              <summary>댓글 {detail.data.comments.length}건</summary>
              <ul className="blast-comments">{detail.data.comments.map((comment, index) => <li key={index}><b>{comment.author}</b> {comment.at ? formatWhen(comment.at) : ""}<p>{comment.text}</p></li>)}</ul>
            </details>}
          </div>
        </div> : <div className="path-detail"><p>Problem details appear here.</p></div>}
      </aside>
    </section>
    {subject && <AiPanel key={subject.key} subject={subject} onClose={() => setAnalyzed(null)} />}
  </main>;
};

const Legend = ({ callees, shared }: { callees: boolean; shared: boolean }) => <div className="topology-legend">
  <span><StatusIcon problem /> Origin / confirmed affected</span>
  <span><Swatch><circle cx="17" cy="5" r="4" fill="var(--dashboard-surface)" stroke="var(--tier-service)" strokeWidth="1.6" /></Swatch> {callees ? "The application depends on it, not flagged" : "Depends on the problem, not flagged"}</span>
  {shared && <span><Swatch><circle cx="17" cy="5" r="4.4" fill="none" stroke="var(--status-problem)" strokeWidth="1.2" strokeDasharray="2 1.6" /></Swatch> Failing dependency the root shares</span>}
  {!callees && <span><Swatch><circle cx="17" cy="5" r="4" fill="var(--dashboard-surface)" stroke="var(--tier-rum)" strokeWidth="1.6" /></Swatch> RUM application</span>}
  {!callees && <span><Swatch><path d="M1,5 H33" stroke="var(--tier-infrastructure)" strokeWidth="1.4" strokeDasharray="3 3" /></Swatch> Runs on</span>}
  {!callees && <span><Swatch><circle cx="17" cy="5" r="4" fill="var(--dashboard-surface)" stroke="var(--virtual-text)" strokeWidth="1.4" /><circle cx="17" cy="5" r="1.6" fill="var(--virtual-text)" /></Swatch> Concurrent event, no causal link</span>}
</div>;
const Swatch = ({ children }: { children: React.ReactNode }) => <svg className="legend-edge" viewBox="0 0 34 10" aria-hidden="true">{children}</svg>;
