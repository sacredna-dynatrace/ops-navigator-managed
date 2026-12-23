@AGENTS.md
## 언어
채팅 창에 응답은 한글로 표현

## Dynatrace Managed 조회
개발 중 실제 Managed 데이터는 `.mcp.json`에 등록한 `dynatrace-managed` MCP 서버로 조회해 확인한다(설정은 README의 "개발 환경" 참고).
화면용 쿼리를 바꾸기 전에 MCP로 같은 API를 먼저 호출해 응답 형태와 건수를 확인할 것.

## Version 관리
배포할 때마다 루트 package.json의 version 마지막 자리(patch)를 먼저 올릴 것
예시: 0.1.0 → 0.1.1 → 0.1.2 ...
각 작업 단위가 고유 버전으로 추적되도록 하기 위함임
