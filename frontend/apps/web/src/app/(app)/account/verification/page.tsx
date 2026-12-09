import type { Metadata } from "next";

import { OwnerOnly } from "@/features/account/idv/owner-only";
import { VerificationPage } from "@/features/account/verification";

export const metadata: Metadata = { title: "Identity verification" };

export default function Page() {
  return (
    <OwnerOnly>
      <VerificationPage />
    </OwnerOnly>
  );
}
