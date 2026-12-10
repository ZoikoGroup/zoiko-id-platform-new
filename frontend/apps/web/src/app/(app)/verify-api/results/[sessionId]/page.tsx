import type { Metadata } from "next";

import { VerificationResultPage } from "@/features/admin/developers/verification-result-page";

export const metadata: Metadata = { title: "Verification result" };

export default async function Page({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return <VerificationResultPage sessionId={sessionId} />;
}
