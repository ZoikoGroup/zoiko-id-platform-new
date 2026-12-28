import type { Metadata } from "next";

import { IdentityProofingPage } from "@/features/account/idv/identity-proofing";
import { OwnerOnly } from "@/features/account/idv/owner-only";

export const metadata: Metadata = { title: "Identity verification" };

export default function Page() {
  return (
    <OwnerOnly>
      <IdentityProofingPage />
    </OwnerOnly>
  );
}
