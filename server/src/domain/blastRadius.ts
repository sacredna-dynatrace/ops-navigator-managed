/** The Blast radius screen's data: problems, one problem's detail, and the rings around its origin. */
import type { BlastGraph, ProblemDetail, ProblemsResponse, TagsResponse } from "@opsnav/shared/api-types";
import { buildBlastLayout } from "@opsnav/shared/blastLayout";
import { TtlCache } from "../dt/cache.js";
import type { DtClient } from "../dt/client.js";
import type { Links } from "../dt/links.js";
import { readProblem, readProblems, type ProblemFilter } from "../dt/problems.js";
import { readTopology, tagsOf, type Topology } from "../dt/topology.js";

const DAY = 86_400_000;
/**
 * How far back relationships are read. Seven days at least, so a service that is quiet now still has
 * its callers; further for an old problem, whose entities may be gone. In steps, to share the cache.
 */
const WINDOWS = [7, 30, 90, 365];

export class BlastRadius {
  private readonly details = new TtlCache<ProblemDetail>(60_000);
  private readonly topologies = new TtlCache<Topology>(5 * 60_000);
  constructor(private readonly dt: DtClient, private readonly links: Links, private readonly problemCap: number, private readonly now: () => number = Date.now) {}

  problems(filter: ProblemFilter): Promise<ProblemsResponse> {
    return readProblems(this.dt, this.links, filter, this.problemCap);
  }

  detail(problemId: string): Promise<ProblemDetail> {
    return this.details.get(problemId, () => readProblem(this.dt, this.links, problemId));
  }

  async graph(problemId: string): Promise<BlastGraph> {
    const { problem } = await this.detail(problemId);
    const age = (this.now() - Date.parse(problem.start)) / DAY;
    const topology = await this.topology(WINDOWS.find((days) => days > age) ?? 365);
    const layout = buildBlastLayout(problem, topology.services, topology.frontendNames);
    return { ...layout, nodes: layout.nodes.map((node) => ({ ...node, link: this.links.entity(node.id) })), truncated: topology.truncated };
  }

  async tags(): Promise<TagsResponse> {
    return tagsOf(await this.topology(WINDOWS[0]!));
  }

  private topology(days: number): Promise<Topology> {
    return this.topologies.get(String(days), () => readTopology(this.dt, { from: `now-${days}d` }));
  }
}
