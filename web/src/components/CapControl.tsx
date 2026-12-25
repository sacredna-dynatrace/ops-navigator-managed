import React from "react";
import { Select } from "@dynatrace/strato-components/forms";
import { Text } from "@dynatrace/strato-components/typography";
import { FormatListNumberedIcon } from "@dynatrace/strato-icons";

/** Nodes drawn per column in the views that draw all of them by default. 0 means all. */
const CAP_OPTIONS = [0, 10, 20, 30] as const;

/** Each view remembers its own choice, per browser. */
export const readCap = (storageKey: string): number => {
  try {
    const stored = window.localStorage.getItem(storageKey);
    const value = Number(stored);
    return stored !== null && (CAP_OPTIONS as readonly number[]).includes(value) ? value : 0;
  } catch {
    return 0;
  }
};
export const capLabel = (value: number, noun: string) => (value === 0 ? `All ${noun}` : `Top ${value}`);

export const CapControl = ({ value, onChange, storageKey, noun }: { value: number; onChange: (value: number) => void; storageKey: string; noun: string }) => (
  <Select name={storageKey} aria-label={`${noun[0]!.toUpperCase()}${noun.slice(1)} drawn per column`} value={String(value)} onChange={(next) => {
    const count = Number(next);
    if (!(CAP_OPTIONS as readonly number[]).includes(count)) return;
    try { window.localStorage.setItem(storageKey, String(count)); } catch { /* the choice just is not remembered */ }
    onChange(count);
  }}>
    <Select.Trigger>
      <Select.DisplayValue>
        <Select.Prefix><FormatListNumberedIcon /></Select.Prefix>
        <Text as="p">{capLabel(value, noun)}</Text>
      </Select.DisplayValue>
    </Select.Trigger>
    <Select.Content width="220px">
      {CAP_OPTIONS.map((count) => <Select.Option key={count} value={String(count)}>{capLabel(count, noun)} per column</Select.Option>)}
    </Select.Content>
  </Select>
);
