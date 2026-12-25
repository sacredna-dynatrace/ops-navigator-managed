# legacy/

원본 [ops-navigator](https://github.com/sacredna-dynatrace/ops-navigator)(Dynatrace SaaS AppEngine 앱)의 코드를 **참고용**으로 남겨 둔 곳입니다. 빌드, 린트, 실행 대상이 아닙니다.

- `ui/` — 원본 화면 코드. 워크플로(Automation)와 Starfield 관련 파일은 이미 지웠습니다. 남은 파일은 Step 1~3에서 `web/`, `shared/`로 옮기며(`git mv`로 이력 유지) 하나씩 지워 나갑니다.
- `security-queries/` — Security 페이지 시그널의 DQL 정의. Step 3에서 Managed 로그 API로 다시 구현할 때 기준으로 씁니다.
- `docs/dynatrace-query-notes.md` — 원본의 DQL·Grail 실측 노트. Managed판은 `docs/managed-api-notes.md`에 새로 씁니다.

원본에서 순수 로직이 바뀌면 `upstream` remote에서 cherry-pick 하거나 손으로 옮깁니다. upstream으로의 push는 막혀 있습니다.
