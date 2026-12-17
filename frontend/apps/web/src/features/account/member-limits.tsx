"use client";

import type { MyMandate } from "@zoiko/api-client";
import { Badge, Button, Card, DateTime, EmptyState, Meter, StatusBadge } from "@zoiko/ui";
import { Gauge } from "lucide-react";

import { MANDATES_KEY } from "@/features/admin/mandates/mandate-status";
import { useCellQuery } from "@/lib/cell";

import { actionWords, money, usedPercent } from "./member-limits-logic";
import { canUseLimit } from "./use-limit";

/** What the person is to this limit, in words they would use. */
export function roleWords(m: Pick<MyMandate, "i_am">): string {
  const runs = m.i_am.includes("executor");
  const made = m.i_am.includes("creator");
  if (runs && made) return "You set this up and you use it";
  if (made) return "You set this up for someone, or something, else";
  return "You were given this to use";
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}

/** How much is left, from the live ledger: one bar and one line, in money a person reads, not the ledger's raw figures. */
function Left({ mandate }: { mandate: MyMandate }) {
  const balance = useCellQuery([...MANDATES_KEY, "balance", mandate.mandate_id], (api) => api.mandates.balance(mandate.mandate_id), { refetchInterval: 10_000 });
  const limit = mandate.value_limit === null ? null : Number(mandate.value_limit);
  if (limit === null || !balance.data) return null;
  const used = Number(balance.data.committed.value ?? 0) + Number(balance.data.reserved.value ?? 0);
  const unit = balance.data.currency ?? mandate.currency;
  return (
    <div className="space-y-1.5">
      <Meter label="Left to use" value={usedPercent(used, limit)} max={100} valueText={`${money(balance.data.remaining.value ?? limit - used, unit)} left of ${money(limit, unit)}`} tone={usedPercent(used, limit) >= 90 ? "danger" : usedPercent(used, limit) >= 70 ? "warn" : "brand"} />
      <p className="text-xs text-ink-muted">{money(used, unit)} used so far</p>
    </div>
  );
}

/** A member's spending limits, one card each: what it covers, how much, until when, and how much is left. Only what the member can do is offered. */
export function MemberLimitCards({ items, onUse, onMove }: { items: MyMandate[]; onUse: (m: MyMandate) => void; onMove: (m: MyMandate, move: "pause" | "revoke") => void }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="my-limits-heading" className="space-y-3">
      <h2 id="my-limits-heading" className="text-base font-semibold text-ink">
        Your spending limits
      </h2>
      <div className="grid gap-4 lg:grid-cols-2">
        {items.map((m) => (
          <Card key={m.mandate_id}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge state={m.status} kind="Mandate" />
                <Badge tone="neutral">{roleWords(m)}</Badge>
              </div>
              <ul className="flex flex-wrap gap-2" aria-label="What this limit covers">
                {actionWords(m.allowed_actions).map((w) => (
                  <li key={w}>
                    <Badge tone="info">{w}</Badge>
                  </li>
                ))}
              </ul>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                {m.value_limit !== null ? <Fact label="Total limit">{money(m.value_limit, m.currency)}</Fact> : null}
                {m.per_transaction_value_limit !== null ? <Fact label="Each payment, up to">{money(m.per_transaction_value_limit, m.currency)}</Fact> : null}
                {m.count_limit !== null ? <Fact label="Uses">{m.count_limit}</Fact> : null}
                <Fact label="Valid until">
                  <DateTime value={m.valid_to} />
                </Fact>
              </dl>
              {m.status === "PENDING_APPROVAL" ? <p className="rounded-lg border border-info-fg/20 bg-info-bg px-3 py-2 text-sm text-ink-muted">Waiting for an owner or administrator to switch it on. It cannot be used until then.</p> : null}
              <Left mandate={m} />
              {canUseLimit(m) || m.my_moves.length ? (
                <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                  {canUseLimit(m) ? (
                    <Button size="sm" onPress={() => onUse(m)}>
                      Use my limit
                    </Button>
                  ) : null}
                  {m.my_moves.map((mv) => (
                    <Button key={mv} size="sm" variant={mv === "revoke" ? "danger-outline" : "secondary"} onPress={() => onMove(m, mv)}>
                      {mv === "pause" ? "Pause it" : "Cancel it"}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}

export function NoLimits() {
  return (
    <Card>
      <EmptyState icon={Gauge} title="You have no spending limit">
        You are not currently allowed to spend on the company&apos;s behalf. Ask an owner or administrator if you need to.
      </EmptyState>
    </Card>
  );
}
