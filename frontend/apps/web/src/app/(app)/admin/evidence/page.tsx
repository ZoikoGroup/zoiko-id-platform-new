import type { Metadata } from "next";

import { EvidencePage } from "@/features/admin/evidence/evidence-page";

export const metadata: Metadata = { title: "Security & Audit" };

export default function Page() {
  return <EvidencePage />;
}
