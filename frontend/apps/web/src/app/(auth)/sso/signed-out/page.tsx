import type { Metadata } from "next";

import { SignedOut } from "@/features/sso/signed-out";

export const metadata: Metadata = { title: "Signed out" };

/** External SSO (CR-214 A5): where an app's sign-out request lands when it has no address of its own to return to. */
export default async function SsoSignedOutPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <SignedOut unconfirmed={sp.result === "unconfirmed"} />;
}
