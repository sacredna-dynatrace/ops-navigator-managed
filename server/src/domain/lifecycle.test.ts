import { describe, expect, it } from "vitest";
import type { OsHost, RuntimeProcess, Technology } from "../dt/runtimes.js";
import { Store } from "../store/db.js";
import { lifecycleFindings } from "./lifecycle.js";
import { LifecycleDates } from "./lifecycleDates.js";
import { cycleOf, cyclesOf, LIFECYCLE_AS_OF, LIFECYCLE_PRODUCTS, LIFECYCLE_TABLE, osOf, PRODUCTS, productOf } from "./lifecycleTable.js";

const NOW = Date.parse("2026-12-26T10:00:00Z");
const HOSTS: OsHost[] = [
  { id: "HOST-A", name: "vm", group: "", osVersion: "Debian GNU/Linux 13 (trixie) (kernel 6.12.90+deb13.1-cloud-amd64)" },
  { id: "HOST-B", name: "node-1", group: "gke", osVersion: "Container-Optimized OS 129 (kernel 6.12.114+)" },
];
const tech = (type: string, edition: string, version: string): Technology => ({ type, edition, version });
const process = (name: string, host: string, technologies: Technology[], over: Partial<RuntimeProcess> = {}): RuntimeProcess => ({ id: `PROCESS_GROUP_INSTANCE-${name}`, name, host, exe: "", container: true, technologies, ...over });
const judge = (processes: RuntimeProcess[], hosts = HOSTS, now = NOW) => lifecycleFindings(processes, hosts, { table: LIFECYCLE_TABLE, asOf: LIFECYCLE_AS_OF, now, link: (id) => `link:${id}` });
const DOTNET = [tech("DOTNET", "", ""), tech("DOTNET", ".NET", "8.0.18.0"), tech("DOTNET", ".NET Core", "")];

describe("lifecycleFindings", () => {
  it("makes one finding per version line and host group, whatever order OneAgent lists the version in", () => {
    const { findings } = judge([process("Broker.dll", "HOST-A", DOTNET), process("Login.dll", "HOST-A", DOTNET), process("Other.dll", "HOST-B", DOTNET)]);
    expect(findings.map(({ key, count }) => [key, count])).toEqual([["lifecycle|software|dotnet|8|", 2], ["lifecycle|software|dotnet|8|gke", 1]]);
    expect(findings[0]).toMatchObject({
      severity: "high", title: "지원이 끝난 S/W", subject: ".NET 8", last: "2026-11-11T00:00:00.000Z", hosts: [{ name: "vm", link: "link:HOST-A" }],
      samples: [{ at: "", host: "vm", line: "8.0.18 · Broker.dll" }, { line: "8.0.18 · Login.dll" }],
      lifecycle: { unit: "process", eos: "2026-11-10", daysLeft: -46, versions: [{ name: "8.0.18", count: 1 }] },
    });
    expect(findings[0]!.action).toContain(".NET 11, .NET 10");
  });

  it("levels by the time left, and leaves out what is supported for more than a year", () => {
    const at = (day: string) => judge([process("web", "HOST-B", [tech("APACHE_TOMCAT", "", "9.0.78.0"), tech("JAVA", "Eclipse Adoptium", "11.0.20")])], HOSTS, Date.parse(`${day}T23:00:00Z`)).findings.map(({ severity, last }) => [severity, last]);
    expect(at("2026-03-30")).toEqual([]);
    expect(at("2026-09-01")).toEqual([["low", ""]]);
    expect(at("2026-12-26")).toEqual([["medium", ""]]);
    // Supported through its last day.
    expect(at("2027-03-31")).toEqual([["medium", ""]]);
    expect(at("2027-04-01")).toEqual([["high", "2027-04-01T00:00:00.000Z"]]);
  });

  it("says when a Java build is judged by another vendor's dates", () => {
    const why = (edition: string) => judge([process("a", "HOST-A", [tech("JAVA", edition, ""), tech("JAVA", edition, "18.0.1")])]).findings[0]!.why;
    expect(why("Debian")).toContain("Eclipse Temurin의 날짜로 판단");
    expect(why("Eclipse Adoptium")).not.toContain("날짜로 판단");
  });

  it("shows a runtime without a version, and one the table does not have, instead of dropping them", () => {
    expect(judge([process("a", "HOST-A", [tech("PYTHON", "", "")]), process("b", "HOST-A", [tech("NODE_JS", "", "99.1.0")])]).findings.map(({ kind, severity, subject }) => [kind, severity, subject]))
      .toEqual([["lifecycle_unlisted", "low", "Node.js 99"], ["lifecycle_unknown", "low", "Python (버전 미확인)"]]);
  });

  it("leaves out runtimes that the OS or Dynatrace keeps up to date", () => {
    const { findings, excluded } = judge([
      process("dnf", "HOST-A", [tech("PYTHON", "", "3.6.8")], { exe: "/usr/libexec/platform-python3.6", container: false }),
      process("ActiveGate", "HOST-B", [tech("JAVA", "Eclipse Adoptium", "")], { exe: "/opt/dynatrace/gateway/jre/bin/java" }),
      process("app", "HOST-B", [tech("PYTHON", "", "3.6.8")], { exe: "/usr/bin/python3" }),
    ]);
    expect(excluded).toBe(2);
    expect(findings.map(({ subject }) => subject)).toEqual(["Python 3.6"]);
  });

  it("counts hosts for an OS", () => {
    const ended = ["1", "2"].map((n) => ({ id: `HOST-${n}`, name: `web-${n}`, group: "web", osVersion: "CentOS Linux 7 (Core) (kernel 3.10.0)" }));
    expect(judge([], [...HOSTS, ...ended]).findings).toMatchObject([{ kind: "lifecycle_os", title: "지원이 끝난 OS", subject: "CentOS 7", count: 2, samples: [], lifecycle: { unit: "host", versions: [{ name: "CentOS Linux 7 (Core)", count: 2 }] } }]);
  });
});

