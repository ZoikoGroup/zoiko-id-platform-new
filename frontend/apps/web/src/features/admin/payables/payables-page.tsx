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
import { SettingsSection } from "./settings";
import { heldActions, offered, visibleTabs, type Tab } from "./payables-logic";
import { SuppliersSection } from "./suppliers";

/** Accounts payable (CR-190): a company's bills from arrival to approval, with people and agents each doing only what they may. */
export function PayablesPage() {
  const asked = useSearchParams().get("tab") as Tab | null;
  const [picked, setTab] = useState<Tab | null>(asked);
  // A person given only approval rights sees only what they approve, and only the buttons they could use.
  const grants = useCellQuery(["my-grants"], (api) => api.authority.myGrants());
  if (grants.isPending) {
    return (
      <>
        <PageHeader icon={Receipt} title="Bills & Payments" description="Bills in, checked and approved by the right people." />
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
    settings: <SettingsSection />,
  };
  const names: Record<Tab, string> = { bills: "Bills", suppliers: "Suppliers", orders: "Purchase orders", settings: "Settings" };
  return (
    <>
      <PageHeader
        icon={Receipt}
        title="Bills & Payments"
        description="Bills in, checked and approved by the right people, or by an agent within its mandate."
      />
      <div className="space-y-3">
        <Banner tone="info" title="How the work is split">
          A person adds each bill. An agent holding the <span className="font-mono text-xs">invoices.approve</span> tool and a mandate may approve small, clean bills from verified
          suppliers; everything else goes to people. Whoever adds a bill does not approve it. Nothing is paid here. Agents are run from{" "}
          <Link className="font-medium underline" href="/admin/agents?tab=run">
            Agents &gt; Run a tool
          </Link>
          .
        </Banner>
        <AuthorityNotice
          needs={["payables.read", "payables.bill.create", "invoice.approve", "payables.supplier.manage", "payables.supplier.bank.change"]}
          what="work with bills"
        />
        {tab === "settings" ? null : <BillAgentExpiry onRenew={() => setTab("settings")} />}
      </div>
      <div className="mt-4">
        <Tabs
          label="Bills"
          selectedTab={tab}
          onSelectionChange={(id) => setTab(id as Tab)}
          tabs={shown.map((id) => ({ id, label: names[id], content: content[id] }))}
        />
      </div>
    </>
  );
}
