import { describe, expect, it } from "vitest";
import { DtClient } from "../dt/client.js";
import { linksTo } from "../dt/links.js";
import type { LogRecord } from "../dt/logs.js";
import { Store } from "../store/db.js";
import { LifecycleDates } from "./lifecycleDates.js";
import { dependentsSection, logonSection, readSignalEvidence, sourceSection } from "./securityEvidence.js";

const AT = Date.parse("2026-12-26T09:00:00Z");
const record = (content: string, source = "nginx", at = AT): LogRecord => ({ at, content, host: "vm", hostId: "HOST-DE8EA57718D7AD40", group: "", source, process: "" });
const read = (records: LogRecord[], total = records.length) => ({ records, total, truncated: total > records.length });
const web = (target: string, status: number, bytes: number, ip = "8.8.8.8") => record(`${ip} - - [26/Dec/2026:09:00:00 +0000] "GET ${target} HTTP/1.1" ${status} ${bytes} "-" "curl/8"`);

describe("sourceSection", () => {
  it("tells what was answered from what was refused, and leaves out lines of other addresses", () => {
    const text = sourceSection(["8.8.8.8"], read([web("/.env", 200, 870), web("/.env", 200, 870), web("/admin", 403, 5), web("/x", 200, 9, "8.8.8.80"), record("Invalid user bob from 8.8.8.8 port 77", "ssh.service")])).lines.join("\n");
    expect(text).toContain("3x nginx on vm; 1x ssh.service on vm");
    expect(text).toContain("Answered 2xx with a body: 2x GET /.env -> 200, 870 bytes");
    expect(text).toContain("Other answers: 1x GET /admin -> 403, 5 bytes");
    expect(text).toContain("1x Invalid user # from #ip port #");
    expect(text).not.toContain("/x ");
  });

  it("points out an answer whose size differs from the usual one", () => {
    const lines = sourceSection(["8.8.8.8"], read([web("/a", 200, 870), web("/b", 200, 871), web("/b", 200, 871), web("/.env", 200, 424)])).lines;
    expect(lines).toContain('Sizes of the 2xx answers: 3 of 4 within 5% of 871 bytes. The others: 1x /.env 424 bytes to "curl/8"');
  });

  it("says when nothing was found and when the read was cut", () => {
    expect(sourceSection(["8.8.8.8"], read([])).lines).toEqual(["No line of any log names them.", "No web request of theirs is in the collected access logs."]);
    expect(sourceSection(["8.8.8.8"], read([web("/", 200, 1)], 9000)).lines[0]).toBe("Only the newest 1 of 9000 lines were read, back to 2026-12-26T09:00Z.");
  });
});

describe("logonSection", () => {
  const fail = record("Invalid user a from 8.8.8.8 port 1", "ssh.service");
  const ok = (ip: string) => record(`Accepted publickey for kim from ${ip} port 5 ssh2: RSA SHA256:x`, "ssh.service");

  it("sets an accepted logon from a failing address apart from the usual ones", () => {
    const text = logonSection("vm", read([fail, ok("8.8.8.8"), ok("9.9.9.9")]), AT).lines;
    expect(text).toContain("ACCEPTED logons from an address that also failed: 1: 2026-12-26T09:00Z kim by publickey");
    expect(text).toContain("Accepted logons from other addresses: 1: 2026-12-26T09:00Z kim by publickey");
    expect(text[0]).toBe("Failed connections: 1 from 1 addresses. Per hour (UTC): 12-26T09h 1");
  });

  it("says that there was none", () => {
    expect(logonSection("vm", read([fail]), AT).lines).toEqual(expect.arrayContaining(["No accepted logon from an address that also failed.", "No accepted logon from any other address."]));
  });
});

describe("logonSection, when it stopped", () => {
  it("sets the silence at the end against the usual gaps", () => {
    const at = (minutes: number) => record(`Invalid user a from 8.8.8.8 port ${minutes + 1}`, "ssh.service", AT + minutes * 60_000);
    expect(logonSection("vm", read([at(0), at(4), at(6)]), AT + 126 * 60_000).lines[1]).toBe("Last failed connection: 2026-12-26T09:06Z, 120 minutes before the end of the window. Longest gap between two of them before that: 4 minutes.");
  });
});

