import { describe, expect, it } from "vitest";

import { formErrors, formFrom, toEvidence } from "./approval";

const FILLED = {
  contractReference: " CTR-1 ",
  contractDate: "2026-12-15",
  privacyUrl: "https://acme.example/privacy",
  dpaSigned: false,
  dpaReference: "left over",
  incidentEmail: "incidents@acme.example",
  incidentPhone: "+442079460000",
  securityEmail: "security@acme.example",
  domainReference: "DOM-1",
};

describe("production approval form", () => {
  it("asks for every field of an empty form", () => {
    expect(Object.keys(formErrors(formFrom(null), "2027-01-02"))).toHaveLength(7);
  });
  it("accepts a filled form and drops the reference of an unsigned agreement", () => {
    expect(formErrors(FILLED, "2027-01-02")).toEqual({});
    expect(toEvidence(FILLED)).toMatchObject({ contract_reference: "CTR-1", dpa_signed: false, dpa_reference: null });
  });
  it("refuses a future date, plain http, a local phone number and a signed agreement with no reference", () => {
    const bad = { ...FILLED, contractDate: "2027-02-01", privacyUrl: "http://acme.example", incidentPhone: "02079460000", dpaSigned: true, dpaReference: "" };
    expect(Object.keys(formErrors(bad, "2027-01-02")).sort()).toEqual(["contractDate", "dpaReference", "incidentPhone", "privacyUrl"]);
  });
});
