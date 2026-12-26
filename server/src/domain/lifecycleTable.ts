/**
 * End of support per product and release cycle, and which product and cycle a detected version is.
 * From the SaaS app (legacy/ui/app/securityLifecycle.ts); the dates are endoflife.date's.
 */

/** When the bundled table was taken: the fallback for a server that cannot reach endoflife.date. */
export const LIFECYCLE_AS_OF = "2026-12-22";

/**
 * [eol, extended]. eol null: no end announced (or, for .NET Framework 4.7+, the Windows it runs on).
 * extended: support after it, mostly paid (Oracle Extended, RHEL ELS, Ubuntu Pro, Windows ESU, Debian LTS).
 */
export type Cycles = Record<string, [string | null, string?]>;
export type LifecycleTable = Record<string, Cycles>;
export const LIFECYCLE_TABLE: LifecycleTable = {
  "nodejs": { "26": ["2029-04-30"], "25": ["2026-06-01"], "24": ["2028-04-30"], "23": ["2025-06-01"], "22": ["2027-04-30"], "21": ["2024-06-01"], "20": ["2026-04-30"], "19": ["2023-06-01"], "18": ["2025-04-30"], "17": ["2022-06-01"], "16": ["2023-09-11"], "15": ["2021-06-01"], "14": ["2023-04-30"], "13": ["2020-06-01"], "12": ["2022-04-30"], "11": ["2019-06-30"], "10": ["2021-04-30"], "9": ["2018-06-30"], "8": ["2019-12-31"], "7": ["2017-06-30"], "6": ["2019-04-30"], "5": ["2016-06-30"], "4": ["2018-04-30"] },
  "php": { "8.6": ["2030-12-31"], "8.5": ["2029-12-31"], "8.4": ["2028-12-31"], "8.3": ["2027-12-31"], "8.2": ["2026-12-31"], "8.1": ["2025-12-31"], "8.0": ["2023-11-26"], "7.4": ["2022-11-28"], "7.3": ["2021-12-06"], "7.2": ["2020-11-30"], "7.1": ["2019-12-01"], "7.0": ["2019-01-10"], "5.6": ["2018-12-31"], "5.5": ["2016-07-21"], "5.4": ["2015-09-14"], "5.3": ["2014-08-14"], "5.2": ["2011-01-06"], "5.1": ["2006-08-24"], "4.4": ["2008-08-07"], "5.0": ["2005-09-05"], "4.3": ["2005-03-31"], "4.2": ["2002-09-06"], "4.1": ["2002-03-12"], "4.0": ["2001-06-23"] },
  "nginx": { "1.31": [null], "1.30": [null], "1.29": ["2026-05-13"], "1.28": ["2026-04-14"], "1.27": ["2025-06-24"], "1.26": ["2025-04-23"], "1.25": ["2024-05-29"], "1.24": ["2024-04-23"], "1.23": ["2023-05-23"], "1.22": ["2023-04-11"], "1.21": ["2022-06-21"], "1.20": ["2022-05-24"], "1.19": ["2021-05-25"], "1.18": ["2021-04-20"], "1.17": ["2020-05-26"], "1.16": ["2020-04-20"], "1.15": ["2019-05-21"], "1.14": ["2019-04-23"], "1.13": ["2018-06-05"], "1.12": ["2018-04-17"], "1.11": ["2017-04-25"], "1.10": ["2017-04-12"], "1.9": ["2016-05-24"], "1.8": ["2016-04-26"], "1.7": ["2015-04-28"], "1.6": ["2015-04-21"], "1.5": ["2014-04-24"], "1.4": ["2014-04-24"], "1.3": ["2013-05-07"], "1.2": ["2013-04-24"], "1.1": ["2012-05-15"], "1.0": ["2012-04-23"] },
  "python": { "3.15": ["2031-10-31"], "3.14": ["2030-10-31"], "3.13": ["2029-10-31"], "3.12": ["2028-10-31"], "3.11": ["2027-10-31"], "3.10": ["2026-10-01"], "3.9": ["2025-10-31"], "3.8": ["2024-10-07"], "3.7": ["2023-06-27"], "3.6": ["2021-12-23"], "3.5": ["2020-09-30"], "3.4": ["2019-03-18"], "3.3": ["2017-09-29"], "3.2": ["2016-02-20"], "2.7": ["2020-01-01"], "3.1": ["2012-04-09"], "3.0": ["2009-06-27"], "2.6": ["2013-10-29"], "2.5": ["2011-05-26"], "2.4": ["2008-12-19"], "2.3": ["2008-03-11"], "2.2": ["2003-05-30"], "2.1": ["2002-04-09"] },
  "tomcat": { "11.0": [null], "10.1": [null], "10.0": ["2022-10-31"], "9.0": ["2027-03-31"], "8.5": ["2024-03-31"], "8.0": ["2018-06-30"], "7": ["2021-03-31"], "6": ["2016-12-31"], "5": ["2012-09-30"], "4": ["2009-06-25"] },
  "apache-http-server": { "2.4": [null], "2.2": ["2017-07-11"], "2.0": ["2013-07-10"], "1.3": ["2010-02-03"] },
  "dotnet": { "11": ["2028-11-14"], "10": ["2028-11-14"], "9": ["2026-11-10"], "8": ["2026-11-10"], "7": ["2024-05-14"], "6": ["2024-11-12"], "5": ["2022-05-10"], "3.1": ["2022-12-13"], "3.0": ["2020-03-03"], "2.2": ["2019-12-23"], "2.1": ["2021-08-21"], "2.0": ["2018-10-01"], "1.1": ["2019-06-27"], "1.0": ["2019-06-27"] },
  "dotnetfx": { "4.8.1": [null], "4.8": [null], "4.7.2": [null], "4.7.1": [null], "4.7": [null], "4.6.2": ["2027-01-12"], "4.6.1": ["2022-04-26"], "4.6": ["2022-04-26"], "4.5.2": ["2022-04-26"], "4.5.1": ["2016-01-12"], "4.5": ["2016-01-12"], "4.0": ["2016-01-12"], "3.5-sp1": ["2029-01-09"] },
  "amazon-corretto": { "27": ["2027-04-30"], "26": ["2026-10-31"], "25": ["2032-10-31"], "24": ["2025-10-31"], "23": ["2025-04-30"], "22": ["2024-10-15"], "21": ["2030-10-31"], "20": ["2023-10-17"], "19": ["2023-04-19"], "18": ["2022-10-18"], "17": ["2029-10-31"], "16": ["2021-10-19"], "15": ["2021-04-20"], "11": ["2032-01-31"], "8": ["2030-12-31"] },
  "oracle-jdk": { "27": ["2027-03-31"], "26": ["2026-09-18"], "25": ["2030-09-30", "2033-09-30"], "24": ["2025-09-16"], "23": ["2025-03-18"], "22": ["2024-09-17"], "21": ["2028-09-30", "2031-09-30"], "20": ["2023-09-19"], "19": ["2023-03-21"], "18": ["2022-09-20"], "17": ["2026-09-30", "2029-09-30"], "16": ["2021-09-14"], "15": ["2021-03-16"], "14": ["2020-09-16"], "13": ["2020-03-17"], "12": ["2019-09-17"], "11": ["2023-09-30", "2032-01-31"], "10": ["2018-09-25"], "9": ["2018-03-20"], "8": ["2022-03-31", "2030-12-31"], "7": ["2019-07-31", "2022-07-19"], "6": ["2018-12-31"], "5": ["2009-10-30"], "1.4": ["2008-10-30"], "1.3": ["2006-03-31"], "1.2": ["2003-11-30"], "1.1": ["2002-10-09"], "1.0": ["1996-05-07"] },
  "eclipse-temurin": { "27": ["2027-03-09"], "26": ["2026-09-22"], "25": ["2033-09-30"], "24": ["2025-09-22"], "23": ["2025-03-18"], "22": ["2024-09-17"], "21": ["2031-09-30"], "20": ["2023-09-19"], "19": ["2023-03-31"], "18": ["2022-09-30"], "17": ["2029-01-31"], "11": ["2032-01-31"], "16": ["2021-09-30"], "8": ["2032-12-31"] },
  "rhel": { "10": ["2035-05-31", "2039-05-31"], "9": ["2032-05-31", "2036-05-31"], "8": ["2029-05-31", "2033-05-31"], "7": ["2024-06-30", "2029-05-31"], "6": ["2020-11-30", "2024-06-30"], "5": ["2017-03-31", "2020-11-30"], "4": ["2012-02-29", "2017-03-31"] },
  "centos": { "8": ["2021-12-31"], "7": ["2024-06-30"], "6": ["2020-11-30"], "5": ["2017-03-31"] },
  "centos-stream": { "10": ["2030-05-31"], "9": ["2027-05-31"], "8": ["2024-05-31"] },
  "rocky-linux": { "10": ["2035-05-31"], "9": ["2032-05-31"], "8": ["2029-05-31"] },
  "almalinux": { "10": ["2035-05-31"], "9": ["2032-05-31"], "8": ["2029-05-31"] },
  "oracle-linux": { "10": ["2035-06-30", "2038-06-30"], "9": ["2032-06-30", "2035-06-30"], "8": ["2029-07-31", "2032-07-31"], "7": ["2024-12-31", "2029-07-31"], "6": ["2021-03-31", "2024-12-31"] },
  "amazon-linux": { "2023": ["2029-06-30"], "2": ["2026-06-30"], "2018.03": ["2023-12-31"], "2017.09": ["2023-12-31"], "2017.03": ["2023-12-31"], "2016.09": ["2023-12-31"], "2016.03": ["2023-12-31"], "2015.09": ["2023-12-31"], "2015.03": ["2023-12-31"], "2014.09": ["2023-12-31"], "2014.03": ["2023-12-31"], "2013.09": ["2023-12-31"], "2013.03": ["2023-12-31"], "2012.09": ["2023-12-31"], "2012.03": ["2023-12-31"], "2011.09": ["2023-12-31"], "2010.11": ["2023-12-31"] },
  "ubuntu": { "26.10": ["2027-07-15"], "26.04": ["2031-05-29", "2036-04-23"], "25.10": ["2026-07-09"], "25.04": ["2026-01-15"], "24.10": ["2025-07-10"], "24.04": ["2029-05-31", "2034-04-25"], "23.10": ["2024-07-12"], "23.04": ["2024-01-20"], "22.10": ["2023-07-20"], "22.04": ["2027-06-01", "2032-04-21"], "21.10": ["2022-07-14"], "21.04": ["2022-01-20"], "20.10": ["2021-07-22"], "20.04": ["2025-05-31", "2030-04-23"], "19.10": ["2020-07-06"], "19.04": ["2020-01-23"], "18.10": ["2019-07-18"], "18.04": ["2023-05-31", "2028-04-26"], "17.10": ["2018-07-19"], "17.04": ["2018-01-13"], "16.10": ["2017-07-20"], "16.04": ["2021-04-02", "2026-04-02"], "15.10": ["2016-07-28"], "15.04": ["2016-02-04"], "14.10": ["2015-07-23"], "14.04": ["2019-04-02", "2024-04-02"], "13.10": ["2014-07-17"], "13.04": ["2014-01-27"], "12.10": ["2014-05-16"], "12.04": ["2017-04-28", "2019-04-26"], "11.10": ["2013-05-09"], "11.04": ["2012-10-28"], "10.10": ["2012-04-10"], "10.04": ["2013-05-09"], "9.10": ["2011-04-30"], "9.04": ["2010-10-23"], "8.10": ["2010-04-30"], "8.04": ["2013-05-09"], "7.10": ["2009-04-18"], "7.04": ["2008-10-19"], "6.10": ["2008-04-26"], "6.06": ["2011-06-01"], "5.10": ["2007-04-13"], "5.04": ["2006-10-31"], "4.10": ["2006-04-30"] },
  "debian": { "13": ["2030-06-30", "2035-06-30"], "12": ["2028-06-30", "2033-06-30"], "11": ["2026-08-31", "2031-06-30"], "10": ["2024-06-30", "2029-06-30"], "9": ["2022-07-01", "2027-06-30"], "8": ["2020-06-30", "2025-06-30"], "7": ["2018-05-31", "2020-06-30"], "6": ["2016-02-29"], "5": ["2012-02-06"], "4": ["2010-02-15"], "3.1": ["2008-03-31"], "3.0": ["2006-06-30"], "2.2": ["2003-06-30"], "2.1": ["2000-10-30"], "2.0": ["1999-02-15"], "1.3": ["1998-12-08"], "1.2": ["1997-10-23"], "1.1": ["1996-12-12"] },
  "sles": { "16.1": ["2028-11-30", "2031-11-30"], "16.0": ["2027-11-30", "2030-11-30"], "15.7": ["2031-07-31", "2034-07-31"], "15.6": ["2025-12-31", "2028-12-31"], "15.5": ["2024-12-31", "2027-12-31"], "15.4": ["2023-12-31", "2026-12-31"], "15.3": ["2022-12-31", "2025-12-31"], "15.2": ["2021-12-31", "2024-12-31"], "12.5": ["2024-10-31", "2027-10-31"], "15.1": ["2021-01-31", "2024-01-31"], "12.4": ["2020-06-30", "2023-06-30"], "15.0": ["2019-12-31", "2022-12-31"], "12.3": ["2019-06-30", "2022-06-30"], "12.2": ["2018-03-31", "2021-03-31"], "12.1": ["2017-05-31", "2020-05-31"], "11.4": ["2019-03-31", "2022-03-31"], "12.0": ["2016-06-30", "2019-07-01"], "11.3": ["2016-01-31", "2019-01-30"], "11.2": ["2014-01-31", "2017-01-30"], "10.4": ["2013-07-31", "2016-07-30"], "11.1": ["2012-08-31", "2015-08-30"], "10.3": ["2011-10-11", "2014-10-31"], "11.0": ["2010-12-31", "2010-12-31"], "10.2": ["2010-04-11", "2013-04-10"], "10.1": ["2008-11-30", "2010-12-31"], "10.0": ["2007-12-31", "2007-12-31"] },
  "windows-server": { "2025": ["2034-11-14"], "23h2-ac": ["2026-05-12"], "2022": ["2031-10-14"], "20h2-sac": ["2022-08-09"], "2004-sac": ["2021-12-14"], "1909-sac": ["2021-05-11"], "1903-sac": ["2020-12-08"], "1809-sac": ["2020-11-10"], "2019": ["2029-01-09"], "1803-sac": ["2019-11-12"], "1709-sac": ["2019-04-09"], "2016": ["2027-01-12", "2030-01-08"], "2012-r2": ["2023-10-10", "2026-10-13"], "2012": ["2023-10-10", "2026-10-13"], "2008-r2-sp1": ["2020-01-14", "2023-01-10"], "2008-sp2": ["2020-01-14", "2023-01-10"], "2003-sp2": ["2015-07-14"], "2003-sp1": ["2009-04-14"], "2003": ["2007-04-10"], "2000": ["2010-07-13"] },
  "cos": { "cos-133": ["2028-11-01"], "cos-129": ["2028-07-01"], "cos-125": ["2028-02-01"], "cos-121": ["2027-03-01"], "cos-117": ["2026-09-01"], "cos-113": ["2026-03-01"], "cos-109": ["2025-09-01"], "cos-105": ["2025-03-01"], "cos-101": ["2024-10-01"], "cos-97": ["2024-04-01"], "cos-93": ["2023-10-01"], "cos-89": ["2023-03-01"], "cos-85": ["2022-09-01"], "cos-81": ["2022-01-10"], "cos-77": ["2021-04-01"], "cos-73": ["2020-06-01"], "cos-69": ["2019-12-01"] },
};
/** The products of the table, by their endoflife.date names. */
export const LIFECYCLE_PRODUCTS = Object.keys(LIFECYCLE_TABLE);

