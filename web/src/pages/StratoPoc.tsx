/**
 * Step 0-2 and the connection status page (/poc, "Status" in the header).
 *
 * Renders the Strato pieces the ported pages need - layout, typography, buttons, DataTable, Sheet,
 * Markdown, TimeframeSelector and an XYChart (via the SaaS app's ProblemTrend) - outside AppEngine,
 * next to the BFF's /api/health and the Management Zone list from the real cluster.
 */
import React, { useMemo, useState } from "react";
import type { Timeframe } from "@dynatrace/strato-components/core";
import { Flex } from "@dynatrace/strato-components/layouts";
import { Heading, Paragraph, Text } from "@dynatrace/strato-components/typography";
import { Button } from "@dynatrace/strato-components/buttons";
import { DataTable, type DataTableColumnDef } from "@dynatrace/strato-components/tables";
import { Sheet } from "@dynatrace/strato-components/overlays";
import { Markdown } from "@dynatrace/strato-components/content";
import { TimeframeSelector, TIMEFRAME_SELECTOR_PRESETS } from "@dynatrace/strato-components/filters";
import type { HealthCheck, ManagementZone } from "@opsnav/shared/api-types";
import { api } from "../api/client";
import { loadConfig } from "../api/config";
import { useApi } from "../api/useApi";
import { AiSwitch } from "../components/AiSwitch";
import { ProblemTrend, type TimeRange } from "../components/ProblemTrend";

const HOUR = 3_600_000;

const CheckRow = ({ name, check }: { name: string; check: HealthCheck }) => (
  <>
    <Text>{name}</Text>
    <Text className={`state-${check.state}`}>{check.state}</Text>
    <Text>{check.detail}{check.ms !== undefined ? ` (${check.ms} ms)` : ""}</Text>
  </>
);

/** Sample problems for the chart: no Managed data is needed to see that XYChart renders. */
const sampleProblems = (now: number) =>
  Array.from({ length: 40 }, (_, index) => ({ start: new Date(now - ((index * 37) % 24) * HOUR - index * 60_000).toISOString(), active: index % 5 === 0 }));

const SAMPLE_MARKDOWN = `### 결론
결제 서비스의 **응답시간 증가**가 근본 원인입니다.

- 근거: \`builtin:service.response.time\` p95가 2.1 s → 8.4 s
- 영향: 예약 프런트엔드 사용자 약 1,200명

| 지표 | 이전 | 문제 중 |
| --- | --- | --- |
| p95 | 2.1 s | 8.4 s |`;

export const StratoPoc = () => {
  const health = useApi(api.health);
  const zones = useApi(api.zones);
  const config = useApi(loadConfig, { keepPrevious: true });
  /** Nothing about the AI but its switch, where it is turned off. */
  const showAi = config.data?.aiHidden === false;
  const [timeframe, setTimeframe] = useState<Timeframe | null>(null);
  const [range, setRange] = useState<TimeRange | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [now] = useState(() => Date.now());
  const problems = useMemo(() => sampleProblems(now), [now]);

  const zoneColumns = useMemo<DataTableColumnDef<ManagementZone>[]>(() => [
    { id: "name", header: "Management Zone", accessor: "name", width: "1fr" },
    { id: "id", header: "Settings object id", accessor: "id", width: "2fr" },
  ], []);

  return (
    <section className="page">
      <Flex justifyContent="space-between" alignItems="center">
        <Heading level={1}>연결 상태 · Strato PoC</Heading>
        <Flex gap={8} alignItems="center">
          <TimeframeSelector value={timeframe} onChange={setTimeframe}>
            <TimeframeSelector.Presets>
              {TIMEFRAME_SELECTOR_PRESETS.map((preset) => <TimeframeSelector.PresetItem key={`${preset.from}-${preset.to}`} value={preset} />)}
            </TimeframeSelector.Presets>
          </TimeframeSelector>
          <Button onClick={() => { health.reload(); zones.reload(); }}>다시 확인</Button>
        </Flex>
      </Flex>

      {config.data?.aiSwitch && <>
        <Heading level={2}>AI 기능</Heading>
        <AiSwitch setting={config.data.aiSwitch} onChanged={() => { config.reload(); health.reload(); }} />
      </>}

      <Heading level={2}>BFF 연결</Heading>
      {health.error && <Paragraph className="state-error">/api/health 실패: {health.error}</Paragraph>}
      {health.data && (
        <div className="health-grid">
          <CheckRow name="Managed API" check={health.data.managed} />
          {showAi && <CheckRow name="Managed MCP" check={health.data.mcp} />}
          {showAi && <CheckRow name="Anthropic" check={health.data.anthropic} />}
        </div>
      )}
      {showAi && health.data?.mcp.tools && health.data.mcp.tools.length > 0 && (
        <Paragraph>MCP 도구 {health.data.mcp.tools.length}개: {health.data.mcp.tools.join(", ")}</Paragraph>
      )}

      <Heading level={2}>Management Zones (실제 클러스터)</Heading>
      {zones.error && <Paragraph className="state-error">{zones.error}</Paragraph>}
      <DataTable data={zones.data?.zones ?? []} columns={zoneColumns} rowId={(row) => row.id} sortable fullWidth loading={zones.isLoading}>
        <DataTable.EmptyState>{zones.isLoading ? "읽는 중…" : "Management Zone이 없습니다."}</DataTable.EmptyState>
        <DataTable.Pagination defaultPageSize={10} />
      </DataTable>

      <Heading level={2}>차트 (XYChart, 샘플 데이터)</Heading>
      <ProblemTrend problems={problems} timeframe={{ from: now - 24 * HOUR, to: now }} range={range} onRange={setRange} isLoading={false} />

      {showAi && <>
      <Heading level={2}>Sheet + Markdown</Heading>
      <Flex>
        <Button variant="emphasized" onClick={() => setSheetOpen(true)}>분석 패널 열기</Button>
      </Flex>
      <Sheet title="Claude 분석 (샘플)" show={sheetOpen} onDismiss={() => setSheetOpen(false)} actions={<Button onClick={() => setSheetOpen(false)}>닫기</Button>}>
        <Markdown>{SAMPLE_MARKDOWN}</Markdown>
      </Sheet>
      </>}
    </section>
  );
};
