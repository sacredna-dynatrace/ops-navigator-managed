/** The Topology screen's service flow: who calls whom in a window, with each service's health. */
import type { FlowApp, ServiceFlowResponse } from "@opsnav/shared/api-types";
import type { DtClient } from "../dt/client.js";
import type { Links } from "../dt/links.js";
import { readProblems } from "../dt/problems.js";
import { readServiceHealth } from "../dt/serviceHealth.js";
import { readTopology } from "../dt/topology.js";

export type FlowSource = { dt: DtClient; links: Links; problemCap: number };

/**
 * The window's own entities, not the blast radius's snapshot of the past week: a service gone since
 * yesterday must not be drawn as part of today's flow. Without the call graph there is nothing to
 * draw, so that read may fail the request; health and problems only cost the graph its colours.
 */
export const readServiceFlow = async ({ dt, links, problemCap }: FlowSource, window: { from: string; to: string }): Promise<ServiceFlowResponse> => {
  const [topology, health, problems] = await Promise.all([
    readTopology(dt, window),
    settle("Service health", readServiceHealth(dt, window)),
    settle("Open problems", readProblems(dt, links, { ...window, tags: [], open: true }, problemCap)),
  ]);
  const calls = new Map<string, string[]>([...topology.services.keys()].map((id) => [id, []]));
  const entries = new Map<string, string[]>();
  for (const service of topology.services.values()) {
    for (const caller of service.calledBy) calls.get(caller)?.push(service.id);
    for (const app of service.frontends) entries.set(app, [...(entries.get(app) ?? []), service.id]);
  }
  const apps: FlowApp[] = [...entries].map(([id, called]) => ({ id, name: topology.frontendNames.get(id) ?? id, entries: called, link: links.entity(id) }));
  return {
    ...window,
    services: [...topology.services.values()].map(({ id, name, type, tags, zones }) => ({
      id, name, type, tags, zones, calls: calls.get(id) ?? [], health: health.value?.health.get(id) ?? null, link: links.entity(id),
    })),
    apps: apps.sort((a, b) => a.name.localeCompare(b.name)),
    problemIds: [...new Set((problems.value?.problems ?? []).flatMap(({ rootCause, affected }) => [...(rootCause ? [rootCause] : []), ...affected].map((entity) => entity.id)))],
    failed: [health, problems].flatMap(({ failed }) => (failed ? [failed] : [])),
    truncated: [...topology.truncated, ...(health.value?.truncated ?? []), ...(problems.value?.truncated ?? [])],
  };
};

const settle = async <T>(part: string, read: Promise<T>): Promise<{ value: T | null; failed: { part: string; message: string } | null }> => {
  try {
    return { value: await read, failed: null };
  } catch (error) {
    return { value: null, failed: { part, message: error instanceof Error ? error.message : String(error) } };
  }
};
