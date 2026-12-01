import type { Metadata } from "next";

import { KybPlus } from "@/features/admin/kyb-plus/kyb-plus";

export const metadata: Metadata = { title: "Company authority" };

export default function Page() {
  return <KybPlus />;
}
