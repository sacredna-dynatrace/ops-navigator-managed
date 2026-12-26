import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import type { InfraMapResponse, ServiceFlowResponse, TrafficMapResponse } from "@opsnav/shared/api-types";
import { DtClient } from "../dt/client.js";
import { linksTo } from "../dt/links.js";
import { topologyRoutes } from "./topology.js";

const APP = "APPLICATION-EA7C4B59F27D43EB";
const WWW = "SERVICE-45A470EB44ECB68C";
const FRONTEND = "SERVICE-0178E91EE23EF3DC";
const AUTH = "SERVICE-A072B17DE3140052";
const URL_FLOW = "/api/topology/flow?from=2026-12-25T11:00:00.000Z&to=2026-12-25T13:00:00.000Z";
const service = (entityId: string, displayName: string, callers: { id: string; type: string }[]) => ({
  entityId, displayName, properties: { serviceType: "WEB_REQUEST_SERVICE" }, toRelationships: { calls: callers }, tags: [], managementZones: [{ id: "1", name: "easyTravel-k8s" }],
});
// Shapes as the target cluster returned them, cut to the fields read.
const SERVICES = [service(WWW, ":80", [{ id: APP, type: "APPLICATION" }]), service(FRONTEND, "Customer Frontend", [{ id: WWW, type: "SERVICE" }]), service(AUTH, "AuthenticationService", [{ id: FRONTEND, type: "SERVICE" }])];
const series = (metricId: string, values: Record<string, number | null>, dimensionCountRatio = 0.0003) => ({ metricId, dataPointCountRatio: 0.0002, dimensionCountRatio, data: Object.entries(values).map(([id, value]) => ({ dimensions: [id], dimensionMap: { "dt.entity.service": id }, timestamps: [1], values: [value] })) });
const by = ':splitBy("dt.entity.service")';
const metrics = (ratio?: number) => ({ totalCount: 4, nextPageKey: null, resolution: "Inf", result: [
  series(`builtin:service.requestCount.total${by}:sum`, { [WWW]: 200, [AUTH]: 47 }, ratio),
  series(`builtin:service.errors.total.count${by}:sum`, { [WWW]: 0, [AUTH]: 38 }),
  series(`builtin:service.response.time${by}:percentile(50)`, { [WWW]: 1500, [AUTH]: null }),
  series(`builtin:service.response.time${by}:percentile(95)`, { [WWW]: 9000, [AUTH]: 15721.5 }),
] });
const PROBLEM = {
  problemId: "-2400472858732620207_1798199520000V2", displayId: "P-261236", title: "Multiple application problems", impactLevel: "APPLICATION", severityLevel: "ERROR", status: "OPEN",
  affectedEntities: [{ entityId: { id: APP, type: "APPLICATION" }, name: "My web application" }], rootCauseEntity: { entityId: { id: AUTH, type: "SERVICE" }, name: "AuthenticationService" }, startTime: 1798199880000, endTime: -1,
};

const setup = (override: (url: URL) => Response | undefined = () => undefined) => {
  const urls: URL[] = [];
  const dt = new DtClient({
    apiBase: "https://managed.example.com/e/env", token: "t", retries: 0,
    fetch: (async (input: URL) => {
      urls.push(input);
      const custom = override(input);
      if (custom) return custom;
      if (input.pathname.endsWith("/metrics/query")) return Response.json(metrics());
      if (input.pathname.endsWith("/problems")) return Response.json({ problems: [PROBLEM] });
      const selector = input.searchParams.get("entitySelector");
      return Response.json({ entities: selector === "type(SERVICE)" ? SERVICES : selector === "type(APPLICATION)" ? [{ entityId: APP, displayName: "My web application" }] : [] });
    }) as unknown as typeof fetch,
  });
  const app = Fastify();
  topologyRoutes(app, { dt, links: linksTo("https://managed.example.com/e/env"), problemCap: 500 });
  return { app, urls };
};

