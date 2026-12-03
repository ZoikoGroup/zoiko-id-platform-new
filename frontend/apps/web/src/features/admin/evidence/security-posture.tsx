"use client";

import type { PlatformAlert, SecurityPosture } from "@zoiko/api-client";
import { Button, DateTime, LoadingRows } from "@zoiko/ui";
import { AlertTriangle, Check, Info, Search, ShieldCheck } from "lucide-react";
import Link from "next/link";

import { ApiErrorView, useCellQuery } from "@/lib/cell";

export type SecurityTabId = "posture" | "incidents" | "access-reviews" | "audit" | "evidence" | "settings";

const SEVERITY_ORDER: Record<PlatformAlert["severity"], number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  INFO: 3,
};

export function rankPriorityAlerts(items: PlatformAlert[]): PlatformAlert[] {
  return [...items]
    .filter((a) => a.state !== "RESOLVED")
    .sort((a, b) => {
      const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (sevDiff !== 0) return sevDiff;
      if (a.mandatory !== b.mandatory) return a.mandatory ? -1 : 1;
      return b.last_seen_at.localeCompare(a.last_seen_at);
    });
}

export function SecurityPostureSection({
  posture,
  posturePending,
  postureError,
  regionLabel,
  onGoTab,
}: {
  posture: SecurityPosture | undefined;
  posturePending: boolean;
  postureError: unknown;
  regionLabel: string;
  onGoTab: (tab: SecurityTabId) => void;
}) {
  const alertsQuery = useCellQuery(["alerts", "posture"], (api) => api.alerts.list({}));
  const tasksQuery = useCellQuery(["alerts", "posture-tasks"], (api) => api.alerts.list({ tasksOnly: true }));

  const openAlerts = (alertsQuery.data?.items ?? []).filter((a) => a.state !== "RESOLVED");
  const openCriticalCount = openAlerts.filter((a) => a.severity === "CRITICAL").length;
  const reviewDueCount = (tasksQuery.data?.items ?? []).filter((a) => a.state !== "RESOLVED").length;
  const priorityActions = rankPriorityAlerts(openAlerts).slice(0, 5);

  const telemetry = posture?.telemetry;
  const mfa = posture?.privileged_mfa;
  const missingMfa = mfa ? Math.max(0, mfa.eligible - mfa.enrolled) : 0;

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
          <div className="flex flex-wrap items-center gap-3.5 border-b border-border/80 bg-canvas/50 px-6 py-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <ShieldCheck aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Measured controls</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                Region {regionLabel} · telemetry fresh within 24 hours
                {posture?.as_of ? (
                  <>
                    {" "}· as of <DateTime value={posture.as_of} />
                  </>
                ) : null}
                {posture?.synthetic ? " · synthetic" : null}
              </p>
            </div>
          </div>

          <div className="space-y-4 p-6">
            {postureError ? <ApiErrorView error={postureError} /> : null}
            {posturePending && !posture ? (
              <LoadingRows rows={2} />
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <ControlTile label="Open critical" value={alertsQuery.data ? String(openCriticalCount) : "…"} />
                <ControlTile label="Review due" value={tasksQuery.data ? String(reviewDueCount) : "…"} />
                <ControlTile
                  label="Telemetry sources"
                  value={
                    telemetry
                      ? telemetry.total > 0
                        ? `${telemetry.current}/${telemetry.total} current`
                        : "Unknown"
                      : "Unknown"
                  }
                />
                <ControlTile
                  label="Privileged MFA"
                  value={mfa ? `${mfa.enrolled}/${mfa.eligible} eligible` : "Unknown"}
                />
              </div>
            )}
            <p className="text-sm text-ink-muted">
              Measured control results, not an opaque security score. Unknown data is never shown as zero.
            </p>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
          <div className="flex flex-wrap items-center gap-3.5 border-b border-border/80 bg-canvas/50 px-6 py-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <AlertTriangle aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Priority actions</h2>
              <p className="mt-0.5 text-sm text-ink-muted">Ranked by severity, mandatory tasks and most recent activity</p>
            </div>
          </div>

          <div className="space-y-4 p-6">
            {alertsQuery.isPending && !alertsQuery.data ? (
              <LoadingRows rows={3} />
            ) : alertsQuery.isError ? (
              <ApiErrorView error={alertsQuery.error} />
            ) : priorityActions.length === 0 ? (
              <div className="rounded-xl border border-border/80 bg-canvas/60 px-5 py-6 text-center">
                <p className="font-serif text-lg font-bold text-ink">No open priority actions</p>
                <p className="mt-1 text-sm text-ink-muted">
                  Open alerts and mandatory review tasks appear here ranked by severity.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border/80">
                {priorityActions.map((a) => {
                  const ownerLabel = (a.object_type || a.kind || "SECURITY").replaceAll("_", " ").toUpperCase();
                  return (
                    <li key={a.alert_id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-ink">{a.title}</p>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {a.recommended_action || `${a.severity.toLowerCase()} · ${a.object_ref}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="text-xs font-bold uppercase tracking-wide text-ink-muted">{ownerLabel}</span>
                        {a.href ? (
                          <Link
                            href={a.href}
                            className="inline-flex min-h-9 items-center rounded-lg border border-border bg-surface px-3.5 py-1.5 text-sm font-semibold text-ink shadow-xs transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                          >
                            {a.is_task ? "Review alerts" : "Open incident"}
                          </Link>
                        ) : (
                          <Button size="sm" variant="secondary" onPress={() => onGoTab("incidents")}>
                            Inspect gap
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <p className="text-sm text-ink-muted">
              Deep-links to existing tasks and incidents. No automatic privilege increase.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
          <div className="flex flex-wrap items-center gap-3.5 border-b border-border/80 bg-canvas/50 px-6 py-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <Search aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif text-xl font-bold leading-snug text-ink sm:text-2xl">Telemetry coverage</h2>
              <p className="mt-0.5 text-sm text-ink-muted">Coverage denominator shown</p>
            </div>
          </div>

          <div className="space-y-4 p-6">
            {posturePending && !posture ? (
              <LoadingRows rows={3} />
            ) : (
              <ul className="divide-y divide-border/80">
                <li className="flex items-center justify-between gap-3 pb-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    {telemetry && telemetry.total > 0 && telemetry.current === telemetry.total ? (
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-white">
                        <Check className="size-4 stroke-[2.75]" />
                      </span>
                    ) : (
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F59E0B] text-white">
                        <AlertTriangle className="size-4 stroke-[2.5]" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-ink">Sources current</p>
                      <p className="text-xs text-ink-muted">
                        {telemetry ? `${telemetry.current} of ${telemetry.total}` : "Telemetry status unavailable"}
                      </p>
                    </div>
                  </div>
                  {telemetry && telemetry.total > 0 ? (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                        telemetry.current === telemetry.total
                          ? "bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300"
                      }`}
                    >
                      {telemetry.current === telemetry.total ? (
                        <Check aria-hidden="true" className="size-3.5" />
                      ) : (
                        <AlertTriangle aria-hidden="true" className="size-3.5" />
                      )}
                      {telemetry.current}/{telemetry.total}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300">
                      <AlertTriangle aria-hidden="true" className="size-3.5" />
                      Unknown
                    </span>
                  )}
                </li>

                {(telemetry?.stale_sources ?? []).map((src) => (
                  <li key={src.stream_id} className="flex items-center justify-between gap-3 py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F59E0B] text-white">
                        <AlertTriangle className="size-4 stroke-[2.5]" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-bold text-ink" title={src.name}>
                          {src.name}
                        </p>
                        <p className="text-xs text-ink-muted">
                          {src.last_seen_at ? (
                            <>
                              Stale or {src.status.toLowerCase()} · last seen <DateTime value={src.last_seen_at} />
                            </>
                          ) : (
                            "Missing heartbeat · last reliable time unknown"
                          )}
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300">
                      <AlertTriangle aria-hidden="true" className="size-3.5" />
                      Unknown
                    </span>
                  </li>
                ))}

                <li className="flex items-center justify-between gap-3 pt-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    {mfa && mfa.eligible > 0 && missingMfa === 0 ? (
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-white">
                        <Check className="size-4 stroke-[2.75]" />
                      </span>
                    ) : (
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F59E0B] text-white">
                        <AlertTriangle className="size-4 stroke-[2.5]" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-ink">Privileged MFA</p>
                      <p className="text-xs text-ink-muted">
                        {mfa
                          ? `${missingMfa} eligible principal${missingMfa === 1 ? "" : "s"} not enrolled (${mfa.service_accounts} service account${mfa.service_accounts === 1 ? "" : "s"} counted separately)`
                          : "Privileged MFA telemetry unavailable"}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                      mfa && mfa.eligible > 0 && missingMfa === 0
                        ? "bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300"
                        : "bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300"
                    }`}
                  >
                    {mfa && mfa.eligible > 0 && missingMfa === 0 ? (
                      <Check aria-hidden="true" className="size-3.5" />
                    ) : (
                      <AlertTriangle aria-hidden="true" className="size-3.5" />
                    )}
                    {mfa ? `${mfa.enrolled}/${mfa.eligible}` : "Unknown"}
                  </span>
                </li>
              </ul>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button variant="secondary" onPress={() => onGoTab("settings")}>
                Review coverage
              </Button>
              <Button variant="secondary" onPress={() => onGoTab("audit")}>
                View audit
              </Button>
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
              MISSING TELEMETRY IS UNKNOWN
            </span>
            Missing telemetry is UNKNOWN, not healthy. A signed record proves integrity within its declared scope, not completeness or legal compliance.
          </p>
        </div>

        <div
          role="note"
          className="flex items-start gap-3.5 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF]/90 px-6 py-4 text-sm dark:border-brand-700/50 dark:bg-brand-950/30"
        >
          <Info aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-[#2563EB] dark:text-brand-400" />
          <p className="leading-relaxed text-ink">
            <span className="me-1.5 font-extrabold tracking-tight text-[#2563EB] dark:text-brand-400">
              TENANT-SCOPED
            </span>
            Authenticated organization, entity, environment, region and time window. Cached views clear on switch. No cross-tenant rollup.
          </p>
        </div>
      </div>
    </div>
  );
}

function ControlTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/80 bg-canvas/70 px-4 py-3">
      <div className="font-serif text-2xl font-bold leading-snug text-ink">{value}</div>
      <div className="mt-1.5 text-xs font-extrabold uppercase tracking-wide text-ink-muted">{label}</div>
    </div>
  );
}