describe("the lifecycle table", () => {
  it("names every product it has", () => expect(Object.keys(PRODUCTS).sort()).toEqual([...LIFECYCLE_PRODUCTS].sort()));

  it.each([
    ["JAVA", "Oracle", "1.8.0_392", "oracle-jdk", "8"], ["JAVA", "Amazon.com Inc.", "21.0.12", "amazon-corretto", "21"], ["APACHE_TOMCAT", "", "10.1.31.0", "tomcat", "10.1"], ["APACHE_TOMCAT", "", "7.0.99", "tomcat", "7"],
    ["DOTNET", ".NET", "8.0.11", "dotnet", "8"], ["DOTNET", ".NET Core", "3.1.32", "dotnet", "3.1"], ["DOTNET", ".NET Framework", "4.7.2", "dotnetfx", "4.7.2"], ["DOTNET", ".NET Framework", "4.7.3062", "dotnetfx", "4.7"],
    ["DOTNET", ".NET Framework", "3.5.1", "dotnetfx", "3.5-sp1"], ["NGINX", "", "nginx/1.29.0", "nginx", "1.29"], ["NODE_JS", "", "v24.11.0", "nodejs", "24"],
  ])("%s %s %s is %s %s", (type, edition, version, product, cycle) => {
    expect(productOf(type, edition, version)?.product).toBe(product);
    expect(cycleOf(product, version, LIFECYCLE_TABLE)).toEqual({ cycle, listed: true });
  });

  it.each([
    ["Container-Optimized OS 129", "cos", "cos-129"], ["Red Hat Enterprise Linux Server 7.9 (Maipo)", "rhel", "7"], ["Red Hat Enterprise Linux 9.4", "rhel", "9"], ["CentOS Stream 9", "centos-stream", "9"], ["Amazon Linux 2023.6", "amazon-linux", "2023"], ["Amazon Linux 2 (Karoo)", "amazon-linux", "2"],
    ["Ubuntu 22.04.4 LTS", "ubuntu", "22.04"], ["SUSE Linux Enterprise Server 15 SP5", "sles", "15.5"], ["Windows Server 2012 R2 Standard 6.3.9600", "windows-server", "2012-r2"], ["Windows Server 2019 Datacenter", "windows-server", "2019"], ["Windows Server 2008 R2", "windows-server", "2008-r2-sp1"],
  ])("%s is %s %s", (version, product, cycle) => {
    expect(osOf(version)).toEqual({ product, cycle });
    expect(LIFECYCLE_TABLE[product]).toHaveProperty([cycle]);
  });

  it("reads endoflife.date's answer and refuses anything else", () => {
    expect(cyclesOf([{ cycle: "2", eol: "2027-01-01", extendedSupport: "2029-01-01" }, { cycle: 1, eol: false, extendedSupport: false }, { cycle: "0", eol: true }])).toEqual({ 2: ["2027-01-01", "2029-01-01"], 1: [null] });
    for (const bad of [{ message: "not found" }, [], [{ cycle: "1", eol: "soon" }], ["x"]]) expect(cyclesOf(bad)).toBeNull();
  });
});

