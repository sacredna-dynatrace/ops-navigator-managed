import React, { useCallback, useMemo, useState } from "react";
import type { Timeframe } from "@dynatrace/strato-components/core";
import { TimeframeSelector, TIMEFRAME_SELECTOR_PRESETS } from "@dynatrace/strato-components/filters";
import { api } from "../api/client";
import { useApi } from "../api/useApi";
import { RefreshControl } from "../components/RefreshControl";
import { ServiceFlowView } from "../components/ServiceFlowView";
import { useAutoRefresh } from "../hooks/useAutoRefresh";
import { resolveTimeframe } from "../lib/timeframe";
import { paletteVars } from "../theme/colors";

const initialTimeframe: Timeframe = {
  from: { value: "now()-2h", absoluteDate: "", type: "expression" },
  to: { value: "now()", absoluteDate: "", type: "expression" },
};

export const Topology = () => {
  const [timeframe, setTimeframe] = useState<Timeframe>(initialTimeframe);
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const resolved = useMemo(() => resolveTimeframe(timeframe, refreshedAt), [timeframe, refreshedAt]);
  const refresh = useCallback(() => setRefreshedAt(Date.now()), []);
  const { intervalMs, nextAt, setIntervalMs } = useAutoRefresh(refreshedAt, refresh);
  // refreshedAt is in the key so that a fixed timeframe is read again on a refresh too.
  const flow = useApi(() => api.serviceFlow(resolved), { key: JSON.stringify([resolved, refreshedAt]), keepPrevious: true });
  const control = { intervalMs, nextAt, refreshedAt, onIntervalChange: setIntervalMs, onRefresh: refresh, isRefreshing: flow.isLoading };

  return <main className="dashboard-page" style={paletteVars as React.CSSProperties}>
    <section className="dashboard-heading">
      <div>
        <p className="eyebrow">TOPOLOGY / SERVICE FLOW</p>
        <h1>Application topology</h1>
        <p className="dashboard-description">Follow requests from the applications through every service they reach. Red marks what breaks the rule you choose.</p>
      </div>
      <div className="dashboard-actions">
        <TimeframeSelector value={timeframe} onChange={(value) => { if (value) { setTimeframe(value); refresh(); } }}>
          <TimeframeSelector.Presets>{TIMEFRAME_SELECTOR_PRESETS.map((preset) => <TimeframeSelector.PresetItem key={`${preset.from}-${preset.to}`} value={preset} />)}</TimeframeSelector.Presets>
        </TimeframeSelector>
        <RefreshControl {...control} />
      </div>
    </section>
    <ServiceFlowView flow={flow} refresh={control} />
  </main>;
};
