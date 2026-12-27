import type { Metadata } from "next";

import { GovernanceSetup } from "@/features/admin/agents/governance/setup";

export const metadata: Metadata = { title: "Set up agent governance" };

export default async function Page({ params }: { params: Promise<{ agentId: string }> }) {
  return <GovernanceSetup agentId={(await params).agentId} />;
}
