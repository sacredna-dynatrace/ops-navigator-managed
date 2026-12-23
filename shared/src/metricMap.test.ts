import { describe, expect, it } from "vitest";
import { METRIC_MAP, metricKeyOf } from "./metricMap.js";

describe("metricKeyOf", () => {
  it("drops a transformation", () => {
    expect(metricKeyOf("builtin:service.response.time:percentile(95)")).toBe("builtin:service.response.time");
  });

  it("keeps a bare key", () => {
    expect(metricKeyOf("builtin:host.cpu.usage")).toBe("builtin:host.cpu.usage");
  });
});

describe("METRIC_MAP", () => {
  it("has no duplicate DQL entries", () => {
    const keys = METRIC_MAP.map((entry) => entry.dql);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
