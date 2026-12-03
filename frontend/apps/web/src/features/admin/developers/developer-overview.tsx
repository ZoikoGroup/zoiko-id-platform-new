"use client";

import type { VerifyApiApplication } from "@zoiko/api-client";
import { Button, DateTime, Select } from "@zoiko/ui";
import { AlertTriangle, Check, ClipboardList, Info, Terminal } from "lucide-react";
import Link from "next/link";

import { QueryView, useCellQuery } from "@/lib/cell";

import { formatDuration, nextStepTargetTab, quickstartProgress, requestResultBadge, requestTypeLabel } from "./developer-logic";

export type DevelopersTabId = "overview" | "api-sdks" | "sandbox" | "readiness" | "diagnostics";

export function DeveloperOverviewSection({
  apps,
  chosen,
  onChoose,
  environmentLabel,
  regionLabel,
  onGoTab,
}: {
  apps: VerifyApiApplication[];
  chosen: string;
  onChoose: (id: string) => void;
  environmentLabel: string;
  regionLabel: string;
  onGoTab: (tab: DevelopersTabId) => void;
}) {
  const onboarding = useCellQuery(["developers", "onboarding", chosen], (api) => api.verifyApi.onboarding(chosen), {
    enabled: chosen !== "",
  });
  const recent = useCellQuery(["developers", "recent-requests", chosen], (api) => api.verifyApi.requestLog(chosen, { limit: 5 }), {
    enabled: chosen !== "",
  });

  const steps = onboarding.data?.steps ?? [];
  const progress = quickstartProgress(steps);
  const nextIndex = steps.findIndex((s) => !s.done);
  const nextTab = nextStepTargetTab(nextIndex >= 0 ? nextIndex : 0);

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-canvas/50 px-6 py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <Terminal aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Quickstart</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                {chosen && onboarding.data
                  ? `Setup ${progress.completed} of ${progress.total} steps`
                  : apps.length === 0
                    ? "Create an application in API & SDKs to begin setup"
                    : "Loading integration checklist"}
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-5 p-6">
          {apps.length > 1 ? (
            <Select
              label="Application"
              value={chosen}
              onChange={onChoose}
              options={apps.map((a) => ({ id: a.application_id, label: `${a.name} (${a.environment.toLowerCase()})` }))}
            />
          ) : null}

          {!chosen ? (
            <div className="rounded-xl border border-border/80 bg-canvas/60 px-6 py-8 text-center">
              <p className="font-serif text-lg font-bold text-ink">No developer applications yet</p>
              <p className="mt-1 text-sm text-ink-muted">
                Register an application and issue a sandbox credential to track your 5-step setup.
              </p>
              <div className="mt-4">
                <Button onPress={() => onGoTab("api-sdks")}>Open API &amp; SDKs</Button>
              </div>
            </div>
          ) : (
            <QueryView query={onboarding} loadingRows={5}>
              {(c) => {
                const p = quickstartProgress(c.steps);
                const firstOpen = c.steps.findIndex((s) => !s.done);
                return (
                  <div className="space-y-4">
                    <div
                      role="progressbar"
                      aria-label="Quickstart progress"
                      aria-valuemin={0}
                      aria-valuemax={p.total}
                      aria-valuenow={p.completed}
                      className="h-2.5 w-full overflow-hidden rounded-full bg-border/80"
                    >
                      <div className="h-full rounded-full bg-[#2563EB] transition-all" style={{ width: `${p.pct}%` }} />
                    </div>

                    <ol className="divide-y divide-border/80">
                      {c.steps.map((s, idx) => {
                        const isNext = !s.done && idx === firstOpen;
                        return (
                          <li key={s.step} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1">
                            <div className="flex min-w-0 items-start gap-3.5">
                              {s.done ? (
                                <span
                                  aria-hidden="true"
                                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-white"
                                >
                                  <Check className="size-4 stroke-[2.75]" />
                                </span>
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F59E0B] text-white"
                                >
                                  <AlertTriangle className="size-4 stroke-[2.5]" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <p className="text-base font-bold text-ink">
                                  {idx + 1}. {s.title}
                                </p>
                                <p className="mt-0.5 text-xs text-ink-muted">
                                  {s.done ? (
                                    s.at ? (
                                      <>
                                        Complete · <DateTime value={s.at} />
                                      </>
                                    ) : (
                                      "Complete"
                                    )
                                  ) : isNext ? (
                                    "Next step"
                                  ) : (
                                    "Not started"
                                  )}
                                </p>
                              </div>
                            </div>
                            {s.done ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300">
                                <Check aria-hidden="true" className="size-3.5" />
                                Complete
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F1F5F9] px-3 py-1 text-xs font-bold text-[#475569] dark:bg-sunken dark:text-ink-muted">
                                <AlertTriangle aria-hidden="true" className="size-3.5" />
                                To do
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ol>

                    <p className="text-xs text-ink-muted">
                      Time to first verified webhook: {formatDuration(c.seconds_to_first_verified_webhook)}. {c.note}
                    </p>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <Button onPress={() => onGoTab(c.ready ? "readiness" : nextTab)}>
                        {c.ready ? "Review readiness" : "Continue setup"}
                      </Button>
                      <Button variant="secondary" onPress={() => onGoTab("api-sdks")}>
                        View client
                      </Button>
                    </div>
                  </div>
                );
              }}
            </QueryView>
          )}
        </div>
      </div>

      <div className="space-y-4">
        <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
          <div className="flex flex-wrap items-center gap-3.5 border-b border-border/80 bg-canvas/50 px-6 py-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <ClipboardList aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Recent integration activity</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                {environmentLabel} · region {regionLabel}
              </p>
            </div>
          </div>

          <div className="space-y-4 p-6">
            {!chosen ? (
              <div className="rounded-xl border border-border/80 bg-canvas/60 px-5 py-6 text-center text-sm text-ink-muted">
                No integration activity yet. Create an application to log requests.
              </div>
            ) : (
              <QueryView query={recent} loadingRows={3}>
                {(d) =>
                  d.items.length === 0 ? (
                    <div className="rounded-xl border border-border/80 bg-canvas/60 px-5 py-6 text-center text-sm text-ink-muted">
                      No integration activity recorded yet for this application.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-border/80">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="bg-[#F1F5F9]/90 text-xs font-bold uppercase tracking-wide text-ink-muted dark:bg-sunken">
                            <th className="py-3 pe-3 ps-5">Request</th>
                            <th className="px-3 py-3">Type</th>
                            <th className="py-3 pe-5 ps-3 text-right">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/80">
                          {d.items.map((r) => {
                            const badge = requestResultBadge(r.status, r.error_code);
                            const shortTrace = r.trace_id.length > 14 ? `${r.trace_id.slice(0, 12)}…` : r.trace_id;
                            return (
                              <tr key={`${r.trace_id}-${r.occurred_at}`}>
                                <td className="py-4 pe-3 ps-5">
                                  <div className="font-mono text-sm font-bold text-ink" title={r.trace_id}>
                                    {shortTrace}
                                  </div>
                                  <div className="mt-0.5 font-mono text-xs text-ink-subtle">
                                    {r.method} {r.route}
                                  </div>
                                </td>
                                <td className="px-3 py-4 text-ink">{requestTypeLabel(r.route, r.method)}</td>
                                <td className="py-4 pe-5 ps-3 text-right">
                                  <ActivityResultPill tone={badge.tone} label={badge.label} />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                }
              </QueryView>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" onPress={() => onGoTab("diagnostics")}>
                Inspect
              </Button>
              <Link
                href="/docs/verify-api"
                className="inline-flex min-h-10 items-center rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold text-ink shadow-xs transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              >
                API reference
              </Link>
            </div>
          </div>
        </div>

        <div
          role="note"
          className="flex items-start gap-3.5 rounded-2xl border border-[#F5C582] bg-[#FEF3C7]/85 px-6 py-4 text-sm dark:border-amber-700/60 dark:bg-amber-950/40"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-[#B45309] dark:text-amber-400" />
          <p className="leading-relaxed text-[#78350F] dark:text-amber-100">
            <span className="me-1.5 font-extrabold tracking-tight text-[#B45309] dark:text-amber-300">
              SANDBOX IS NOT PRODUCTION
            </span>
            A successful sandbox test does not authorize production processing, commercial charges, or access to identity evidence.
          </p>
        </div>
      </div>
    </div>
  );
}

function ActivityResultPill({
  tone,
  label,
}: {
  tone: "ok" | "info" | "warn" | "danger";
  label: string;
}) {
  if (tone === "ok") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-3 py-1 text-xs font-bold text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300">
        <Check aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  if (tone === "info") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF6FF] px-3 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-400">
        <Info aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  if (tone === "danger") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEE2E2] px-3 py-1 text-xs font-bold text-[#B91C1C] dark:bg-red-950/60 dark:text-red-300">
        <AlertTriangle aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300">
      <AlertTriangle aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}
