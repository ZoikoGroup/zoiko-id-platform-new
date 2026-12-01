import type { Metadata } from "next";

import { carried, carryQuery } from "@/features/onboarding/carry";
import { OverviewPage } from "@/features/overview/overview-page";
import { server } from "@/server/bff";

export const metadata: Metadata = { title: "Overview" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  // The same environment the console shell shows, so the company card names where this workspace runs.
  const { env } = server();
  const environment = env.environment === "local" ? "development" : env.environment;
  return <OverviewPage welcome={sp.welcome === "1"} carry={carryQuery(carried(sp))} environment={environment} />;
}
