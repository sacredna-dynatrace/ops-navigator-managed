# ops-navigator-managed 상세 설계안 (Step 0 · Step 1 · Step 2)

- 작성일: 2026-12-23
- 원본: `C:\tools\custom_apps\ops-navigator` (Dynatrace SaaS AppEngine 앱, app.version 1.0.139)
- 상태: 승인됨 (2026-12-23). Step 0과 Step 1 완료, Step 2 진행 중 (2026-12-25). ✅ 표시는 원본 코드나 공식 문서로 확인한 사실, 🔍 표시는 PoC에서 실측으로 확정할 항목이다.

---

## 1. 목표와 범위

### 1.1 목표
Dynatrace **Managed** 환경에서 ops-navigator의 핵심 분석 기능을 쓸 수 있게 한다.
- AppEngine, Grail, DQL, AutomationEngine, Assist 없이 동작한다.
- AI 분석은 **사용자의 Anthropic API 키로 호출하는 Claude**와 **Dynatrace Managed MCP 서버**로 구현한다.

### 1.2 범위

| 구분 | 포함 | 제외 |
|---|---|---|
| 페이지 | Blast radius, Topology(트래픽 맵, Infra 맵, 서비스 흐름), Security | Automation, Starfield |
| AI | 문제 분석(Blast radius), 노드 분석(Topology), 시그널 분석(Security), 이어 묻기 | 워크플로 기반 자동 분석(SRE agent), 예약 리포트 |
| 기타 | Management Zone 필터, 태그 필터, 딥링크 | 워크플로, bizevents, Davis Analyzer(forecast), Notebook 저장, Settings 위젯 |

### 1.3 단계
| 단계 | 내용 | 이 문서의 상세 범위 |
|---|---|---|
| **Step 0** | 저장소 골격, BFF, Managed API 연결, MCP 연결, Strato 단독 렌더링 검증 | ✔ |
| **Step 1** | Blast radius 전체와 Claude 문제 분석(MCP 도구 사용) | ✔ |
| **Step 2** | Topology와 노드 분석 | ✔ (§15) |
| **Step 3** | Security: 로그 신호와 처리 상태, S/W 수명주기, 신호 분석 | ✔ (§16) |

---

## 2. 아키텍처

```
┌──────────── Browser ────────────┐
│ React 18 + Strato (Vite 빌드)   │
│  - 페이지: BlastRadius, ...      │
│  - fetch /api/*, SSE /api/ai/*   │
└───────────────┬─────────────────┘
                │ HTTP (사내 리버스 프록시/SSO 뒤)
┌───────────────▼──────────────────────────────────────────┐
│ BFF (Node 20+, Fastify, TypeScript)                       │
│  ├─ static: web 빌드 결과 서빙                             │
│  ├─ dt/    Managed API 클라이언트 (토큰·캐시·rate limit)  │
│  ├─ domain/ 화면용 데이터 조립 (problems, blast graph …)  │
│  ├─ ai/    Claude 루프 · MCP 클라이언트 · 도구 · 가드     │
│  └─ store/ SQLite (대화 이력, AI 사용량, 이후 트리아지)   │
└──────┬─────────────────────┬──────────────────────┬───────┘
       │ HTTPS               │ stdio                │ HTTPS (프록시 가능)
┌──────▼───────┐   ┌─────────▼───────────────┐   ┌──▼────────────────┐
│ Managed API  │◄──│ dynatrace-managed-mcp   │   │ api.anthropic.com │
│ /e/{env}/api │   │ (자식 프로세스, 읽기전용)│   │ (Claude)          │
└──────────────┘   └─────────────────────────┘   └───────────────────┘
```

### 2.1 설계 원칙
1. **UI 데이터와 AI 데이터를 분리한다.** 화면의 그래프와 표는 BFF가 Managed API를 직접 호출해 결정적으로 만든다. MCP는 Claude 전용이다.
2. **비밀은 BFF에만 둔다.** Anthropic API 키와 Managed API 토큰은 서버 환경변수로만 주입하고, 브라우저 번들과 응답에 절대 넣지 않는다.
3. **원본의 순수 로직은 재사용한다.** 그래프 레이아웃, 문제 해석(origin 판정), 마스킹 같은 플랫폼 무관 코드는 `shared/`로 옮긴다.
4. **MCP 서버를 교체할 수 있게 한다.** Claude에 노출하는 도구는 `ai/tools/` 레지스트리를 거친다. MCP 도구에 문제가 생기면 같은 이름의 도구를 직접 구현해 갈아 끼운다.

### 2.2 기술 선택

| 영역 | 선택 | 이유 |
|---|---|---|
| 웹 | React 18, React Router 6, Vite, Strato | 원본 컴포넌트 재사용. Strato는 Apache-2.0 ✅ |
| 런타임 | **Node 26 LTS** (≥26.12.1) | MCP 서버 2.x의 요구 사항 ✅ (`engines.node >=26.12.1 <27`). BFF와 Docker 이미지를 같은 버전으로 맞춤 |
| BFF | Fastify 5, TypeScript, 내장 `fetch` | SSE와 스트리밍이 간단하고, 스키마 검증이 내장됨. 프록시는 `NODE_USE_ENV_PROXY=1` |
| AI | `@anthropic-ai/sdk`, `@modelcontextprotocol/sdk` | 공식 SDK. MCP 변환 헬퍼 `mcpTools()`를 제공 ✅ |
| 검증 | `zod` | 도구 입력과 API 응답 검증 |
| 저장소 | SQLite (Node 내장 `node:sqlite`) | 단일 서버, 운영 부담 최소. 네이티브 빌드가 없어 Windows와 Docker 모두 간단 |
| 패키지 | npm workspaces (`web`, `server`, `shared`) | 한 저장소, 한 번의 빌드 |
| 배포 | Docker 이미지 하나 (Node + 빌드된 web + MCP 패키지 포함) | 폐쇄망 대응 |

---

## 3. 저장소 구조

```
ops-navigator-managed/
├─ package.json                 # workspaces: web, server, shared
├─ docs/
│  ├─ design.md                 # 이 문서
│  └─ managed-api-notes.md      # 실측 노트 — 원본 dynatrace-query-notes.md의 Managed판
├─ config/
│  ├─ app.example.yaml          # BFF 설정 예시 (§9)
│  └─ dt-config.example.yaml    # MCP 서버 설정 예시
├─ shared/src/
│  ├─ problem.ts                # AnalysisProblem 타입, origin 판정 (원본 problemAnalysis.ts에서 DQL 제거)
│  ├─ blastLayout.ts            # 원본 BlastRadiusGraph의 buildBlastLayout (순수 함수)
│  ├─ mask.ts                   # IPv4·URL 쿼리 마스킹 (원본 agentVerdict 로직)
│  └─ api-types.ts              # BFF ↔ web 계약 타입
├─ server/src/
│  ├─ index.ts                  # Fastify 부트스트랩, static 서빙
│  ├─ config.ts                 # app.yaml + env 로딩·검증
│  ├─ dt/
│  │  ├─ client.ts              # fetch 래퍼: 인증 헤더, 재시도, 429 처리, 동시성 제한
│  │  ├─ cache.ts               # TTL 캐시 (엔티티 5분, 문제 30초 등)
│  │  ├─ problems.ts            # /api/v2/problems
│  │  ├─ entities.ts            # /api/v2/entities (+관계 확장, 페이지네이션)
│  │  ├─ metrics.ts             # /api/v2/metrics/query
│  │  └─ links.ts               # 클래식 UI 딥링크 생성
│  ├─ domain/
│  │  ├─ blastRadius.ts         # 문제 목록·그래프·요약 조립
│  │  └─ zones.ts               # Management Zone 목록
│  ├─ ai/
│  │  ├─ claude.ts              # Anthropic 클라이언트, 모델 설정
│  │  ├─ loop.ts                # 스트리밍 수동 루프 (§6.4)
│  │  ├─ mcp.ts                 # MCP 자식 프로세스 수명주기, listTools
│  │  ├─ tools/registry.ts      # 기능별 허용 도구, 결과 가공 훅
│  │  ├─ tools/shape.ts         # 도구 결과 축약·마스킹
│  │  ├─ prompts/playbook.ts    # Managed 플레이북 (시스템 프롬프트)
│  │  ├─ prompts/problem.ts     # 문제 분석 첫 메시지
│  │  └─ guard.ts               # 사용량 한도, 호출 수 상한
│  ├─ store/db.ts               # SQLite 스키마와 접근 함수
│  └─ routes/
│     ├─ health.ts
│     ├─ zones.ts
│     ├─ blast.ts
│     └─ ai.ts
└─ web/src/
   ├─ main.tsx, App.tsx         # AppRoot, 라우팅 (/blast-radius, /topology, /security)
   ├─ api/                      # BFF 호출 함수, SSE 클라이언트
   ├─ pages/BlastRadius.tsx
   └─ components/               # 원본에서 이식: BlastRadiusGraph, ProblemTrend, RefreshControl, TagControl …
      └─ AiPanel.tsx            # 신규: Claude 답변 스트리밍, 도구 호출 진행, 이어 묻기
```

---

## 4. BFF API 명세

모든 응답은 JSON이다. 시간은 ISO-8601 UTC 문자열이고, 시간 범위는 `from`과 `to` 쿼리로 받는다. Managed API 상대 표기(`now-2h`)도 허용한다(`/api/topology/*`는 제외, §15.2).

