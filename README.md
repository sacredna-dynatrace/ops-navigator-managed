# Ops Navigator for Dynatrace Managed

[Ops Navigator](https://github.com/sacredna-dynatrace/ops-navigator)(Dynatrace SaaS AppEngine 앱)를 **Dynatrace Managed**에서 쓰도록 다시 만든 독립 웹앱입니다.
Managed에는 AppEngine, Grail/DQL, Workflows, Assist가 없습니다. 그래서 화면 데이터는 Managed Environment API v2로 가져오고,
AI 분석은 **Claude(Anthropic API)**에 [Dynatrace Managed MCP 서버](https://github.com/dynatrace-oss/dynatrace-managed-mcp)를 도구로 붙여 처리합니다.

> 상태: **Step 3 (Security)**까지 마쳤습니다. 단계별 범위와 설계는 [docs/design.md](docs/design.md)에 있습니다.

| 페이지 | 원본 | 이 앱 | 단계 |
| --- | --- | --- | --- |
| Blast radius | ✔ | Problems API로 다시 구현, "Claude로 분석" | Step 1 |
| Topology | ✔ | 엔티티 관계와 Metrics API로 다시 구현. 서비스 흐름, 트래픽 맵, Infra 맵, 고른 노드의 "Claude로 분석" | Step 2 |
| Security | ✔ | 로그 API로 다시 구현. 웹 공격·접근 거부·SSH 로그온 실패 신호, S/W 수명주기(지원 종료일), 처리 상태, 신호별 Claude 분석 | Step 3 |
| Automation, Starfield | ✔ | 제외 (워크플로, 트레이스 조회가 없음) | — |

## 구조

```
브라우저 (React + Strato)
   │ /api/*  (GCP IAP 뒤)
BFF (Fastify)  ──> Dynatrace Managed API v2        (화면 데이터)
   ├──────────> dynatrace-managed-mcp (stdio)  ──> Managed API   (Claude의 도구)
   └──────────> api.anthropic.com (Claude)
```

| 폴더 | 내용 |
| --- | --- |
| `web/` | 화면 (Vite, React 18, Strato) |
| `server/` | BFF: Managed API 클라이언트, Claude 실행 루프, MCP 클라이언트, SQLite |
| `shared/` | 화면과 BFF가 함께 쓰는 타입과 순수 로직 |
| `config/` | 설정 예시 (`*.example.yaml`만 커밋) |
| `legacy/` | 원본 SaaS 앱 코드 (참고용, 빌드하지 않음) |

## 개발 환경

필요한 것: **Node.js 26.12 이상**(Dynatrace Managed MCP 서버의 요구 사항), Dynatrace Managed 환경, API 토큰 2개, Anthropic API 키.
Node 24 이하에서도 화면과 BFF는 동작하지만 MCP 서버가 시작되지 않아 AI 기능이 꺼집니다(`/api/health`에 이유가 표시됩니다).

### 1. 토큰

| 토큰 | 스코프 | 쓰는 곳 |
| --- | --- | --- |
| 화면용 (`DT_API_TOKEN`) | `problems.read`, `entities.read`, `metrics.read`, `settings.read`, `logs.read`(Security 페이지) | BFF가 화면 데이터를 읽을 때 |
| MCP용 (`DT_MCP_TOKEN`) | `problems.read`, `entities.read`, `metrics.read`, `events.read`, `logs.read`, `securityProblems.read`, `slo.read`, `DataExport` | Claude가 MCP로 조회할 때 |

### 2. 설정

```bash
npm install
cp .env.example .env                                 # 토큰 3개를 채움
cp config/app.example.yaml config/app.yaml           # managed.apiBase / uiBase
cp config/dt-config.example.yaml config/dt-config.yaml
```

`.env`, `config/app.yaml`, `config/dt-config.yaml`은 git에 올라가지 않습니다.

Security 페이지는 S/W 지원 종료일을 1주일에 한 번 `https://endoflife.date`에서 받습니다. 제품 이름만 보내고 환경 정보는 보내지 않습니다. 나갈 수 없는 망이면 앱에 들어 있는 표를 쓰고, `config/app.yaml`의 `security.fetchLifecycle: false`로 끌 수 있습니다.

#### AI를 쓸 수 없는 환경

내부 LLM이 없고 외부 AI에도 연결할 수 없는 곳에서는 **Status** 페이지의 **AI 기능 사용** 스위치를 끕니다. 모든 사용자에게 바로 적용되고, 앱을 다시 켜도 유지됩니다. "Claude로 분석" 버튼과 Status 페이지의 AI 항목이 사라지고, 진행 중인 분석은 중단되며, 서버는 새 분석을 받지 않습니다. 앱에 접속할 수 있는 사람은 누구나 바꿀 수 있고, 마지막으로 바꾼 사람과 시각이 표시됩니다.

아무도 화면에서 켤 수 없게 하려면 `config/app.yaml`에서 끕니다. MCP 서버도 시작하지 않습니다.

```yaml
ai:
  enabled: false
security:
  fetchLifecycle: false   # 인터넷에 나갈 수 없으면 함께 끔
```

앱을 다시 켜면 적용됩니다. 두 방법 모두 `ANTHROPIC_API_KEY`, `DT_MCP_TOKEN`, `config/dt-config.yaml`은 필요 없습니다. 문제, 토폴로지, 보안 화면은 그대로 쓸 수 있습니다. 키가 없거나 MCP 서버가 준비되지 않은 경우에는 버튼이 회색으로 남고 이유가 표시됩니다.

글꼴은 브라우저가 `dt-cdn.net`에서 받습니다. 막혀 있으면 PC의 기본 글꼴로 보입니다.

### 3. 실행

```bash
npm run dev        # BFF :8080 + 화면 :5173 (화면이 /api 를 BFF로 넘김)
```

연결 상태는 화면 상단의 **Status** 페이지(http://localhost:5173/poc)에서 확인합니다. Strato 구성 요소 렌더링 점검(PoC)도 같은 페이지에 있습니다.

### 4. 점검 스크립트

```bash
npm run check:metrics -w server   # 설계안 §5.2의 메트릭 키가 대상 클러스터에 있는지 확인
npm run smoke:claude -w server    # Claude + MCP 연결 스모크 테스트 (API 비용이 조금 듭니다)
```

### 5. Claude Code에서 Managed 데이터 조회

`.mcp.json`에 `dynatrace-managed` MCP 서버가 등록되어 있습니다. `.env`의 `DT_MCP_TOKEN`과 `config/dt-config.yaml`을 그대로 씁니다.

## Windows PC에서 항상 켜 두기

로그인할 때 앱이 자동으로 켜지고, 꺼지면 늦어도 5분 안에 다시 켜집니다. 관리자 권한은 필요 없습니다. 먼저 `npm run build`로 빌드한 뒤 실행합니다.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\autostart.ps1 install
```

`install` 자리에 넣을 수 있는 명령:

| 명령 | 하는 일 |
| --- | --- |
| `install` | 작업 스케줄러에 "Ops Navigator Managed"를 등록하고 바로 켬 |
| `status` | 등록 여부, 실행 여부, 주소, 로그 위치 |
| `stop`, `start` | 끄기, 켜기. `stop`으로 끄면 `start`를 실행할 때까지 다음 로그인에도 켜지지 않음 |
| `restart` | 빌드나 설정을 바꾼 뒤 다시 켜기 |
| `uninstall` | 끄고 등록 해제. 분석 기록과 처리 상태는 남음 |

- `npm run dev`나 `npm start`를 쓰기 전에는 `stop`을 먼저 실행합니다. 같은 포트를 씁니다.
- PC가 꺼지거나 절전 상태면 앱도 멈춥니다. 모니터링 데이터는 Managed에 쌓이므로 빠지지 않습니다.
- 회사 배포 도구가 Node.js를 설치하면서 실행 중인 `node.exe`를 모두 닫으면 앱도 꺼집니다. 예약 작업이 5분마다 확인해 다시 켭니다.
- 로그는 `data/logs/app.log`에 있습니다. 10MB가 넘으면 `app.log.1`로 옮깁니다.

## 배포

`Dockerfile` 하나로 화면, BFF, MCP 서버를 함께 담습니다. GCP에 올리는 절차와 스크립트는 [docs/deploy-gcp.md](docs/deploy-gcp.md)에 있습니다. 도메인과, 권한을 한 번 부여해 줄 프로젝트 관리자가 필요합니다.

```bash
docker build -t ops-navigator-managed .
docker run --env-file .env -v "$PWD/config:/app/config:ro" -v opsnav-data:/app/data -p 127.0.0.1:8080:8080 ops-navigator-managed
```

컨테이너로 실행할 때는 `config/app.yaml`의 `server.bindHost`를 `0.0.0.0`으로 바꿉니다. `127.0.0.1`이면 컨테이너 안에서만 열려 PC에서 접속되지 않습니다. 외부 노출은 `-p 127.0.0.1:8080:8080`이 PC 안으로 제한합니다. `npm start`나 `npm run dev`로 직접 실행할 때는 `127.0.0.1`로 되돌리세요.

## 라이선스

Apache-2.0 ([LICENSE](LICENSE))
