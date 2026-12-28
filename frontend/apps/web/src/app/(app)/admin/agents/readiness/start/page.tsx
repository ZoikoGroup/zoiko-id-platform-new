import type { Metadata } from "next";

import { GuidedSetupPage } from "@/features/admin/agents/readiness/guided-setup";

export const metadata: Metadata = { title: "Set up the access readiness agent" };

// ?skip=<ids> adds another agent: the finished ones are left alone. The address carries it, so a colleague opening the same link sees the same steps.
export default async function Page({ searchParams }: { searchParams: Promise<{ skip?: string }> }) {
  const { skip } = await searchParams;
  return <GuidedSetupPage skip={skip ? skip.split(",") : undefined} />;
}
