"use client";

import { Banner, LoadingRows, PageHeader, Tabs } from "@zoiko/ui";
import { Receipt } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCellQuery } from "@/lib/cell";

import { AuthorityNotice } from "../agents/pickers";
import { BillAgentExpiry } from "./bill-agent-expiry";
import { BillsSection } from "./bills";
import { OrdersSection } from "./orders";
import { PaymentsSection } from "./payments";
import { SettingsSection } from "./settings";
import { heldActions, offered, visibleTabs, type Tab } from "./payables-logic";
import { SuppliersSection } from "./suppliers";

/** Accounts payable (CR-190): a company's bills from arrival to payment, with people and agents each doing only what they may. */
export function PayablesPage() {
  const asked = useSearchParams().get("tab") as Tab | null;
  const [picked, setTab] = useState<Tab | null>(asked);
  // A person given only approval rights sees only what they approve, and only the buttons they could use.
  const grants = useCellQuery(["my-grants"], (api) => api.authority.myGrants());
  if (grants.isPending) {
    return (
      <>
        <PageHeader icon={Receipt} title="Bills & Payments" description="Bills in, checked, approved by the right people, and paid through your bank." />
        <LoadingRows rows={3} />
      </>
    );
  }
  const held = grants.data ? heldActions(grants.data.items) : null;
  const shown = visibleTabs(held);
  const can = offered(held);
  const tab: Tab = picked && shown.includes(picked) ? picked : (shown[0] ?? "bills");
  const content: Record<Tab, React.ReactNode> = {
    bills: <BillsSection canAdd={can.addBill} canRunAgent={can.runAgent} />,
    suppliers: <SuppliersSection />,
    orders: <OrdersSection canAsk={can.askPurchase} />,
    payments: <PaymentsSection canPrepare={can.prepareBatch} />,
    settings: <SettingsSection />,
  };
  const names: Record<Tab, string> = { bills: "Bills", suppliers: "Suppliers", orders: "Purchase orders", payments: "Payments", settings: "Settings" };
  return (
    <>
      <PageHeader
        icon={Receipt}
        title="Bills & Payments"
        description="Bills in, checked, approved by the right people (or an agent within its mandate), and paid through your bank."
      />
      <div className="space-y-3">
        <Banner tone="info" title="How the work is split">
          A person adds each bill. An agent holding the <span className="font-mono text-xs">invoices.approve</span> tool and a mandate may approve small, clean bills from verified
          suppliers; everything else goes to people. Whoever adds a bill does not approve it, and whoever releases a payment approved none of its bills. Agents are run from{" "}
          <Link className="font-medium underline" href="/admin/agents?tab=run">
            Agents &gt; Run a tool
          </Link>
          .
        </Banner>
        <AuthorityNotice
          needs={["payables.read", "payables.bill.create", "invoice.approve", "payables.supplier.manage", "payables.supplier.bank.change", "payment.prepare", "payment.release"]}
          what="work with bills and payments"
        />
        {tab === "settings" ? null : <BillAgentExpiry onRenew={() => setTab("settings")} />}
      </div>
      <div className="mt-4">
        <Tabs
          label="Bills and payments"
          selectedTab={tab}
          onSelectionChange={(id) => setTab(id as Tab)}
          tabs={shown.map((id) => ({ id, label: names[id], content: content[id] }))}
        />
      </div>
    </>
  );
}
