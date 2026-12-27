# GCP에 배포하기

이 앱을 GCP VM 한 대에 올리고, 회사 Google 계정으로 로그인한 사람만 열 수 있게 하는 절차입니다. 구조는 [design.md §14](design.md#14-gcp-배치)에 있습니다.

> **아직 실제 GCP에서 실행해 보지 않았습니다.** 가짜 `gcloud`로 흐름을 확인했고, 모든 옵션이 실제 `gcloud` 도움말에 있는지 대조했습니다. 처음 실행할 때 고칠 것이 나올 수 있습니다.

## 만들어지는 것

이름이 모두 `opsnav-`로 시작합니다. **공유 프로젝트의 기존 네트워크, 방화벽 규칙, 프로젝트 권한은 바꾸지 않습니다.**

| 자원 | 용도 |
|---|---|
| 전용 네트워크(VPC)와 서브넷 | 다른 사람의 서버와 분리 |
| VM 1대, 외부 IP 없음 | 앱 실행. SSH 포트는 열지 않음 |
| 데이터 디스크 10GB | 분석 기록과 처리 상태. 매일 스냅샷, 14일 보관 |
| 로드밸런서, 인증서, IAP | HTTPS 접속과 Google 로그인 |
| Cloud NAT와 고정 IP | Managed, Anthropic, endoflife.date로 나가는 길 |
| Secret Manager 비밀 3개 | 토큰과 API 키 |
| Artifact Registry 저장소 | 앱 이미지 |

VM, 로드밸런서, NAT, IP, 디스크에 **매달 비용이 듭니다**. 금액은 [Google Cloud 가격 계산기](https://cloud.google.com/products/calculator)에서 확인하세요. 비용의 큰 부분은 VM이며, `MACHINE_TYPE`으로 줄일 수 있습니다.

## 준비물

1. **권한:** 위 자원을 만들 권한. 프로젝트의 편집자(Editor)면 대개 충분합니다. 다른 계정에 권한을 주는 일만 관리자가 한 번 해야 합니다(아래 3번).
2. **도메인:** A 레코드를 추가할 수 있는 주소(예: `ops.example.com`).
3. **토큰 3개:** `.env`에 쓰던 것과 같은 종류입니다([README](../README.md#1-토큰)). 운영용은 새로 발급하는 편이 좋습니다.
4. **도구:** `gcloud`, Docker, git. Cloud Shell에는 모두 있습니다. Windows에서는 Git Bash로 실행하고 Docker Desktop을 켜 둡니다.

## 순서

```bash
gcloud auth login
cd deploy/gcp
cp settings.example.env settings.env     # 값을 채움. 비밀은 넣지 않음
bash 1-check.sh                          # 읽기만 함
bash 2-setup.sh                          # 자원을 만듦. 비용이 시작됨
bash 3-deploy.sh                         # 이미지를 만들어 VM에서 실행
```

1. **`1-check.sh`** 는 아무것도 바꾸지 않습니다. `MISSING` 줄이 있으면 그 목록을 프로젝트 관리자에게 전달하세요.
2. **`2-setup.sh`** 는 프로젝트 ID를 입력해야 시작합니다. 토큰 3개를 물어보고, 입력한 값은 화면에 보이지 않습니다. 도중에 실패하면 고친 뒤 다시 실행하면 됩니다. 이미 있는 것은 건너뜁니다.
3. **관리자에게 부탁할 명령**이 끝에 나오면 전달합니다(`.generated/for-admin.sh`에도 저장됨). VM이 비밀 3개와 이미지를 읽고, 지정한 사람이 앱을 여는 권한입니다. `opsnav-*` 자원에만 적용됩니다. `1-check.sh`에는 이 권한이 `ADMIN`으로 나옵니다.
4. 함께 나오는 **IP를 도메인의 A 레코드로** 등록합니다. Managed 클러스터가 접속 IP를 제한한다면 NAT IP도 허용합니다.
5. **`3-deploy.sh`** 는 커밋되지 않은 변경이 있으면 멈춥니다. 첫 실행은 10분쯤 걸릴 수 있습니다.
6. 인증서는 DNS를 등록한 뒤 1시간 이상 걸릴 수 있습니다. 그동안 브라우저에 보안 오류가 나오는 것은 정상입니다.

`https://{도메인}`을 열어 로그인한 뒤, **Status** 페이지에서 세 연결이 모두 정상인지 확인하세요.

## 운영

| 할 일 | 방법 |
|---|---|
| 새 버전 배포 | `package.json`의 version을 올려 커밋하고 `bash 3-deploy.sh`. 몇 분간 접속되지 않음 |
| 이전 버전으로 되돌리기 | 그 버전의 커밋을 checkout하고 `bash 3-deploy.sh --again` |
| 사람 추가 | `settings.env`의 `MEMBERS`에 넣고 `bash 2-setup.sh`. 관리자용 명령이 나오면 전달. 그룹(`group:`)으로 지정해 두면 사람이 바뀌어도 다시 하지 않아도 됨 |
| 사람 제거 | GCP 콘솔 > IAP > `opsnav-backend`에서 제거. `MEMBERS`에서 지우기만 하면 권한은 남음 |
| 토큰 교체 | `gcloud secrets versions add opsnav-dt-api-token --data-file=-`에 새 값을 넣고 VM 재시작 |
| 모두 삭제 | `bash teardown.sh`. 데이터 디스크와 비밀은 남음. `--with-data`를 붙이면 그것도 삭제 |

## 문제가 생기면

| 증상 | 확인할 것 |
|---|---|
| 앱이 응답하지 않는다고 나옴 | 함께 출력되는 `opsnav:` 줄. 나중에는 `gcloud compute instances get-serial-port-output opsnav-vm --zone={ZONE}` |
| 로그인 뒤 "액세스 권한이 없습니다" | 그 계정이 `MEMBERS`에 있는지 |
| 회사 밖 계정이 로그인하지 못함 | 기본 로그인 방식은 같은 Google 조직의 계정만 받음 |
| `2-setup.sh`가 IAP에서 OAuth 클라이언트를 요구함 | 콘솔에서 OAuth 클라이언트를 만들고 `gcloud compute backend-services update opsnav-backend --global --iap=enabled,oauth2-client-id=…,oauth2-client-secret=…` |
| Status에서 Managed만 실패 | 클러스터가 NAT IP를 막는지 |

## 보안에 관한 메모

- 앱은 이 백엔드용으로 IAP가 서명한 요청만 받습니다. IAP가 꺼져 있으면 `3-deploy.sh`가 멈춥니다.
- VM의 서비스 계정은 비밀 3개와 이미지 저장소만 읽을 수 있습니다.
- 비밀은 VM 메타데이터에 넣지 않습니다. 다만 Docker가 컨테이너 설정으로 VM의 부팅 디스크에 보관합니다. 이 디스크는 Google이 암호화합니다.
