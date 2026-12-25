import { expect, it } from "vitest";
import { TtlCache } from "./cache.js";

it("shares a running read, expires it, and does not keep failures", async () => {
  let now = 0;
  let loads = 0;
  const cache = new TtlCache<number>(100, 10, () => now);
  const load = async () => ++loads;
  expect(await Promise.all([cache.get("a", load), cache.get("a", load)])).toEqual([1, 1]);
  now = 101;
  expect(await cache.get("a", load)).toBe(2);
  await expect(cache.get("b", async () => { throw new Error("no"); })).rejects.toThrow("no");
  expect(await cache.get("b", load)).toBe(3);
});
