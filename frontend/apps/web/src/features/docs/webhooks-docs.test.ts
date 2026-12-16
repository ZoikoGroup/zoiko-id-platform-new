import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { ALL_EVENTS } from "./webhook-events";
import { WEBHOOK_SECTIONS } from "./webhooks-docs";

/** The Node example in the guide, pulled out of the page and run against a delivery built the way the cell builds one. */
function sample(): (a: Record<string, unknown>) => string {
  const verify = WEBHOOK_SECTIONS.find((s) => s.id === "verify")!;
  const block = verify.blocks.find((b) => b.kind === "code" && b.examples[0]!.code.includes("checkDelivery"));
  if (!block || block.kind !== "code") throw new Error("sample missing");
  const code = block.examples[0]!.code.replace("import crypto from 'node:crypto';", "").replace("export function", "function");
  return new Function("crypto", `${code}\nreturn checkDelivery;`)(crypto);
}

function delivery(body: string, url: string, created: number) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "EdDSA" };
  const comps = ["@method", "@authority", "@target-uri", "content-type", "content-digest", "x-zoiko-event-id"];
  const digest = "sha-256=:" + crypto.createHash("sha256").update(body).digest("base64") + ":";
  const values: Record<string, string> = {
    "@method": "POST",
    "@authority": new URL(url).host,
    "@target-uri": url,
    "content-type": "application/cloudevents+json",
    "content-digest": digest,
    "x-zoiko-event-id": "evt_1",
  };
  const params = `(${comps.map((c) => `"${c}"`).join(" ")});created=${created};keyid="k1"`;
  const base = comps.map((c) => `"${c}": ${values[c]}`).join("\n") + `\n"@signature-params": ${params}`;
  const signature = crypto.sign(null, Buffer.from(base), privateKey).toString("base64");
  return {
    keys: [jwk],
    headers: {
      "content-type": "application/cloudevents+json",
      "content-digest": digest,
      "signature-input": `zid=${params}`,
      signature: `zid=:${signature}:`,
      "x-zoiko-event-id": "evt_1",
    },
  };
}

describe("webhooks guide", () => {
  const url = "https://hooks.example.com/zoiko";
  const body = '{"id":"evt_1"}';
  const now = 1_800_000_000;

  it("has unique section ids", () => {
    const ids = WEBHOOK_SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("its example accepts a genuine delivery and returns the event id", () => {
    const d = delivery(body, url, now);
    expect(sample()({ registeredUrl: url, headers: d.headers, rawBody: Buffer.from(body), keys: d.keys, nowSeconds: now })).toBe("evt_1");
  });

  it("its example refuses a changed body, an old copy, an unknown key and no signature", () => {
    const check = sample();
    const d = delivery(body, url, now);
    const base = { registeredUrl: url, headers: d.headers, rawBody: Buffer.from(body), keys: d.keys, nowSeconds: now };
    expect(() => check({ ...base, rawBody: Buffer.from('{"id":"evt_2"}') })).toThrow();
    expect(() => check({ ...base, nowSeconds: now + 301 })).toThrow("stale");
    expect(() => check({ ...base, keys: [] })).toThrow("unknown");
    expect(() => check({ ...base, headers: { ...d.headers, signature: undefined } })).toThrow("unsigned");
  });

  it("lists exactly the event types the cell allows", () => {
    const file = resolve(process.cwd(), "../../../backend/app/src/zid_platform/modules/webhook/domain/webhooks.py");
    if (!existsSync(file)) return; // the backend is not in this checkout
    const block = readFileSync(file, "utf8").split("SUBSCRIBABLE = {")[1]!.split("\n}\n")[0]!;
    const cell = [...block.matchAll(/^\s+"(com\.zoiko[^"]+)":/gm)].map((m) => m[1]!).sort();
    expect(ALL_EVENTS.map((e) => e[0]).sort()).toEqual(cell);
  });
});
