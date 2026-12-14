import type { EffectiveEntitlements, PlanFeature } from "@zoiko/api-client";

/** The screens whose main work is a plan feature, longest path first. A screen not listed shows nothing: the server still decides every request. */
export const SCREEN_FEATURE: [string, string][] = [
  ["/admin/agents/governance", "advanced.advanced-agent-governance-attestations"],
  ["/admin/agents", "advanced.agent-workload-identities"],
  ["/admin/mandates", "advanced.agent-mandates-and-scoped-delegation"],
  ["/admin/provisioning", "advanced.scim-automated-provisioning"],
  ["/admin/identity-providers", "advanced.enterprise-sso-saml-oidc-federation"],
  ["/admin/signals", "advanced.custom-event-streams-siem-integrations"],
  ["/admin/policies", "advanced.tenant-policy-automation-approval-routing"],
];

/** The feature of this screen that the company's plan does not include, or null. A compliance hold is never answered with a plan. */
export function missingFeature(path: string, view: EffectiveEntitlements | undefined): PlanFeature | null {
  const id = SCREEN_FEATURE.find(([p]) => path === p || path.startsWith(`${p}/`))?.[1];
  const f = view?.features?.find((x) => x.feature === id);
  if (!f || f.available || f.reasons.some((r) => r === "NOT_AVAILABLE_IN_REGION" || r === "COVERAGE_UNKNOWN" || r === "PROVIDER_ROUTE_OUT_OF_COVERAGE")) return null;
  return f;
}
