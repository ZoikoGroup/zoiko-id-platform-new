import type { OAuthClientType } from "@zoiko/api-client";

import { TOOLS, type ToolId } from "@/features/admin/identity-providers/connect-logic";

/** The new-application wizard: one question at a time, like Zitadel's. */
export const WIZARD_STEPS = ["About your app", "How it proves itself", "Addresses and access", "Review"] as const;

export type WizardState = {
  name: string;
  tool: ToolId | null;
  type: OAuthClientType;
  redirects: string;
  keys: string;
  scopes: string[];
  emailWhy: string;
};

/** The kind of application a tool needs. "Another tool" leaves the choice to the person. */
export function typeForTool(tool: ToolId, current: OAuthClientType): OAuthClientType {
  if (tool === "other") return current;
  return TOOLS.find((t) => t.id === tool)?.kind ?? current;
}

const lines = (v: string) => v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** Why the person cannot go on from this step yet, or null. The cell still checks everything again. */
export function stepProblem(step: number, s: WizardState): string | null {
  if (step === 0) {
    if (s.name.trim().length < 2) return "Give the application a name (at least 2 letters).";
    if (s.tool === null) return "Choose what you build it with.";
  }
  if (step === 1 && s.type === "CONFIDENTIAL" && s.keys.trim().length === 0) return "Make a key pair, or paste the public key.";
  if (step === 2) {
    if (lines(s.redirects).length === 0) return "Add at least one return address.";
    if (s.scopes.includes("email") && s.emailWhy.trim().length < 5) return "Say why your app needs the email address (at least 5 letters).";
  }
  return null;
}