describe("LifecycleDates", () => {
  const setup = (answer: (product: string) => Response | Promise<Response>, enabled = true) => {
    const urls: string[] = [], clock = { now: NOW };
    const dates = new LifecycleDates({ store: new Store(":memory:"), enabled, now: () => clock.now, fetch: (async (url: string) => { urls.push(url); return answer(/api\/(.*)\.json/.exec(url)![1]!); }) as typeof fetch });
    return { dates, urls, clock };
  };
  const nginx = () => Response.json([{ cycle: "1.29", eol: "2030-01-01" }]);

  it("judges by the bundled table until the first fetch is in, then fetches once a week", async () => {
    const { dates, urls, clock } = setup(nginx);
    expect(dates.table().nginx!["1.29"]).toEqual(["2026-05-13"]);
    expect(dates.info()).toMatchObject({ source: "bundled", refreshing: true });
    await dates.refresh();
    expect(dates.table().nginx!["1.29"]).toEqual(["2030-01-01"]);
    expect(dates.info()).toEqual({ source: "endoflife.date", asOf: "2026-12-26", failed: [], error: null, refreshing: false, canRefresh: true });
    expect(urls).toHaveLength(LIFECYCLE_PRODUCTS.length);
    clock.now += 6 * 86_400_000;
    dates.table();
    expect(urls).toHaveLength(LIFECYCLE_PRODUCTS.length);
    clock.now += 2 * 86_400_000;
    dates.table();
    await dates.refresh();
    expect(urls).toHaveLength(2 * LIFECYCLE_PRODUCTS.length);
  });

  it("keeps the dates from before for a product that failed, and names it", async () => {
    const { dates } = setup((product) => (product === "php" ? new Response("", { status: 500 }) : nginx()));
    await dates.refresh();
    expect(dates.info()).toMatchObject({ source: "endoflife.date", failed: ["php"], error: null });
    expect(dates.table().php).toEqual(LIFECYCLE_TABLE.php);
  });

  it("falls back to the bundled table when nothing answers, says why, and does not try at every read", async () => {
    const { dates, urls, clock } = setup(() => Promise.reject(new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND endoflife.date") })));
    await dates.refresh();
    expect(dates.info()).toMatchObject({ source: "bundled", asOf: LIFECYCLE_AS_OF, error: "fetch failed: getaddrinfo ENOTFOUND endoflife.date" });
    const tried = urls.length;
    expect(dates.table()).toEqual(LIFECYCLE_TABLE);
    expect(urls).toHaveLength(tried);
    clock.now += 2 * 3_600_000;
    dates.table();
    expect(urls.length).toBeGreaterThan(tried);
  });

  it("asks nothing when it is turned off", () => {
    const { dates, urls } = setup(nginx, false);
    dates.table();
    expect(urls).toEqual([]);
  });
});
