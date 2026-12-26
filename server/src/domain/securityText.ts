/** Each signal's level and its fixed words: a meaning is fixed here once. From the SaaS app (legacy/ui/app/securitySignals.ts). */
import type { SecCategory, SecKind, SecSeverity } from "@opsnav/shared/security";

export const KINDS: Record<SecKind, { category: SecCategory; severity: SecSeverity; title: string; why: string; action: string }> = {
  scanner_tool: {
    category: "web", severity: "high", title: "공격 도구 접근",
    why: "sqlmap, nikto, nuclei 같은 공격·스캔 도구의 User-Agent로 들어온 요청입니다.",
    action: "출발지 IP를 WAF나 방화벽에서 차단하고, 같은 IP의 다른 요청을 확인하세요.",
  },
  injection: {
    category: "web", severity: "high", title: "인젝션·경로 조작 시도",
    why: "요청에 SQL 인젝션, 스크립트, 경로 조작(../), JNDI 같은 공격 문자열이 들어 있습니다.",
    action: "2xx로 응답한 요청을 애플리케이션 로그에서 확인하고, 입력 검증과 WAF 규칙을 점검하세요.",
  },
  probe_path: {
    category: "web", severity: "medium", title: "민감 파일 탐색",
    why: "/.env, /.git, wp-login.php처럼 외부에 노출되면 안 되는 경로를 요청했습니다.",
    action: "2xx 응답이 있으면 파일이 실제로 내려갔는지 응답 크기로 확인하고, 반복되면 출발지 차단을 검토하세요.",
  },
  auth_denied: {
    category: "denied", severity: "medium", title: "401/403 반복",
    why: "한 IP가 인증·권한 거부(401/403)를 반복해서 받았습니다.",
    action: "토큰 만료나 내부 도구 같은 정상 클라이언트인지 확인하세요. 외부 IP가 반복하면 매크로나 크리덴셜 스터핑을 의심하고 rate limit이나 차단을 검토하세요.",
  },
  ssh_fail: {
    category: "logon", severity: "medium", title: "SSH 로그온 실패",
    why: "SSH 암호·키 인증에 실패했거나 없는 계정으로 접속을 시도했습니다. 건수는 로그 줄이 아니라 접속 수입니다.",
    action: "출발지가 알려진 곳인지 확인하고, 외부에서 반복되면 방화벽에서 SSH(22)를 필요한 IP로만 제한하고 암호 인증을 끄세요.",
  },
  root_login: {
    category: "logon", severity: "high", title: "root 직접 로그온",
    why: "SSH로 root에 바로 로그온했습니다.",
    action: "누가 접속했는지 확인하고, root 직접 로그온(PermitRootLogin)을 끄는 것을 검토하세요.",
  },
  sudo_fail: {
    category: "logon", severity: "medium", title: "sudo 거부",
    why: "sudo 암호가 틀렸거나 sudoers에 없는 사용자가 sudo를 시도했습니다.",
    action: "해당 사용자에게 확인하고, 반복되면 계정 탈취를 의심하세요.",
  },
  auth_injection: {
    category: "logon", severity: "high", title: "SSH 로그의 공격 문자열",
    why: "SSH 접속 요청이나 사용자 이름에 Log4Shell(${jndi:)·Shellshock(() { :;) 같은 공격 문자열이 들어 있습니다. 로그온 성공 여부와 상관없이 이 서버를 노린 탐색입니다.",
    action: "회사가 승인한 취약점 점검인지 확인하세요. 아니면 SSH(22)를 외부에 열어 둔 이유를 점검하고 출발지를 차단하세요. 같은 서버의 Java 애플리케이션 Log4j 버전도 확인하세요.",
  },
};

export const NOTES = {
  internal: "내부 IP입니다. 내부 도구이거나 인증 협상일 가능성이 큽니다.",
  proxy: "내부 IP만 기록되어 있습니다. 프록시를 거친 요청이면 실제 출발지는 앞단 프록시의 로그에서 확인해야 합니다.",
  refused: "모두 4xx/5xx로 거부되었습니다.",
  redirected: "2xx 없이 리다이렉트(3xx)나 거부(4xx/5xx)로만 응답했습니다. 요청한 경로의 내용은 나가지 않았습니다.",
  no_body: "2xx 응답에는 본문이 없었습니다. 요청한 경로의 내용은 나가지 않았습니다.",
  answered: "2xx로 응답한 요청이 있습니다. 실제로 무엇이 내려갔는지 확인하세요.",
  default_page: "2xx 응답이 모두 서로 다른 경로에 거의 같은 크기입니다. 없는 경로에 돌려주는 기본 페이지로 보이며, 파일이 실제로 나간 것은 아닐 가능성이 큽니다.",
  survey: "zgrab·masscan은 인터넷 전체를 훑는 스캐너라 공개 서버라면 늘 보입니다.",
  vuln_scanner: "Nessus·Qualys 같은 취약점 스캐너가 자기 이름을 남긴 점검 문자열입니다. 회사가 맡긴 점검이면 정상입니다.",
} as const;
export type Note = keyof typeof NOTES;

/** The kind's action is about 2xx answers; these replace it when there were none that mattered. */
export const NOT_SERVED_ACTION = "내용은 나가지 않았습니다. 같은 출발지가 반복되거나 다른 사이트로 번지면 WAF·방화벽에서 출발지 차단을 검토하세요.";
export const DEFAULT_PAGE_ACTION = "기본 페이지라는 판단이 맞는지, 요청한 경로를 직접 열어 확인하세요. 반복되면 출발지 차단을 검토하세요.";
