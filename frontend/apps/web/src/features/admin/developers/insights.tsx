"use client";

import type { VerifyApiInsights } from "@zoiko/api-client";
import { Banner, Card, Select } from "@zoiko/ui";
import { Check, ClipboardCheck, GitBranch, TriangleAlert } from "lucide-react";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { Pill } from "@/features/command-center/parts";

import { biggestDrop, challengeText, dropText, funnelRows, medianText, reasonText, stageSub, WINDOWS } from "./insights-logic";

const pct = (r: number | null): string => (r === null ? "-" : `${Math.round(r * 100)}%`);

/** Where the company's customers stop, and why checks end the way they do, for its own live verifications. Counts and reason codes only: no person, no reference, no photograph.
 * It sits on the Overview beside the totals and the latest sessions, and reads the same company data. The two cards share one request and one period. */
export function InsightsSection() {
  const [days, setDays] = useState(30);
  const q = useCellQuery(["verify-api", "overview", "insights", days], (api) => api.verifyApi.insights({ days, environment: "PRODUCTION" }), { refetchInterval: 60000 });
  const periodLabel = WINDOWS.find((w) => w.id === days)?.label ?? `Last ${days} days`;
  return (
    <QueryView query={q} loadingRows={3}>
      {(i) =>
        (i.stages[0]?.count ?? 0) === 0 ? (
          <Card
            title="Where customers stop"
            icon={GitBranch}
            description={`Your live verifications in the period: how many reached each step, and how they ended. · ${periodLabel}`}
            actions={<PeriodSelect days={days} onChange={setDays} />}
          >
            <p className="text-sm text-ink-muted">No live verifications in this period yet.</p>
          </Card>
        ) : (
          <>
            <Card
              title="Where customers stop"
              icon={GitBranch}
              description={`Your live verifications in the period: how many reached each step, and how they ended. · ${periodLabel}`}
              actions={<PeriodSelect days={days} onChange={setDays} />}
            >
              <Funnel i={i} />
            </Card>
            <Card title="How verifications ended" icon={ClipboardCheck} description="Counts of your own sessions in this period">
              <Ended i={i} />
            </Card>
          </>
        )
      }
    </QueryView>
  );
}

function PeriodSelect({ days, onChange }: { days: number; onChange: (d: number) => void }) {
  return <Select label="Period" options={WINDOWS.map((w) => ({ id: String(w.id), label: w.label }))} value={String(days)} onChange={(v) => onChange(Number(v))} />;
}

