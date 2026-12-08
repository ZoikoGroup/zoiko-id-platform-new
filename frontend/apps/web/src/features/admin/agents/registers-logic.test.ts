import { describe, expect, it } from "vitest";

import { billBody, billProblems } from "./registers-logic";

const ok = { vendor: "Acme Supplies", reference: "INV-1001", amount: "250.00", currency: "GBP" };

describe("billProblems", () => {
  it("accepts a complete bill", () => expect(billProblems(ok)).toEqual([]));
  it("asks for the vendor and the reference", () => {
    expect(billProblems({ ...ok, vendor: " ", reference: "" })).toHaveLength(2);
  });
  it("refuses zero, negative, text and three decimals", () => {
    for (const amount of ["0", "-5", "abc", "1.234", ""]) expect(billProblems({ ...ok, amount })).toHaveLength(1);
  });
  it("wants three capital letters for the currency", () => {
    for (const currency of ["gbp", "GB", "GBPP", ""]) expect(billProblems({ ...ok, currency })).toHaveLength(1);
  });
});

describe("billBody", () => {
  it("trims what is sent", () => {
    expect(billBody({ vendor: " Acme ", reference: " R1 ", amount: " 5.00 ", currency: " GBP " })).toEqual({ vendor: "Acme", reference: "R1", amount: "5.00", currency: "GBP" });
  });
});
