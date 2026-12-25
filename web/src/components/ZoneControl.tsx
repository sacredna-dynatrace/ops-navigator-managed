import React from "react";
import { Select } from "@dynatrace/strato-components/forms";
import type { ManagementZone } from "@opsnav/shared/api-types";

const ALL = "";

/** Narrows the page to one management zone, by name - what the problem selector takes. */
export const ZoneControl = ({ zones, value, onChange }: { zones: ManagementZone[]; value: string | null; onChange: (zone: string | null) => void }) => (
  <Select name="management-zone" aria-label="Management zone" disabled={zones.length === 0} value={value ?? ALL} onChange={(next) => onChange(next || null)}>
    <Select.Trigger placeholder={zones.length === 0 ? "No management zones" : "All management zones"} />
    <Select.Content width="min(360px, 90vw)">
      <Select.Filter />
      <Select.Option value={ALL}>All management zones</Select.Option>
      {zones.map((zone) => <Select.Option key={zone.id} value={zone.name}>{zone.name}</Select.Option>)}
    </Select.Content>
  </Select>
);
