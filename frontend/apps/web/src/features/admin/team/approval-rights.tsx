"use client";

import type { ApprovalKind, ApprovalRight } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, DataTable, Dialog, EmptyState, Select, TextField, type Column } from "@zoiko/ui";
import { Plus, Stamp } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";

import { KIND_LABEL, KIND_ORDER, NEVER_APPROVED, describe, problem, stateOf, type Draft, type RightState } from "./approval-rights-logic";
import { PersonLabel, usePeople } from "./person-label";

const KEY = ["admin", "team", "approval-rights"];
const STATE: Record<RightState, { label: string; tone: "ok" | "warn" | "neutral" }> = {
  ACTIVE: { label: "Active", tone: "ok" },
  ENDING_SOON: { label: "Ends soon", tone: "warn" },
  ENDED: { label: "Ended", tone: "neutral" },
};

function GiveDialog({ isOpen, onClose, maxDays, defaultDays, people }: { isOpen: boolean; onClose: () => void; maxDays: number; defaultDays: number; people: { id: string; label: string }[] }) {
  const empty: Draft = { person: "", kinds: ["BILLS"], amount: "", currency: "USD", days: String(defaultDays) };
  const [d, setD] = useState<Draft>(empty);
  const why = problem(d, maxDays);
  const give = useCellMutation(
    (api) => api.tenant.giveApprovalRights({ grantee_principal_id: d.person, kinds: d.kinds, amount: d.amount.trim(), currency: d.currency.trim().toUpperCase(), days: Number(d.days) }),
    { invalidate: [KEY], success: "Approval rights given", onSuccess: () => close() },
  );
  function close() {
    setD(empty);
    give.reset();
    onClose();
  }
  const toggle = (k: ApprovalKind, on: boolean) => setD((x) => ({ ...x, kinds: on ? [...x.kinds, k] : x.kinds.filter((y) => y !== k) }));
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && !give.isPending && close()}
      title="Give approval rights"
      description="The person can approve what you choose, up to the limit, until the end date. Giving again to the same person replaces what they had."
      footer={
        <>
          <Button variant="secondary" onPress={close} isDisabled={give.isPending}>
            Cancel
          </Button>
          <Button pending={give.isPending} isDisabled={why !== null} onPress={() => give.mutate(undefined)}>
            Give approval rights
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Select label="Person" value={d.person} onChange={(v) => setD((x) => ({ ...x, person: v }))} options={[{ id: "", label: people.length ? "Choose a person" : "No active members yet" }, ...people]} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">They may approve</legend>
          {KIND_ORDER.map((k) => (
            <Checkbox key={k} isSelected={d.kinds.includes(k)} onChange={(on) => toggle(k, on)}>
              {KIND_LABEL[k]}
            </Checkbox>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Largest amount they may approve" isRequired value={d.amount} onChange={(v) => setD((x) => ({ ...x, amount: v }))} placeholder="5000" />
          <TextField label="Currency" value={d.currency} onChange={(v) => setD((x) => ({ ...x, currency: v }))} />
        </div>
        <TextField label="Lasts (days)" value={d.days} onChange={(v) => setD((x) => ({ ...x, days: v }))} description={`1 to ${maxDays}. You can take it back at any time.`} />
        <p className="text-xs text-ink-muted">{NEVER_APPROVED}</p>
        {give.error ? <ApiErrorView error={give.error} /> : d.person && why ? <p className="text-xs text-ink-muted">{why}</p> : null}
      </div>
    </Dialog>
  );
}

/** What members have been given the right to approve. The Owner gives it here; it is taken back here, at once. Hidden from anyone who cannot read the company's authority grants. */
export function ApprovalRights() {
  const list = useCellQuery(KEY, (api) => api.tenant.approvalRights());
  const members = useCellQuery(["admin", "team", "members-for-approval-rights"], (api) => api.tenant.members(), { enabled: list.isSuccess });
  const person = usePeople();
  const [giving, setGiving] = useState(false);
  const [now] = useState(() => Date.now());
  const takeBack = useCellMutation((api, id: string) => api.tenant.takeBackApprovalRights(id), { invalidate: [KEY], success: "Taken back. It stops on the person's next approval." });

  if (list.isError || !list.data) return null; // members, and anyone who cannot read authority grants, do not see this card
  const data = list.data;
  const eligible = (members.data?.items ?? []).filter((m) => m.status === "ACTIVE" && m.role !== "OWNER").map((m) => ({ id: m.principal_id, label: m.person?.label ?? m.principal_id }));
  const rows = data.items.map((r) => ({ ...r, state: stateOf(r, now) }));
  const columns: Column<(typeof rows)[number]>[] = [
    { key: "who", header: "Person", pinned: true, render: (r) => <PersonLabel person={person(r.grantee_principal_id)} fallbackId={r.grantee_principal_id} />, sortValue: (r) => r.grantee_principal_id },
    { key: "what", header: "May approve", render: (r) => describe(r) },
    { key: "by", header: "Given by", render: (r) => <PersonLabel person={person(r.granted_by)} fallbackId={r.granted_by} /> },
    { key: "until", header: "Ends", render: (r) => (r.valid_to ? r.valid_to.slice(0, 10) : "No end date"), sortValue: (r) => r.valid_to ?? "9" },
    { key: "state", header: "State", render: (r) => <Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge>, sortValue: (r) => r.state },
    {
      key: "act",
      header: "",
      render: (r: ApprovalRight & { state: RightState }) =>
        r.state === "ENDED" ? null : (
          <Button size="xs" variant="secondary" isDisabled={takeBack.isPending} onPress={() => takeBack.mutate(r.authority_grant_id)}>
            Take back
          </Button>
        ),
    },
  ];
  return (
    <>
      <Card
        title="Approval rights"
        description="Members cannot approve bills, purchase orders or payments until an Owner gives them the right, with a limit and an end date."
        padded={false}
        actions={
          <Button icon={<Plus aria-hidden className="size-4" />} onPress={() => setGiving(true)}>
            Give approval rights
          </Button>
        }
      >
        <DataTable
          caption="Approval rights"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.authority_grant_id}
          empty={<EmptyState title="No member can approve yet" icon={Stamp}>Only Owners approve bills and payments until you give a member the right.</EmptyState>}
        />
        {takeBack.isError ? <ApiErrorView error={takeBack.error} title="It was not taken back" onRetry={() => takeBack.reset()} /> : null}
        <div className="px-4 pb-4">
          <Banner tone="info" title="Still two people">
            {NEVER_APPROVED} Whoever added a bill never approves it, and larger bills still need two different people.
          </Banner>
        </div>
      </Card>
      <GiveDialog isOpen={giving} onClose={() => setGiving(false)} maxDays={data.max_days} defaultDays={data.default_days} people={eligible} />
    </>
  );
}
