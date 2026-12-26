import React from "react";
import { NumberInputV2, Select, Switch } from "@dynatrace/strato-components/forms";
import { Button } from "@dynatrace/strato-components/buttons";
import { Text } from "@dynatrace/strato-components/typography";
import { XmarkIcon } from "@dynatrace/strato-icons";
import type { InfraMapResponse } from "@opsnav/shared/api-types";
import type { ApiState } from "../api/useApi";
import type { FullScreen } from "../hooks/useFullScreen";
import { InfraBlocks, type InfraGroup } from "./InfraBlocks";
import { RefreshControl, type RefreshControlProps } from "./RefreshControl";
import { FullScreenButton, ZoomControl, useZoom } from "./ZoomControl";

/** What the infra map's layers - servers, workloads - have in common: the frame, its controls, the details column. */

export const remember = (key: string, value: string) => { try { window.localStorage.setItem(key, value); } catch { /* the choice just is not remembered */ } };
export const recall = (key: string): string | null => {
  try { return window.localStorage.getItem(key); } catch { return null; }
};

export const formatPercent = (value: number | null, none = "no data") => (value === null ? none : `${value.toFixed(value >= 10 ? 0 : 1)}%`);

/** What draws a block red: one kind, and for some a threshold in percent. Every threshold is kept, so switching back restores it. */
export type PercentRule<K extends string> = { kind: K; thresholds: Partial<Record<K, number>> };
export const readPercentRule = <K extends string>(key: string, fallback: PercentRule<K>, kinds: readonly K[]): PercentRule<K> => {
  try {
    const stored = JSON.parse(recall(key) ?? "null") as Partial<PercentRule<K>> | null;
    if (!stored?.kind || !kinds.includes(stored.kind)) return fallback;
    const thresholds = { ...fallback.thresholds };
    for (const kind of Object.keys(thresholds) as K[]) {
      const value = stored.thresholds?.[kind];
      if (typeof value === "number" && value > 0 && value <= 100) thresholds[kind] = value;
    }
    return { kind: stored.kind, thresholds };
  } catch {
    return fallback;
  }
};

export const RuleControl = <K extends string>({ names, value, onChange }: { names: Record<K, string>; value: PercentRule<K>; onChange: (value: PercentRule<K>) => void }) => {
  const { kind } = value;
  const threshold = value.thresholds[kind];
  const kinds = Object.keys(names) as K[];
  return <div className="flow-alert-control">
    <Select name="infra-highlight" aria-label="Highlight by" value={kind} onChange={(next) => {
      const picked = kinds.find((candidate) => candidate === next);
      if (picked) onChange({ ...value, kind: picked });
    }}>
      <Select.Trigger><Select.DisplayValue><Text as="p">Red: {names[kind]}</Text></Select.DisplayValue></Select.Trigger>
      <Select.Content width="220px">
        {kinds.map((option) => <Select.Option key={option} value={option}>{names[option]}</Select.Option>)}
      </Select.Content>
    </Select>
    {threshold !== undefined && <NumberInputV2 key={kind} className="flow-alert-threshold" aria-label={`${names[kind]} threshold in percent`} value={threshold} min={1} max={100} step={5}
      onChange={(next: number | null) => { if (next !== null && next > 0 && next <= 100) onChange({ ...value, thresholds: { ...value.thresholds, [kind]: next } }); }}>
      <NumberInputV2.Suffix>%</NumberInputV2.Suffix>
    </NumberInputV2>}
  </div>;
};

const ITEMS_SHOWN = 40;
type SectionProps = { title: string; empty: string; items: React.ReactNode[] };
export const Section = ({ title, empty, items }: SectionProps) => <div>
  <div className="detail-type">{title} ({items.length})</div>
  <ul className="flow-relations">
    {items.slice(0, ITEMS_SHOWN)}
    {items.length > ITEMS_SHOWN && <li className="flow-start-meta">+ {items.length - ITEMS_SHOWN} more</li>}
    {items.length === 0 && <li>{empty}</li>}
  </ul>
</div>;
export const times = (count: number) => (count > 1 ? <span className="flow-start-meta">× {count}</span> : null);

export const Details = ({ name, facts, onClose, children }: { name: string; facts: string; onClose: () => void; children: React.ReactNode }) => (
  <aside className="details-panel flow-details" aria-label={`${name} details`}>
    <div className="panel-heading"><div><h2>{name}</h2><p>{facts}</p></div>
      <Button size="condensed" variant="default" aria-label="Close details" onClick={onClose}><Button.Prefix><XmarkIcon /></Button.Prefix></Button></div>
    <div className="selected-detail flow-detail-body">{children}</div>
  </aside>
);

