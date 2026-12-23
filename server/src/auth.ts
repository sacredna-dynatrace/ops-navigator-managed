/**
 * Who is calling (docs/design.md §8).
 *
 * - `none`: local development; everyone is "dev".
 * - `iap`: the BFF runs behind GCP Identity-Aware Proxy. IAP signs each request's
 *   `x-goog-iap-jwt-assertion`; the BFF verifies it (issuer, audience, ES256 with Google's keys) and
 *   takes the e-mail from it. The plain `x-goog-authenticated-user-email` header is not trusted: a
 *   request that reached the VM without passing IAP could set it.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export const IAP_ISSUER = "https://cloud.google.com/iap";
export const IAP_JWKS_URL = "https://www.gstatic.com/iap/verify/public_key-jwk";
export const IAP_HEADER = "x-goog-iap-jwt-assertion";

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export type Authenticate = (headers: Record<string, string | string[] | undefined>) => Promise<string>;

export const noAuth: Authenticate = async () => "dev";

export const iapAuth = (audience: string, keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(IAP_JWKS_URL))): Authenticate =>
  async (headers) => {
    const raw = headers[IAP_HEADER];
    const token = Array.isArray(raw) ? raw[0] : raw;
    if (!token) throw new AuthError("missing IAP assertion");
    try {
      const { payload } = await jwtVerify(token, keys, { issuer: IAP_ISSUER, audience, algorithms: ["ES256"] });
      if (typeof payload.email !== "string" || !payload.email) throw new AuthError("IAP assertion has no e-mail");
      return payload.email;
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw new AuthError("invalid IAP assertion");
    }
  };
