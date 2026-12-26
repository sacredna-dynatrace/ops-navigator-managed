import { describe, expect, it } from "vitest";
import { DtClient } from "./client.js";
import { readDependents } from "./dependents.js";

const P = "PROCESS_GROUP_INSTANCE-1", S = "SERVICE-1", PROXY = "SERVICE-2", APP = "APPLICATION-1";
const WINDOW = { from: "2026-12-25T10:00:00.000Z", to: "2026-12-26T10:00:00.000Z" };
const client = (metrics: () => Response) => new DtClient({
  apiBase: "https://managed.example.com/e/env", token: "t", retries: 0,
  fetch: (async (url: URL) => {
    if (url.pathname.endsWith("/metrics/query")) return metrics();
    const selector = url.searchParams.get("entitySelector")!;
    const entities = selector.startsWith('type("SERVICE")') ? [{ entityId: S, displayName: "Broker", fromRelationships: { runsOnProcessGroupInstance: [{ id: P }] }, toRelationships: { calls: [{ id: PROXY, type: "SERVICE" }, { id: "CLOUD_APPLICATION-9", type: "CLOUD_APPLICATION" }] } }]
      : selector.includes(PROXY) ? [{ entityId: PROXY, displayName: ":80", toRelationships: { calls: [{ id: APP, type: "APPLICATION" }, { id: "SERVICE-7", type: "SERVICE" }] } }]
        : selector.includes(APP) ? [{ entityId: APP, displayName: "shop" }] : [{ entityId: P, properties: { hasPublicTraffic: false, listenPorts: [8080] } }];
    return Response.json({ entities, totalCount: entities.length });
  }) as unknown as typeof fetch,
});

describe("readDependents", () => {
  it("follows the callers of a process's services up to the web application", async () => {
    const result = await readDependents(client(() => Response.json({ result: [{ metricId: "x", data: [{ dimensions: [S], values: [42] }] }] })), [P], WINDOW);
    expect(result).toEqual({
      processes: [{ id: P, publicTraffic: false, ports: [8080] }], truncated: false,
      services: [{ id: S, name: "Broker", runsOn: [P], requests: 42, callerCount: 1, callers: [{ id: PROXY, name: ":80", application: false, callers: [{ id: APP, name: "shop", application: true, callers: [] }] }] }],
    });
  });

  it("keeps the services when their requests cannot be read", async () => {
    const result = await readDependents(client(() => Response.json({ error: { message: "down" } }, { status: 500 })), [P], WINDOW);
    expect(result.services[0]).toMatchObject({ id: S, requests: null });
  });
});
