import type { EffectiveEntitlements } from "@zoiko/api-client";
import { describe, expect, it } from "vitest";

import { missingFeature } from "./plan-notice-logic";

const view = (available: boolean, reasons: string[] = ["NOT_IN_BAND"], feature = "advanced.agent-workload-identities") =>
  ({ features: [{ feature, name: "Agent identities", available, reasons }] }) as unknown as EffectiveEntitlements;

describe("the plan notice above a screen", () => {
  it("names a feature the plan does not include, on its screen and the screens under it", () => {
    expect(missingFeature("/admin/agents", view(false))?.name).toBe("Agent identities");
    expect(missingFeature("/admin/agents/123", view(false))?.name).toBe("Agent identities");
  });

  it("is silent when included, on other screens, before the plan is read, and for a compliance hold", () => {
    expect(missingFeature("/admin/agents", view(true))).toBeNull();
    expect(missingFeature("/admin/team", view(false))).toBeNull();
    expect(missingFeature("/admin/agents", undefined)).toBeNull();
    expect(missingFeature("/admin/agents", view(false, ["NOT_AVAILABLE_IN_REGION"]))).toBeNull();
  });

  it("treats the governance screens as agent screens: every plan with agents can set them up", () => {
    expect(missingFeature("/admin/agents/governance", view(true))).toBeNull();
    expect(missingFeature("/admin/agents/governance", view(false))?.name).toBe("Agent identities");
  });
});
