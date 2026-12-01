import type { OnboardingItem, OrgApprovalSummary } from "@zoiko/api-client";
import { Badge, ButtonLink, DateTime } from "@zoiko/ui";
import { CircleCheck, CircleDashed, CircleX, Clock, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { GOVERNANCE_HREF, itemTone, remediationHref, requestHref, statusTone } from "./logic";

/** The status as a word first and a tone second: never colour alone (WF-013C section 13). */
export function StatusWord({ word, tone }: { word: string; tone: "ok" | "warn" | "danger" | "info" | "neutral" }) {
  return <Badge tone={tone}>{word}</Badge>;
}

/** One line of the setup checklist or the trust header: the plain status word, why it is restricted and what to do next. */
export function ChecklistItem({ item, children }: { item: OnboardingItem; children?: ReactNode }) {
  const href = item.done ? null : remediationHref(item.key);
  // The icon repeats what the word says (never colour alone): a check for done, a cross for restricted, a clock for in review, a warning for action needed.
  const Icon = item.done ? CircleCheck : item.status === "Restricted" ? CircleX : item.status === "In review" ? Clock : item.status === "Needs action" ? TriangleAlert : CircleDashed;
  const tone = item.done ? "text-ok-solid" : item.status === "Restricted" ? "text-danger-solid" : item.status === "Needs action" ? "text-warn-solid" : item.status === "In review" ? "text-info-solid" : "text-ink-subtle";
  return (
    <li className="flex gap-3 py-3" data-item={item.key}>
      <Icon aria-hidden className={`mt-0.5 size-5 shrink-0 ${tone}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="text-sm font-semibold text-ink sm:text-base">{item.title}</span>
          <span className="flex items-center gap-2">
            {!item.required ? <span className="text-xs text-ink-muted">Recommended</span> : null}
            <StatusWord word={item.status} tone={itemTone(item)} />
          </span>
        </div>
        {item.reason ? <p className="text-sm text-ink-muted">{item.reason}</p> : null}
        {item.next_action ? (
          <p className="text-sm">
            <span className="text-ink-muted">Next: </span>
            {href ? (
              <Link className="inline-flex min-h-10 items-center text-brand-700 underline-offset-2 hover:underline" href={href}>
                {item.next_action}
              </Link>
            ) : (
              <span className="text-ink">{item.next_action}</span>
            )}
          </p>
        ) : null}
        {children}
      </div>
    </li>
  );
}

/** An inbox card: action title, requester, A1 or A2, quorum, expiry and next action. No payload and no evidence appear here. */
export function RequestCard({ orgId, r }: { orgId: string; r: OrgApprovalSummary }) {
  return (
    <li className="rounded-xl border border-border bg-surface p-4 shadow-card transition-shadow hover:shadow-pop" data-request={r.request_id}>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          className="inline-flex min-h-11 min-w-0 items-center break-words font-display text-base font-semibold text-brand-700 underline-offset-2 hover:underline"
          href={requestHref(orgId, r.request_id)}
        >
          {r.title}
        </Link>
        <StatusWord word={r.status_label} tone={statusTone(r.state)} />
        <Badge tone={r.level === "A2" ? "danger" : "warn"}>{r.level === "A2" ? "Critical (A2)" : "Sensitive (A1)"}</Badge>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-muted">Approvals</dt>
          <dd className="flex items-center gap-2">
            <span>
              {r.approvals_received} of {r.approvals_required}
            </span>
            <span
              aria-hidden
              className="h-1.5 w-20 overflow-hidden rounded-full bg-sunken"
            >
              <span
                className="block h-full rounded-full bg-ok-solid"
                style={{ width: `${r.approvals_required ? Math.min(100, (r.approvals_received / r.approvals_required) * 100) : 0}%` }}
              />
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-muted">Requested by</dt>
          <dd className="text-sm">{r.requester?.label ?? r.requester_principal_id}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink-muted">Expires</dt>
          <dd>
            <DateTime value={r.expires_at} />
          </dd>
        </div>
      </dl>
      <p className="mt-3 rounded-lg bg-canvas px-3 py-2 text-sm text-ink-muted">
        <span className="font-medium text-ink">Next: </span>
        {r.next_action}
      </p>
      {r.shortage ? (
        <p className="mt-2 text-sm">
          <strong>{r.shortage}.</strong>{" "}
          <Link className="inline-flex min-h-11 items-center text-brand-700 underline" href={GOVERNANCE_HREF}>
            Invite or appoint independent approvers
          </Link>
          . It is never waived or simulated.
        </p>
      ) : null}
    </li>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <ButtonLink href={href} variant="ghost" size="sm" className="min-h-11">
      {children}
    </ButtonLink>
  );
}
