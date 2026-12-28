"use client";

import type { AccessRequest, ApprovalKind, ApprovalRight } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Checkbox, DataTable, DateTime, Dialog, EmptyState, Select, TextField, type Column } from "@zoiko/ui";
import { Hand, Plus, Stamp } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";

import { KIND_LABEL, KIND_ORDER, NEVER_APPROVED, describe, draftFromRequest, isApprovalRequest, kindsOfActions, problem, requestBody, stateOf, type Draft, type RightState } from "./approval-rights-logic";
import { money } from "@/features/account/member-limits-logic";

import { PersonLabel, usePeople } from "./person-label";

const KEY = ["admin", "team", "approval-rights"];
const REQUESTS = ["admin", "team", "approval-requests"];
const MINE = ["team", "my-approval-rights"];
const STATE: Record<RightState, { label: string; tone: "ok" | "warn" | "neutral" }> = {
  ACTIVE: { label: "Active", tone: "ok" },
  ENDING_SOON: { label: "Ends soon", tone: "warn" },
  ENDED: { label: "Ended", tone: "neutral" },
};

/** `initial` and `requestId` come from a member's request: the form starts filled in, and the request is closed once the rights are given. Mount it fresh (key) for each request. */
function GiveDialog({ isOpen, onClose, maxDays, defaultDays, people, initial, requestId }: { isOpen: boolean; onClose: () => void; maxDays: number; defaultDays: number; people: { id: string; label: string }[]; initial?: Draft; requestId?: string }) {
  const empty: Draft = { person: "", kinds: ["BILLS"], amount: "", currency: "USD", days: String(defaultDays) };
  const [d, setD] = useState<Draft>(initial ?? empty);
  const why = problem(d, maxDays);
  const give = useCellMutation(
    async (api) => {
      const given = await api.tenant.giveApprovalRights({ grantee_principal_id: d.person, kinds: d.kinds, amount: d.amount.trim(), currency: d.currency.trim().toUpperCase(), days: Number(d.days) });
      // the rights are given either way; a request that cannot be closed stays on the list and can be declined
      if (requestId) await api.tenant.fulfilAccessRequest(requestId).catch(() => undefined);
      return given;
    },
    { invalidate: [KEY, REQUESTS], success: "Approval rights given", onSuccess: () => close() },
  );
  function close() {
    setD(initial ?? empty);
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
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
  const requests = useCellQuery(REQUESTS, (api) => api.tenant.openAccessRequests());
  const [giving, setGiving] = useState(false);
  const [answering, setAnswering] = useState<AccessRequest | null>(null);
  const [now] = useState(() => Date.now());
  const decline = useCellMutation((api, id: string) => api.tenant.declineAccessRequest(id), { invalidate: [REQUESTS], success: "Request declined" });
  const takeBack = useCellMutation((api, id: string) => api.tenant.takeBackApprovalRights(id), { invalidate: [KEY], success: "Taken back. It stops on the person's next approval." });

  if (list.isError) return <MemberApprovalRights />; // a member sees their own rights and can ask; the Owner's card needs the right to read authority grants
  if (!list.data) return null;
  const data = list.data;
  const asked = (requests.data?.items ?? []).filter(isApprovalRequest);
  const eligible = (members.data?.items ?? []).filter((m) => m.status === "ACTIVE" && m.role !== "OWNER" && m.role !== "ADMIN").map((m) => ({ id: m.principal_id, label: m.person?.label ?? m.principal_id }));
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
        {asked.length > 0 ? (
          <div className="space-y-2 px-4 pb-4">
            <h3 className="text-sm font-medium text-ink">Waiting requests</h3>
            {asked.map((r) => (
              <div key={r.request_id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3">
                <div className="min-w-0 space-y-1 text-sm">
                  <div className="flex items-center gap-2 font-medium text-ink">
                    <PersonLabel person={person(r.requester_principal_id ?? "")} fallbackId={r.requester_principal_id ?? ""} />
                  </div>
                  <p className="text-ink-muted">{describe({ kinds: kindsFor(r), limit: r.value_limit })}</p>
                  <p className="text-ink-muted">&ldquo;{r.reason}&rdquo;</p>
                </div>
                <div className="flex gap-2">
                  <Button size="xs" variant="secondary" isDisabled={decline.isPending} onPress={() => decline.mutate(r.request_id)}>
                    Decline
                  </Button>
                  <Button size="xs" onPress={() => setAnswering(r)}>
                    Give&hellip;
                  </Button>
                </div>
              </div>
            ))}
            {decline.isError ? <ApiErrorView error={decline.error} title="It was not declined" onRetry={() => decline.reset()} /> : null}
          </div>
        ) : null}
        <div className="px-4 pb-4">
          <Banner tone="info" title="Still two people">
            {NEVER_APPROVED} Whoever added a bill never approves it, and larger bills still need two different people.
          </Banner>
        </div>
      </Card>
      <GiveDialog key="new" isOpen={giving} onClose={() => setGiving(false)} maxDays={data.max_days} defaultDays={data.default_days} people={eligible} />
      {answering ? <GiveDialog key={answering.request_id} isOpen onClose={() => setAnswering(null)} maxDays={data.max_days} defaultDays={data.default_days} people={eligible} initial={draftFromRequest(answering, data.default_days)} requestId={answering.request_id} /> : null}
    </>
  );
}

function kindsFor(r: Pick<AccessRequest, "actions">): ApprovalKind[] {
  return kindsOfActions(r.actions);
}

function AskDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [kinds, setKinds] = useState<ApprovalKind[]>(["BILLS"]);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [reason, setReason] = useState("");
  const body = requestBody(kinds, amount, currency, reason);
  const ask = useCellMutation((api) => api.tenant.askAccess(body ?? { actions: [], reason: "" }), { invalidate: [MINE], success: "Request sent to your Owner", onSuccess: () => close() });
  function close() {
    setKinds(["BILLS"]);
    setAmount("");
    setReason("");
    ask.reset();
    onClose();
  }
  const toggle = (k: ApprovalKind, on: boolean) => setKinds((x) => (on ? [...x, k] : x.filter((y) => y !== k)));
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(o) => !o && !ask.isPending && close()}
      title="Ask for approval rights"
      description="Your Owner decides. They see what you ask for and why, and can give less."
      footer={
        <>
          <Button variant="secondary" onPress={close} isDisabled={ask.isPending}>
            Cancel
          </Button>
          <Button pending={ask.isPending} isDisabled={body === null} onPress={() => ask.mutate(undefined)}>
            Send request
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">I need to approve</legend>
          {KIND_ORDER.map((k) => (
            <Checkbox key={k} isSelected={kinds.includes(k)} onChange={(on) => toggle(k, on)}>
              {KIND_LABEL[k]}
            </Checkbox>
          ))}
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TextField label="Largest amount" isRequired value={amount} onChange={setAmount} placeholder="5000" />
          <TextField label="Currency" value={currency} onChange={setCurrency} />
        </div>
        <TextField label="Why" isRequired value={reason} onChange={setReason} description="At least a few words, so your Owner can decide." />
        {ask.error ? <ApiErrorView error={ask.error} /> : null}
      </div>
    </Dialog>
  );
}

