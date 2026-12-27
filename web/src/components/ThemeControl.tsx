import React, { useSyncExternalStore } from "react";
import { Select } from "@dynatrace/strato-components/forms";
import { Text } from "@dynatrace/strato-components/typography";
import { DarkmodeIcon, DesktopIcon, LightmodeIcon } from "@dynatrace/strato-icons";
import { getThemeChoice, setThemeChoice, subscribeTheme, type ThemeChoice } from "../theme/choice";

const CHOICES: { value: ThemeChoice; label: string; Icon: typeof DesktopIcon }[] = [
  { value: "system", label: "System", Icon: DesktopIcon },
  { value: "light", label: "Light", Icon: LightmodeIcon },
  { value: "dark", label: "Dark", Icon: DarkmodeIcon },
];

export const ThemeControl = () => {
  const choice = useSyncExternalStore(subscribeTheme, getThemeChoice);
  const { label, Icon } = CHOICES.find((entry) => entry.value === choice)!;
  return (
    <Select name="theme" aria-label="Theme" value={choice} onChange={(value) => { if (value) setThemeChoice(value); }}>
      <Select.Trigger>
        <Select.DisplayValue>
          <Select.Prefix><Icon /></Select.Prefix>
          <Text as="p">{label}</Text>
        </Select.DisplayValue>
      </Select.Trigger>
      <Select.Content>
        {CHOICES.map((entry) => <Select.Option key={entry.value} value={entry.value}>{entry.label}</Select.Option>)}
      </Select.Content>
    </Select>
  );
};
