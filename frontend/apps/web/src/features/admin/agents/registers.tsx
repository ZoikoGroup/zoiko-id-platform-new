"use client";

import { Banner, buttonClass } from "@zoiko/ui";
import Link from "next/link";

/** Bills and purchases moved to their own page (CR-190): suppliers, approvals by people, purchase orders and payment batches live there. */
export function RegistersSection() {
  return (
    <Banner tone="info" title="Bills and purchases have their own page">
      <p>
        Add and upload bills, keep the supplier list and its bank details, approve purchases and pay approved bills from <strong>Bills &amp; Payments</strong>. An agent
        holding <span className="font-mono text-xs">invoices.approve</span> or <span className="font-mono text-xs">purchases.create</span> works on the same records from{" "}
        <strong>Run a tool</strong>.
      </p>
      <Link className={buttonClass("primary", "sm", "mt-3")} href="/admin/payables">
        Open Bills &amp; Payments
      </Link>
    </Banner>
  );
}