/** What a member sees: the approval rights they hold, a way to ask for them, and their own asks. Hidden when the cell offers none of this. */
export function MemberApprovalRights() {
  const mine = useCellQuery(MINE, (api) => api.tenant.myApprovalRights());
  const asks = useCellQuery([...MINE, "requests"], (api) => api.tenant.myAccessRequests());
  const [asking, setAsking] = useState(false);
  const withdraw = useCellMutation((api, id: string) => api.tenant.withdrawAccessRequest(id), { invalidate: [[...MINE, "requests"]], success: "Request withdrawn" });
  if (mine.isError || !mine.data) return null;
  const open = (asks.data?.items ?? []).filter((r) => r.status === "OPEN" && isApprovalRequest(r));
  return (
    <>
      <Card
        title="Your approval rights"
        description="An Owner can let you approve bills, purchase orders or payments up to a limit."
        actions={
          <Button icon={<Hand aria-hidden className="size-4" />} onPress={() => setAsking(true)}>
            Ask for approval rights
          </Button>
        }
      >
        <div className="space-y-3 text-sm">
          {mine.data.items.length === 0 ? <p className="text-ink-muted">You cannot approve bills or payments yet.</p> : null}
          {mine.data.items.map((r) => (
            <div key={r.authority_grant_id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="ok">Active</Badge>
                {KIND_ORDER.filter((k) => r.kinds.includes(k)).map((k) => (
                  <Badge key={k} tone="info">
                    {KIND_LABEL[k]}
                  </Badge>
                ))}
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                <div>
                  <dt className="text-xs text-ink-subtle">You may approve up to</dt>
                  <dd className="mt-0.5 text-sm font-medium text-ink">{r.limit ? `${money(r.limit.amount, r.limit.currency)} each` : "Any amount"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-subtle">Valid until</dt>
                  <dd className="mt-0.5 text-sm font-medium text-ink">{r.valid_to ? <DateTime value={r.valid_to} /> : "No end date"}</dd>
                </div>
              </dl>
            </div>
          ))}
          {open.map((r) => (
            <div key={r.request_id} className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border p-3">
              <span className="text-ink-muted">Waiting for your Owner: {describe({ kinds: kindsFor(r), limit: r.value_limit })}</span>
              <Button size="xs" variant="secondary" isDisabled={withdraw.isPending} onPress={() => withdraw.mutate(r.request_id)}>
                Withdraw
              </Button>
            </div>
          ))}
          {withdraw.isError ? <ApiErrorView error={withdraw.error} title="It was not withdrawn" onRetry={() => withdraw.reset()} /> : null}
        </div>
      </Card>
      <AskDialog isOpen={asking} onClose={() => setAsking(false)} />
    </>
  );
}
