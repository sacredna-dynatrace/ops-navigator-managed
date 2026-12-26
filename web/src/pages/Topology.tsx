import React, { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { Timeframe } from "@dynatrace/strato-components/core";
import { TimeframeSelector, TIMEFRAME_SELECTOR_PRESETS } from "@dynatrace/strato-components/filters";
import { ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { INFRA_VIEW, InfraMapView, infraSearch } from "../components/InfraMapView";
import { RefreshControl } from "../components/RefreshControl";
import { FLOW_VIEW, ServiceFlowView, flowSearch, type FlowStartParam } from "../components/ServiceFlowView";
import { TrafficMapView } from "../components/TrafficMapView";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { resolveTimeframe } from "../lib/timeframe";
import { paletteVars } from "../theme/colors";

const initialTimeframe: Timeframe = {
  from: { value: "now()-2h", absoluteDate: "", type: "expression" },
  to: { value: "now()", absoluteDate: "", type: "expression" },
};

const VIEWS = [
  { value: "map", label: "Traffic map", description: "See which services carry the traffic, what they run on, and where the open problems are." },
  { value: FLOW_VIEW, label: "Service flow", description: "Follow requests from the applications through every service they reach. Red marks what breaks the rule you choose." },
  { value: INFRA_VIEW, label: "Infra map", description: "See every server, Kubernetes workload and process group, how busy each is, and what runs where." },
] as const;

/** Three views of one timeframe. The view is in the address, so a link or a reload opens the same one. */
export const Topology = () => {
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find(({ value }) => value === params.get("view")) ?? VIEWS[0];
  const openFlow = (start: FlowStartParam) => setParams(flowSearch(start));
  const [timeframe, setTimeframe] = useState<Timeframe>(initialTimeframe);
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const resolved = useMemo(() => resolveTimeframe(timeframe, refreshedAt), [timeframe, refreshedAt]);
  const refresh = useCallback(() => setRefreshedAt(Date.now()), []);
  const { intervalMs, nextAt, setIntervalMs } = useAutoRefresh(refreshedAt, refresh);
  // refreshedAt is in the key so that a fixed timeframe is read again on a refresh too. Only the view on screen is read.
  const key = JSON.stringify([resolved, refreshedAt]);
  const flow = useApi(() => api.serviceFlow(resolved), { key: view.value === FLOW_VIEW ? key : null, keepPrevious: true });
  const traffic = useApi(() => api.trafficMap(resolved), { key: view.value === "map" ? key : null, keepPrevious: true });
  const infra = useApi(() => api.infraMap(resolved), { key: view.value === INFRA_VIEW ? key : null, keepPrevious: true });
  const control = { intervalMs, nextAt, refreshedAt, onIntervalChange: setIntervalMs, onRefresh: refresh, isRefreshing: flow.isLoading || traffic.isLoading || infra.isLoading };

  return <main className="dashboard-page" style={paletteVars as React.CSSProperties}>
    <section className="dashboard-heading">
      <div>
        <p className="eyebrow">TOPOLOGY / {view.label.toUpperCase()}</p>
        <h1>Application topology</h1>
        <p className="dashboard-description">{view.description}</p>
      </div>
      <div className="dashboard-actions">
        <ToggleButtonGroup value={view.value} onChange={(value) => setParams(value === FLOW_VIEW ? flowSearch(null) : value === INFRA_VIEW ? infraSearch() : {})} aria-label="View">
          {VIEWS.map(({ value, label }) => <ToggleButtonGroup.Item key={value} value={value}>{label}</ToggleButtonGroup.Item>)}
        </ToggleButtonGroup>
        <TimeframeSelector value={timeframe} onChange={(value) => { if (value) { setTimeframe(value); refresh(); } }}>
          <TimeframeSelector.Presets>{TIMEFRAME_SELECTOR_PRESETS.map((preset) => <TimeframeSelector.PresetItem key={`${preset.from}-${preset.to}`} value={preset} />)}</TimeframeSelector.Presets>
        </TimeframeSelector>
        <RefreshControl {...control} />
      </div>
    </section>
    {view.value === FLOW_VIEW ? <ServiceFlowView flow={flow} refresh={control} />
      : view.value === INFRA_VIEW ? <InfraMapView infra={infra} refresh={control} onOpenFlow={openFlow} />
      : <TrafficMapView traffic={traffic} refresh={control} onOpenFlow={openFlow} onOpenInfra={(layer, id) => setParams(infraSearch(layer, id))} />}
  </main>;
};