/** Each step as a bar, with what was lost to the next step written between the bars. */
function Funnel({ i }: { i: VerifyApiInsights }) {
  const rows = funnelRows(i);
  const drop = biggestDrop(i);
  return (
    <div className="space-y-4">
      <ol className="space-y-1">
        {rows.map((r, n) => {
          const next = rows[n + 1];
          return (
            <li key={r.stage}>
              <div className="grid grid-cols-[6.5rem_1fr_3rem] items-center gap-3 sm:grid-cols-[9rem_1fr_3.5rem]">
                <div>
                  <p className="text-sm font-semibold text-ink">{r.label}</p>
                  <p className="text-xs text-ink-muted">{stageSub(r.stage)}</p>
                </div>
                <div className="h-8 rounded-lg bg-sunken">
                  <div className="flex h-8 min-w-8 items-center justify-center rounded-lg bg-ink text-sm font-semibold text-canvas tabular" style={{ width: `${Math.max(6, Math.round((r.ofFirst ?? 0) * 100))}%` }}>
                    {r.count}
                    <span className="sr-only"> customers</span>
                  </div>
                </div>
                <p className="text-right text-sm font-semibold tabular text-ink">{pct(r.ofPrevious)}</p>
              </div>
              {next ? (
                <div className="grid grid-cols-[6.5rem_1fr_3rem] gap-3 py-2 sm:grid-cols-[9rem_1fr_3.5rem]">
                  <span />
                  <span className="justify-self-center">
                    <Pill tone="warn">↓ {dropText(next.stage, r.count - next.count)}</Pill>
                  </span>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      {drop ? (
        <Banner tone="info" title={`Most people stop between "${drop.from}" and "${drop.to}"`}>
          {drop.lost} customers did not get from one to the other. A customer who never opens the link, or leaves before the photographs, never reaches an answer.
        </Banner>
      ) : null}
    </div>
  );
}

/** How the period's verifications ended, then why. The ring is never the only way to read the numbers: the same figures are listed beside it. */
function Ended({ i }: { i: VerifyApiInsights }) {
  const challenge = challengeText(i.challenge);
  return (
    <div className="space-y-6">
      <EndedDonut ended={i.ended} median={medianText(i.median_seconds)} />
      <div>
        <h3 className="font-display text-base font-bold text-ink">Why checks ended the way they did</h3>
        {i.reasons.length ? (
          <ul className="mt-2 divide-y divide-border">
            {i.reasons.map((r) => {
              const good = r.code === "FACE_MATCHES_DOCUMENT_PHOTO";
              return (
                <li key={r.code} className="flex items-center gap-3 py-3">
                  <span aria-hidden className={`flex size-9 shrink-0 items-center justify-center rounded-full ${good ? "bg-ok-solid text-white" : "bg-warn-solid text-white"}`}>
                    {good ? <Check className="size-5" /> : <TriangleAlert className="size-5" />}
                  </span>
                  <span className="flex-1 text-base font-semibold text-ink">{reasonText(r.code)}</span>
                  <Pill tone={good ? "ok" : "warn"} icon={good ? Check : TriangleAlert}>{r.count}</Pill>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-ink-muted">No reasons recorded in this period.</p>
        )}
        {challenge ? <p className="mt-3 text-sm text-ink-muted">{challenge}</p> : null}
        <p className="mt-2 text-xs text-ink-muted">{i.note}</p>
      </div>
    </div>
  );
}

type Ended = VerifyApiInsights["ended"];

/** How the period's verifications ended, as a ring with the started count in the middle, and the same numbers listed beside it. */
function EndedDonut({ ended, median }: { ended: Ended; median: string }) {
  const parts = [
    { label: "Verified", n: ended.verified, c: "var(--color-ok-solid)" },
    { label: "Not verified", n: ended.not_verified, c: "var(--color-danger-solid)" },
    { label: "No answer", n: ended.inconclusive, c: "var(--color-warn-solid)" },
    { label: "Needs a person's review", n: ended.review_required, c: "var(--color-brand-500)" },
    { label: "Link expired", n: ended.expired, c: "var(--color-ink-subtle)" },
    { label: "Cancelled", n: ended.canceled, c: "var(--color-ink-muted)" },
    { label: "Still open", n: ended.still_open, c: "var(--color-border-strong)" },
  ];
  const total = parts.reduce((a, p) => a + p.n, 0);
  if (!total) return <p className="text-sm text-ink-muted">Nothing started in this period.</p>;
  const R = 52;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
      <svg viewBox="0 0 140 140" className="size-40 shrink-0" role="img" aria-label={`${total} started: ${parts.map((p) => `${p.n} ${p.label.toLowerCase()}`).join(", ")}`}>
        <circle cx={70} cy={70} r={R} fill="none" stroke="var(--color-border)" strokeWidth={16} />
        {parts.filter((p) => p.n > 0).map((p) => {
          const len = (p.n / total) * C;
          const el = <circle key={p.label} cx={70} cy={70} r={R} fill="none" stroke={p.c} strokeWidth={16} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />;
          acc += len;
          return el;
        })}
        <text x={70} y={68} textAnchor="middle" fontSize={26} fontWeight={700} fill="var(--color-ink)" className="tabular">{total}</text>
        <text x={70} y={86} textAnchor="middle" fontSize={11} fill="var(--color-ink-muted)">started</text>
      </svg>
      <div className="w-full">
        <ul className="space-y-1.5 text-sm" aria-label="Legend">
          {parts.map((p) => (
            <li key={p.label} className="flex items-center gap-2.5">
              <span aria-hidden="true" className="inline-block size-3 rounded-sm" style={{ background: p.c }} />
              <span className="flex-1 text-ink">{p.label}</span>
              <span className="tabular font-medium text-ink">{p.n}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-center justify-between rounded-lg bg-sunken px-3 py-2 text-sm text-ink">
          <span>Usual time to an answer</span>
          <span className="font-semibold tabular">{median}</span>
        </p>
      </div>
    </div>
  );
}
