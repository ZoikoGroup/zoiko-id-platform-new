/** Is the company verified? Answered the way the platform answers it: from the company check of the person's latest claim, as the server reports it in the
 * organization's setup checklist (`GET /v1/organizations/{id}/onboarding`, item `trust[company]`). A claim is decided by two checks, the company and the applicant's
 * own identity (CR-134), so this item is the one real "company verified" fact for a workspace.
 *
 * It is NOT the KYB grade (K0 to K4): that is a separate, deeper assessment that only changes when it is assessed again, and it is never shown as a
 * "verified company". The workspace stage is not read either: a workspace can be live while its company check is incomplete, or the reverse. */
import type { OnboardingItem, OrgOnboarding } from "@zoiko/api-client";

export type CompanyCheckState = "verified" | "in_review" | "needs_action" | "restricted" | "not_started" | "unknown";

export type CompanyCheck = {
  state: CompanyCheckState;
  /** True only when the server says the company check is complete. A check that could not be read is never verified. */
  verified: boolean;
  /** Short word for chips: Verified, In review, Needs action, Restricted, Not started, Unknown. */
  word: string;
  tone: "ok" | "info" | "warn" | "danger" | "neutral";
  /** One sentence in the server's words where it gave them, else ours. */
  detail: string;
};

const STATE_OF: Record<OnboardingItem["status"], CompanyCheckState> = {
  Verified: "verified",
  "In review": "in_review",
  "Needs action": "needs_action",
  Restricted: "restricted",
  Required: "not_started",
};

const WORD: Record<CompanyCheckState, { word: string; tone: CompanyCheck["tone"] }> = {
  verified: { word: "Verified", tone: "ok" },
  in_review: { word: "In review", tone: "info" },
  needs_action: { word: "Needs action", tone: "warn" },
  restricted: { word: "Restricted", tone: "danger" },
  not_started: { word: "Not started", tone: "neutral" },
  unknown: { word: "Unknown", tone: "neutral" },
};

/** The checklist item for one of the two trust checks (`company` or `person_assurance`), or undefined when the checklist has not loaded. */
export function trustItem(o: OrgOnboarding | undefined, key: "company" | "person_assurance"): OnboardingItem | undefined {
  return o?.trust.find((i) => i.key === key);
}

export function companyCheck(o: OrgOnboarding | undefined): CompanyCheck {
  const item = trustItem(o, "company");
  if (!item) return { state: "unknown", verified: false, ...WORD.unknown, detail: "The company check could not be read right now." };
  // "Verified" counts only together with done: a status word without the server's own done flag is not read as complete.
  const state: CompanyCheckState = item.status === "Verified" && !item.done ? "unknown" : (STATE_OF[item.status] ?? "unknown");
  const verified = state === "verified";
  return {
    state,
    verified,
    ...WORD[state],
    detail: verified
      ? "The company check is complete."
      : (item.reason ?? item.next_action ?? "Complete company verification to unlock more features, including domain verification."),
  };
}
