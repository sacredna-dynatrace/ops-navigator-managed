/**
 * Management Zones: the Managed counterpart of the SaaS app's segments (docs/design.md §5.1).
 * Read from Settings 2.0 (`builtin:management-zones`, token scope `settings.read`). Screens filter by
 * zone name (`mzName("…")` in entity selectors, `managementZones("…")` in problem selectors).
 */
import type { ManagementZone, ZonesResponse } from "@opsnav/shared/api-types";
import type { DtClient } from "./client.js";

type SettingsObject = { objectId: string; value?: { name?: string } };

const ZONE_CAP = 500;

export const readZones = async (dt: DtClient): Promise<ZonesResponse> => {
  const page = await dt.pages<SettingsObject>(
    "/api/v2/settings/objects",
    { schemaIds: "builtin:management-zones", fields: "objectId,value", pageSize: ZONE_CAP },
    "items",
    ZONE_CAP,
  );
  const zones: ManagementZone[] = page.items
    .filter((item) => typeof item.value?.name === "string")
    .map((item) => ({ id: item.objectId, name: item.value!.name! }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { zones, truncated: page.truncated ? [{ kind: "zones", count: zones.length, cap: ZONE_CAP }] : [] };
};