describe("/api/topology/flow", () => {
  it("returns who calls whom with health, zones and open problems", async () => {
    const { app, urls } = setup();
    const flow = (await app.inject(URL_FLOW)).json<ServiceFlowResponse>();
    expect(flow.apps).toMatchObject([{ id: APP, name: "My web application", entries: [WWW] }]);
    expect(flow.services.map(({ id, calls }) => [id, calls])).toEqual([[WWW, [FRONTEND]], [FRONTEND, [AUTH]], [AUTH, []]]);
    expect(flow.services[2]).toMatchObject({ zones: ["easyTravel-k8s"], health: { requests: 47, p50: null, p95: 15721.5 }, link: `https://managed.example.com/e/env/#newservices/serviceOverview;id=${AUTH}` });
    expect(flow.services[2]!.health!.failureRate).toBeCloseTo(80.85, 2);
    // No requests is not the same as zero failures.
    expect(flow.services[1]!.health).toBeNull();
    expect(flow.problemIds.sort()).toEqual([APP, AUTH].sort());
    expect(flow).toMatchObject({ failed: [], truncated: [] });
    // Every read covers the same window; only open problems are read.
    expect(new Set(urls.map((url) => `${url.searchParams.get("from")}|${url.searchParams.get("to")}`)).size).toBe(1);
    expect(urls.find((url) => url.pathname.endsWith("/problems"))?.searchParams.get("problemSelector")).toBe('status("open")');
  });

  it("still draws the graph when the metrics cannot be read, and says so", async () => {
    const { app } = setup((url) => (url.pathname.endsWith("/metrics/query") ? Response.json({ error: { code: 403, message: "Token is missing metrics.read" } }, { status: 403 }) : undefined));
    const flow = (await app.inject(URL_FLOW)).json<ServiceFlowResponse>();
    expect(flow.services).toHaveLength(3);
    expect(flow.failed).toMatchObject([{ part: "Service health", message: expect.stringContaining("metrics.read") }]);
  });

  it("says when the metrics API left series out", async () => {
    const { app } = setup((url) => (url.pathname.endsWith("/metrics/query") ? Response.json(metrics(1)) : undefined));
    expect((await app.inject(URL_FLOW)).json<ServiceFlowResponse>().truncated).toMatchObject([{ kind: "service metrics" }]);
  });

  it("rejects a relative or reversed window before calling the API", async () => {
    const { app, urls } = setup();
    expect((await app.inject("/api/topology/flow?from=now-2h&to=now")).statusCode).toBe(400);
    expect((await app.inject("/api/topology/flow?from=2026-12-25T13:00:00Z&to=2026-12-25T11:00:00Z")).statusCode).toBe(400);
    expect(urls).toHaveLength(0);
  });
});

