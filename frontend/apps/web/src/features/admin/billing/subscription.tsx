"use client";

import type { EntitlementView } from "@zoiko/api-client";
import { Badge, Button, Card, DataTable, EmptyState, KeyValues, type Column } from "@zoiko/ui";
import { Layers } from "lucide-react";

import { useTenant } from "@/features/onboarding/shared";
import { QueryView, useCellQuery } from "@/lib/cell";

import { OrdersCard, PlansCard } from "./orders-plans";
import { BILLING_KEY, allowance, capabilityName, count, modeName, money } from "./shared";

/** The plans on offer as cards, with the company's own plan marked, and the signed orders under them. */
export function PlansSection() {
  const tenant = useTenant();
  const id = tenant.data?.tenant_id;
  const view = useCellQuery([...BILLING_KEY, "entitlements", id], (api) => api.billing.entitlements(id as string), { enabled: Boolean(id) });
  return (
    <QueryView query={view}>
      {(e) => (
        <div className="space-y-4">
          <PlansCard current={e.plan} />
          <OrdersCard />
        </div>
      )}
    </QueryView>
  );
}

export function SubscriptionSection({ goto }: { goto?: (tab: string) => void } = {}) {
  const tenant = useTenant();
  const id = tenant.data?.tenant_id;
  const view = useCellQuery([...BILLING_KEY, "entitlements", id], (api) => api.billing.entitlements(id as string), { enabled: Boolean(id) });
  return (
    <QueryView query={tenant}>
      {(t) =>
        t === null ? (
          <EmptyState title="No company workspace" icon={Layers}>Subscriptions belong to a company workspace.</EmptyState>
        ) : (
          <QueryView query={view}>{(e) => <Body e={e} goto={goto} />}</QueryView>
        )
      }
    </QueryView>
  );
}

type Cap = EntitlementView["capabilities"][number];

function Body({ e, goto }: { e: EntitlementView; goto?: (tab: string) => void }) {
  const columns: Column<Cap>[] = [
    { key: "cap", header: "Capability", pinned: true, render: (c) => <span className="font-medium">{capabilityName(c.capability)}</span>, sortValue: (c) => capabilityName(c.capability) },
    {
      key: "mode",
      header: "Included as",
      render: (c) => (
        <span className="inline-flex items-center gap-2">
          {modeName(c.mode)}
          {c.tier ? <Badge size="xs">{c.tier}</Badge> : null}
          {c.granted_by_exception ? (
            <Badge size="xs" tone="info">
              Granted by exception
            </Badge>
          ) : null}
        </span>
      ),
    },
    {
      key: "released",
      header: "Availability",
      render: (c) => (c.released ? <Badge tone="ok">Available</Badge> : <Badge tone="neutral">Not released</Badge>),
    },
    { key: "limit", header: "Limit", render: (c) => (c.limit === null ? "—" : count(c.limit)), sortValue: (c) => c.limit ?? -1 },
    { key: "used", header: "In use", render: (c) => (c.used === null ? "—" : count(c.used)), sortValue: (c) => c.used ?? -1 },
  ];
  const l = e.limits;
  return (
    <div className="space-y-4">
      <Card
        title={e.plan_label}
        description={e.source === "DEFAULT" ? "The default plan: no signed order." : "From a signed order."}
        actions={
          goto ? (
            <Button size="sm" variant="secondary" onPress={() => goto("plans")}>
              See plans
            </Button>
          ) : undefined
        }
      >
        <KeyValues
          columns={4}
          items={[
            ["State", e.state.charAt(0) + e.state.slice(1).toLowerCase()],
            ["Effective from", e.effective_from ? new Date(e.effective_from).toLocaleDateString("en-GB") : "—"],
            ["Support", l.support_level],
            ["Production applications", allowance(l.production_environments)],
            ["People included", allowance(l.mah_included)],
            ["Sign-ins included", allowance(l.auth_events_included)],
            ["Access decisions included", allowance(l.policy_decisions_included)],
            ["Machine grants included", allowance(l.m2m_grants_included)],
            ["Enterprise SSO connections", allowance(l.sso_included)],
          ]}
        />
        <Estimate />
        <p className="mt-3 text-xs text-ink-muted">{e.note}</p>
      </Card>
      <OrdersCard />
      <Card title="Capabilities" padded={false}>
        <DataTable<Cap>
          caption="Capabilities on your plan"
          columns={columns}
          rows={e.capabilities}
          rowKey={(c) => c.capability}
          empty={<EmptyState title="No capabilities listed" icon={Layers} />}
        />
      </Card>
    </div>
  );
}


/** What this month is on track to cost, from the same preview as the Bill preview tab. Nothing is shown until there is
 * a price to project from. */
function Estimate() {
  const preview = useCellQuery([...BILLING_KEY, "preview"], (api) => api.billing.preview());
  const p = preview.data;
  if (!p || p.status !== "ESTIMATE" || p.bill_to_date === undefined) return null;
  return (
    <p className="mt-3 text-sm text-ink-muted">
      This month so far: <span className="font-medium tabular-nums text-ink">{money(p.bill_to_date, p.currency)}</span>
      {p.projected_bill ? (
        <>
          . On track for <span className="font-medium tabular-nums text-ink">{money(p.projected_bill, p.currency)}</span> by month end (an estimate; see Bill preview).
        </>
      ) : (
        "."
      )}
    </p>
  );
}
