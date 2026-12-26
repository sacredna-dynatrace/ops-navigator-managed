import { expect, it } from "vitest";
import { matchesFilter } from "./InfraPanel";

it("matches what runs on a server through the server's zone and tags too", () => {
  const bare = { zones: [], tags: [] }, server = { zones: ["easyTravel"], tags: ["env:prd"] };
  expect(matchesFilter({ zone: null, tags: [] }, bare)).toBe(true);
  expect(matchesFilter({ zone: "easyTravel", tags: [] }, bare)).toBe(false);
  expect(matchesFilter({ zone: "easyTravel", tags: ["env:dev", "env:prd"] }, bare, [undefined, server])).toBe(true);
  expect(matchesFilter({ zone: "easyTravel", tags: ["env:dev"] }, bare, [server])).toBe(false);
});
