"use client";

import type { OperatorProfile } from "@zoiko/api-client";
import { Card, CopyId, KeyValues, PageHeader, StatusBadge } from "@zoiko/ui";
import { Clock, ShieldCheck, UserRound } from "lucide-react";

import { QueryView, useCellQuery } from "@/lib/op";

import { modeText } from "./approval-copy";

export const PROFILE_KEY = ["operator", "profile"];
function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

const ASSURANCE: Record<number, string> = { 1: "Basic (password)", 2: "Password sign-in (AAL-Z2)", 3: "Passkey (AAL-Z3)" };

function AccountCard({ p }: { p: OperatorProfile }) {
  const direct = p.mode === "direct";
  return (
    <Card icon={ShieldCheck} title="Your account" description="Who you are on the Operator Console. These details come from your operator record and cannot be edited here.">
      <KeyValues
        columns={3}
        items={[
          ["Sign-in email", <span key="e" className="break-all">{p.email}</span>],
          ["Principal ID", <CopyId key="p" value={p.principal_id} short={false} label="principal" />],
          ["Operator tenant", <CopyId key="t" value={p.tenant_id} short={false} label="tenant" />],
          ["Status", <StatusBadge key="s" state={p.status ?? "UNKNOWN"} kind="Operator" size="xs" />],
          ["Role", direct ? "Single operator" : p.roles.length ? p.roles.map((r) => r.charAt(0) + r.slice(1).toLowerCase()).join(", ") : "No operator role"],
          ["Jurisdiction", p.jurisdiction ?? "—"],
          ["Mode", modeText(p.mode, p.single_approver === true)],
          ["Environment", p.environment],
          ["Cell", <span key="c" className="font-mono">{p.cell_id}</span>],
        ]}
      />
    </Card>
  );
}

function SessionCard({ p }: { p: OperatorProfile }) {
  const s = p.session;
  return (
    <Card icon={Clock} title="This session" description="The sign-in you are using right now.">
      <KeyValues
        columns={3}
        items={[
          ["Signed in", when(s.signed_in_at)],
          ["Session ends", when(s.expires_at)],
          ["Last activity", when(s.last_seen_at)],
          ["Signed in with", s.method],
          ["Assurance", ASSURANCE[s.assurance_level] ?? `Level ${s.assurance_level}`],
        ]}
      />
    </Card>
  );
}

/** The operator's own page: who they are and the session in use. Everything shown comes from the cell. */
export function ProfilePage() {
  const profile = useCellQuery(PROFILE_KEY, (api) => api.profile.get());
  return (
    <div className="space-y-4">
      <PageHeader icon={UserRound} title="Profile" description="Who you are on the Operator Console and the session you are using." />
      <QueryView query={profile}>
        {(p) => (
          <>
            <AccountCard p={p} />
            <SessionCard p={p} />
          </>
        )}
      </QueryView>
    </div>
  );
}
