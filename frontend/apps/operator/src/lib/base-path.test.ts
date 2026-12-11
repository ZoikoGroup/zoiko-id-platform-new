import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { BASE_PATH, stripBase, withBase } from "./base-path";

describe("base path", () => {
  it("matches next.config basePath", () => {
    const cfg = readFileSync(join(process.cwd(), "next.config.mjs"), "utf8");
    expect(cfg).toContain(`basePath: "${BASE_PATH}"`);
  });
  it("adds the base once and only to root-relative paths", () => {
    expect(withBase("/sign-in")).toBe("/operator/sign-in");
    expect(withBase("/operator/sign-in")).toBe("/operator/sign-in");
    expect(withBase("/api/auth/session")).toBe("/operator/api/auth/session");
    expect(withBase("//evil.example")).toBe("//evil.example");
    expect(withBase("https://x.example/a")).toBe("https://x.example/a");
  });
  it("removes the base from a browser path so a stored return address never doubles it", () => {
    expect(stripBase("/operator/requests?a=1")).toBe("/requests?a=1");
    expect(stripBase("/operator")).toBe("/");
    expect(stripBase("/requests")).toBe("/requests");
    expect(stripBase("/operatorx/y")).toBe("/operatorx/y");
    expect(withBase(stripBase("/operator/requests"))).toBe("/operator/requests");
  });
});
