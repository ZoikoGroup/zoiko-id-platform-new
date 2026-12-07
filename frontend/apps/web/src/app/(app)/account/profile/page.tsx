import type { Metadata } from "next";

import { ProfilePage } from "@/features/account/profile";

export const metadata: Metadata = { title: "Profile" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return <ProfilePage welcome={sp.welcome === "1"} />;
}
