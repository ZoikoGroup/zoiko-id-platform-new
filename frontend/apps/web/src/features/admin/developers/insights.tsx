"use client";

import { Select } from "@zoiko/ui";
import type { VerifyApiInsights } from "@zoiko/api-client";
import { ArrowDown, CheckCircle2, ClipboardCheck, GitBranch, Info, TriangleAlert } from "lucide-react";
import { Fragment, useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";

import { biggestDrop, challengeText, dropText, funnelRows, medianText, reasonText, reasonTone, stepNote, WINDOWS } from "./insights-logic";
import { NoteBox, SectionCard } from "./verify-dashboard-ui";

const pct = (r: number | null): string => (r === null ? "-" : `${Math.round(r * 100)}%`);

/** Where the company's customers stop, and how its checks ended, for its own live verifications. Counts and reason codes only: no person, no reference, no photograph.
 * Two cards that read one query, so the period chosen on the first applies to both. */
export function InsightsSection() {
  const [days, setDays] = useState(30);
  const q = useCellQuery(["verify-api", "overview", "insights", days], (api) => api.verifyApi.insights({ days, environment: "PRODUCTION" }), { refetchInterval: 60000 });
  const period = WINDOWS.find((w) => w.id === days)?.label ?? "";
  return (
    <>
      <SectionCard
        icon={GitBranch}
        title="Where customers stop"
        description={`Your live verifications in the period: how many reached each step, and how they ended. ${period}.`}
        actions={<Select label="Period" options={WINDOWS.map((w) => ({ id: String(w.id), label: w.label }))} value={String(days)} onChange={(v) => setDays(Number(v))} />}
      >
        <QueryView query={q} loadingRows={3}>
          {(i) => ((i.stages[0]?.count ?? 0) === 0 ? <p className="text-sm text-ink-muted">No live verifications in this period yet.</p> : <Funnel i={i} />)}
        </QueryView>
      </SectionCard>
      <SectionCard icon={ClipboardCheck} title="How verifications ended" description={`Counts of your own sessions in this period. ${period}.`}>
        <QueryView query={q} loadingRows={3}>
          {(i) => ((i.stages[0]?.count ?? 0) === 0 ? <p className="text-sm text-ink-muted">No live verifications in this period yet.</p> : <Ended i={i} />)}
        </QueryView>
      </SectionCard>
    </>
  );
}

/** Each step as a bar of its share of the links made, with the count inside it, what the percentage is a share of underneath the name, and how many were lost between one step and the next. */
function Funnel({ i }: { i: VerifyApiInsights }) {
  const rows = funnelRows(i);
  const drop = biggestDrop(i);
  return (
    <div className="space-y-4">
      <ol aria-label="Customers reaching each step" className="space-y-1">
        {rows.map((r, n) => {
          const lost = n === 0 ? 0 : rows[n - 1]!.count - r.count;
          const width = Math.max(Math.round((r.ofFirst ?? 0) * 100), r.count > 0 ? 6 : 0);
          return (
            <Fragment key={r.stage}>
              {n > 0 ? (
                <li aria-hidden="true" className="grid grid-cols-[8.5rem_minmax(0,1fr)_3rem] gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_3.5rem]">
                  <span />
                  <span>
                    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${lost > 0 ? "bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300" : "bg-[#F1F5F9] text-ink-muted dark:bg-sunken"}`}>
                      <ArrowDown className="size-3" />
                      {dropText(r.stage, lost)}
                    </span>
                  </span>
                  <span />
                </li>
              ) : null}
              <li className="grid grid-cols-[8.5rem_minmax(0,1fr)_3rem] items-center gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_3.5rem]">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">{r.label}</span>
                  <span className="block text-xs text-ink-muted">{stepNote(r.stage)}</span>
                </span>
                <span className="h-7 w-full overflow-hidden rounded-md bg-[#EFF6FF] dark:bg-sunken">
                  <span
                    className="flex h-full items-center justify-center rounded-md bg-[#2563EB] text-xs font-bold tabular-nums text-white"
                    style={{ width: `${width}%` }}
                  >
                    {r.count}
                  </span>
                </span>
                <span className="text-right text-sm font-semibold tabular-nums text-ink-muted">{n === 0 ? "-" : pct(r.ofPrevious)}</span>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {drop ? (
        <NoteBox tone="info" icon={Info} title={`Most people stop between "${drop.from}" and "${drop.to}".`}>
          {drop.lost} customers did not get from one to the other. A customer who never opens the link, or leaves before the photographs, never reaches an answer.
        </NoteBox>
      ) : null}
    </div>
  );
}

/** The ring with its legend and counts, the usual time to an answer, and the reasons checks ended the way they did. */
function Ended({ i }: { i: VerifyApiInsights }) {
  const challenge = challengeText(i.challenge);
  return (
    <div className="space-y-6">
      <EndedDonut ended={i.ended} median={medianText(i.median_seconds)} />
      <div>
        <h3 className="text-sm font-semibold text-ink">Why checks ended the way they did</h3>
        {i.reasons.length ? (
          <ul className="mt-3 space-y-2.5">
            {i.reasons.map((r) => {
              const ok = reasonTone(r.code) === "ok";
              return (
                <li key={r.code} className="flex items-center gap-3 text-sm">
                  <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${ok ? "bg-[#16A34A]" : "bg-[#F59E0B]"} text-white`}>
                    {ok ? <CheckCircle2 aria-hidden="true" className="size-4" /> : <TriangleAlert aria-hidden="true" className="size-4" />}
                  </span>
                  <span className="flex-1 font-medium text-ink">{reasonText(r.code)}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${ok ? "bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300"}`}
                  >
                    {r.count}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-ink-muted">No reasons recorded in this period.</p>
        )}
        {challenge ? <p className="mt-3 text-xs text-ink-muted">{challenge}</p> : null}
        <p className="mt-1 text-xs text-ink-muted">{i.note}</p>
      </div>
    </div>
  );
}

/** How the period's verifications ended, as a ring with the started count in the middle. Every count is also written in the legend beside it, so the ring is never the only way to read them. */
function EndedDonut({ ended, median }: { ended: VerifyApiInsights["ended"]; median: string }) {
  const parts = [
    { label: "Verified", n: ended.verified, c: "var(--color-ok-solid)" },
    { label: "Not verified", n: ended.not_verified, c: "var(--color-danger-solid)" },
    { label: "No answer", n: ended.inconclusive, c: "var(--color-warn-fg)" },
    { label: "Needs a person's review", n: ended.review_required, c: "var(--color-brand-500)" },
    { label: "Link expired", n: ended.expired, c: "var(--color-ink-subtle)" },
    { label: "Cancelled", n: ended.canceled, c: "var(--color-ink-muted)" },
    { label: "Still open", n: ended.still_open, c: "var(--color-border-strong)" },
  ];
  const total = parts.reduce((a, p) => a + p.n, 0);
  const R = 52;
  const C = 2 * Math.PI * R;
  const GAP = total > 1 ? 2 : 0;
  let acc = 0;
  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
      <svg viewBox="0 0 140 140" className="size-40 shrink-0" role="img" aria-label={`${total} started: ${parts.map((p) => `${p.n} ${p.label.toLowerCase()}`).join(", ")}`}>
        <circle cx={70} cy={70} r={R} fill="none" stroke="var(--color-border)" strokeWidth={18} />
        {parts
          .filter((p) => p.n > 0)
          .map((p) => {
            const len = (p.n / total) * C;
            const el = (
              <circle
                key={p.label}
                cx={70}
                cy={70}
                r={R}
                fill="none"
                stroke={p.c}
                strokeWidth={18}
                strokeDasharray={`${Math.max(len - GAP, 0.5)} ${C - Math.max(len - GAP, 0.5)}`}
                strokeDashoffset={-acc}
                transform="rotate(-90 70 70)"
              />
            );
            acc += len;
            return el;
          })}
        <text x={70} y={70} textAnchor="middle" fontSize={28} fontWeight={700} fill="var(--color-ink)" className="tabular" fontFamily="ui-serif, Georgia, serif">
          {total}
        </text>
        <text x={70} y={88} textAnchor="middle" fontSize={11} fill="var(--color-ink-muted)">
          started
        </text>
      </svg>
      <div className="w-full">
        <ul className="divide-y divide-border/60 text-sm" aria-label="How they ended">
          {parts.map((p) => (
            <li key={p.label} className="flex items-center gap-2 py-1">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ background: p.c }} />
              <span className="flex-1 text-ink">{p.label}</span>
              <span className="tabular font-semibold text-ink">{p.n}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-center justify-between rounded-lg bg-[#F1F5F9] px-3 py-2 text-sm dark:bg-sunken">
          <span className="text-ink-muted">Usual time to an answer</span>
          <span className="font-semibold text-ink">{median}</span>
        </p>
      </div>
    </div>
  );
}
