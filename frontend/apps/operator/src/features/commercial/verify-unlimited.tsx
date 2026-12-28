"use client";

import type { VerifyUnlimitedCompany } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DateTime, Dialog, EmptyState, TextField } from "@zoiko/ui";
import { Building2 } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { grantProblem, matching } from "./verify-unlimited-logic";

const KEY = [...COMMERCIAL_KEY, "verify-unlimited"];

function GrantDialog({ company, onClose }: { company: VerifyUnlimitedCompany; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const problem = grantProblem(reason);
  const grant = useCellMutation((api) => api.commercial.verifyUnlimitedGrant(company.tenant_id, { reason: reason.trim() }), {
    invalidate: [KEY],
    success: `Unlimited access given to ${company.company}`,
    onSuccess: onClose,
  });
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && !grant.isPending && onClose()}
      title={`Give ${company.company} unlimited access?`}
      description="Identity verification only. No limit on checks and no end date: it lasts until you take it away. The company is not charged and needs no paid plan. Its company check, sandbox checks, consent and verification rules stay as they are."
      footer={
        <>
          <Button variant="secondary" isDisabled={grant.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={grant.isPending} isDisabled={Boolean(problem)} onPress={() => grant.mutate(undefined)}>
            Give unlimited access
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label="Why (kept on the record)" value={reason} onChange={setReason} />
        {problem && reason ? <p className="text-sm text-ink-muted">{problem}</p> : null}
        {grant.error ? <ApiErrorView error={grant.error} title="Access was not given" /> : null}
      </div>
    </Dialog>
  );
}

function RevokeDialog({ company, onClose }: { company: VerifyUnlimitedCompany; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const revoke = useCellMutation((api) => api.commercial.verifyUnlimitedRevoke(company.tenant_id, reason.trim()), {
    invalidate: [KEY],
    success: `Unlimited access taken from ${company.company}`,
    onSuccess: onClose,
  });
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && !revoke.isPending && onClose()}
      title={`Take unlimited access from ${company.company}?`}
      description="From now it needs a paid plan like any other company. Months it was covered for are not charged."
      footer={
        <>
          <Button variant="secondary" isDisabled={revoke.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={revoke.isPending} isDisabled={reason.trim().length < 10} onPress={() => revoke.mutate(undefined)}>
            Take it away
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label="Why (kept on the record, at least 10 characters)" value={reason} onChange={setReason} />
        {revoke.error ? <ApiErrorView error={revoke.error} title="Nothing was changed" /> : null}
      </div>
    </Dialog>
  );
}

const COLUMNS = [
  ["sessions_started", "Started"],
  ["verified", "Verified"],
  ["not_verified", "Not verified"],
  ["inconclusive", "No answer"],
  ["review_required", "With a reviewer"],
  ["canceled", "Canceled"],
  ["expired", "Ran out of time"],
] as const;

/** Everything one company used in the last twelve months: each month's totals, live and test apart, then each application. */
function Usage({ company }: { company: VerifyUnlimitedCompany }) {
  const q = useCellQuery([...KEY, "usage", company.tenant_id], (api) => api.commercial.verifyUnlimitedUsage(company.tenant_id));
  if (q.isPending) return <p className="text-sm text-ink-muted">Loading usage…</p>;
  if (q.error) return <ApiErrorView error={q.error} title="The usage could not be loaded" onRetry={() => void q.refetch()} />;
  return (
    <div className="w-full space-y-2 overflow-x-auto">
      <p className="text-sm font-semibold text-ink">{q.data.checks_completed} completed live checks in the months below</p>
      <table className="w-full text-sm">
        <caption className="sr-only">Usage of {company.company}</caption>
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase text-ink-subtle">
            <th scope="col" className="py-2 pr-3">Month</th>
            <th scope="col" className="py-2 pr-3">Where</th>
            <th scope="col" className="py-2 pr-3 text-right">Completed</th>
            {COLUMNS.map(([key, label]) => (
              <th key={key} scope="col" className="py-2 pr-3 text-right">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {q.data.months.flatMap((m) => [
            { id: `${m.month}-live`, month: m.month, where: "Live, all applications", completed: String(m.checks_completed), counts: m.live, strong: true },
            { id: `${m.month}-test`, month: "", where: "Test, all applications", completed: "–", counts: m.test, strong: false },
            ...m.applications.map((a) => ({ id: `${m.month}-${a.application_id}-${a.environment}`, month: "", where: `${a.application_name} (${a.environment === "production" ? "live" : "test"})`, completed: "–", counts: a, strong: false })),
          ]).map((r) => (
            <tr key={r.id} className={`border-b border-border last:border-0 ${r.strong ? "font-semibold text-ink" : "text-ink-muted"}`}>
              <td className="py-1 pr-3">{r.month}</td>
              <td className="py-1 pr-3">{r.where}</td>
              <td className="py-1 pr-3 text-right tabular-nums">{r.completed}</td>
              {COLUMNS.map(([key]) => (
                <td key={key} className="py-1 pr-3 text-right tabular-nums">{r.counts[key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every company whose company verification is complete. The operator chooses one and gives it unlimited identity verification (CR-210). */
export function VerifyUnlimitedView() {
  const list = useCellQuery(KEY, (api) => api.commercial.verifyCompanies());
  const [search, setSearch] = useState("");
  const [giving, setGiving] = useState<VerifyUnlimitedCompany | null>(null);
  const [taking, setTaking] = useState<VerifyUnlimitedCompany | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const rows = matching(list.data?.items ?? [], search);
  return (
    <div className="space-y-4">
      <Banner tone="info" title="Unlimited identity verification">
        Only companies that completed their company verification are listed. Giving one unlimited access stops charges for identity checks for that company only. It changes nothing about how a person is
        verified.
      </Banner>
      <Card title="Verified companies" description="Choose a company to give it unlimited access, or to take it away.">
        <div className="space-y-3">
          <div className="max-w-sm">
            <TextField label="Find a company" value={search} onChange={setSearch} />
          </div>
          {list.isPending ? <p className="text-sm text-ink-muted">Loading…</p> : null}
          {list.error ? <ApiErrorView error={list.error} title="The companies could not be loaded" onRetry={() => void list.refetch()} /> : null}
          {list.data && rows.length === 0 ? (
            <EmptyState title={search ? "No company matches" : "No company has completed verification yet"} icon={Building2} compact>
              A company appears here once its company verification is complete.
            </EmptyState>
          ) : null}
          <ul className="space-y-2">
            {rows.map((c) => (
              <li key={c.tenant_id} className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-3 text-sm">
                <div className="space-y-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                    {c.company}
                    {c.unlimited ? <Badge tone="ok" size="xs">Unlimited</Badge> : null}
                  </p>
                  <p className="text-ink-muted">
                    <span className="font-mono text-2xs">{c.tenant_id.slice(0, 8)}</span> · {c.checks_this_month} checks this month · production {c.production_open ? "open" : "not open yet"}
                  </p>
                  {c.unlimited && c.granted_at ? (
                    <p className="text-ink-muted">
                      Since <DateTime value={c.granted_at} /> · {c.reason}
                    </p>
                  ) : null}
                </div>
                {c.unlimited ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onPress={() => setOpen(open === c.tenant_id ? null : c.tenant_id)}>
                      {open === c.tenant_id ? "Hide usage" : "Show usage"}
                    </Button>
                    <Button variant="secondary" onPress={() => setTaking(c)}>
                      Take away
                    </Button>
                  </div>
                ) : (
                  <Button isDisabled={!c.company_verified} onPress={() => setGiving(c)}>
                    Give unlimited access
                  </Button>
                )}
                {c.unlimited && open === c.tenant_id ? <Usage company={c} /> : null}
              </li>
            ))}
          </ul>
        </div>
      </Card>
      {giving ? <GrantDialog company={giving} onClose={() => setGiving(null)} /> : null}
      {taking ? <RevokeDialog company={taking} onClose={() => setTaking(null)} /> : null}
    </div>
  );
}
