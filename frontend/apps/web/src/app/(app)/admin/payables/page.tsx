import type { Metadata } from "next";

import { PayablesPage } from "@/features/admin/payables/payables-page";

export const metadata: Metadata = { title: "Bills & Payments" };

export default function Page() {
  return <PayablesPage />;
}
