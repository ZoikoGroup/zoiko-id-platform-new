import { describe, expect, it } from "vitest";

import { guideFor, settingsFor, TOOLS } from "./connect-logic";

const input = { clientId: "app-1", issuer: "https://api.example/", redirectUri: "http://127.0.0.1:4001/callback", kind: "PUBLIC" as const };

describe("connect your project guide", () => {
  it("fills in this app's own client id, issuer and return address, and holds no secret", () => {
    for (const t of TOOLS) {
      const g = guideFor(t.id, { ...input, kind: t.kind });
      const text = JSON.stringify(g);
      expect(text).toContain("app-1");
      expect(text).not.toMatch(/client_secret|BEGIN PRIVATE/i);
    }
    expect(guideFor("react", input).code?.text).toContain('authority: "https://api.example"');
  });
  it("a browser app is told it has no key, a server app that it signs with its private key", () => {
    expect(settingsFor(input).find(([k]) => k === "Proves itself with")![1]).toMatch(/PKCE only/);
    expect(settingsFor({ ...input, kind: "CONFIDENTIAL" }).find(([k]) => k === "Proves itself with")![1]).toMatch(/private key/);
  });
  it("only Zoiko's own kits get a Zoiko code sample, and other tools say they are untested", () => {
    expect(guideFor("node", { ...input, kind: "CONFIDENTIAL" }).code?.text).toContain("@zoiko/sign-in");
    expect(guideFor("python", { ...input, kind: "CONFIDENTIAL" }).code?.text).toContain("zoiko_sign_in");
    expect(guideFor("other", { ...input, kind: "CONFIDENTIAL" }).code).toBeNull();
    expect(guideFor("other", { ...input, kind: "CONFIDENTIAL" }).note).toMatch(/not tested/);
  });
});
