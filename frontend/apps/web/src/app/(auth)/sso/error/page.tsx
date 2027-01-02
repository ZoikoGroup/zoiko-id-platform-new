import type { Metadata } from "next";

import { SsoError } from "@/features/sso/error-page";

export const metadata: Metadata = { title: "Can't continue" };

/** External SSO (CR-214): the cell redirects here as `/sso/error?code=<code>&ref=<support id>`. */
export default async function SsoErrorPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <SsoError code={sp.code} reference={sp.ref} />;
}
