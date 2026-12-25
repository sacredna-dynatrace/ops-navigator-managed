import { describe, expect, it } from "vitest";
import { DtClient, DtError } from "./client.js";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const client = (responses: Response[], seen: URL[] = []) =>
  new DtClient({
    apiBase: "https://managed.example.com/e/env/",
    token: "dt0c01.SECRET",
    retries: 2,
    sleep: async () => {},
    fetch: (async (input: string | URL | Request) => {
      seen.push(new URL(String(input)));
      const next = responses.shift();
      if (!next) throw new Error("no more responses");
      return next;
    }) as typeof fetch,
  });

describe("DtClient.get", () => {
  it("joins the base and path and drops undefined query values", async () => {
    const seen: URL[] = [];
    await client([json({ ok: true })], seen).get("/api/v2/problems", { pageSize: 1, from: undefined });
    expect(seen[0]?.toString()).toBe("https://managed.example.com/e/env/api/v2/problems?pageSize=1");
  });

  it("retries 429 and then succeeds", async () => {
    const result = await client([json({}, 429, { "retry-after": "1" }), json({ value: 3 })]).get<{ value: number }>("/x");
    expect(result.value).toBe(3);
  });

  it("throws the API's message without the token", async () => {
    const error = await client([json({ error: { code: 403, message: "Token is missing required scope" } }, 403)])
      .get("/api/v2/problems")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DtError);
    expect((error as DtError).status).toBe(403);
    expect((error as DtError).message).toContain("Token is missing required scope");
    expect((error as DtError).message).not.toContain("SECRET");
  });
});

describe("DtClient.pages", () => {
  it("follows nextPageKey with only the key on later pages", async () => {
    const seen: URL[] = [];
    const page = await client(
      [json({ items: [1, 2], nextPageKey: "k2", totalCount: 3 }), json({ items: [3] })],
      seen,
    ).pages<number>("/api/v2/entities", { entitySelector: "type(SERVICE)" }, "items", 10);
    expect(page).toEqual({ items: [1, 2, 3], truncated: false, totalCount: 3 });
    expect(seen[1]?.search).toBe("?nextPageKey=k2");
  });

  it("stops at the cap and says the result was cut", async () => {
    const page = await client([json({ items: [1, 2, 3], nextPageKey: "k2" })]).pages<number>("/x", {}, "items", 2);
    expect(page.items).toEqual([1, 2]);
    expect(page.truncated).toBe(true);
  });
});
