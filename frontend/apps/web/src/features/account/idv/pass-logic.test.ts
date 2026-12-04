import type { PassSchema } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { canAccept, ineligibleText, pickSchema, schemaBody } from "./pass-logic";

const s = (over: Partial<PassSchema>): PassSchema => ({ schema_id: "gb.pass", version: 1, market: "GB", status: "APPROVED", min_grade: "FACE_MATCH_NO_LIVENESS", allowed_formats: ["SD_JWT_VC"], max_source_age_days: 365, claims: [], ...over });

describe("Pass screens", () => {
  it("offers the newest approved schema for the market and format, or nothing", () => {
    expect(pickSchema([s({ version: 1 }), s({ version: 3 }), s({ market: "DE", version: 9 })], "gb")?.version).toBe(3);
    expect(pickSchema([s({ status: "PROPOSED" })], "GB")).toBeNull();
    expect(pickSchema([s({ allowed_formats: ["MSO_MDOC"] })], "GB")).toBeNull();
    expect(pickSchema(undefined, "GB")).toBeNull();
  });
  it("needs the person's own tick and the exact notice", () => {
    expect(canAccept({ ticked: false, digest: "a" })).toBe(false);
    expect(canAccept({ ticked: true, digest: null })).toBe(false);
    expect(canAccept({ ticked: true, digest: "a" })).toBe(true);
  });
  it("says the check is unchanged when no Pass is offered", () => {
    expect(ineligibleText({ eligible: true, fallback: {} })).toBeNull();
    expect(ineligibleText({ eligible: false, fallback: {} })).toMatch(/unchanged/);
  });
  it("builds a schema proposal and says what is wrong otherwise", () => {
    const f = { id: "gb.pass", market: "gb", claims: "identity_verified: identity_proofed, face_matched\nover_18: age_checked", assertions: "", grade: "CHIP_VERIFIED", formats: ["SD_JWT_VC"], ageDays: "365" };
    const ok = schemaBody(f);
    expect(ok.problem).toBeNull();
    expect(ok.body?.market).toBe("GB");
    expect(ok.body?.claims[0]).toEqual({ claim: "identity_verified", required_assertions: ["identity_proofed", "face_matched"] });
    expect(schemaBody({ ...f, claims: "identity_verified" }).problem).toMatch(/cites at least one/);
    expect(schemaBody({ ...f, id: "Bad Id" }).problem).toMatch(/lower-case/);
    expect(schemaBody({ ...f, formats: [] }).problem).toMatch(/format/);
    expect(schemaBody({ ...f, ageDays: "0" }).problem).toMatch(/days/);
  });
});