### 4.1 공통
| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/health` | BFF, Managed API, MCP, Anthropic 연결 상태 (§7.4) |
| GET | `/api/health/live` | 프로세스 생존만 확인 (LB 헬스체크용, 인증 없음) |
| GET | `/api/config` | 브라우저에 공개해도 되는 설정만: 환경 이름, 클래식 UI base URL, AI 사용 가능 여부 |
| GET | `/api/zones` | Management Zone 목록 `{id, name}[]` (원본 세그먼트 선택기 대체). Settings 2.0에서 읽고, 화면은 이름으로 거른다(`mzName("…")`) |
| GET | `/api/tags` | 서비스 태그 후보 (원본 `useServiceTagOptions` 대체) |

### 4.2 Blast radius
| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/blast/problems?from&to&zone&tags&status` | 문제 목록 (`AnalysisProblem[]`)과 잘림 여부 |
| GET | `/api/blast/problems/:problemId` | 문제 상세: 설명, evidence, 영향 사용자 수, 댓글 |
| GET | `/api/blast/problems/:problemId/graph` | 근본 원인 중심 의존 그래프 (`BlastGraph`) |

```ts
// shared/src/api-types.ts (요지)
// shared/src/blastLayout.ts, api-types.ts
type BlastGraph = {
  direction: "callers" | "callees";                // callees: 중심이 웹·모바일 앱일 때
  nodes: { id: string; name: string; kind: "root" | "service" | "frontend" | "entity"; ring: number; parent: string | null;
           affected: boolean; relation: "calls" | "runs on" | "affected" | "event"; link: string | null }[];
  hidden: number[];                                 // 고리마다 다 그리지 못한 노드 수
  shared: { id: string; name: string; callers: number }[];
  truncated: { kind: string; count: number; cap: number }[];
};
```

### 4.3 AI (SSE)
| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | `/api/ai/problem/:problemId` | 문제 분석 시작. 본문 `{language, timeZone}`. 응답은 `text/event-stream` |
| GET, POST | `/api/ai/node/:entityId` | 노드의 마지막 분석, 노드 분석 시작 (§15.2) |
| GET, POST | `/api/ai/security` | 보안 신호의 마지막 분석(`?key=`), 신호 분석 시작 (§16.6) |
| POST | `/api/ai/conversations/:id/messages` | 이어 묻기. 본문 `{text}`. 응답은 SSE |
| GET | `/api/ai/problem/:problemId` | 최근 24시간 안의 마지막 분석. 없으면 `conversation: null` |
| GET | `/api/ai/conversations/:id` | 대화 기록. 진행 중(`running`)이면 화면이 3초마다 다시 읽는다 |
| POST | `/api/ai/conversations/:id/cancel` | 진행 중인 분석 중단 (AbortController) |
| GET | `/api/ai/usage` | 오늘과 이번 달 사용량 (토큰, 추정 비용) |

SSE 이벤트 형식:
```
event: conversation   data: {"id":"c_…"}
event: tool           data: {"name":"dynatrace_managed_get_problem_details","summary":"P-2612345","phase":"start"}
event: tool           data: {"name":"…","phase":"end","ok":true,"bytes":18234,"truncated":true}
event: note           data: {"text":"호출하는 서비스를 확인합니다"}
event: text           data: {"delta":"근본 원인은 …"}
event: done           data: {"stopReason":"end_turn","usage":{"input":31200,"cacheRead":9800,"output":2100},"costUsd":0.19,"toolCalls":7}
event: error          data: {"code":"budget_exceeded","message":"…"}
```
모든 `data`에는 이벤트 이름과 같은 `type`이 들어 있다(타입은 `shared/src/api-types.ts`의 `AiEvent`). `note`는 도구 호출 사이에 Claude가 남기는 진행 설명이다.
분석은 브라우저 연결이 아니라 대화에 속한다. 패널을 닫아도 계속되고, 다시 열면 이어서 보인다. 같은 문제를 분석하는 중에 또 요청하면 409와 진행 중인 대화 ID를 돌려준다. 한도 초과는 429, MCP 미준비는 503이다.

`tool` 이벤트는 화면에 "조회 중: 문제 상세 → 서비스 관계 → 응답시간 지표…"처럼 진행 상황을 보여 주는 데 쓴다. 원본 NodeAnalyze의 "수집 중 n/m" 표시와 같은 역할이다.

---

## 5. 데이터 계층: Managed API 매핑

### 5.1 원본 DQL 소스와 Managed API 대응

| 원본 (DQL) | Managed API | 비고 |
|---|---|---|
| `fetch dt.davis.problems` | `GET /api/v2/problems?from&to&problemSelector&fields=+evidenceDetails,+impactAnalysis,+recentComments` | `problemSelector`: `status("open")`, `managementZones("…")`, `entityTags("…")` ✅ |
| 문제 하나 | `GET /api/v2/problems/{problemId}` | `rootCauseEntity`, `affectedEntities`, `impactedEntities`, `impactAnalysis.impacts[].estimatedAffectedUsers` |
| `fetch dt.entity.service` | `GET /api/v2/entities?entitySelector=type(SERVICE)&fields=+fromRelationships,+toRelationships,+tags,+managementZones` | `nextPageKey` 페이지네이션 |
| `smartscapeEdges calls` | 엔티티의 `fromRelationships.calls` / `toRelationships.calls` | 서비스↔서비스, 애플리케이션→서비스 🔍 |
| 서비스→프로세스→호스트 | `fromRelationships.runsOn`(PROCESS_GROUP), `runsOnHost`(HOST) 🔍 | 관계 이름은 PoC에서 `entityTypes/{type}`로 확정 |
| `smartscapeNodes K8S_*` | `type(CLOUD_APPLICATION)`, `CLOUD_APPLICATION_NAMESPACE`, `KUBERNETES_CLUSTER` 🔍 | 클래식 K8s 엔티티 모델 |
| `smartscapeNodes FRONTEND` | `type(APPLICATION)`, `MOBILE_APPLICATION`, `CUSTOM_APPLICATION` | |
| 세그먼트 | Management Zone (`mzSelector`, `managementZones(...)`) | 원본 세그먼트 UI를 MZ 선택으로 교체 |
| `timeseries` | `GET /api/v2/metrics/query?metricSelector&entitySelector&from&to&resolution` | 키 매핑은 §5.2 |
| `fetch dt.davis.events` | `GET /api/v2/events?eventSelector&entitySelector` | Step 1에서는 AI 도구로만 사용 |
| `fetch logs` | `GET /api/v2/logs/search`, `/aggregate` (Log Monitoring classic) 🔍 | Step 1에서는 AI 도구로만 사용 |
| `fetch spans` | **없음** | 노드 분석의 실패 트레이스 근거는 제외 |
| `fetch user.events` | USQL `GET /api/v1/userSessionQueryLanguage/table` 🔍 | Step 2 이후, 필요할 때만 |
| `intents` 링크 | 클래식 UI 딥링크 (§5.3) | |

### 5.2 메트릭 키 매핑 (원본 사용 빈도순)

원본의 남길 코드에서 추출한 키다(약 40종). 🔍 항목은 Step 0에서 MCP의 `dynatrace_managed_list_available_metrics`로 대상 클러스터에 존재하는지 확인한다.

| 원본 DQL 키 | Managed 메트릭 셀렉터 (후보) | 단위·주의 |
|---|---|---|
| `dt.service.request.count` | `builtin:service.requestCount.total` | |
| `dt.service.request.response_time` (p50, p95) | `builtin:service.response.time:percentile(50)` / `(95)` | µs. percentile 지원 🔍 |
| `dt.service.request.failure_count` | `builtin:service.errors.total.count` | |
| `dt.service.request.failure_rate` | `builtin:service.errors.total.rate` | % |
| `dt.host.cpu.usage` | `builtin:host.cpu.usage` | % |
| `dt.host.memory.usage` | `builtin:host.mem.usage` | % |
| `dt.host.disk.used.percent` | `builtin:host.disk.usedPct` | 디스크 차원 포함 |
| `dt.host.disk.used` / `avail` | `builtin:host.disk.used` / `builtin:host.disk.avail` | bytes |
| `dt.host.disk.util_time` | `builtin:host.disk.utilTime` | |
| `dt.host.net.nic.bytes_rx` / `tx` | `builtin:host.net.nic.bytesRx` / `bytesTx` | |
| `dt.host.net.nic.link_util_rx` | `builtin:host.net.nic.linkUtilRx` 🔍 | |
| `dt.process.cpu.usage` | `builtin:tech.generic.cpu.usage` | 프로세스 그룹 인스턴스 단위 |
| `dt.process.memory.working_set_size` | `builtin:tech.generic.mem.workingSetSize` | |
| `dt.process.memory.usage` | `builtin:tech.generic.mem.usage` | |
| `dt.kubernetes.container.cpu_usage` | `builtin:kubernetes.workload.cpu_usage` 🔍 | 워크로드 단위로 집계됨 |
| `dt.kubernetes.container.memory_working_set` | `builtin:kubernetes.workload.memory_working_set` 🔍 | |
| `dt.kubernetes.container.limits_cpu` / `requests_cpu` | `builtin:kubernetes.workload.limits_cpu` / `requests_cpu` 🔍 | |
| `dt.kubernetes.container.limits_memory` / `requests_memory` | `builtin:kubernetes.workload.limits_memory` / `requests_memory` 🔍 | |
| `dt.kubernetes.pods`, `workload.pods_desired` | `builtin:kubernetes.pods`, `builtin:kubernetes.workload.pods_desired` 🔍 | |
| `dt.kubernetes.node.cpu_allocatable` / `memory_allocatable` | `builtin:kubernetes.node.cpu_allocatable` / `memory_allocatable` 🔍 | |
| `dt.frontend.request.count`, `error.count`, `request.duration`, `user_action.duration` | `builtin:apps.web.*` 계열 🔍 | 키가 있는 것은 확인함. 뜻이 원본과 같은지는 쓰는 화면에서 확인 (§15.4) |
| `dt.frontend.session/user.active.estimated_count` | `builtin:apps.web.activeSessions` 계열 🔍 | 〃 |

