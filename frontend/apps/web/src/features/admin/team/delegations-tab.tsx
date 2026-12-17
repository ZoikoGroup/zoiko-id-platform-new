"use client";

import { Badge, Banner, Button, Card, DataTable, EmptyState, type Column } from "@zoiko/ui";
import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { useRuntime } from "@/lib/runtime";

import { ApprovalRights } from "./approval-rights";
import { PersonLabel, usePeople } from "./person-label";
import { DelegationTemplates } from "./delegation-templates";
import { delegateRevokeStepUp } from "../billing/commitment-logic";
import { DELEGATION_STATE, NEVER_CONFERRED, fromApprovalRight, fromBillingGrant, fromCommitmentDelegate, holdBoth, register, type Delegation } from "./roles-logic";

/** C00 Delegations: one register of what has been handed out (billing access and commitment limits), with who gave it, why, when it ends and
 * a way to take it away. Taking away is immediate. Giving a new one is done where it is used, in Billing, so its checks stay in one place. */
export function DelegationsTab() {
  const access = useCellQuery(["billing", "access"], (api) => api.billing.access());
  const perms = new Set(access.data?.permissions ?? []);
  const canSee = perms.has("billing.audit.read") || perms.has("billing.access.delegate");
  const canRevoke = perms.has("billing.access.delegate");
  return (
    <div className="space-y-4">
      <Banner tone="info" title="Delegation is never a wildcard">
        Each one names a person, what it covers, why, and when it ends. Widening one is a new grant. Taking one away ends it on the person&apos;s next request. {NEVER_CONFERRED}
      </Banner>
      {access.isLoading ? null : canSee ? (
        <Register canRevoke={canRevoke} />
      ) : (
        <Banner tone="warn" title="You cannot see delegations">
          Seeing who has been given billing access or a commitment limit needs billing audit access, which an Owner can give you.
        </Banner>
      )}
      <ApprovalRights />
      <DelegationTemplates />
      <p className="text-sm text-ink-muted">
        To give billing access or a commitment limit, use <Link className="font-medium text-brand-700 underline" href="/admin/billing">Billing</Link>: the Billing access and Commitments tabs.
      </p>
    </div>
  );
}

function Register({ canRevoke }: { canRevoke: boolean }) {
  const grants = useCellQuery(["billing", "access", "grants"], (api) => api.billing.grants());
  const delegates = useCellQuery(["billing", "commitments", "delegates"], (api) => api.billing.delegates());
  const tenant = useCellQuery(["tenant", "me"], (api) => api.tenant.me(), { enabled: canRevoke });
  // the approval rights an Owner gave (CR-195): one register for everything a person was handed; a reader who may not see them just sees the other two kinds
  const rights = useCellQuery(["admin", "team", "approval-rights"], (api) => api.tenant.approvalRights());
  const person = usePeople();
  const { proveAction } = useRuntime();
  const [now] = useState(() => Date.now());

  const revoke = useCellMutation(
    async (api, d: Delegation) => {
      if (d.kind === "BILLING_ACCESS") return api.billing.revokeAccess(d.id);
      if (d.kind === "APPROVAL_RIGHTS") return api.tenant.takeBackApprovalRights(d.id);
      if (!tenant.data) throw new Error("The organization could not be read. Try again.");
      const proof = await proveAction(delegateRevokeStepUp(tenant.data.tenant_id, d.id));
      return api.billing.revokeDelegate(d.id, proof);
    },
    { invalidate: [["billing"], ["admin", "team", "approval-rights"]], success: "Taken away. It ends on the person's next request." },
  );

  const items = [...(grants.data?.items ?? []).map(fromBillingGrant), ...(delegates.data?.items ?? []).map(fromCommitmentDelegate), ...(rights.data?.items ?? []).map(fromApprovalRight)];
  const rows = register(items, now);
  const both = holdBoth(rows);
  const columns: Column<(typeof rows)[number]>[] = [
    { key: "who", header: "Person", pinned: true, render: (d) => <PersonLabel person={person(d.principal)} fallbackId={d.principal} />, sortValue: (d) => d.principal },
    { key: "what", header: "What it covers", render: (d) => d.what },
    { key: "why", header: "Why", render: (d) => <span className="text-sm text-ink-muted">{d.why}</span> },
    { key: "by", header: "Given by", render: (d) => (d.by ? <PersonLabel person={person(d.by)} fallbackId={d.by} /> : "An Owner") },
    { key: "until", header: "Ends", render: (d) => (d.until ? d.until.slice(0, 10) : "No end date"), sortValue: (d) => d.until ?? "9" },
    { key: "state", header: "State", render: (d) => <Badge tone={DELEGATION_STATE[d.state].tone}>{DELEGATION_STATE[d.state].label}</Badge>, sortValue: (d) => d.state },
    ...(canRevoke
      ? [
          {
            key: "act",
            header: "",
            render: (d: (typeof rows)[number]) =>
              d.state === "ACTIVE" || d.state === "ENDING_SOON" ? (
                <Button size="xs" variant="secondary" isDisabled={revoke.isPending} onPress={() => revoke.mutate(d)}>
                  Take away
                </Button>
              ) : null,
          } satisfies Column<(typeof rows)[number]>,
        ]
      : []),
  ];

  return (
    <QueryView query={grants}>
      {() => (
        <Card title="Delegation register" description="Billing access, commitment limits and approval rights, newest concerns first. Ended and revoked ones stay here as evidence." padded={false}>
          {both.length > 0 ? (
            <div className="px-4 pb-3">
              <Banner tone="warn" title={`${both.length} ${both.length === 1 ? "person holds" : "people hold"} both a commitment limit and approval rights`}>
                They are two routes to approve spend, with separate limits and end dates: {both.map((p) => person(p)?.label ?? p.slice(0, 8)).join(", ")}. Keep one if that is not what you meant.
              </Banner>
            </div>
          ) : null}
          <DataTable
            caption="Delegations"
            columns={columns}
            rows={rows}
            rowKey={(d) => `${d.kind}-${d.id}`}
            empty={<EmptyState title="Nothing has been delegated" icon={KeyRound}>Only Owners can use billing until an Owner gives access.</EmptyState>}
          />
          {revoke.isError ? <ApiErrorView error={revoke.error} title="It was not taken away" onRetry={() => revoke.reset()} /> : null}
        </Card>
      )}
    </QueryView>
  );
}
