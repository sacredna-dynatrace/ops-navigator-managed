/** The words of the Blast radius page: durations, origins, and the Korean summary of a problem. */
import type { BlastGraph } from "@opsnav/shared/api-types";
import { entityType, type Problem } from "@opsnav/shared/problem";

export const formatWhen = (iso: string) => {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "—";
  return new Date(time).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** An open problem lasts until now. */
const durationMinutes = (problem: Problem, now: number) => Math.round(((problem.end ? Date.parse(problem.end) : now) - Date.parse(problem.start)) / 60000);
const durationText = (minutes: number, hour: string, minute: string) => {
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  return minutes < 60 ? `${minutes}${minute}` : `${Math.floor(minutes / 60)}${hour} ${minutes % 60}${minute}`;
};
export const formatDuration = (problem: Problem, now: number) => durationText(durationMinutes(problem, now), " h", " min") ?? "—";

/** Unknown categories and types fall back to their raw value rather than a guessed translation. */
const CATEGORY_KO: Record<string, string> = {
  AVAILABILITY: "가용성 문제", ERROR: "오류 증가", PERFORMANCE: "응답 지연", RESOURCE_CONTENTION: "리소스 경합",
  CUSTOM_ALERT: "사용자 정의 알림", MONITORING_UNAVAILABLE: "모니터링 불가", INFO: "정보성 이벤트",
};
const ENTITY_KO: Record<string, string> = {
  SERVICE: "서비스", HOST: "호스트", PROCESS_GROUP_INSTANCE: "프로세스", PROCESS_GROUP: "프로세스 그룹",
  CLOUD_APPLICATION: "쿠버네티스 워크로드", CLOUD_APPLICATION_INSTANCE: "쿠버네티스 파드", CLOUD_APPLICATION_NAMESPACE: "쿠버네티스 네임스페이스",
  KUBERNETES_CLUSTER: "쿠버네티스 클러스터", KUBERNETES_NODE: "쿠버네티스 노드", CUSTOM_DEVICE: "커스텀 디바이스", CUSTOM_DEVICE_GROUP: "커스텀 디바이스 그룹",
  AWS_LAMBDA_FUNCTION: "Lambda 함수", DISK: "디스크", QUEUE: "큐", HTTP_CHECK: "HTTP 체크", SYNTHETIC_TEST: "합성 모니터",
  APPLICATION: "웹 애플리케이션", MOBILE_APPLICATION: "모바일 애플리케이션", CUSTOM_APPLICATION: "커스텀 애플리케이션",
};
const IMPACT_KO: Record<string, string> = { SERVICES: "서비스", INFRASTRUCTURE: "인프라", APPLICATION: "애플리케이션", ENVIRONMENT: "환경" };

export const entityKindKo = (id: string) => ENTITY_KO[entityType(id)] ?? entityType(id).toLowerCase();

export const exposedCount = (graph: BlastGraph) => graph.exposedShown + graph.hidden.reduce((sum, count) => sum + count, 0);

/**
 * Davis writes in English and customer problem text is not sent to a translator, so the Korean is
 * built from the problem's structured fields, with Davis's own text one click away.
 */
export const koreanSummary = (problem: Problem, graph: BlastGraph | null, users: number | null, now: number): string[] => {
  const lines: string[] = [];
  const duration = durationText(durationMinutes(problem, now), "시간", "분");
  const when = `${formatWhen(problem.start)}에 시작된 ${CATEGORY_KO[problem.category] ?? problem.category} 문제`;
  lines.push(!duration ? `${when}입니다.` : problem.active ? `${when}로, 현재까지 ${duration} 동안 진행 중입니다.` : `${when}로, ${duration} 동안 지속된 뒤 종료되었습니다.`);

  const origin = problem.originEntity;
  if (problem.origin === "root" && origin) {
    lines.push(`Davis가 근본 원인으로 ${entityKindKo(origin.id)} '${origin.name}'을(를) 지목했습니다.`);
  } else if (origin) {
    lines.push(`다른 엔티티에서 전파된 원인 없이, ${entityKindKo(origin.id)} '${origin.name}' 자체에서 발생한 문제입니다.`);
  } else {
    lines.push(`같은 시간대에 발생한 이벤트 ${problem.affected.length}건을 Davis가 하나의 문제로 묶었지만, 인과관계는 연결하지 않았습니다.`);
  }

  const byKind = new Map<string, number>();
  for (const entity of problem.affected) byKind.set(entityKindKo(entity.id), (byKind.get(entityKindKo(entity.id)) ?? 0) + 1);
  const breakdown = [...byKind].map(([kind, count]) => `${kind} ${count}개`).join(", ");
  lines.push(`영향을 받은 엔티티는 ${problem.affected.length}개입니다${breakdown ? ` (${breakdown})` : ""}.`);
  if (users !== null) lines.push(`Davis 추정으로 사용자 약 ${users.toLocaleString()}명이 영향을 받았습니다.`);
  lines.push(`영향 범위: ${IMPACT_KO[problem.impactLevel] ?? problem.impactLevel}.`);

  if (!graph || !origin) return lines;
  if (graph.shared.length > 0) {
    const names = graph.shared.map((entry) => `'${entry.name}'`).join(", ");
    const callers = Math.max(...graph.shared.map((entry) => entry.callers));
    lines.push(`'${origin.name}'이(가) 호출하는 ${names}도 함께 실패했고, 영향받은 서비스 중 최대 ${callers}개(근본 원인 포함)가 이를 호출합니다. 공통 의존성인 ${names}이(가) 더 깊은 원인일 수 있습니다.`);
  }
  const exposed = exposedCount(graph);
  if (exposed > 0) lines.push(graph.direction === "callees"
    ? `이 애플리케이션이 의존하는 서비스 중 ${exposed}개는 영향 대상으로 표시되지 않았습니다.`
    : `이 문제의 엔티티에 의존하지만 영향 대상으로 표시되지 않은 엔티티가 ${exposed}개 있습니다.`);
  return lines;
};

/** "2 × apache-tomcat-*" when the events are one process on several hosts, otherwise a count. */
export const eventsLabel = (problem: Problem) => {
  const names = new Set(problem.affected.map((entity) => entity.name));
  return names.size === 1 ? `${problem.affected.length} × ${[...names][0]}` : `${problem.affected.length} entities`;
};
export const originLabel = (problem: Problem) =>
  problem.origin === "root" ? `Root: ${problem.originEntity?.name ?? ""}`
    : problem.origin === "self" ? `Self: ${problem.originEntity?.name ?? ""}`
    : `Events: ${eventsLabel(problem)}`;
export const categoryLabel = (category: string) => category.toLowerCase().replace(/_/g, " ");