describe("dependentsSection", () => {
  it("shows the way from a web application to the process, and which processes serve nothing", () => {
    const app = { id: "APPLICATION-1", name: "shop", application: true, callers: [] };
    const text = dependentsSection({
      processes: [{ id: "P1", publicTraffic: false, ports: [8080] }], truncated: false,
      services: [{ id: "S1", name: "Broker", runsOn: ["P1"], requests: 12, callerCount: 3, callers: [{ id: "S2", name: ":80", application: false, callers: [app] }] }],
    }, new Map([["P1", "Broker.dll on vm"], ["P2", "Job.dll on vm"]])).lines;
    expect(text[0]).toBe("Service Broker (S1) in Broker.dll on vm: 12 requests; called by :80 (S2), itself called by web application shop (APPLICATION-1); and 2 more");
    expect(text[1]).toBe("No service seen in: Job.dll on vm");
    expect(text[2]).toContain("Broker.dll on vm: port 8080, no public traffic seen");
  });
});

describe("readSignalEvidence", () => {
  const WINDOW = { from: "2026-12-26T04:00:00.000Z", to: "2026-12-26T10:00:00.000Z" };
  const HOST = { entityId: "HOST-DE8EA57718D7AD40", displayName: "vm", properties: { osVersion: "Debian GNU/Linux 13" } };
  const PROCESS = {
    entityId: "PROCESS_GROUP_INSTANCE-1E0528C87557B8DB", displayName: "Broker.dll", fromRelationships: { isProcessOf: [{ id: HOST.entityId }] },
    properties: { softwareTechnologies: [{ type: "DOTNET", edition: ".NET", version: "6.0.1" }] },
  };
  const evidence = (key: string, sshLog: () => Response) => {
    const line = { timestamp: AT, content: "Invalid user a from 8.8.8.8 port 1", additionalColumns: { "host.name": ["vm"], "dt.entity.host": [HOST.entityId], "journald.unit": ["ssh.service"] } };
    const queries: string[] = [];
    const dt = new DtClient({
      apiBase: "https://managed.example.com/e/env", token: "t", retries: 0,
      fetch: (async (url: URL) => {
        const query = url.searchParams.get("query") ?? "", selector = url.searchParams.get("entitySelector");
        if (selector) return Response.json({ entities: [selector.includes("HOST") ? HOST : PROCESS], totalCount: 1 });
        queries.push(query);
        if (query.includes("host.name=")) return sshLog();
        return Response.json(query.includes("Invalid user") || query.includes('"8.8.8.8"') ? { results: [line], totalCount: 1 } : { results: [], totalCount: 0 });
      }) as unknown as typeof fetch,
    });
    const store = new Store(":memory:");
    return { queries, result: readSignalEvidence({ dt, links: linksTo("https://managed.example.com/e/env") }, new LifecycleDates({ store, enabled: false }), key, WINDOW) };
  };
  const none = () => Response.json({ results: [], totalCount: 0 });

  it("reads the logs of a signal's sources and server", async () => {
    const { queries, result } = evidence("ssh_fail|vm|external", none);
    expect((await result)?.sections.map(({ title }) => title)).toEqual(["Entities", "What the source did in all collected logs", "SSH log of vm"]);
    expect((await result)?.sections[0]!.lines).toEqual(["Hosts: vm (HOST-DE8EA57718D7AD40)"]);
    expect(queries).toContain('("8.8.8.8")');
    expect(queries.at(-1)).toContain('host.name="vm"');
  });

  it("goes on without a log it could not read, and says so", async () => {
    const { result } = evidence("ssh_fail|vm|external", () => Response.json({ error: { message: "down" } }, { status: 500 }));
    expect((await result)?.sections.at(-1)).toMatchObject({ title: "Not read", lines: [expect.stringContaining("the server's SSH log")] });
  });

  it("names the processes of outdated software by id, and knows when an entry is gone", async () => {
    expect((await evidence("lifecycle|software|dotnet|6|", none).result)?.sections[0]!.lines[1]).toBe("Processes: 6.0.1 · Broker.dll on vm (PROCESS_GROUP_INSTANCE-1E0528C87557B8DB)");
    expect(await evidence("lifecycle|software|dotnet|5|", none).result).toBeNull();
    expect(await evidence("ssh_fail|other|external", none).result).toBeNull();
  });
});