/** The management zone and the tags the map is narrowed to. */
export type InfraFiltering = { zone: string | null; tags: string[] };
type Labels = { zones: string[]; tags: string[] };
/**
 * In the zone, and with one of the tags. What runs on a server (`on`) also counts through it: zone and
 * tag rules often name hosts and services only, and would leave the workloads out.
 */
export const matchesFilter = ({ zone, tags }: InfraFiltering, own: Labels, on: (Labels | undefined)[] = []) => {
  const all = [own, ...on.filter((server) => server !== undefined)];
  return (!zone || all.some(({ zones }) => zones.includes(zone))) && (tags.length === 0 || all.some((labels) => labels.tags.some((tag) => tags.includes(tag))));
};
const filterNames = (by: InfraFiltering) => [by.zone ? "management zone" : "", by.tags.length > 0 ? "tags" : ""].filter(Boolean).join(" and ");
/** " · 12 of 219 servers match the tags", or nothing with no filter. */
export const filterPhrase = (by: InfraFiltering, matched: number, total: number, noun: string, onServers = false) => (by.zone || by.tags.length > 0 ? ` · ${matched} of ${total} ${noun} match the ${filterNames(by)}${onServers ? ", or run on a server that does" : ""}` : "");
/** Said in the graph's place when the filter leaves nothing. */
export const filterNothing = (by: InfraFiltering, noun: string) => `No ${noun} matches the selected ${filterNames(by)}.`;

type InfraPanelProps = {
  infra: ApiState<InfraMapResponse>;
  full: FullScreen;
  refresh: RefreshControlProps;
  /** The layer switch and the grouping, beside the title. */
  picker: React.ReactNode;
  /** The zone and tag controls, first among the controls. */
  filters: React.ReactNode;
  /** Whether there is anything to show at all, filters aside. */
  hasData: boolean;
  emptyText: string;
  summary: React.ReactNode;
  legend: React.ReactNode;
  controls: React.ReactNode;
  redOnly: boolean;
  onRedOnly: (value: boolean) => void;
  groups: InfraGroup[];
  /** Said in the graph's place when the filters leave nothing. */
  nothingText: string;
  /** Names the picture, for the zoom: another grouping or filter is drawn whole again. */
  pictureKey: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  details: React.ReactNode;
};

export const InfraPanel = ({ infra, full: { isFull, toggle }, refresh, picker, filters, hasData, emptyText, summary, legend, controls, redOnly, onRedOnly, groups, nothingText, pictureKey, selectedId, onSelect, details }: InfraPanelProps) => {
  const view = useZoom([pictureKey, isFull, redOnly].join("|"), isFull);
  const errors = [...(infra.error ? [{ part: "Infra map", message: infra.error }] : []), ...(infra.data?.failed ?? [])];
  const truncated = infra.data?.truncated ?? [];
  // Above the panel, or inside it in full screen, where the panel covers everything else.
  const messages = <>
    {errors.length > 0 && <div className="query-message query-error" role="alert"><div className="query-error-list"><strong>{errors.length} part{errors.length === 1 ? "" : "s"} of the infra map could not be read.</strong>{errors.map((item) => <span key={item.part}><b>{item.part}:</b> {item.message}</span>)}</div></div>}
    {truncated.length > 0 && <div className="query-message" role="status">Only part of the data was read ({truncated.map((item) => `${item.kind}: first ${item.count.toLocaleString()}`).join(", ")}), so the map may be incomplete. Narrow the timeframe.</div>}
  </>;

  return <>
    {!isFull && messages}
    <section className={`graph-panel flow-panel${isFull ? " is-full" : ""}`}>
      <div className="flow-title infra-title">
        <h2>Infra map</h2>
        {picker}
        {groups.length > 0 && <ZoomControl view={view} />}
        <FullScreenButton isFull={isFull} onToggle={toggle} />
        {isFull && <div className="flow-refresh"><RefreshControl {...refresh} /></div>}
      </div>
      {isFull && messages}
      {hasData ? <>
        <div className="panel-heading"><div><p>{summary}</p></div>
          <div className="flow-panel-tools">
            <div className="flow-legend">{legend}</div>
            <div className="flow-controls">
              {filters}
              {controls}
              <Switch value={redOnly} onChange={onRedOnly}>Red only</Switch>
            </div>
          </div>
        </div>
        <div className={`flow-stage${details ? " has-details" : ""}`}>
          <div className="flow-stage-main">
            {groups.length === 0 ? <p className="map-state" role="status">{nothingText}</p> : <InfraBlocks groups={groups} selectedId={selectedId} onSelect={onSelect} fill={isFull} view={view} />}
          </div>
          {details}
        </div>
      </> : <p className="map-state" role="status">{infra.isLoading ? "Loading the infra map…" : infra.error ? "The infra map could not be read." : emptyText}</p>}
    </section>
  </>;
};
