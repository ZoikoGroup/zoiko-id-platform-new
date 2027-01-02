/** Rules for the external SSO pages (CR-214 contracts C1 and C5). Pure, so they can be tested. */

export const ERROR_CODES = [
  "invalid_client",
  "invalid_redirect",
  "access_denied",
  "login_required",
  "interaction_required",
  "temporarily_unavailable",
  "region_blocked",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** A fixed message for each code. Text from the address is never shown (C5). */
export const ERROR_TEXT: Record<ErrorCode, { title: string; reason: string; next: string }> = {
  invalid_client: {
    title: "This app isn't recognised",
    reason: "The app that sent you here isn't registered with Zoiko iD, or it has been switched off.",
    next: "Go back to the app and contact its publisher.",
  },
  invalid_redirect: {
    title: "We can't send you back to that app",
    reason: "The return address the app asked for isn't one it registered with us, so we have not sent you there.",
    next: "Contact the app's publisher.",
  },
  access_denied: {
    title: "Access wasn't allowed",
    reason: "Your organisation's rules, or your own choice, stopped this app from signing you in.",
    next: "If you didn't expect this, ask your administrator.",
  },
  login_required: {
    title: "Please sign in again",
    reason: "Your sign-in is missing or has ended.",
    next: "Go back to the app and start again. You'll be asked to sign in.",
  },
  interaction_required: {
    title: "We need something from you first",
    reason: "This sign-in can't finish without a step that needs you, such as a fresh sign-in or an approval.",
    next: "Go back to the app and start again.",
  },
  temporarily_unavailable: {
    title: "Something went wrong on our side",
    reason: "We couldn't finish this sign-in just now.",
    next: "Wait a moment and try again. If it keeps happening, contact support.",
  },
  region_blocked: {
    title: "This app isn't available where you are",
    reason: "This app can't be used from your region.",
    next: "Contact your administrator or the app's publisher.",
  },
};

/** An unknown or missing code is treated as `temporarily_unavailable` (C5). */
export function errorCode(raw: string | undefined): ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(raw ?? "") ? (raw as ErrorCode) : "temporarily_unavailable";
}

/** The support reference is shown only when it looks like one; anything else is dropped. */
export function supportRef(raw: string | undefined): string | null {
  return raw && /^[A-Za-z0-9-]{1,40}$/.test(raw) ? raw : null;
}

/** Where "Continue" sends the person: always through the sign-in page, even when already signed in,
 * so an app that asked for a fresh sign-in is satisfied. Only the cell's own authorize path is accepted. */
export function continueTo(resumePath: string): string | null {
  if (!resumePath.startsWith("/oauth2/authorize?") || resumePath.includes("\\") || resumePath.startsWith("//")) return null;
  return `/sign-in?returnTo=${encodeURIComponent(resumePath)}`;
}
