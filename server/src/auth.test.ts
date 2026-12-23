import { describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { AuthError, IAP_HEADER, IAP_ISSUER, iapAuth } from "./auth.js";

const AUDIENCE = "/projects/1/global/backendServices/2";

const setup = async () => {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256" };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, audience = AUDIENCE, issuer = IAP_ISSUER) =>
    new SignJWT(claims).setProtectedHeader({ alg: "ES256", kid: "k1" }).setIssuer(issuer).setAudience(audience)
      .setIssuedAt().setExpirationTime("5m").sign(privateKey);
  return { auth: iapAuth(AUDIENCE, keys), sign };
};

describe("iapAuth", () => {
  it("returns the e-mail of a valid assertion", async () => {
    const { auth, sign } = await setup();
    await expect(auth({ [IAP_HEADER]: await sign({ email: "kim@example.com" }) })).resolves.toBe("kim@example.com");
  });

  it("rejects a missing assertion", async () => {
    const { auth } = await setup();
    await expect(auth({})).rejects.toBeInstanceOf(AuthError);
  });

  it("rejects another backend's audience", async () => {
    const { auth, sign } = await setup();
    await expect(auth({ [IAP_HEADER]: await sign({ email: "kim@example.com" }, "/projects/1/global/backendServices/9") }))
      .rejects.toBeInstanceOf(AuthError);
  });

  it("ignores the unsigned e-mail header", async () => {
    const { auth } = await setup();
    await expect(auth({ "x-goog-authenticated-user-email": "accounts.google.com:evil@example.com" })).rejects.toBeInstanceOf(AuthError);
  });
});
