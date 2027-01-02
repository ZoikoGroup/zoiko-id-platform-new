import { describe, expect, it } from "vitest";

import { connectionConfig, makeKeyPair } from "./client-keys";

describe("application key pair", () => {
  it("makes an ES256 public key set and keeps the private key out of it", async () => {
    const k = await makeKeyPair();
    const jwk = k.publicKeySet.keys[0]!;
    expect(jwk).toMatchObject({ kty: "EC", crv: "P-256", alg: "ES256", use: "sig", kid: k.kid });
    expect(jwk).not.toHaveProperty("d");
    expect(JSON.stringify(k.publicKeySet)).not.toContain("PRIVATE");
    expect(k.privateKeyPem).toMatch(/^-----BEGIN PRIVATE KEY-----\n[\s\S]+\n-----END PRIVATE KEY-----\n$/); // zid-secret-scan: allow (a pattern, not a key)
  });
});

describe("connection config", () => {
  it("has no secret and names the discovery address", () => {
    const c = connectionConfig({ issuer: "https://api.example/", clientId: "app-1", clientType: "PUBLIC", redirectUris: ["https://a/cb"], scopes: ["openid"] });
    expect(c.discovery_url).toBe("https://api.example/.well-known/openid-configuration");
    expect(c.token_endpoint_auth_method).toBe("none");
    expect(JSON.stringify(c)).not.toMatch(/secret|PRIVATE/i);
  });
  it("points a server app at its private key file", () => {
    const c = connectionConfig({ issuer: "https://api.example", clientId: "app-2", clientType: "CONFIDENTIAL", redirectUris: [], scopes: ["openid"], keyId: "key-1" });
    expect(c).toMatchObject({ token_endpoint_auth_method: "private_key_jwt", key_id: "key-1", private_key_file: "private-key.pem" });
  });
});
