import { describe, expect, it } from "vitest";

import { stepProblem, typeForTool, type WizardState } from "./wizard-logic";

const base: WizardState = { name: "Payroll", tool: "node", type: "CONFIDENTIAL", redirects: "http://127.0.0.1:4001/callback", keys: '{"keys":[]}', scopes: ["openid"], emailWhy: "" };

describe("typeForTool", () => {
  it("picks the kind the tool needs", () => {
    expect(typeForTool("react", "CONFIDENTIAL")).toBe("PUBLIC");
    expect(typeForTool("node", "PUBLIC")).toBe("CONFIDENTIAL");
    expect(typeForTool("python", "PUBLIC")).toBe("CONFIDENTIAL");
  });
  it("leaves the choice alone for another tool", () => {
    expect(typeForTool("other", "PUBLIC")).toBe("PUBLIC");
    expect(typeForTool("other", "CONFIDENTIAL")).toBe("CONFIDENTIAL");
  });
});

describe("stepProblem", () => {
  it("needs a name and a tool first", () => {
    expect(stepProblem(0, { ...base, name: " a " })).toMatch(/name/);
    expect(stepProblem(0, { ...base, tool: null })).toMatch(/build it with/);
    expect(stepProblem(0, base)).toBeNull();
  });
  it("needs a public key only for a server app", () => {
    expect(stepProblem(1, { ...base, keys: "" })).toMatch(/key/);
    expect(stepProblem(1, { ...base, type: "PUBLIC", keys: "" })).toBeNull();
  });
  it("needs a return address, and a reason when email is asked", () => {
    expect(stepProblem(2, { ...base, redirects: "\n  \n" })).toMatch(/return address/);
    expect(stepProblem(2, { ...base, scopes: ["openid", "email"] })).toMatch(/email/);
    expect(stepProblem(2, { ...base, scopes: ["openid", "email"], emailWhy: "Send payslips" })).toBeNull();
  });
  it("the review step has nothing more to check", () => {
    expect(stepProblem(3, base)).toBeNull();
  });
});
