/** Key pair and config file for an application that signs in with Zoiko iD.
 * The key pair is made in the person's browser. Only the PUBLIC key set is sent to Zoiko iD; the private key goes
 * only into the file the person downloads. */

export type MadeKey = { kid: string; publicKeySet: { keys: Record<string, unknown>[] }; privateKeyPem: string };

function toBase64(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}

/** A PEM block for a PKCS#8 private key (lines of 64 characters). */
export function pem(pkcs8: ArrayBuffer): string {
  const body = toBase64(pkcs8).match(/.{1,64}/g)!.join("\n");
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`; // zid-secret-scan: allow (frames a key the person makes in their own browser)
}

/** An ES256 (P-256) key pair, the algorithm Zoiko iD accepts for a signed client proof. */
export async function makeKeyPair(): Promise<MadeKey> {
  const subtle = globalThis.crypto.subtle;
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await subtle.exportKey("jwk", pair.publicKey);
  const kid = `key-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  const publicJwk = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, kid, use: "sig", alg: "ES256" };
  const privateKeyPem = pem(await subtle.exportKey("pkcs8", pair.privateKey));
  return { kid, publicKeySet: { keys: [publicJwk] }, privateKeyPem };
}

/** What a developer's app reads to connect. It holds no secret: the private key is a separate file. */
export function connectionConfig(o: { issuer: string; clientId: string; clientType: "PUBLIC" | "CONFIDENTIAL"; redirectUris: string[]; scopes: string[]; keyId?: string }) {
  const base = o.issuer.replace(/\/$/, "");
  return {
    issuer: base,
    discovery_url: `${base}/.well-known/openid-configuration`,
    client_id: o.clientId,
    client_type: o.clientType,
    redirect_uris: o.redirectUris,
    scopes: o.scopes,
    token_endpoint_auth_method: o.clientType === "PUBLIC" ? "none" : "private_key_jwt",
    ...(o.keyId ? { key_id: o.keyId, private_key_file: "private-key.pem" } : {}),
  };
}

/** Saves text as a file in the browser. */
export function download(filename: string, text: string, type = "application/json"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