describe("/api/topology/traffic", () => {
  const URL_TRAFFIC = "/api/topology/traffic?from=2026-12-25T11:00:00.000Z&to=2026-12-25T13:00:00.000Z";
  const WORKLOAD = "CLOUD_APPLICATION-AEFB0CA91E48CD53", GROUP = "PROCESS_GROUP-02B9992C264DE845", HOST = "HOST-585709C893155052";
  const respond = (url: URL): Response | undefined => {
    const metric = url.searchParams.get("metricSelector") ?? "";
    const only = (id: string, value: number, metricId = metric) => Response.json({ result: [series(metricId, { [id]: value })] });
    // The API returns a filtered selector rewritten, without its quotes.
    if (metric.startsWith("builtin:kubernetes.pods:")) return only(WORKLOAD, 1, metric.replace(/"/g, ""));
    if (metric.startsWith("builtin:kubernetes.workload.pods_desired")) return only(WORKLOAD, 1);
    if (metric && !metric.startsWith("builtin:service.")) return Response.json({ result: metric.split(/,(?=builtin:)/).map((id) => series(id, { [id.includes("host.") ? HOST : id.includes("apps.") ? APP : WORKLOAD]: 42 })) });
    switch (url.searchParams.get("entitySelector")) {
      case "type(SERVICE)": return Response.json({ entities: [{ ...SERVICES[0], fromRelationships: { isServiceOf: [{ id: WORKLOAD, type: "CLOUD_APPLICATION" }], runsOn: [{ id: GROUP, type: "PROCESS_GROUP" }], runsOnHost: [{ id: HOST, type: "HOST" }] } }] });
      case "type(CLOUD_APPLICATION)": return Response.json({ entities: [{ entityId: WORKLOAD, displayName: "www", properties: { namespaceName: "easytravel" }, toRelationships: { isPgOfCa: [{ id: GROUP, type: "PROCESS_GROUP" }] } }] });
      case "type(PROCESS_GROUP)": return Response.json({ entities: [{ entityId: GROUP, displayName: "nginx www-*", fromRelationships: { runsOn: [{ id: HOST, type: "HOST" }] } }] });
      case "type(HOST)": return Response.json({ entities: [{ entityId: HOST, displayName: "gke-node", properties: { monitoringMode: "FULL_STACK" } }] });
      default: return undefined;
    }
  };

  it("joins applications, services, workloads and hosts", async () => {
    const { app } = setup(respond);
    const map = (await app.inject(URL_TRAFFIC)).json<TrafficMapResponse>();
    expect(map).toMatchObject({ failed: [], truncated: [], openProblems: 1, offMap: [] });
    expect(map.edges.map(({ source, target }) => [source, target])).toEqual([[WORKLOAD, HOST], [APP, WWW], [WWW, WORKLOAD]]);
    expect(map.nodes.find((node) => node.id === WORKLOAD)).toMatchObject({ value: 1, unit: "pods", workload: { pods: 1, podsDesired: 1, cpu: 42 } });
    expect(map.nodes.find((node) => node.id === HOST)).toMatchObject({ value: 42, unit: "% CPU" });
    expect(map.nodes.find((node) => node.id === APP)).toMatchObject({ problems: 1, app: { actions: 42, errors: 42 } });
  });

  it("counts pods over the last minutes only, so a replaced pod is not counted twice", async () => {
    const { app, urls } = setup(respond);
    await app.inject(URL_TRAFFIC);
    const pods = urls.find((url) => url.searchParams.get("metricSelector")?.startsWith("builtin:kubernetes.pods:"))!;
    expect([pods.searchParams.get("from"), pods.searchParams.get("to")]).toEqual(["2026-12-25T12:50:00.000Z", "2026-12-25T13:00:00.000Z"]);
  });

  it("draws the rest when one part cannot be read, and names it", async () => {
    const { app } = setup((url) => (url.searchParams.get("entitySelector") === "type(HOST)" ? Response.json({ error: { message: "nope" } }, { status: 400 }) : respond(url)));
    const map = (await app.inject(URL_TRAFFIC)).json<TrafficMapResponse>();
    expect(map.failed).toMatchObject([{ part: "Hosts" }]);
    expect(map.edges.map(({ source, target }) => [source, target])).toEqual([[APP, WWW], [WWW, WORKLOAD]]);
  });
});

describe("/api/topology/infra", () => {
  const URL_INFRA = "/api/topology/infra?from=2026-12-25T11:00:00.000Z&to=2026-12-25T13:00:00.000Z";
  const HOST = "HOST-585709C893155052", NODE = "KUBERNETES_NODE-AA6C98CC181C3304", CLUSTER = "KUBERNETES_CLUSTER-1", WORKLOAD = "CLOUD_APPLICATION-AEFB0CA91E48CD53", POD = "CLOUD_APPLICATION_INSTANCE-1", BOX = "CONTAINER_GROUP_INSTANCE-1", GROUP = "PROCESS_GROUP-02B9992C264DE845", PROCESS = "PROCESS_GROUP_INSTANCE-1";
  const ref = (id: string) => [{ id, type: "" }];
  const ENTITIES: Record<string, object[]> = {
    HOST: [{ entityId: HOST, displayName: "gke-node.internal", properties: { hostGroupName: "gke", osType: "LINUX", logicalCpuCores: 4, physicalMemory: 16773099520, monitoringMode: "FULL_STACK" }, tags: [{ stringRepresentation: "easyTravel-k8s" }] }],
    KUBERNETES_NODE: [{ entityId: NODE, displayName: "gke-node", fromRelationships: { isNodeOfHost: ref(HOST) }, toRelationships: { isClusterOfNode: ref(CLUSTER) } }],
    KUBERNETES_CLUSTER: [{ entityId: CLUSTER, displayName: "easytravel-gke" }],
    CLOUD_APPLICATION: [{ entityId: WORKLOAD, displayName: "www", properties: { namespaceName: "easytravel", cloudApplicationDeploymentTypes: ["KUBERNETES_DEPLOYMENT"] }, toRelationships: { isClusterOfCa: ref(CLUSTER) } }],
    CLOUD_APPLICATION_INSTANCE: [{ entityId: POD, displayName: "www-1", properties: { cloudApplicationInstancePhase: "RUNNING" }, fromRelationships: { isInstanceOf: ref(WORKLOAD), runsOn: ref(NODE) } }],
    CONTAINER_GROUP_INSTANCE: [{ entityId: BOX, displayName: "www-1 nginx", properties: { containerNames: ["nginx"] }, fromRelationships: { isCgiOfCa: ref(WORKLOAD) } }, { entityId: "CONTAINER_GROUP_INSTANCE-2", displayName: "docker on a plain host" }],
    PROCESS_GROUP: [{ entityId: GROUP, displayName: "kubelet", properties: { softwareTechnologies: [{ type: "GO" }] } }],
    PROCESS_GROUP_INSTANCE: [{ entityId: PROCESS, lastSeenTms: Date.parse("2026-12-25T12:59:00Z"), fromRelationships: { isProcessOf: ref(HOST), isInstanceOf: ref(GROUP) } }],
  };
  const respond = (url: URL): Response | undefined => {
    const metric = url.searchParams.get("metricSelector");
    if (metric?.startsWith("builtin:service.")) return undefined;
    const idOf = (id: string) => (id.includes("containers.") ? BOX : id.includes("host.") ? HOST : id.includes("tech.") ? PROCESS : id.includes(".node.") ? NODE : WORKLOAD);
    if (metric) return Response.json({ result: metric.split(/,(?=builtin:)/).map((id) => series(id, { [idOf(id)]: id.includes("pods") ? 1 : 42 })) });
    const type = /^type\((\w+)\)$/.exec(url.searchParams.get("entitySelector") ?? "")?.[1] ?? "";
    return ENTITIES[type] ? Response.json({ entities: ENTITIES[type] }) : undefined;
  };

  it("joins servers, workloads and processes", async () => {
    const { app, urls } = setup(respond);
    const map = (await app.inject(URL_INFRA)).json<InfraMapResponse>();
    expect(map).toMatchObject({ failed: [], truncated: [], emptyWorkloads: 0 });
    expect(map.servers).toMatchObject([{ id: HOST, name: "gke-node", isNode: true, cluster: "easytravel-gke", hostGroup: "gke", cores: 4, cpu: 42, disk: 42, tags: ["easyTravel-k8s"] }]);
    expect(map.workloads).toMatchObject([{ id: WORKLOAD, kind: "KUBERNETES_DEPLOYMENT", memory: 42, desired: 1, missing: 0, servers: [{ id: HOST, pods: 1 }], containers: [{ name: "nginx", memoryLimit: 42 }] }]);
    expect(map.processGroups).toMatchObject([{ id: GROUP, technologies: ["GO"], places: [{ server: HOST, cpu: 42, processes: [{ id: PROCESS }] }] }]);
    // Only the pod counts look at the last minutes; the rest covers the window asked for.
    expect(new Set(urls.map((url) => url.searchParams.get("from")))).toEqual(new Set(["2026-12-25T11:00:00.000Z", "2026-12-25T12:50:00.000Z"]));
  });

  it("names a part that cannot be read, and fails only without the hosts", async () => {
    const without = (type: string) => setup((url) => (url.searchParams.get("entitySelector") === `type(${type})` ? Response.json({ error: { message: "nope" } }, { status: 400 }) : respond(url)));
    const map = (await without("CLOUD_APPLICATION_INSTANCE").app.inject(URL_INFRA)).json<InfraMapResponse>();
    expect(map.failed).toMatchObject([{ part: "Pods" }]);
    expect(map.workloads).toMatchObject([{ id: WORKLOAD, servers: [] }]);
    expect((await without("HOST").app.inject(URL_INFRA)).statusCode).not.toBe(200);
  });
});