type Product = { label: string; basis: string; note?: string; extended?: string };
const PACKAGED = "OS 배포판이 패치하는 패키지라면 배포판의 지원 기간을 따릅니다.";
/** How each product is named ({v} is the cycle), whose dates the table has, and what to know about it. */
export const PRODUCTS: Record<string, Product> = {
  nodejs: { label: "Node.js {v}", basis: "Node.js release schedule", note: PACKAGED },
  php: { label: "PHP {v}", basis: "php.net", note: PACKAGED },
  nginx: { label: "nginx {v}", basis: "nginx.org", note: `nginx는 다음 stable이 나오면 이전 버전의 지원을 끝냅니다(짝수가 stable, 홀수가 mainline). ${PACKAGED}` },
  python: { label: "Python {v}", basis: "python.org", note: PACKAGED },
  tomcat: { label: "Tomcat {v}", basis: "tomcat.apache.org" },
  "apache-http-server": { label: "Apache httpd {v}", basis: "httpd.apache.org", note: PACKAGED },
  dotnet: { label: ".NET {v}", basis: "Microsoft .NET support policy" },
  dotnetfx: { label: ".NET Framework {v}", basis: "Microsoft .NET Framework lifecycle", note: ".NET Framework 4.7 이상은 설치된 Windows의 지원 기간을 따릅니다." },
  "amazon-corretto": { label: "Java {v} (Amazon Corretto)", basis: "Amazon Corretto support calendar" },
  "oracle-jdk": {
    label: "Java {v} (Oracle)", basis: "Oracle Java SE Premier Support", extended: "Oracle Extended Support",
    note: "공급사가 Oracle로 보고된 Java입니다. Oracle의 무료 OpenJDK 빌드(jdk.java.net)도 같은 이름으로 보고되며, 그 빌드는 다음 버전이 나오면 업데이트가 끝납니다.",
  },
  "eclipse-temurin": { label: "Java {v}", basis: "Eclipse Temurin (Adoptium)" },
  rhel: { label: "RHEL {v}", basis: "Red Hat", extended: "ELS, 유료" },
  centos: { label: "CentOS {v}", basis: "CentOS Project" },
  "centos-stream": { label: "CentOS Stream {v}", basis: "CentOS Project" },
  "rocky-linux": { label: "Rocky Linux {v}", basis: "Rocky Enterprise Software Foundation" },
  almalinux: { label: "AlmaLinux {v}", basis: "AlmaLinux OS Foundation" },
  "oracle-linux": { label: "Oracle Linux {v}", basis: "Oracle Linux lifetime support", extended: "Extended Support, 유료" },
  "amazon-linux": { label: "Amazon Linux {v}", basis: "AWS" },
  ubuntu: { label: "Ubuntu {v}", basis: "Canonical", extended: "Ubuntu Pro ESM" },
  debian: { label: "Debian {v}", basis: "Debian security support", extended: "Debian LTS" },
  sles: { label: "SLES {v}", basis: "SUSE", extended: "LTSS, 유료" },
  "windows-server": { label: "Windows Server {v}", basis: "Microsoft lifecycle", extended: "ESU, 유료 보안 업데이트" },
  cos: { label: "Container-Optimized OS {v}", basis: "Google Cloud" },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * One product's endoflife.date answer (https://endoflife.date/api/<product>.json) as the table's rows:
 * eol false is "not announced" (null), eol true without a date is left out (ended, date unknown).
 * Null when the answer does not look like that API: the rows from before stay.
 */
export const cyclesOf = (rows: unknown): Cycles | null => {
  if (!Array.isArray(rows)) return null;
  const cycles: Cycles = {};
  for (const row of rows as unknown[]) {
    if (typeof row !== "object" || row === null) return null;
    const { cycle, eol, extendedSupport } = row as Record<string, unknown>;
    if ((typeof cycle !== "string" && typeof cycle !== "number") || cycle === "" || eol === true) continue;
    if (eol !== false && !(typeof eol === "string" && DATE.test(eol))) return null;
    const end = eol === false ? null : eol;
    cycles[String(cycle)] = typeof extendedSupport === "string" && DATE.test(extendedSupport) ? [end, extendedSupport] : [end];
  }
  return Object.keys(cycles).length > 0 ? cycles : null;
};

const cleanVersion = (version: string) => version.replace(/^(nginx|apache)\//i, "").replace(/^v(?=\d)/i, "").trim();
/** Four numeric parts read as an IP address: "8.0.18.0" is shown as "8.0.18", "21.0.13.1" as "21.0.13+1". */
export const displayVersion = (version: string) => {
  const clean = cleanVersion(version), numbers = clean.split(".");
  if (numbers.length < 4 || !numbers.every((part) => /^\d+$/.test(part))) return clean;
  const build = numbers.slice(3);
  return numbers.slice(0, 3).join(".") + (build.every((part) => Number(part) === 0) ? "" : `+${build.join(".")}`);
};
const parts = (version: string) => cleanVersion(version).split(/[._-]/).filter(Boolean);

const SAME_NAME: Record<string, string> = { NODE_JS: "nodejs", PHP: "php", NGINX: "nginx", PYTHON: "python", APACHE_TOMCAT: "tomcat", APACHE_HTTP_SERVER: "apache-http-server" };
/** The runtimes judged, as OneAgent names them. CLR is left out: the DOTNET entry carries the same version. */
export const RUNTIME_NAMES: Record<string, string> = { JAVA: "Java", NODE_JS: "Node.js", PHP: "PHP", NGINX: "nginx", PYTHON: "Python", APACHE_TOMCAT: "Tomcat", DOTNET: ".NET", APACHE_HTTP_SERVER: "Apache httpd" };

/** Which product's dates apply: Java by its vendor, .NET by Framework or not. `fallback`: another vendor's dates. */
export const productOf = (type: string, edition: string, version: string): { product: string; fallback: boolean } | null => {
  if (type === "DOTNET") return { product: /framework/i.test(edition) || parts(version)[0] === "4" ? "dotnetfx" : "dotnet", fallback: false };
  if (type === "JAVA") {
    if (/corretto|amazon/i.test(edition)) return { product: "amazon-corretto", fallback: false };
    if (/oracle/i.test(edition)) return { product: "oracle-jdk", fallback: false };
    // Temurin's dates for every other build (Debian, Red Hat, Azul, Microsoft, unknown): the vendor's own may differ.
    return { product: "eclipse-temurin", fallback: !/temurin|adoptium|eclipse/i.test(edition) };
  }
  return SAME_NAME[type] ? { product: SAME_NAME[type], fallback: false } : null;
};

const JAVA = new Set(["amazon-corretto", "oracle-jdk", "eclipse-temurin"]);
/** The table's cycle for a version: "1.8.0_392" is Java 8, "10.1.31.0" Tomcat 10.1, ".NET 8.0.11" cycle 8. */
export const cycleOf = (product: string, version: string, reference: LifecycleTable): { cycle: string; listed: boolean } | null => {
  const [major = "", minor, patch] = parts(version);
  if (!/^\d+$/.test(major)) return null;
  const table = reference[product] ?? {};
  const two = minor === undefined ? major : `${major}.${minor}`;
  const [first, second] =
    JAVA.has(product) ? [major === "1" && minor ? minor : major]
    : product === "nodejs" ? [major]
    : product === "dotnetfx" ? (major === "3" ? ["3.5-sp1"] : [two, patch === undefined ? undefined : `${two}.${patch}`])
    : product === "dotnet" || product === "tomcat" ? [two, major]
    : [two];
  // .NET Framework 4.7 and 4.7.2 are both in the table: the longer one is the exact one.
  const hit = (product === "dotnetfx" ? [second, first] : [first, second]).find((candidate) => candidate !== undefined && candidate in table);
  // Not in the table: named as its own line is - ".NET Framework 4.9", "Tomcat 12.0".
  return hit ? { cycle: hit, listed: true } : { cycle: first!, listed: false };
};

const LINUX: [RegExp, string][] = [
  [/Amazon Linux (2023|2)(?!\d)/, "amazon-linux"], [/Amazon Linux AMI (\d{4}\.\d{2})/, "amazon-linux"],
  [/Red Hat Enterprise Linux\D*?(\d+)/, "rhel"], [/CentOS Stream\D*?(\d+)/, "centos-stream"], [/CentOS\D*?(\d+)/, "centos"],
  [/Rocky Linux\D*?(\d+)/, "rocky-linux"], [/AlmaLinux\D*?(\d+)/, "almalinux"], [/Oracle Linux\D*?(\d+)/, "oracle-linux"],
  [/Ubuntu (\d+\.\d+)/, "ubuntu"], [/Debian GNU\/Linux (\d+)/, "debian"],
];
const WINDOWS: Record<string, string> = { "2012 R2": "2012-r2", "2008 R2": "2008-r2-sp1", "2008": "2008-sp2", "2003": "2003-sp2" };
/** A host's OS as the table names it; null for one it has no family for (a desktop Windows). */
export const osOf = (osVersion: string): { product: string; cycle: string } | null => {
  for (const [pattern, product] of LINUX) {
    const cycle = pattern.exec(osVersion)?.[1];
    if (cycle) return { product, cycle };
  }
  const sles = /SUSE Linux Enterprise Server (\d+)(?: SP(\d+))?/.exec(osVersion);
  if (sles) return { product: "sles", cycle: `${sles[1]}.${sles[2] ?? "0"}` };
  const cos = /Container-Optimized OS (\d+)/.exec(osVersion)?.[1];
  if (cos) return { product: "cos", cycle: `cos-${cos}` };
  const windows = /Windows Server (\d{4}(?: R2)?)/.exec(osVersion)?.[1];
  return windows ? { product: "windows-server", cycle: WINDOWS[windows] ?? windows.replace(" R2", "") } : null;
};

/** "Windows Server 2012 R2", ".NET Framework 3.5 SP1": the table's cycle ids as people write them. */
export const labelOf = (product: string, cycle: string) => PRODUCTS[product]!.label.replace("{v}", cycle.replace(/^cos-/, "").replace(/-r2/i, " R2").replace(/-sp(\d)/i, " SP$1"));

const DAY = 86_400_000;
/** Whole days (UTC) from today to the date; 0 on its last day, negative after it. */
export const daysTo = (date: string, now: number) => Math.round((Date.parse(date) - Math.floor(now / DAY) * DAY) / DAY);

/** The cycles supported for more than `days`: the upgrade targets, newest first. */
export const supportedCycles = (cycles: Cycles, now: number, days: number): string[] => {
  const numeric = (cycle: string) => cycle.split(/[.-]/).map((part) => Number(part) || 0);
  const newerFirst = (a: string, b: string) => {
    const x = numeric(a), y = numeric(b);
    const at = [...x, ...y].findIndex((_, index) => (x[index] ?? 0) !== (y[index] ?? 0));
    return at < 0 ? 0 : (y[at] ?? 0) - (x[at] ?? 0);
  };
  return Object.entries(cycles).filter(([, [eol]]) => eol === null || daysTo(eol, now) > days).map(([cycle]) => cycle).sort(newerFirst).slice(0, 3);
};
