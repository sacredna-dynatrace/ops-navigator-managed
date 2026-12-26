import { describe, expect, it } from "vitest";
import { addressesIn, maskDeep, maskText } from "./mask.js";

describe("maskText", () => {
  it("keeps only the addresses it is told to", () => {
    const masked = maskText("8.8.8.8 -> 10.0.0.7, 8.8.8.80", new Set(["8.8.8.8"]));
    expect(masked).toBe("8.8.8.8 -> [IP], [IP]");
    expect([...addressesIn(masked)]).toEqual(["8.8.8.8"]);
  });

  it.each([
    ["GET /login?user=a&password=hunter2&x=1", "GET /login?user=a&password=[SECRET]&x=1"],
    ['{"api_key": "abc def", "n": 1}', '{"api_key": [SECRET], "n": 1}'],
    ["DB_PASSWORD='p w' next", "DB_PASSWORD=[SECRET] next"],
    ["Authorization: Bearer abcdef123456.x", "Authorization: Bearer [SECRET]"],
    ["key AKIAIOSFODNN7EXAMPLE used", "key [SECRET] used"],
    [`token dt0c01.${"A".repeat(24)}.${"B".repeat(64)} rejected`, "token [SECRET] rejected"],
  ])("masks credentials in %s", (text, masked) => expect(maskText(text)).toBe(masked));

  it("leaves words about credentials alone", () => {
    for (const text of ["Failed password for root from host", "PWD=/home/kim ; USER=root ; COMMAND=/bin/ls", "GET /etc/passwd HTTP/1.1", "Accepted publickey for kim: RSA SHA256:NQpQXbWw", "inputTokens: 5"]) expect(maskText(text)).toBe(text);
  });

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
