import type { Metadata } from "next";

import { CreateAgentPage } from "@/features/admin/agents/create-agent";

export const metadata: Metadata = { title: "Create an agent" };

export default function Page() {
  return <CreateAgentPage />;
}
