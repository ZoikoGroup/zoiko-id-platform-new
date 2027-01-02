import { describe, expect, it } from "vitest";

import { appLabel } from "./connected-apps";

describe("appLabel", () => {
  it("uses the registered name", () => {
    expect(appLabel({ client_id: "payroll-ab12", app_name: "Payroll" })).toBe("Payroll");
  });
  it("falls back to the client id when there is no name", () => {
    expect(appLabel({ client_id: "payroll-ab12", app_name: null })).toBe("payroll-ab12");
    expect(appLabel({ client_id: "payroll-ab12", app_name: "  " })).toBe("payroll-ab12");
    expect(appLabel({ client_id: "payroll-ab12" })).toBe("payroll-ab12");
  });
});
