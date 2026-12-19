import { describe, expect, it } from "vitest";

import { ADVISORY_KINDS, kindForScheme, monthOptions, toggled, evidenceReady, figureReady, splitList } from "./form-logic";

const ev = { digest: "a".repeat(64), scheme: "SOC 2", issuer: "Auditor LLP", legal_entity: "Zoiko Ltd", holder: "zoiko", products: "verify_api, hosted_flow", period_start: "2026-01-01", period_end: "2026-12-31" };
const fig = { service: "verify_api", region: "uk-1", window_label: "2026-10", numerator: "9990", denominator: "10000", source_ref: "telemetry:2026-10" };

describe("trust center form rules", () => {
  it("splits lists on commas and lines and drops blanks", () => {
    expect(splitList("a, b,,\n c ")).toEqual(["a", "b", "c"]);
  });
  it("needs a real digest, a covered product and a period that does not end before it starts", () => {
    expect(evidenceReady(ev)).toBe(true);
    expect(evidenceReady({ ...ev, digest: "xyz" })).toBe(false);
    expect(evidenceReady({ ...ev, products: " , " })).toBe(false);
    expect(evidenceReady({ ...ev, period_end: "2025-12-31" })).toBe(false);
  });
  it("accepts a figure only when good does not exceed eligible and eligible is above zero", () => {
    expect(figureReady(fig)).toBe(true);
    expect(figureReady({ ...fig, numerator: "10001" })).toBe(false);
    expect(figureReady({ ...fig, denominator: "0" })).toBe(false);
    expect(figureReady({ ...fig, window_label: "October" })).toBe(false);
    expect(figureReady({ ...fig, numerator: "" })).toBe(false);
  });
});

describe("Trust Center dropdown choices", () => {
  it("ties the schemes the cell restricts to the one kind of evidence they go with", () => {
    expect(kindForScheme("SOC 2")).toBe("report");
    expect(kindForScheme(" iso 27001 ")).toBe("certificate");
    expect(kindForScheme("FedRAMP")).toBe("program_listing");
    expect(kindForScheme("PCI DSS")).toBeNull();
  });

  it("offers the last twelve whole months, newest first, in the form the cell expects", () => {
    const m = monthOptions(new Date("2026-12-17T10:00:00Z"));
    expect(m).toHaveLength(12);
    expect(m[0]).toEqual({ id: "2026-11", label: "November 2026" });
    expect(m[11]!.id).toBe("2025-12");
    expect(m.every((x) => /^\d{4}-\d{2}$/.test(x.id))).toBe(true);
    expect(monthOptions(new Date("2026-01-05T00:00:00Z"))[0]!.id).toBe("2025-12");
  });

  it("adds a value to a list or takes it out", () => {
    expect(toggled(["a"], "b")).toEqual(["a", "b"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
  });

  it("names every advisory kind the cell accepts", () => {
    expect(ADVISORY_KINDS.map((k) => k.id)).toEqual(["PUBLISH", "UPDATE", "CORRECTION", "RESOLVE", "POSTMORTEM"]);
  });
});
