/** Which runtimes the processes run and which OS the hosts have (scope `entities.read`), over one window. */
import type { DtClient } from "./client.js";
import { listEntities } from "./infrastructure.js";

type Window = { from: string; to: string };
export type Technology = { type: string; edition: string; version: string };
export type RuntimeProcess = { id: string; name: string; /** Entity id. */ host: string; exe: string; container: boolean; technologies: Technology[] };
/** `group` is "" without a host group. */
export type OsHost = { id: string; name: string; group: string; osVersion: string };

type ProcessItem = {
  entityId: string; displayName?: string; fromRelationships?: { isProcessOf?: { id: string }[] };
  properties?: { softwareTechnologies?: Partial<Technology>[]; metadata?: { key: string; value: string }[] };
};
type HostItem = { entityId: string; displayName?: string; properties?: { hostGroupName?: string; osVersion?: string } };

/** Every process, with whatever technologies it has. One without a host is left out. */
export const readRuntimeProcesses = (dt: DtClient, window: Window) =>
  listEntities(dt, "PROCESS_GROUP_INSTANCE", window, "+fromRelationships.isProcessOf,+properties.softwareTechnologies,+properties.metadata", (item: ProcessItem): RuntimeProcess[] => {
    const host = item.fromRelationships?.isProcessOf?.[0]?.id;
    const metadata = item.properties?.metadata ?? [];
    return host ? [{
      id: item.entityId, name: item.displayName || item.entityId, host,
      exe: metadata.find(({ key }) => key === "EXE_PATH")?.value ?? "", container: metadata.some(({ key }) => key === "CONTAINER_IMAGE_NAME"),
      technologies: (item.properties?.softwareTechnologies ?? []).map(({ type, edition, version }) => ({ type: type ?? "", edition: edition ?? "", version: version ?? "" })),
    }] : [];
  });

export const readOsHosts = (dt: DtClient, window: Window) =>
  listEntities(dt, "HOST", window, "+properties.hostGroupName,+properties.osVersion", (item: HostItem): OsHost[] =>
    [{ id: item.entityId, name: item.displayName || item.entityId, group: item.properties?.hostGroupName ?? "", osVersion: item.properties?.osVersion ?? "" }]);