Step 1(Blast radius)이 화면에 직접 쓰는 것은 문제, 엔티티, 관계뿐이고 **메트릭은 쓰지 않는다**. 키 확인 결과는 §15.4에 있다.

### 5.3 딥링크 (`server/src/dt/links.ts`)
원본 `TileLinks.ts`는 SaaS 앱 경로(`/ui/apps/dynatrace.services/...`)를 쓴다. 이를 클래식 UI 해시 경로로 바꾼다. 🔍 대상 Managed 버전에서 각 경로가 열리는지 확인한다.

| 대상 | 경로 |
|---|---|
| 문제 | `{base}/#problems/problemdetails;pid={problemId}` |
| 서비스 | `{base}/#newservices/serviceOverview;id={SERVICE-…}` |
| 호스트 | `{base}/#newhosts/hostdetails;id={HOST-…}` |
| 프로세스 그룹 | `{base}/#processgroupdetails;id={PROCESS_GROUP-…}` |
| 애플리케이션 | `{base}/#uemapplications/uemappmetrics;uemapplicationId={APPLICATION-…}` |
| 기본값 | `{base}/#entity;id={id}` 🔍 (모든 엔티티에 통하는 경로가 있으면 이걸로 통일) |

`{base}` = `https://{cluster}/e/{environmentId}`. 시간 범위는 `;gtf=c_{fromMs}_{toMs}`를 덧붙인다. 🔍

