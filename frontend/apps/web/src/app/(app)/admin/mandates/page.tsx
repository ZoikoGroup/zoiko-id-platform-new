import type { Metadata } from "next";

import { AgentsPage } from "@/features/admin/agents/agents-page";

export const metadata: Metadata = { title: "Agents & Mandates" };

/** Mandates now live beside agents; this address keeps old links working and opens that tab. */
export default function Page() {
  return <AgentsPage initialTab="mandates" />;
}
