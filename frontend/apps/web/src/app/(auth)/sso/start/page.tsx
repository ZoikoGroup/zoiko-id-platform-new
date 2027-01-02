import type { Metadata } from "next";

import { SsoStart } from "@/features/sso/start";

export const metadata: Metadata = { title: "Continue to app" };

/** External SSO (CR-214): the cell redirects here as `/sso/start?request=<ref>`. */
export default async function SsoStartPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <SsoStart request={sp.request} />;
}
