import type { Metadata } from "next";

import { ProfilePage } from "@/features/account/profile";

export const metadata: Metadata = { title: "Profile" };

/** "My account" and "Profile" are one page: this and /account/profile show the same thing. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <ProfilePage welcome={sp.welcome === "1"} />;
}
