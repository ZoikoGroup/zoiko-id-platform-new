import { describe, expect, it } from "vitest";

import { claimsPdf, looksLikePdf, MAX_PDF_BYTES, pdfProblem, renderScale } from "./pdf-logic";

describe("PDF identity documents", () => {
  it("recognises the header, not the name", () => {
    expect(looksLikePdf(new TextEncoder().encode("%PDF-1.7\n"))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("MZ\x90\x00 evil.pdf"))).toBe(false);
    expect(looksLikePdf(new Uint8Array([0x25, 0x50]))).toBe(false);
  });
  it("accepts a claim by type or by name when the type is empty", () => {
    expect(claimsPdf({ type: "application/pdf" })).toBe(true);
    expect(claimsPdf({ type: "", name: "passport.PDF" })).toBe(true);
    expect(claimsPdf({ type: "image/png", name: "a.pdf" })).toBe(false);
  });
  it("limits size", () => {
    expect(pdfProblem({ size: 0 })).toMatch(/empty/);
    expect(pdfProblem({ size: MAX_PDF_BYTES + 1 })).toMatch(/10 MB/);
    expect(pdfProblem({ size: 500_000 })).toBeNull();
  });
  it("draws a page no larger than 2000 pixels on its long side", () => {
    expect(renderScale(612, 792)).toBeCloseTo(2000 / 792);
    expect(renderScale(0, 0)).toBe(1);
    expect(renderScale(10, 10)).toBe(4);
  });
});
