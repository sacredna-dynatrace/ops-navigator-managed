import React, { useState } from "react";
import { Switch } from "@dynatrace/strato-components/forms";
import { Paragraph } from "@dynatrace/strato-components/typography";
import type { PublicConfig } from "@opsnav/shared/api-types";
import { api } from "../api/client";
import { formatWhen } from "../pages/blastText";

/** Turns the AI on and off for everyone who uses this app. Kept by the server; the configuration file can rule it out. */
export const AiSwitch = ({ setting, onChanged }: { setting: PublicConfig["aiSwitch"]; onChanged: () => void }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api.setAi(on);
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return <div className="ai-switch">
    <Switch name="ai-enabled" value={setting.on} disabled={busy || setting.locked} onChange={(on) => void change(on)}>AI 기능 사용</Switch>
    <Paragraph className="ai-switch-note">
      {setting.locked
        ? "설정 파일(config/app.yaml의 ai.enabled: false)에서 꺼서 화면에서는 켤 수 없습니다."
        : "끄면 모든 사용자의 화면에서 \"Claude로 분석\" 버튼이 사라지고, 진행 중인 분석도 중단됩니다. 외부 AI에 연결할 수 없는 환경에서 끄세요."}
      {!setting.locked && setting.at && ` 마지막 변경: ${formatWhen(setting.at)}, ${setting.by}.`}
    </Paragraph>
    {error && <div className="state-error" role="alert">바꾸지 못했습니다: {error}</div>}
  </div>;
};
