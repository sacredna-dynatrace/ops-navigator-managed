import { describe, expect, it } from "vitest";
import { maskDeep, maskText } from "./mask.js";

describe("maskText", () => {
  it("masks IPv4 addresses and CIDR blocks", () => {
    expect(maskText("from 10.1.2.3 and 192.168.0.0/24")).toBe("from [IP] and [IP]");
  });

  it("keeps version numbers that are not addresses", () => {
    expect(maskText("cluster 1.352.107.20261214")).toBe("cluster 1.352.107.20261214");
    expect(maskText("OneAgent 1.352.107")).toBe("OneAgent 1.352.107");
  });

  it("drops a URL's query string and fragment but keeps its path", () => {
    expect(maskText("see https://host/e/x/ui/services?perspective=performance#a and more"))
      .toBe("see https://host/e/x/ui/services and more");
  });

  it("masks e-mail addresses", () => {
    expect(maskText("owner kim.lee+ops@example.co.kr")).toBe("owner [EMAIL]");
  });
});

describe("maskDeep", () => {
  it("masks strings inside nested values and keeps the rest", () => {
    expect(maskDeep({ a: ["1.2.3.4", 5], b: { c: "x@y.com", d: null } }))
      .toEqual({ a: ["[IP]", 5], b: { c: "[EMAIL]", d: null } });
  });
});
