# Managed API 실측 노트

대상 클러스터(iox270)에서 직접 호출해 확인한 내용만 적는다. 추정은 적지 않는다.
설계는 [design.md](design.md)를 본다.

## 1. 환경 (2026-12-24)
- 클러스터 버전은 Managed 화면의 사용자 메뉴에 표시되는 `1.352.107`을 기준으로 한다(design.md §13과 같다). `GET /api/v1/config/clusterversion`과 이를 쓰는 MCP의 `get_environments_info`는 `1.352.65.20261213-230758`을 돌려준다. 두 값이 다른 이유는 확인하지 못했다.
- 인증서는 도메인 이름으로 발급되어 있어 IP 주소로 호출하면 TLS 검증에 실패한다. 설정에는 도메인 이름을 쓴다.
- 도메인 이름은 DNS에서 GCP 내부 IP로 풀린다. 내부망 밖의 개발 PC는 hosts 파일에 공인 IP를 지정해야 한다. 인증서 검증은 끄지 않는다.

## 2. 메트릭
- design.md §5.2의 셀렉터 31개가 가리키는 메트릭 키가 모두 있다 (`npm run check:metrics -w server`).
- `percentile` 지원 여부는 메트릭 설명자의 `transformations`가 아니라 **`aggregationTypes`**에 나온다.
- `builtin:service.response.time:percentile(50)`과 `percentile(95)`는 실제 값을 돌려준다. 단위는 MicroSecond다. `splitBy():percentile(95)`도 동작한다.

## 3. Management Zone
- `GET /api/v2/settings/objects?schemaIds=builtin:management-zones`는 200에 `totalCount: 0`이다. 이 클러스터에는 Zone이 없다.
- 그래서 Zone 필터는 아직 실제 데이터로 확인하지 못했다. 확인하려면 테스트용 Zone이 필요하다.

## 4. 문제 (최근 30일, 29건)
| 제목 | impactLevel | 건수 | `rootCauseEntity` |
|---|---|---|---|
| Request error rate increase | APPLICATION | 24 | 없음 |
| No pod ready | INFRASTRUCTURE | 3 | 없음 |
| Pods stuck in pending | INFRASTRUCTURE | 1 | 없음 |
| Deployment stuck | INFRASTRUCTURE | 1 | 없음 |

- 근본 원인이 있는 문제가 0건이다. design.md 1-10의 평가(근본 원인 있음 5건 포함)는 지금 데이터로는 할 수 없다.

## 5. MCP 서버와 Claude
- `@dynatrace-oss/dynatrace-managed-mcp-server` 2.0.0이 도구 18개를 모두 제공하며, 허용 목록과 일치한다.
- 스모크 테스트(최근 문제 3건 요약): 도구 호출 4회, 입력 10,880 / 출력 1,002 토큰, 약 $0.064, 약 19초. 도구 결과는 건당 1.4~3.4KB였다.

## 6. Docker (2026-12-25)
- 이미지 빌드 후의 `npm prune --omit=dev`는 9분 넘게 끝나지 않았다. 운영용 패키지를 별도 단계에서 설치하도록 바꾼 뒤 빌드가 40초에 끝났다(베이스 이미지를 받아 둔 상태).
- 컨테이너에서는 `server.bindHost`가 `0.0.0.0`이어야 한다. `127.0.0.1`이면 컨테이너 안의 health check는 통과하지만 밖에서는 접속되지 않는다.

## 7. 문제 API (2026-12-25)
- `GET /api/v2/problems`에 `fields`를 붙이면 `pageSize`가 **10까지**만 된다(400: "Page size can't be larger than 10 if the fields parameter is set"). 그래서 목록에는 영향 사용자 수와 근거가 없고, 문제 하나를 읽을 때만 나온다.
- 영향 사용자 수는 `impactAnalysis.impacts[].estimatedAffectedUsers`에 영향 엔티티별로 나온다.
- Davis 설명문은 `evidenceDetails.details[].data.properties`의 `dt.event.description`에 있다.
- 없는 Zone이나 태그로 걸러도 오류가 아니라 0건이 온다.

## 8. 엔티티 관계
- 관계를 포함한 서비스 목록은 `pageSize=500`으로 읽힌다. 최근 7일 서비스는 26개다.
- 호출: 불리는 쪽의 `toRelationships.calls`에 호출하는 서비스와 웹 앱(`APPLICATION`)이 함께 나온다.
- 실행 위치: 서비스의 `fromRelationships`에 `runsOn`(PROCESS_GROUP), `runsOnProcessGroupInstance`, `runsOnHost`, `isServiceOf`(CLOUD_APPLICATION)가 있다. 네임스페이스와 클러스터는 `toRelationships.isNamespaceOfService`, `isClusterOfService`에 있다.
- RUM 애플리케이션은 `My web application` 하나다. 이 앱이 호출하는 서비스는 easyTrade 쪽(`:80` → `BrokerService`, `OrderController` 등)이고, easyTravel 서비스(`easyTravel-Business`, `JourneyService` 등)와는 이어지지 않는다.
- 최근 30일 문제 33건 모두 그래프가 만들어졌다. 쿠버네티스 문제 5건(`problem-panel`, `dynakube-activegate`)은 그 워크로드에서 실행되는 서비스가 없어 중심만 나온다.
- 서비스 태그는 0건이다.

## 9. AppEngine 밖의 Strato
- 시간대와 앱 이름을 `globalThis.dtRuntime`에서 읽는다. 없으면 UTC와 `dt.missing.app.name`을 쓴다. `web/src/runtime.ts`가 브라우저 값으로 채운다.
