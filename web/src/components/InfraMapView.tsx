import React, { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ToggleButtonGroup } from "@dynatrace/strato-components/forms";
import type { InfraMapResponse } from "@opsnav/shared/api-types";
import type { InfraProcessGroup, InfraServer, InfraWorkload } from "@opsnav/shared/infraMap";
import { api } from "../api/client";
import { useApi, type ApiState } from "../api/useApi";
import { useFullScreen, type FullScreen } from "../hooks/useFullScreen";
import type { InfraFiltering } from "./InfraPanel";
import { InfraProcesses } from "./InfraProcesses";
import { InfraServers } from "./InfraServers";
import { InfraWorkloads } from "./InfraWorkloads";
import type { RefreshControlProps } from "./RefreshControl";
import type { FlowStartParam } from "./ServiceFlowView";
import { TagControl } from "./TagControl";
import { ZoneControl } from "./ZoneControl";

/** The URL value that opens the Topology page on this view, as in /topology?view=infra. */
export const INFRA_VIEW = "infra";
/** `&show=` picks the layer; without it the servers. */
const LAYERS = [{ value: "servers", label: "Servers" }, { value: "kubernetes", label: "Kubernetes" }, { value: "processes", label: "Processes" }] as const;
export type InfraLayer = (typeof LAYERS)[number]["value"];
/** Opens the infra map on a layer, with an entity of it selected. */
export const infraSearch = (layer: InfraLayer = "servers", select?: string) => ({ view: INFRA_VIEW, ...(layer === "servers" ? {} : { show: layer }), ...(select ? { select } : {}) });

/** The answer with lookups the three layers share. */
export type InfraData = InfraMapResponse & {
  serverById: ReadonlyMap<string, InfraServer>;
  workloadsOn: ReadonlyMap<string, { workload: InfraWorkload; pods: number }[]>;
  groupsOn: ReadonlyMap<string, { group: InfraProcessGroup; processes: number }[]>;
};
const indexed = (data: InfraMapResponse): InfraData => {
  const workloadsOn = new Map<string, { workload: InfraWorkload; pods: number }[]>();
  const groupsOn = new Map<string, { group: InfraProcessGroup; processes: number }[]>();
  const push = <T,>(map: Map<string, T[]>, key: string, item: T) => { const list = map.get(key); if (list) list.push(item); else map.set(key, [item]); };
  for (const workload of data.workloads) for (const { id, pods } of workload.servers) push(workloadsOn, id, { workload, pods });
  for (const group of data.processGroups) for (const place of group.places) push(groupsOn, place.server, { group, processes: place.processes.length });
  return { ...data, serverById: new Map(data.servers.map((server) => [server.id, server])), workloadsOn, groupsOn };
};

/** What every layer takes. */
export type LayerProps = {
  infra: ApiState<InfraMapResponse>;
  data: InfraData | null;
  refresh: RefreshControlProps;
  full: FullScreen;
  layerSwitch: React.ReactNode;
  filters: React.ReactNode;
  filtering: InfraFiltering;
  onOpenService: (id: string) => void;
};

/**
 * The Topology page's third view: the infrastructure one layer at a time - servers, Kubernetes
 * workloads, processes - as blocks grouped by where they belong. Together they would be thousands of
 * blocks, too small to carry a name. The layers hand a selection to each other instead: a selected
 * server narrows the other two to what runs on it, and a workload or a process group leads back to its
 * servers. One answer holds all three, so moving between them reads nothing.
 *
 * The traffic map draws what services run on; this is all of the infrastructure.
 */
export const InfraMapView = ({ infra, refresh, onOpenFlow }: { infra: ApiState<InfraMapResponse>; refresh: RefreshControlProps; onOpenFlow: (start: FlowStartParam) => void }) => {
  const [params, setParams] = useSearchParams();
  const full = useFullScreen();
  const layer = LAYERS.find((option) => option.value === params.get("show"))?.value ?? "servers";
  // A selection that came with the link.
  const linked = params.get("select");
  const [serverId, setServerId] = useState<string | null>(() => (layer === "servers" ? linked : null));
  /** The selected workload or process group. */
  const [selected, setSelected] = useState<string | null>(() => (layer !== "servers" ? linked : null));
  const show = (next: InfraLayer, selection: string | null) => { setSelected(selection); setParams(infraSearch(next)); };
  const [zone, setZone] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const zones = useApi(api.zones);

  const data = useMemo(() => (infra.data ? indexed(infra.data) : null), [infra.data]);
  // Counted per server, workload and process group, whichever layer is open: the pick stays when the layer changes.
  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of data ? [...data.servers, ...data.workloads, ...data.processGroups] : []) for (const tag of new Set(item.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }, [data]);

  const layerSwitch = <ToggleButtonGroup value={layer} onChange={(value) => { const next = LAYERS.find((option) => option.value === value); if (next) show(next.value, null); }} aria-label="Infrastructure layer">
    {LAYERS.map((option) => <ToggleButtonGroup.Item key={option.value} value={option.value}>{option.label}</ToggleButtonGroup.Item>)}
  </ToggleButtonGroup>;
  const filters = <><ZoneControl zones={zones.data?.zones ?? []} value={zone} onChange={setZone} /><TagControl options={tagOptions} value={tags} onChange={setTags} /></>;
  const filtering = useMemo(() => ({ zone, tags }), [tags, zone]);
  const common: LayerProps = { infra, data, refresh, full, layerSwitch, filters, filtering, onOpenService: (id) => onOpenFlow({ service: id }) };
  const onOpenServer = (id: string) => { setServerId(id); show("servers", null); };
  // Opened from a server's details it is shown among all of them, not only that server's.
  const open = (next: InfraLayer) => (id: string) => { setServerId(null); show(next, id); };

  if (layer === "servers") return <InfraServers {...common} selectedId={serverId} onSelect={setServerId} onOpenWorkload={open("kubernetes")} onOpenProcess={open("processes")} />;
  const server = serverId ? data?.serverById.get(serverId) ?? null : null;
  const narrowed = { onClearServer: () => setServerId(null), selectedId: selected, onSelect: setSelected, onOpenServer };
  // A server outside Kubernetes has no workloads to narrow down to.
  return layer === "kubernetes" ? <InfraWorkloads {...common} {...narrowed} server={server?.isNode ? server : null} /> : <InfraProcesses {...common} {...narrowed} server={server} />;
};
