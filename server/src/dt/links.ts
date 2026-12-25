/**
 * Links into the Dynatrace Managed UI (docs/design.md §5.3). Types without a page known here open
 * the generic entity page.
 */
import { entityType } from "@opsnav/shared/problem";

const PAGES: Record<string, (id: string) => string> = {
  SERVICE: (id) => `#newservices/serviceOverview;id=${id}`,
  HOST: (id) => `#newhosts/hostdetails;id=${id}`,
  PROCESS_GROUP: (id) => `#processgroupdetails;id=${id}`,
  PROCESS_GROUP_INSTANCE: (id) => `#processdetails;id=${id}`,
  APPLICATION: (id) => `#uemapplications/uemappmetrics;uemapplicationId=${id}`,
};

export type Links = { problem: (problemId: string) => string; entity: (id: string) => string | null };

export const linksTo = (uiBase: string): Links => {
  const base = uiBase.replace(/\/+$/, "");
  return {
    problem: (problemId) => `${base}/#problems/problemdetails;pid=${encodeURIComponent(problemId)}`,
    // Only real entity ids: the "events" centre of a problem has none.
    entity: (id) => /^[A-Z_]+-[0-9A-F]+$/.test(id) ? `${base}/${PAGES[entityType(id)]?.(id) ?? `ui/entity/${id}`}` : null,
  };
};
