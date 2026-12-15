import type { Metadata } from "next";

import { OperatorSignIn } from "@/features/sign-in";
import { server } from "@/server/bff";

// The tab reads "Operator sign-in · Operator Console", so it is never mistaken for the company site's "Sign in · Zoiko iD".
export const metadata: Metadata = { title: "Operator sign-in" };

export const dynamic = "force-dynamic";

/** Whether the cell has "Continue with Google" on. Anything but a clear yes hides the button: the password sign-in never depends on it. */
async function googleEnabled(): Promise<boolean> {
  try {
    const res = await fetch(`${server().env.cellApiUrl}/authn/operator/google/status`, { cache: "no-store", signal: AbortSignal.timeout(2000) });
    return res.ok && ((await res.json()) as { enabled?: boolean }).enabled === true;
  } catch {
    return false;
  }
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  // ZID_COMPANY_SIGN_IN_URL: where a customer who opened this page by mistake should go (the company site). Unset, no link is shown.
  return (
    <OperatorSignIn
      returnTo={sp.returnTo}
      reason={sp.reason}
      companyUrl={process.env.ZID_COMPANY_SIGN_IN_URL}
      googleEnabled={await googleEnabled()}
      google={sp.google}
      googleWhy={sp.why}
    />
  );
}
