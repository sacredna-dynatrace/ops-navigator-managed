import React, { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { Timeframe } from "@dynatrace/strato-components/core";
import { TimeframeSelector, TIMEFRAME_SELECTOR_PRESETS } from "@dynatrace/strato-components/filters";
import { ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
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

/** Two views of one timeframe. The view is in the address, so a link or a reload opens the same one. */
export const Topology = () => {
  const [params, setParams] = useSearchParams();
  const isFlow = params.get("view") === FLOW_VIEW;
  const openFlow = (start: FlowStartParam) => setParams(flowSearch(start));
  const [timeframe, setTimeframe] = useState<Timeframe>(initialTimeframe);
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const resolved = useMemo(() => resolveTimeframe(timeframe, refreshedAt), [timeframe, refreshedAt]);
  const refresh = useCallback(() => setRefreshedAt(Date.now()), []);
  const { intervalMs, nextAt, setIntervalMs } = useAutoRefresh(refreshedAt, refresh);
  // refreshedAt is in the key so that a fixed timeframe is read again on a refresh too. Only the view on screen is read.
  const key = JSON.stringify([resolved, refreshedAt]);
  const flow = useApi(() => api.serviceFlow(resolved), { key: isFlow ? key : null, keepPrevious: true });
  const traffic = useApi(() => api.trafficMap(resolved), { key: isFlow ? null : key, keepPrevious: true });
  const control = { intervalMs, nextAt, refreshedAt, onIntervalChange: setIntervalMs, onRefresh: refresh, isRefreshing: flow.isLoading || traffic.isLoading };

  return <main className="dashboard-page" style={paletteVars as React.CSSProperties}>
    <section className="dashboard-heading">
      <div>
        <p className="eyebrow">TOPOLOGY / {isFlow ? "SERVICE FLOW" : "TRAFFIC MAP"}</p>
        <h1>Application topology</h1>
        <p className="dashboard-description">{isFlow ? "Follow requests from the applications through every service they reach. Red marks what breaks the rule you choose." : "See which services carry the traffic, what they run on, and where the open problems are."}</p>
      </div>
      <div className="dashboard-actions">
        <ToggleButtonGroup value={isFlow ? FLOW_VIEW : "map"} onChange={(value) => { if (value === FLOW_VIEW) openFlow(null); else setParams({}); }} aria-label="View">
          <ToggleButtonGroup.Item value="map">Traffic map</ToggleButtonGroup.Item>
          <ToggleButtonGroup.Item value={FLOW_VIEW}>Service flow</ToggleButtonGroup.Item>
        </ToggleButtonGroup>
        <TimeframeSelector value={timeframe} onChange={(value) => { if (value) { setTimeframe(value); refresh(); } }}>
          <TimeframeSelector.Presets>{TIMEFRAME_SELECTOR_PRESETS.map((preset) => <TimeframeSelector.PresetItem key={`${preset.from}-${preset.to}`} value={preset} />)}</TimeframeSelector.Presets>
        </TimeframeSelector>
        <RefreshControl {...control} />
      </div>
    </section>
    {isFlow ? <ServiceFlowView flow={flow} refresh={control} /> : <TrafficMapView traffic={traffic} refresh={control} onOpenFlow={openFlow} />}
  </main>;
};
