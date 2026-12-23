/**
 * The contract between the BFF (server/) and the screens (web/). Times are ISO-8601 UTC strings.
 */

export type CheckState = "ok" | "warn" | "error" | "off";

export type HealthCheck = { state: CheckState; detail: string; ms?: number };

export type Health = {
  version: string;
  managed: HealthCheck;
  mcp: HealthCheck & { tools?: string[]; missing?: string[] };
  anthropic: HealthCheck;
};

/** What the browser may know about the configuration: never a token, a key or an internal path. */
export type PublicConfig = {
  version: string;
  environmentName: string;
  uiBase: string;
  aiEnabled: boolean;
  user: string;
};

export type ManagementZone = { id: string; name: string };

/** A list read that stopped at its cap says so, and the screen shows it. */
export type Truncation = { kind: string; count: number; cap: number };

export type ZonesResponse = { zones: ManagementZone[]; truncated: Truncation[] };
