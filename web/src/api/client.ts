/** Calls to the BFF. The browser never talks to Dynatrace or Anthropic directly. */
import type { Health, PublicConfig, ZonesResponse } from "@opsnav/shared/api-types";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

const getJson = async <T,>(path: string): Promise<T> => {
  const response = await fetch(path, { headers: { Accept: "application/json" } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError((body as { message?: string }).message ?? response.statusText, response.status);
  return body as T;
};

export const api = {
  health: () => getJson<Health>("/api/health"),
  config: () => getJson<PublicConfig>("/api/config"),
  zones: () => getJson<ZonesResponse>("/api/zones"),
};
