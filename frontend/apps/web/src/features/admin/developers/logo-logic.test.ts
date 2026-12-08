import { describe, expect, it } from "vitest";

import { base64Of, logoFileProblem, logoStatusText, MAX_LOGO_BYTES } from "./logo-logic";

describe("the logo upload", () => {
  it("accepts a JPEG or PNG up to 2 MB and refuses everything else with a reason", () => {
    expect(logoFileProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(logoFileProblem({ type: "image/jpeg", size: MAX_LOGO_BYTES })).toBeNull();
    expect(logoFileProblem(null)).toMatch(/choose/i);
    expect(logoFileProblem({ type: "image/svg+xml", size: 100 })).toMatch(/JPEG or PNG/);
    expect(logoFileProblem({ type: "application/pdf", size: 100 })).toMatch(/JPEG or PNG/);
    expect(logoFileProblem({ type: "image/png", size: MAX_LOGO_BYTES + 1 })).toMatch(/2 MB/);
    expect(logoFileProblem({ type: "image/png", size: 0 })).toMatch(/empty/);
  });
  it("sends only the base64 part of a data URL", () => {
    expect(base64Of("data:image/png;base64,QUJD")).toBe("QUJD");
    expect(base64Of("QUJD")).toBe("QUJD");
  });
  it("says in plain words where the logo stands, and that a sandbox shows it while it waits", () => {
    expect(logoStatusText(undefined, "PRODUCTION").text).toMatch(/company name as text/);
    expect(logoStatusText({ status: "APPROVED", shown: true }, "PRODUCTION").tone).toBe("ok");
    expect(logoStatusText({ status: "PENDING", shown: false }, "PRODUCTION").text).toMatch(/customers see your company name/);
    expect(logoStatusText({ status: "PENDING", shown: true }, "SANDBOX").text).toMatch(/sandbox test page already shows it/);
    const rejected = logoStatusText({ status: "REJECTED", shown: false, note: "Too blurry to read" }, "PRODUCTION");
    expect(rejected.tone).toBe("bad");
    expect(rejected.text).toContain("Too blurry to read");
  });
});
