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