### 5.4 Managed API 클라이언트 규칙 (`dt/client.ts`)
- 인증 헤더는 `Authorization: Api-Token {token}`. 토큰은 `DT_API_TOKEN` 환경변수로만 받는다.
- 동시 요청은 최대 6개로 제한한다(p-limit). 429를 받으면 `Retry-After`를 따르고 최대 3회 재시도한다.
- 목록 API는 `nextPageKey`로 끝까지 읽되, 기능별 상한(cap)을 두고 **잘렸으면 응답에 `truncated`로 알린다**. 원본 notes §2의 "잘림은 조용히 일어나므로 UI가 알려야 한다" 원칙을 유지한다.
- 캐시: 엔티티와 관계 5분, 문제 목록 30초, 문제 상세 60초, MZ 목록 10분.
- 필요한 토큰 스코프(Step 0·1): `problems.read`, `entities.read`, `metrics.read`, `events.read`, `logs.read`, `securityProblems.read`, `slo.read`, `DataExport`. 이 중 `DataExport`는 MCP의 `get_environments_info`가 요구한다(이슈 #68).
  - 화면용 토큰과 MCP용 토큰은 **분리**한다. MCP용은 위 스코프만, 화면용은 `problems.read`, `entities.read`, `metrics.read`, `settings.read`(Management Zone 목록, Settings 2.0 `builtin:management-zones`), `logs.read`(Security 화면, Step 3부터)만 준다.

### 5.5 Blast radius 그래프 조립 (`domain/blastRadius.ts`, `shared/src/blastLayout.ts`)
문제마다 관계를 따라가며 호출하지 않는다. 서비스 전체와 그 관계를 **한 번에 읽어 5분간 캐시**하고(`dt/topology.ts`), 그래프는 메모리에서 조립한다.
1. 문제 상세에서 `rootCauseEntity`와 `affectedEntities`를 얻는다.
2. origin을 판정한다: 근본 원인이 있으면 `root`, 없고 영향 엔티티가 하나면 `self`, 여러 개면 `events`. `events`면 의존 관계를 펼치지 않는다.
3. 중심의 종류에 따라 첫 고리를 정한다.
   - 서비스: 이 서비스를 **호출하는** 서비스.
   - 호스트, 프로세스, 쿠버네티스 워크로드·네임스페이스·클러스터: 여기서 **실행되는** 서비스.
   - 웹·모바일 앱: 앱이 **호출하는** 서비스. 앱을 호출하는 쪽은 없으므로 방향을 반대로 잡는다. 고리는 3개까지다.
4. 앱이 중심이 아니면 고리를 하나 더 넓히고(호출하는 쪽), 가장 바깥에 이 서비스들을 호출하는 앱을 둔다.
5. 고리 하나에 노드는 14개까지 그리고, 나머지는 "+N more"로 알린다. Davis가 지목한 노드를 먼저 그린다.
6. 영향 엔티티 집합에 들어 있으면 `affected=true`(빨간 노드)로 표시한다.

관계는 최근 7일을 읽고, 더 오래된 문제는 30일, 90일, 365일로 넓힌다. API 호출은 캐시가 비었을 때 문제 하나당 5회다(목표 20회 이하).

---

## 6. AI 계층: Claude + Dynatrace Managed MCP

### 6.1 모델 설정 (`ai/claude.ts`)
| 항목 | 값 | 비고 |
|---|---|---|
| 모델 | `claude-opus-5-5` | 설정 파일에서 바꿀 수 있음 |
| thinking | 생략 (adaptive가 기본) | Opus 5.5에서는 끌 수 없음 |
| effort | 문제 분석 `high`, 이어 묻기 `medium` | Opus 5.5의 기본값은 `medium`이므로 명시함 |
| 이어 묻기의 effort 변경 | 대화 중간의 `role: "system"` 메시지 (`mid-conversation-output-config-2026-07-01`) | 요청의 `effort`를 바꾸면 프롬프트 캐시가 무효가 되므로 대화 내내 `high`로 두고 메시지로 낮춘다 |
| 진행 설명 | `thinking.display: "updates"` (`thinking-display-updates-2026-08-18`) | 추론 내용은 받지 않고 진행 설명만 받는다 |
| max_tokens | 64000 (스트리밍) | |
| fallbacks | `betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"` | 안전 분류기가 거절하면 서버가 자동으로 다른 모델로 재시도 |
| 프롬프트 캐시 | 시스템 프롬프트(도구 정의 포함)와 대화 끝, 두 곳에 `cache_control` | 순서는 tools → system → messages. 바뀌는 값(시각, 문제 ID)은 messages에만 둠 |
| 인증 | `ANTHROPIC_API_KEY` 환경변수 | 로컬 개발은 `ant auth login`으로 대체 가능 |
| 네트워크 | `HTTPS_PROXY`가 있으면 SDK `fetchOptions`/dispatcher로 프록시 설정 🔍 | |

### 6.2 MCP 클라이언트 (`ai/mcp.ts`)
- BFF가 시작할 때 MCP 서버를 **자식 프로세스(stdio)** 로 하나 띄우고 재사용한다.
  - 명령: `node node_modules/@dynatrace-oss/dynatrace-managed-mcp-server/...`. 런타임에 `npx`로 내려받지 않고, **의존성으로 버전을 고정해 Docker 이미지에 포함**한다(폐쇄망 대응).
  - 환경변수: `DT_CONFIG_FILE=config/dt-config.yaml`, `DT_MCP_TOKEN`(설정 파일에서 `${DT_MCP_TOKEN}`으로 참조), `LOG_OUTPUT=stderr-all`, `DT_MCP_RATE_LIMIT_MAX_CALLS=40`, `DT_MCP_RATE_LIMIT_WINDOW_MS=20000`.
- 시작 시 `listTools()` 결과를 메모리에 두고, 허용 목록(§6.3)과 대조해 **없는 도구가 있으면 `/api/health`에 경고**를 띄운다.
- 프로세스가 죽으면 지수 백오프로 재시작한다. 재시작 중 들어온 AI 요청은 `mcp_unavailable` 오류로 즉시 끝낸다.

```yaml
# config/dt-config.example.yaml (MCP 서버용)
- alias: prod
  apiEndpointUrl: https://managed.example.com/     # 클러스터 기본 URL만. /e/{environmentId}는 MCP 서버가 붙인다 ✅ (2.0.0 changelog)
  environmentId: abcd-1234
  apiToken: ${DT_MCP_TOKEN}
  # httpsProxyUrl: http://proxy:8080
```
MCP 서버는 의존성 `@dynatrace-oss/dynatrace-managed-mcp-server@2.0.0`으로 고정한다(2.0.0부터 설정 파일의 `${VAR}`가 비어 있으면 시작하지 않는다).

### 6.3 도구 허용 목록 (`ai/tools/registry.ts`)
기능별로 필요한 도구만 노출해 도구 정의 토큰을 줄이고 엉뚱한 조회를 막는다(이름 앞의 `dynatrace_managed_`는 생략).

| 도구 | 문제 분석 (Step 1) | 노드 분석 (Step 2) | Security (Step 3) |
|---|:-:|:-:|:-:|
| `get_problem_details`, `list_problems` | ✔ | ✔ | ✔ |
| `get_entity_details`, `get_entity_relationships`, `discover_entities` | ✔ | ✔ | ✔ |
| `query_metrics_data`, `get_metric_details` | ✔ | ✔ | ✔ |
| `list_available_metrics` | ✔ (이름 확인용) | ✔ | ✔ |
| `list_events`, `get_event_details` | ✔ | ✔ | ✔ |
| `query_logs` | ✔ | ✔ | ✔ |
| `list_security_problems`, `get_security_problem_details` | | | ✔ |
| `list_slos`, `get_slo_details` | (선택) | | |
| `list_entity_types`, `get_entity_type_details`, `get_environments_info` | ✗ | ✗ | ✗ |

직접 만드는 도구(MCP에 없는 것):
| 도구 | 용도 | 단계 |
|---|---|---|
| `get_blast_graph` | BFF가 조립한 의존 그래프(§5.5)를 그대로 넘김. Claude가 관계를 하나씩 다시 탐색하지 않게 함 | Step 1 |

노드 분석에는 `get_blast_graph`를 주지 않는다. 이웃은 첫 메시지에 들어 있다. RUM 세션 조회(`usql_query`)는 만들지 않았다.

### 6.4 실행 루프 (`ai/loop.ts`)
SDK의 Tool Runner 대신 **스트리밍 수동 루프**를 쓴다. 다음 제어가 필요하기 때문이다.
- 도구 호출마다 SSE `tool` 이벤트를 보낸다.
- 결과를 축약하고 마스킹한다.
- 호출 수와 비용 상한을 둔다.
- 중단(abort)을 처리한다.

MCP 도구 정의는 `listTools()`의 `inputSchema`를 그대로 Claude 도구 정의로 옮긴다. 실행은 `mcp.callTool()`로 한다.

```ts
// 요지 — 실제 구현은 SDK 문서(typescript/claude-api/tool-use.md, Streaming Manual Loop)를 따른다
for (let turn = 0; turn < LIMITS.maxTurns; turn++) {
  const stream = anthropic.beta.messages.stream({
    model, max_tokens: 64000, output_config: { effort },
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    system: [{ type: "text", text: PLAYBOOK, cache_control: { type: "ephemeral" } }],
    tools: toolDefs,            // 마지막 도구에 cache_control
    messages,
  }, { signal: abort.signal });
  stream.on("text", (delta) => sse("text", { delta }));
  const msg = await stream.finalMessage();
  usage.add(msg.usage);
  messages.push({ role: "assistant", content: msg.content });   // content 전체를 그대로 보존 (thinking 블록 포함)

  if (msg.stop_reason === "refusal") { sse("error", { code: "refusal" }); break; }
  if (msg.stop_reason !== "tool_use") break;

  const calls = msg.content.filter((b) => b.type === "tool_use");
  const results = await Promise.all(calls.map((c) => runTool(c)));  // 병렬 실행, 결과는 한 user 메시지로
  messages.push({ role: "user", content: results });
  guard.check(usage, toolCallCount);                                  // 초과하면 마지막 요약 턴을 요청하고 종료
}
```

규칙:
- `assistant` 메시지는 **응답의 `content` 전체를 수정 없이** 이력에 넣는다. thinking 블록을 지우거나 고치면 다음 턴에서 오류가 날 수 있다.
  - 예외는 하나다. 응답 도중에 다른 모델로 넘어간(fallback) 경우, API 규칙에 따라 마지막 `fallback` 블록 앞의 thinking과 도구 호출을 뺀다(`replayable`).
- 한 턴의 모든 `tool_result`는 **하나의 user 메시지**로 보낸다. 실패한 도구는 `is_error: true`로 결과를 보내고, 빠뜨리지 않는다.
- 도구 입력은 `zod`나 JSON Schema로 검증한 뒤 실행한다. `from`/`to`가 24시간을 넘으면 거부하고 오류로 알린다(플레이북과 같은 규칙). `list_problems`와 `discover_entities`는 반복 여부를 보기 위해 31일까지 허용한다.
- `environment_alias`는 도구 정의에서 빼고 BFF가 채운다. 값은 `config/dt-config.yaml`에서 `managed.apiBase`와 환경 ID가 같은 항목의 `alias`다.
- **상한 (`guard.ts`, 설정 가능):** 분석 한 건당 도구 호출 25회, 턴 12회, 입력 토큰 40만. 사용자 하루 20건, 월 비용 US$50. 초과가 임박하면 "지금까지 근거로 결론을 내라"는 시스템 메시지를 덧붙이고, 그래도 도구를 부르면 `tool_choice: none`으로 답하게 한다. 하루 건수에는 분석과 이어 묻기를 모두 센다. 하루와 한 달의 기준은 UTC다(한국 시간 오전 9시에 바뀐다).

### 6.5 도구 결과 가공 (`ai/tools/shape.ts`)
| 도구 | 가공 |
|---|---|
| `query_metrics_data` | 시계열 점이 120개를 넘으면 여러 점을 묶어 평균/최대로 줄인다. 각 시리즈에 min/avg/max/last 요약을 붙이고, 시각을 UTC로 바꾼다. |
| `query_logs` | 숫자와 ID만 다른 메시지는 묶어서 횟수로 표시한다. 최대 50묶음, 한 줄 500자. |
| `list_events` | MCP 서버가 `[object Object]`로만 돌려주는 속성을 지운다. 속성은 `get_event_details`로 본다. |
| JSON으로 오는 상세 | 아이콘 같은 불필요한 항목을 지우고 epoch 시각을 UTC로 바꾼다. |
| 공통 | 도구 응답 끝의 "Next Steps" 안내를 지운다. 결과가 40KB를 넘으면 잘라내고 `"[truncated: N bytes omitted]"`를 붙인다. IPv4, 이메일, URL 쿼리 문자열과 토큰·비밀번호는 마스킹한다(`shared/mask.ts`). 보안 신호 분석에서는 그 신호의 출발지 IP만 남긴다(§16.6). |

### 6.6 Managed 플레이북 (`ai/prompts/playbook.ts`) — v1 구현됨, 아래는 초안
원본 `problemAnalysis.ts`의 지시문은 DQL 문법과 Grail 필드를 다루므로 쓰지 않는다. 다음 골격으로 새로 쓴다. 실제 문장은 Step 1에서 실측 결과를 보며 다듬는다.

```
You analyze Dynatrace Managed problems for an SRE team. You have read-only tools that call the
Dynatrace Managed Environment API v2 (problems, entities, metrics, events, logs). There is no DQL.

How to investigate
1. Start from get_blast_graph and get_problem_details. Davis's root cause, evidence and affected
   entities are the backbone; confirm or question them with data, do not restate them.
2. Query narrow windows: the problem's start minus 30 minutes to its end (or now). Never more than 24h.
3. Metrics use metric selectors, e.g. builtin:service.response.time:percentile(95),
   builtin:service.errors.total.rate, builtin:host.cpu.usage, and entity selectors such as
   type(SERVICE),entityId("SERVICE-…"). If a metric returns no data, check its key with
   list_available_metrics before treating the absence as evidence.
4. Compare with a baseline: the same window one day and one week earlier.
5. Look for change events (deployments, configuration changes) near the start with list_events.
6. Read logs only for the root-cause entity and only for error-level lines.

How to answer
- Sections: 결론 / 근거 / 영향 범위 / 권장 조치 / 확인하지 못한 것.
- Every claim cites the tool result it came from. Say plainly when data is missing.
- Times in {timeZone} with the zone label; tool results are UTC.
- Answer in {language}.
```
- `{language}`, `{timeZone}`, 문제 ID처럼 바뀌는 값은 **시스템 프롬프트가 아니라 첫 user 메시지**에 넣어 캐시를 유지한다.
- 원본 notes에서 Managed에도 통하는 함정(잘림, 단위, "0건 = 이름 오류일 수 있음")은 옮겨 쓴다.

### 6.7 대화 저장 (`store/db.ts`)
```sql
CREATE TABLE conversations (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,            -- 'problem' | 'node' | 'security'
  subject TEXT NOT NULL,                              -- problemId 등
  user TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  messages_json TEXT NOT NULL,                        -- Anthropic messages 배열 원형
  window_json TEXT                                    -- 노드 분석이 본 구간 {from, to}
);
CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY, conversation_id TEXT, user TEXT, at TEXT NOT NULL,
  model TEXT, input_tokens INT, cache_read_tokens INT, cache_write_tokens INT, output_tokens INT,
  tool_calls INT, cost_usd REAL
);
```
- 같은 문제에 대한 최근 대화(24시간 이내)가 있으면 패널을 열 때 기록을 보여 주고, "다시 분석"을 눌러야 새로 분석한다. 비용을 아끼기 위해서다.
- `user`는 리버스 프록시가 넘겨 주는 헤더(`X-Forwarded-User` 등)를 쓰고, 없으면 `anonymous`로 둔다.

### 6.8 비용 추정 (Opus 5.5: 입력 $4, 출력 $20, 캐시 읽기 $0.20, 각각 100만 토큰당)
| 시나리오 | 가정 | 1건 비용 |
|---|---|---|
| 문제 분석 | 8턴, 누적 입력 30만(캐시 읽기 60%), 출력 1만 | 약 $0.5~0.8 |
| 이어 묻기 1회 | 2턴, 입력 8만(대부분 캐시), 출력 2천 | 약 $0.1 |

🔍 실제 문제 10건으로 측정해 §6.4의 상한을 조정한다. effort를 `medium`으로 낮췄을 때 품질이 유지되는지도 비교한다.

---

## 7. 화면 (Step 1: Blast radius)

### 7.1 원본과의 차이
| 영역 | 원본 | managed |
|---|---|---|
| 상단 필터 | SegmentSelector, TimeframeSelector, 태그 | **MZ Select**, TimeframeSelector 🔍, 태그 |
| Problem 추이 | ProblemTrend | 그대로 (목록 데이터로 계산) |
| 문제 목록 | 검색, 상태, 범주, 자동 새로 고침 | 그대로 |
| 영향 그래프 | BlastRadiusGraph | 그대로 (데이터 형태만 `BlastGraph`로 맞춤) |
| 요약 | 영향 사용자, Davis 분석, Analyze problem(Assist), SRE agent | 영향 사용자, Davis 분석, **"Claude로 분석"** → AiPanel |
| 노드 클릭 | SaaS 앱 화면 | 클래식 UI 딥링크 |

### 7.2 AiPanel
- Strato `Sheet` 안에 `Markdown`으로 답변을 스트리밍한다. 위쪽에는 도구 호출 진행 목록을 접을 수 있게 둔다.
- 답변 언어(한국어/English) 선택은 원본 `ANSWER_LANGUAGES`를 재사용한다.
- 아래쪽에 이어 묻기 입력창, "중단", "다시 분석" 버튼을 둔다.
- 사용량 배지(이번 건 비용, 오늘 사용량)를 표시한다.
- AI가 비활성이면(키 없음, 한도 초과) 버튼을 끄고 이유를 툴팁으로 보여 준다.

### 7.3 재사용 대상 (원본 → managed)
| 원본 파일 | 처리 |
|---|---|
| `components/BlastRadiusGraph.tsx` | 그대로 가져와 데이터 타입만 맞춤. `buildBlastLayout`은 `shared/`로 이동 |
| `components/ProblemTrend.tsx`, `RefreshControl.tsx`, `TagControl.tsx`, `StatusMark` | 그대로 |
| `hooks/useAutoRefresh.ts` | 그대로 |
| `problemAnalysis.ts` | 타입과 origin 판정만 `shared/problem.ts`로. DQL과 프롬프트 부분은 버림 |
| `assistPrompt.ts` | 언어·시간대 유틸과 `agentVerdict` 마스킹만 가져감 |
| `hooks/useBlastRadiusData.ts` | 버림. BFF `/api/blast/*` 호출로 대체 |
| `pages/BlastRadius.tsx` | 워크플로 관련 부분(AgentButton, BlockNotice, AutoAnalysisSheet)을 걷어내고 데이터 계층을 교체 |
| `theme/colors.ts`, `dashboard.css`(관련 부분) | 그대로. SaaS에서는 플랫폼 설정이 정하던 라이트·다크를 여기서는 헤더의 테마 선택(System·Light·Dark)이 정하고 브라우저에 기억한다(`theme/choice.ts`) |

### 7.4 `/api/health` 판정
| 항목 | 검사 |
|---|---|
| managed | `GET /api/v2/problems?pageSize=1` 성공 여부, 응답 시간 |
| mcp | 자식 프로세스 생존, 허용 목록의 도구가 모두 있는지 |
| anthropic | 키가 설정됐는지(호출하지는 않음), 최근 호출 오류 |
| usage | 이번 달 비용과 한도 |

---

## 8. 보안
1. **비밀:** `ANTHROPIC_API_KEY`, `DT_API_TOKEN`, `DT_MCP_TOKEN`은 환경변수로만 받는다. VM에서는 **Secret Manager**에 두고, systemd 시작 스크립트가 VM 서비스 계정으로 읽어 환경변수로 넘긴다. 로그, 응답, 오류 메시지에 남기지 않는다. 로거에 redact 규칙을 둔다.
2. **접근 제어:** BFF 자체에는 로그인 기능을 두지 않고 **GCP IAP**(HTTPS Load Balancer + Identity-Aware Proxy) 뒤에 둔다(§14).
   - BFF는 `x-goog-iap-jwt-assertion` JWT를 Google 공개키로 **검증**하고(`aud` = `/projects/{번호}/global/backendServices/{id}`), 그 안의 `email`을 사용자로 쓴다. 검증에 실패하면 401을 돌려준다.
   - 로컬 개발에서는 `auth.mode: none`으로 끄고 사용자를 `dev`로 둔다.
   - `BIND_HOST` 기본값은 `127.0.0.1`이다. VM에서는 내부 IP에만 바인딩하고, 방화벽으로 LB 헬스체크와 IAP 대역(`35.191.0.0/16`, `130.211.0.0/22`)만 허용한다.
3. **데이터 반출:** Claude로 나가는 데이터는 문제 정보, 엔티티 이름, 축약한 지표와 로그다. 마스킹을 적용하고, Status 페이지의 스위치(`POST /api/settings/ai`, SQLite `reference_data`의 `setting:ai`)로 AI 전체를 끌 수 있게 한다. 모든 사용자에게 적용되고, 진행 중인 실행을 중단하며, `/api/ai/*`는 503이 된다. 화면에서는 AI 버튼과 Status의 AI 항목이 사라진다(`aiHidden`). 설정 `ai.enabled: false`는 화면에서 다시 켤 수 없는 잠금이다. 키가 없거나 MCP가 준비되지 않은 것은 고칠 문제이므로 버튼을 남기고 이유를 보여 준다.
   - 보안 신호 분석은 그 신호의 출발지 IP, 시도한 계정 이름, 요청 경로, 원본 로그 줄도 보낸다. 이것이 없으면 판단할 수 없다. 다른 IP와 토큰·비밀번호는 가린다. 비밀값은 알려진 형식(`password=`, `Authorization`, AWS·GitHub 키 등)만 찾으므로 모두 가린다는 보장은 없다.
   - endoflife.date에는 제품 이름만 보낸다(§16.5). `security.fetchLifecycle: false`로 끌 수 있다.
4. **최소 권한:** 두 토큰 모두 읽기 스코프만 준다(§5.4).
5. **도구 안전:** MCP 도구는 모두 읽기 전용이다 ✅. 입력 검증과 시간 범위 상한, 호출 수 상한을 둔다.
6. **비용:** 사용자별·월별 한도를 두고(§6.4), 한도에 이르면 AI만 끄고 화면은 계속 동작하게 한다.

---

## 9. 설정

```yaml
# config/app.yaml
server:
  bindHost: 127.0.0.1
  port: 8080
auth:
  mode: none            # none | iap
  # iapAudience: /projects/123456789/global/backendServices/987654321
managed:
  name: "Prod (Managed)"
  apiBase: https://managed.example.com/e/abcd-1234      # /api/v2 는 코드가 붙임
  uiBase:  https://managed.example.com/e/abcd-1234      # 딥링크용
  # httpsProxy: http://proxy:8080
  caps: { problems: 500 }
security:
  fetchLifecycle: true  # false면 endoflife.date에 요청하지 않고 번들된 표만 쓴다 (§16.5)
ai:
  enabled: true         # false면 화면의 스위치로도 켤 수 없다 (§8)
  model: claude-opus-5-5
  effort: { analysis: high, followUp: medium }
  limits: { toolCallsPerRun: 25, turnsPerRun: 12, inputTokensPerRun: 400000, runsPerUserPerDay: 20, monthlyUsd: 50 }
  mcp:
    configFile: config/dt-config.yaml
    rateLimit: { maxCalls: 40, windowMs: 20000 }
```
| 환경변수 | 용도 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude 호출 |
| `DT_API_TOKEN` | 화면용 Managed API |
| `DT_MCP_TOKEN` | MCP 서버용 Managed API |
| `APP_CONFIG` | 설정 파일 경로 (기본 `config/app.yaml`) |
| `HTTPS_PROXY` | 외부 호출 프록시 (선택) |

---

## 10. 작업 목록과 완료 조건

### Step 0 — 골격 (예상 3~4일)
| # | 작업 | 완료 조건 |
|---|---|---|
| 0-1 | npm workspaces, TS 설정, ESLint(원본 규칙 이식), 빌드 스크립트 | `npm run build`, `npm run lint` 통과 |
| 0-2 | **Strato 단독 렌더링 PoC:** Vite에서 `AppRoot`, `Flex`, `DataTable`, `Sheet`, `Markdown`, `TimeframeSelector`, 차트 하나를 렌더링 | 라이트·다크 테마 모두 정상. 안 되면 대체 UI 라이브러리 결정 (**게이트**) |
| 0-3 | Fastify BFF: config 로딩, static 서빙, `/api/health`, `/api/config` | 웹 화면이 BFF에서 열림 |
| 0-4 | `dt/client.ts` 초안과 `/api/zones` | 대상 클러스터에서 MZ 목록 조회 성공 |
| 0-5 | MCP 자식 프로세스 연결, `listTools()`, 허용 목록 대조 | `/api/health`의 mcp가 ok. 18개 도구 목록 확인 |
| 0-6 | Claude 연결 확인: MCP 도구 1~2개로 "열린 문제 3개 요약" 스모크 테스트 (CLI 스크립트) | 도구 호출과 스트리밍 응답 확인, usage 기록 |
| 0-7 | 메트릭 키 존재 확인 스크립트 (§5.2 표 → `list_available_metrics`) | 🔍 항목이 확정·대체됨 |
| 0-8 | Dockerfile (MCP 패키지 포함, 비루트 실행) | 컨테이너로 실행해 0-3~0-5 재현 |
| 0-9 | 개발 환경: Claude Code `.mcp.json`에 managed MCP 등록 | 개발 중 Claude Code에서 Managed 데이터 조회 가능 |

### Step 1 — Blast radius + Claude 문제 분석 (예상 7~10일)
| # | 작업 | 완료 조건 |
|---|---|---|
| 1-1 | `dt/problems.ts`, `dt/entities.ts`(관계, 페이지네이션, 캐시) | 단위 테스트(녹화한 응답 fixture) |
| 1-2 | `domain/blastRadius.ts`: 목록, 상세, 그래프 조립 (§5.5) | 실제 문제 10건에서 그래프 생성. 문제당 API 20회 이하 |
| 1-3 | `/api/blast/*` 라우트와 응답 스키마 | 계약 타입(`shared/api-types.ts`)과 일치 |
| 1-4 | 웹: BlastRadius 페이지 이식 (목록, 추이, 그래프, 요약, MZ와 태그 필터, 자동 새로 고침) | 원본과 같은 문제에 대해 같은 구성으로 보임 (수동 비교) |
| 1-5 | 딥링크 (§5.3) | 노드와 문제 클릭 시 클래식 UI가 해당 화면으로 열림 |
| 1-6 | `ai/loop.ts`, `ai/tools/*`, `get_blast_graph` 도구, 결과 가공, 마스킹 | 단위 테스트: 잘림, 마스킹, 오류 결과, 상한 동작 |
| 1-7 | 플레이북 v1과 문제 분석 첫 메시지 | — |
| 1-8 | `/api/ai/*` SSE, 대화 저장, 사용량 기록, 중단 | 브라우저에서 스트리밍, 중단, 이어 묻기 동작 |
| 1-9 | AiPanel UI | 도구 진행 상황, 답변, 이어 묻기, 사용량 표시 |
| 1-10 | **품질·비용 평가:** 실제 문제 10건(root 5, self 3, events 2)을 분석하고 기록 | 결론이 Davis 근본 원인과 맞는지, 근거 인용이 있는지, 건당 비용과 시간 표. 이를 바탕으로 플레이북 v2와 상한을 조정 |
| 1-11 | `docs/managed-api-notes.md` 초판 | 실측에서 발견한 함정 기록 |

**Step 1 전체 완료 조건:** 대상 Managed 환경에서 Docker 컨테이너 하나로 Blast radius가 동작하고, 문제 분석 10건 평가표가 나왔으며, 건당 평균 비용이 $1 이하일 것.

---

## 11. Step 2 · 3 개요
- **Step 2 Topology:** 트래픽 맵(애플리케이션 → 서비스 → 워크로드/프로세스 그룹 → 호스트), Infra 맵, 서비스 흐름. 상세 설계는 **§15**에 있다.
  - edge별 트래픽량은 Managed API로 얻기 어려우므로, 서비스 자신의 요청 수로 정해지는 선에만 표시하고 나머지는 생략한다(§15.3).
  - NodeAnalyze는 근거 수집을 metrics와 MCP로 다시 쓰고, 트레이스 근거는 제외한다. 이어 묻기에는 MCP 도구를 쓴다.
  - forecast(Davis Analyzer)는 제외한다.
- **Step 3 Security:** 원본은 Grail 로그를 대량 스캔하고 DQL `parse`로 웹, Windows, Linux 인증 로그를 분석한다. PoC 결과 Managed에서도 가능하다(2026-12-26). 상세 설계는 **§16**에 있다.
  - 트리아지 상태와 이력은 SQLite로 옮긴다.
  - S/W 수명주기는 BFF가 1주일마다 받는 endoflife.date 날짜와 번들된 표를 함께 쓴다(§16.5).

---

## 12. 리스크와 PoC 검증 목록
| # | 항목 | 확인 방법 | 실패 시 대안 |
|---|---|---|---|
| R1 | Strato가 AppEngine 밖에서 렌더링되는가 | 0-2 | 테마 Provider 직접 주입. 그래도 안 되면 다른 UI 라이브러리로 교체 (화면 작업량 증가) |
| R2 | 엔티티 관계 이름과 방향 (`calls`, `runsOn`, `runsOnHost`) | 0-7, 1-2 | `entityTypes/{type}` 문서 기준으로 보정 |
| R3 | 관계 BFS의 API 호출량과 rate limit | 1-2 측정: ✅ 스냅샷 방식으로 해결 (§5.5) | 엔티티 전체 목록을 주기적으로 캐시(스냅샷)해 BFS를 메모리에서 수행 |
| R4 | MCP 서버의 안정성 (커뮤니티 지원) | 0-5, 1-10 | 같은 이름의 도구를 `dt/` 위에 직접 구현해 교체 |
| R5 | 도구 결과로 토큰이 과다 사용됨 | 1-10 | 결과 가공 강화, effort 조정, 도구 축소 |
| R6 | 딥링크 경로가 대상 버전에서 열리는가 | 1-5 | 엔티티 공통 경로로 통일 |
| R7 | BFF에서 `api.anthropic.com`으로 나가는 경로 | 0-6 | 프록시 설정. 불가하면 AI 비활성으로 출시 |
| R8 | Log Monitoring classic 사용 여부 | ✅ 대상 환경은 12-25부터 로그를 수집한다 (§16) | 로그 근거 제외. Step 3 범위 재검토 |

---

## 13. 결정 사항 (2026-12-23)
| # | 항목 | 결정 |
|---|---|---|
| 1 | 대상 클러스터 | Dynatrace Managed **1.352.107.20261214-030121**, GCP에 구축. API 토큰 2개(화면용, MCP용) 발급 가능 |
| 2 | BFF 위치 | **GCP VM 1대**. 접속은 **GCP IAP** (§8, §14) |
| 3 | AI 비용 한도 | 월 US$50, 1인 하루 20건 (§6.4 기본값 그대로) |
| 4 | 저장소 | GitHub `sacredna-dynatrace/ops-navigator-managed` (**private**). 원본 이력을 가져오고 원본은 `upstream` remote(푸시 차단)로 연결 |

## 14. GCP 배치
실행 절차는 [deploy-gcp.md](deploy-gcp.md), 스크립트는 `deploy/gcp/`에 있다.

```
사용자 ──HTTPS──> External HTTPS LB ──(IAP: Google 로그인)──> VM:8080 (내부 IP)
                                                              └─> Cloud NAT(고정 IP) ──> Managed 클러스터, api.anthropic.com
```
0. **네트워크:** 전용 VPC를 만든다. 프로젝트를 여러 사람이 함께 쓰므로 기존 네트워크에 NAT나 방화벽 규칙을 더하지 않는다. 그래서 Managed는 공인 주소로 접속한다.
1. **VM:** e2-standard-2, Debian 12, Docker. 외부 IP와 SSH 규칙이 없다. 시작할 때마다 `startup.sh`가 비밀을 읽고, 메타데이터에 적힌 이미지를 실행한다. SQLite는 별도 디스크에 둔다.
2. **Secret Manager:** `ops-nav-anthropic-key`, `ops-nav-dt-api-token`, `ops-nav-dt-mcp-token`. VM 서비스 계정에 `roles/secretmanager.secretAccessor`를 준다.
3. **Cloud NAT:** VM 서브넷에 붙인다. `api.anthropic.com`(와 endoflife.date)으로 나가는 경로가 된다. 나가는 방화벽을 좁힐 경우 이 둘만 허용한다.
4. **LB + IAP:** 인스턴스 그룹을 백엔드로 둔 HTTPS LB(관리형 인증서)를 만들고 IAP를 켠다. 접근을 허용할 사용자와 그룹에 `IAP-secured Web App User`를 준다. 헬스체크는 `/api/health/live`. 분석이 몇 분 동안 스트리밍되므로 백엔드 시간 제한은 900초로 둔다.
5. **방화벽:** `35.191.0.0/16`, `130.211.0.0/22` → tcp:8080만 허용한다.
6. **설정:** `config/app.yaml`의 `auth.mode: iap`, `auth.iapAudience`를 설정한다.

## 15. Step 2 상세 설계: Topology와 노드 분석 (2026-12-25)

### 15.1 범위와 순서
| PR | 내용 | 상태 |
|---|---|---|
| D | 공통 데이터(서비스 상태 지표, 시간 구간별 호출 관계)와 **서비스 흐름** 화면. 메트릭 이름 확정 | 구현됨 |
| E | **트래픽 맵**: 애플리케이션 → 서비스 → 워크로드·프로세스 그룹 → 호스트 | 구현됨 |
| F | **Infra 맵**: 호스트와 그 위에서 실행되는 것, 자원 사용률 | 구현됨 |
| G | **노드 분석**: 고른 노드를 Claude가 분석. Step 1의 루프, 한도, 패널을 함께 쓴다 | 구현됨 |

Management Zone과 태그 필터, Dynatrace 링크, 잘림 안내는 Step 1과 같은 방식으로 세 화면에 모두 넣는다.

원본과 다른 점:
- **호출별 요청 수가 없다.** Managed API는 "A가 B를 몇 번 불렀는지"를 주지 않는다. 서비스 흐름에서 선의 속도는 불리는 서비스가 **모든 호출자에게서 받은** 요청 수로 정하고, 범례에 그렇게 적는다. 트래픽 맵은 서비스 자신의 값으로 정해지는 선에만 요청 수를 적는다(§15.3).
- Infra 맵에 컨테이너 작업(Fargate 등) 표시와 가용 영역별 묶기가 없다. 대상 환경에 컨테이너 작업이 없어 확인할 수 없고, 영역 이름은 클라우드마다 다른 엔티티를 더 읽어야 한다.
- 트레이스 근거와 forecast(Davis Analyzer)는 넣지 않는다.
- 로그 근거는 기대하지 않는다. 대상 클러스터에서 지금까지 조회된 로그는 0건이다.
- 세그먼트 대신 Management Zone으로 거른다.

### 15.2 API
| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/topology/flow?from&to` | 구간 안의 서비스, 호출 관계, 웹·모바일 앱, 서비스별 상태(`ServiceFlowResponse`) |
| GET | `/api/topology/traffic?from&to` | 앱, 서비스, 워크로드·프로세스 그룹, 호스트와 그 사이의 선, 노드별 상태(`TrafficMapResponse`) |
| GET | `/api/topology/infra?from&to` | 서버, 쿠버네티스 워크로드, 프로세스 그룹과 각각의 사용률, 실행 위치, 서비스(`InfraMapResponse`) |

- `from`과 `to`는 **ISO-8601 시각만** 받는다. `now-2h` 같은 상대 표기는 400이다. 답 하나를 만드는 조회 여러 개가 모두 같은 구간을 봐야 하기 때문이다.
- 필터, 빨간색 기준, 배치는 브라우저가 처리한다. 값을 바꿔도 다시 조회하지 않는다.
- 화면 주소는 `/topology`가 트래픽 맵, `/topology?view=flow`가 서비스 흐름, `/topology?view=infra`가 Infra 맵이다. Infra 맵은 `&show=kubernetes\|processes`로 층을, `&select=<엔티티 ID>`로 고른 대상을 정한다. 보고 있는 화면의 데이터만 조회한다.
- 노드 분석은 `/api/ai/node/:entityId`(§4.3과 같은 SSE)다. POST 본문은 `{from, to, flag, language, timeZone}`이고, GET은 최근 24시간 안의 마지막 분석을 돌려준다. 대상은 서비스, 호스트, 쿠버네티스 워크로드, 프로세스 그룹, 웹·모바일 애플리케이션이며 다른 종류는 400이다. `flag`는 화면에서 그 노드를 빨갛게 만든 규칙이다(한 줄, 120자 이하).

### 15.3 데이터 매핑

**서비스 흐름**

| 화면 | Managed API |
|---|---|
| 서비스와 호출 관계 | `GET /api/v2/entities` `type(SERVICE)`, 화면과 같은 `from`/`to`. `toRelationships.calls`를 뒤집어 "호출하는 서비스"로 바꾼다 |
| 앱 → 진입 서비스 | 같은 관계에 섞여 있는 `APPLICATION`, `MOBILE_APPLICATION`, `CUSTOM_APPLICATION` |
| 요청 수, 실패율, p50, p95 | `GET /api/v2/metrics/query`, `resolution=Inf` 한 번. 구간 전체의 값 하나씩이라 백분위수를 다시 평균 내지 않는다. 실패율은 실패 수 ÷ 요청 수로 계산한다 |
| 열린 문제가 있는 서비스 | `GET /api/v2/problems` `status("open")`의 근본 원인과 영향 엔티티 |

- Blast radius의 7일 스냅샷을 쓰지 않고 구간마다 다시 읽는다. 어제 사라진 서비스를 오늘의 흐름에 그리지 않기 위해서다.
- 호출 관계를 읽지 못하면 요청 전체가 실패한다. 상태나 문제만 읽지 못하면 그래프는 그리고, 읽지 못한 부분을 `failed`에 담아 화면에 알린다.
- 상한: 서비스 5,000개, 앱은 종류마다 1,000개. 넘거나 지표 API의 한도(`dataPointCountRatio`, `dimensionCountRatio`)에 닿으면 `truncated`로 알린다.

**트래픽 맵** (서비스와 앱은 위와 같다)

| 화면 | Managed API |
|---|---|
| 서비스 → 워크로드 | 서비스의 `isServiceOf` (CLOUD_APPLICATION) |
| 서비스 → 프로세스 그룹 (쿠버네티스 밖) | 서비스의 `runsOn` (PROCESS_GROUP) |
| 워크로드·프로세스 그룹 → 호스트 | 프로세스 그룹의 `runsOn`. 워크로드는 `isPgOfCa`로 이어진 프로세스 그룹을 거친다 |
| 워크로드의 파드 수 | `builtin:kubernetes.pods`의 Running. **구간의 마지막 10분**만 읽는다 |
| 워크로드, 호스트의 자원 | CPU, 메모리, 디스크, 네트워크를 `resolution=Inf`로 읽는다 |

- **선의 요청 수:** 서비스가 한 곳에서만 실행되거나, 모니터링되는 호출자가 없을 때(External callers)만 적는다. 이 경우에만 서비스 전체의 요청 수가 곧 그 선의 값이다.
- 파드가 없는 워크로드는 그리지 않고 그 개수를 화면에 적는다.
- 상한: 워크로드 5,000개, 프로세스 그룹 10,000개, 호스트 5,000개. 서비스를 읽지 못하면 요청 전체가 실패하고, 나머지는 `failed`로 알린다.

**Infra 맵** (서비스는 위와 같다)

| 화면 | Managed API |
|---|---|
| 서버 | `HOST`와 `KUBERNETES_NODE`. `isNodeOfHost`로 이어진 둘은 하나로 그린다. OneAgent가 없는 노드는 노드 지표(`builtin:kubernetes.node.*`)로 그린다 |
| 워크로드가 실행되는 서버 | 파드(`CLOUD_APPLICATION_INSTANCE`)의 `isInstanceOf`와 `runsOn`. 구간이 끝나기 전에 삭제됐거나 종료된 파드는 뺀다 |
| 워크로드의 CPU, 메모리 | 컨테이너별 `builtin:containers.*`. **자기 제한에 가장 가까운 컨테이너**의 값을 쓰고, 제한이 없는 컨테이너는 뺀다 |
| 모자란 파드 | 원하는 파드 수에서 구간의 마지막 10분에 Running이던 파드 수를 뺀 값 |
| 프로세스 그룹 | 워크로드에 속하지 않은 그룹만. 프로세스의 `isProcessOf`로 서버를 찾고, `builtin:tech.generic.*`를 서버마다 합한다. 구간 끝에서 60분 넘게 보이지 않은 프로세스는 뺀다 |

- 세 층을 응답 하나로 받는다. 층을 바꾸거나 대상을 골라도 다시 조회하지 않는다.
- 문제는 화면에 그리는 대상으로 옮겨 센다. 파드는 워크로드, 프로세스는 프로세스 그룹, 노드는 서버로 센다.
- Management Zone과 태그는 대상 자신이나 그것이 실행되는 서버에 있으면 맞는 것으로 본다.
- 호스트를 읽지 못하면 요청 전체가 실패하고, 나머지는 `failed`로 알린다. 상한: 프로세스, 파드, 컨테이너 20,000개, 호스트, 노드, 워크로드 5,000개, 프로세스 그룹 10,000개.
- 컨테이너 사용률은 노드의 OneAgent가 보낸다. OneAgent가 없는 노드의 워크로드는 사용률 없이 회색으로 나온다.

### 15.4 메트릭 이름 확정
§5.2의 셀렉터 31개가 모두 대상 클러스터에 있다(2026-12-25, `npm run check:metrics -w server`). `shared/src/metricMap.ts`에 확인됨으로 표시했다. 이 확인은 **키가 있는지**만 본다. 화면이 실제로 쓰는 값은 그 화면을 만들 때 Dynatrace 값과 대조한다. 서비스 지표는 PR D에서 대조했고, RUM 키는 원본과 뜻이 같은지 아직 확인하지 않았다.

### 15.5 노드 분석에서 함께 고칠 것 (PR G)
P-261236 평가에서 드러난 약점과 고친 방법이다. 결과는 managed-api-notes §16에 있다.
1. 재시작 뒤 **처음 수집되기 시작한** 서비스를 성능 저하로 오해할 수 있었다. 엔티티와 이웃의 `firstSeenTms`를 근거로 주고, 기준선이 없다는 뜻임을 지침에 적었다.
2. 도구 호출 25회를 효율적으로 쓰지 못했다. BFF가 자주 쓰는 지표를 먼저 읽어 첫 메시지에 넣는다(`server/src/domain/nodeEvidence.ts`).

첫 메시지에 넣는 것:
- 대상의 지표: 화면 구간, 직전의 같은 길이, 하루 전, 일주일 전. 구간 안의 추이는 24칸 안팎이다.
- 이웃의 지표(관계 종류마다 최대 12개), 최근 7일의 문제, 웹 애플리케이션이면 오류 종류별 개수.
- 읽지 못한 것은 "읽지 못했다"고 적는다. 0으로 보이면 안 되기 때문이다.

문제 분석에도 같은 자료를 넣는다. 대상은 근본 원인 엔티티이고, 없으면 영향받은 엔티티 중 처음 두 개다. 이벤트는 넣지 않는다. 화면용 토큰에 `events.read`가 없어 Claude가 MCP로 직접 읽는다.

### 15.6 완료 조건
- 세 화면이 실제 데이터를 보여 주고, 표본 수치가 Dynatrace와 같다.
- 노드 분석 몇 건의 품질과 비용을 기록한다. 건당 평균 $1 이하.
- `build`, `lint`, `typecheck`, `test` 통과.
- 대상 환경에는 호스트가 3대뿐이다. 큰 환경은 합성 데이터로만 확인할 수 있으며, 실제 대규모 환경에서의 조회 시간은 확인하지 못한 채로 남는다.

---

## 16. Step 3 상세 설계: Security (2026-12-26)

PR H는 로그 신호와 처리 상태, PR I는 S/W 수명주기, PR J는 신호별 Claude 분석이다. 16.1~16.4는 PR H, 16.5는 PR I, 16.6은 PR J를 다룬다.

### 16.1 범위
| 원본 신호 | 이 앱 |
|---|---|
| 웹 공격(도구, 인젝션, 민감 파일), 401/403 반복 | ✔ nginx·Apache 접근 로그. IIS 형식은 제외(대상 환경에 없음) |
| SSH 로그온 실패, root 로그온, sudo 거부, SSH 공격 문자열 | ✔ journald의 `ssh*` 유닛, `/var/log/secure`, `/var/log/auth.log`. auditd 줄은 제외 |
| 계정 변경, Windows, 처음 보는 패턴 | 검증할 로그가 없어 미룬다 |
| Application Security | 대상 환경에서 취약점 분석 기능이 꺼져 있다. 켜지면 검토한다(화면용 토큰에 `securityProblems.read`도 필요) |

### 16.2 읽는 방법 (`dt/logs.ts`, `domain/security.ts`)
- `/logs/export`를 최신순으로 쿼리당 20,000줄까지 읽는다. 잘리면 어느 시각 이후만 읽었는지 화면에 알린다. `/logs/search`는 1,000건에서 조용히 멈추므로 쓰지 않는다.
- 쿼리는 단어로 후보 줄만 고르고, 판정은 BFF가 줄마다 정규식으로 한다. 로그 검색은 기호를 무시하기 때문이다(notes §17).
- 한계: `../`처럼 기호뿐인 공격 문자열은 `passwd` 같은 단어가 함께 있어야 찾는다.

### 16.3 원본과 다른 판정 (`domain/securitySignals.ts`)
- **SSH는 접속(서버, IP, 포트) 단위로 센다.** 접속 하나가 여러 줄을 남긴다. 있는 계정(root 등)으로 시도하고 끊긴 접속도 센다. 이 줄에는 "Failed password"가 없어 원본은 세지 않는다.
- **SSH 실패는 서버마다 한 신호다**(외부와 내부 IP는 따로). IP와 계정은 계속 바뀌지만 서버는 그대로여서 처리 상태가 이어진다.
- **기본 페이지는 크기가 5% 안에서 같으면 인정한다.** RUM 스크립트가 들어가면 같은 페이지도 크기가 조금씩 다르다. 단, 서로 다른 종류의 경로여야 한다. `/.env`와 `/.env.bak`만 같은 크기면 실제 파일일 수 있다.
- **프록시와 뒤쪽 서버가 함께 남긴 요청은 하나로 센다.** 2초 안에 같은 호스트에서 같은 요청이 있으면 공인 IP가 있는 줄을 남긴다. 내부 IP만 있으면 실제 출발지를 알 수 없다고 적는다.
- 본문이 없는 2xx는 내용이 나간 것으로 보지 않는다.

### 16.4 API와 저장
| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/api/security/signals?from&to` | 신호, 읽은 줄 수, 실패·잘림(`SecurityResponse`) |
| GET, POST | `/api/security/triage` | 신호별 현재 처리 상태(최근 5,000개), 상태 저장(`{key, status, note}`) |
| GET | `/api/security/triage/history?key` | 처리 이력(최근 50건) |

- 표 하나(`security_triage`)에 변경을 한 줄씩 쌓고, 신호의 마지막 줄이 현재 상태다. 바꾼 사람과 시각은 BFF가 적는다.
- 조치 완료·정상으로 둔 뒤에 신호가 다시 잡히면 "다시 발생"으로 되돌린다(원본과 같다).
- 처리 상태는 AI를 꺼도 저장된다. 그래서 SQLite를 항상 연다.

### 16.5 S/W 수명주기 (`domain/lifecycle.ts`)
| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/api/security/lifecycle` | 신호, 확인한 프로세스·호스트 수, 쓴 기준표, 잘림(`LifecycleResponse`) |
| POST | `/api/security/lifecycle/refresh` | 기준표를 지금 받는다. 꺼져 있으면 409 |

- **대상:** 화면의 기간과 상관없이 지금 실행 중인, 곧 최근 30분에 확인된 프로세스와 호스트(`entities.read`). 기간을 길게 잡으면 업그레이드로 이미 없어진 버전도 나온다(notes §18). Java, Node.js, PHP, Python, nginx, Apache httpd, Tomcat, .NET과 호스트 OS를 본다. Go와 Spring Boot는 보지 않는다.
- **판정:** 지원 종료 뒤는 높음, 180일 안은 중간, 365일 안은 낮음이다. 그보다 길면 신호가 아니다. 종료일 당일까지는 지원 중으로 본다(UTC).
- 버전을 모르거나 기준표에 없으면 버리지 않고 '낮음'으로 보여 준다.
- **묶기:** 제품 버전 × 호스트 그룹이 한 신호다. 업그레이드 작업 하나에 해당한다.
- **Java는 공급사의 날짜를 쓴다.** Corretto, Oracle, Temurin의 표만 있어서 나머지(Debian, Red Hat 등)는 Temurin 날짜로 판단하고 그렇게 적는다.
- **빼는 것:** OS에 딸린 Python과 Dynatrace에 딸린 Java. 그 제품이 함께 올린다. 뺀 개수는 화면에 적는다.
- **기준표(`domain/lifecycleDates.ts`):** 화면을 열 때 표가 1주일보다 오래되었으면 뒤에서 새로 받는다. 받는 동안은 기다리지 않고 이전 표로 판정한다. 제품별로 실패하면 그 제품만 이전 날짜를 쓰고, 모두 실패하면 이유를 화면에 적고 1시간 뒤에 다시 시도한다. SQLite `reference_data` 표에 둔다.
- **처리 상태:** 지원 종료 전에 조치 완료·정상으로 둔 항목은 종료일이 지나면 "다시 발생"이 된다. 종료 뒤에 그렇게 두면 그 버전이 계속 실행되어도 닫힌 채로 있다(원본과 같다).
- 원본에 없던 Container-Optimized OS를 표에 넣었다(GKE 노드).
- 한계: 배포판이 보안 패치를 넣어 주는 패키지(예: RHEL의 nginx)는 원래 프로젝트의 날짜로 판단한다. 근거 문구에 그렇게 적는다.

### 16.6 신호별 Claude 분석 (`ai/prompts/security.ts`, `domain/securityEvidence.ts`)
상세 패널의 "Claude로 분석"으로 시작한다. 실행 루프, 한도, 패널, 이어 묻기는 문제 분석·노드 분석과 같다.

- **API:** `GET /api/ai/security?key=`는 최근 24시간 안의 마지막 분석, `POST /api/ai/security`는 본문 `{key, from, to, language, timeZone}`으로 분석을 시작한다. 브라우저는 키만 보내고, BFF가 같은 규칙으로 신호를 다시 찾는다. 그사이 사라졌으면 404다.
- **BFF가 먼저 읽어 첫 메시지에 넣는 것** (Claude의 조회 횟수와 비용을 줄인다):

| 신호 | 내용 |
|---|---|
| 웹 공격, 접근 거부 | 가장 잦은 출발지 8개가 모든 로그에 남긴 요청. 2xx 응답 중 크기가 다른 것을 따로 적는다 |
| SSH | 위 내용에 더해 그 서버의 로그온 로그: 시간별 실패, 실패한 IP의 로그온 성공, 다른 IP의 성공, 마지막 실패 뒤 지난 시간과 평소 최대 간격 |
| S/W 수명주기 | 그 버전으로 실행되는 프로세스(OS는 호스트)의 서비스, 24시간 요청 수, 호출하는 서비스와 웹 애플리케이션, 포트, 올릴 버전 |

- **답:** 판정, 근거, 영향 범위, 권장 조치, 확인하지 못한 것. 처리 상태는 제안만 한다. 저장은 사람이 한다.
- **공격자가 쓴 글:** 경로, User-Agent, 계정 이름에는 Claude에게 하는 지시가 들어 있을 수 있다. 로그 줄은 표시로 감싸고, 지침은 이를 따르지도 무해하다는 근거로 쓰지도 말라고 한다. 답에 든 이미지는 불러오지 않는다. 이미지 주소로 데이터가 새는 것을 막기 위해서다.
- **외부 노출:** 엔티티의 `hasPublicTraffic`은 컨테이너나 프록시 뒤에서는 `false`라 근거가 되지 않는다. 호출 경로 끝에 웹 애플리케이션이 있는지로 본다(한 단계 건너까지).
