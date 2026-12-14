import { describe, expect, it } from "vitest";

import { refusalsCsv } from "./shadow-refusals-logic";

describe("the would-be-refused file", () => {
  it("has one row per record and never starts a cell as a formula", () => {
    const csv = refusalsCsv([{ tenant_id: "t1", kind: "FEATURE", item: "=cmd", plan_code: "DEVELOPER", reason: 'a "b"', first_seen: "x", last_seen: "y", times: 2 }]);
    expect(csv.split("\n")).toHaveLength(2);
    expect(csv).toContain(`"'=cmd"`);
    expect(csv).toContain('"a ""b"""');
  });
});
