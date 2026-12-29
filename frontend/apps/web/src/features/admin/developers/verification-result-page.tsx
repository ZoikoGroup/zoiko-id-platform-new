"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { VerifyApiDecision, VerifyApiMediaList, VerifyApiSession } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, PageHeader } from "@zoiko/ui";
import { AlertTriangle, Check, ClipboardCheck, HelpCircle, Layers, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { checkLabel, faceGauge, historyLines, outcomeLabel, riskLevel, scoreLine } from "./results-logic";
import { RiskGraph } from "./risk-graph";
import { PhotographLog, SessionPhotographs } from "./session-photographs";
import { sessionState } from "./test-lab-logic";

const KEY = ["verify-api", "results"];
const BACK = "/verify-api?tab=results";
const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-GB") : "-");

/** What a reason code means, in words. A code this page does not know is shown as its own words, never hidden. */
const REASON_TEXT: Record<string, string> = {
  FACE_MATCHES_DOCUMENT_PHOTO: "The face matched the document photograph.",
  FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO: "The face did not match the document photograph.",
  DOCUMENT_NOT_READABLE: "The document could not be read.",
};
const reasonText = (code: string): string => REASON_TEXT[code] ?? `${code.charAt(0)}${code.slice(1).toLowerCase().replaceAll("_", " ")}.`;

function duration(from: string, to: string): string | null {
  const s = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000);
  if (!Number.isFinite(s) || s < 0) return null;
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${s % 60} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

type Step = { at: string; title: string; note?: string; tone: "brand" | "info" | "ok" | "warn" | "danger" };

/** The steps of this verification, in order, from what was recorded: when it started, each photograph taken, and each decision. Nothing is invented. */
function steps(created: string, media: VerifyApiMediaList | undefined, decisions: VerifyApiDecision[]): Step[] {
  const out: Step[] = [{ at: created, title: "Session started", tone: "brand" }];
  for (const m of media?.items ?? []) {
    out.push({ at: m.captured_at, title: m.kind === "SELFIE" ? "Selfie taken" : m.kind === "DOCUMENT_BACK" ? "Back of the document photographed" : "Document photographed", note: `attempt ${m.attempt}${m.result === "REFUSED" ? ", refused" : ""}`, tone: "info" });
  }
  for (const d of decisions) {
    const o = outcomeLabel(d.outcome);
    out.push({ at: d.completed_at, title: o.label, note: `version ${d.decision_version}`, tone: o.tone === "ok" ? "ok" : o.tone === "danger" ? "danger" : "warn" });
  }
  return out.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

const DOT = { brand: "bg-brand-500", info: "bg-sky-400", ok: "bg-ok-solid", warn: "bg-warn-fg", danger: "bg-danger-solid" } as const;

function Tile({ label, value, edge }: { label: string; value: ReactNode; edge: string }) {
  return (
    <div className={`rounded-xl border border-border border-l-4 bg-surface p-3 shadow-sm ${edge}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
      <p className="break-words text-sm font-medium text-ink">{value}</p>
    </div>
  );
}

/** Where the face score sits between 0 and 1, against the matching line: amber below it, green above. */
function FaceMatch({ score, threshold }: { score?: string; threshold?: string }) {
  const g = faceGauge(score, threshold);
  if (!g) return <p className="text-sm text-ink-muted">No face similarity was measured for this verification.</p>;
  const left = `${g.score * 100}%`;
  return (
    <div>
      <div className="relative pt-7" role="img" aria-label={`Face similarity ${g.score.toFixed(2)}, matching line ${g.line.toFixed(2)}: ${g.gap} ${g.passed ? "over" : "under"} the line.`}>
        <span className={`absolute top-0 -translate-x-1/2 rounded-md px-2 py-0.5 text-xs font-semibold tabular text-white ${g.passed ? "bg-ok-solid" : "bg-danger-solid"}`} style={{ left }}>{g.score.toFixed(2)}</span>
        <div className="relative flex h-11 overflow-hidden rounded-xl text-xs font-medium">
          <div className="flex items-center justify-center bg-warn-bg text-warn-fg" style={{ width: `${g.line * 100}%` }}>Below the line</div>
          <div className="flex flex-1 items-center justify-center bg-ok-bg text-ok-fg">Above the line</div>
          <div className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${g.line * 100}%` }} title="Matching line" />
        </div>
        <div className="relative mt-2 h-4 text-xs text-ink-muted tabular">
          <span className="absolute left-0">0</span>
          <span className="absolute -translate-x-1/2" style={{ left: `${g.line * 100}%` }}>Line {g.line.toFixed(2)}</span>
          <span className="absolute right-0">1</span>
        </div>
      </div>
      <p className="mt-3 text-sm text-ink">
        <span className="font-medium tabular">{g.gap} {g.passed ? "over" : "under"} the line.</span> <span className="text-ink-muted">Visible to your administrators only.</span>
      </p>
    </div>
  );
}

/** One verification, in full: the result, when it ran, how it was decided, the photographs kept (opened only under a recorded reason) and a recheck. Everything is read from the platform. */
export function VerificationResultPage({ sessionId }: { sessionId: string }) {
  const qc = useQueryClient();
  const q = useCellQuery([...KEY, "one", sessionId], (api) => api.verifyApi.result(sessionId));
  const media = useCellQuery(["verify-api", "media", sessionId], (api) => api.verifyApi.sessionMedia(sessionId));
  const [made, setMade] = useState<VerifyApiSession | null>(null);
  const recheck = useCellMutation((api) => api.verifyApi.recheck(sessionId), {
    onSuccess: (s) => {
      setMade(s);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  return (
    <>
      <PageHeader
        title="Verification result"
        description="The result, how it was decided, and, only where photographs are kept, the photographs themselves, opened under a recorded reason. Never a score."
        breadcrumbs={[{ label: "Verifications", href: BACK }, { label: q.data?.customer_reference ?? "Result" }]}
      />
      <QueryView query={q}>
        {(d) => {
          const latest = [...d.decisions].sort((a, b) => b.decision_version - a.decision_version)[0];
          const o = latest ? outcomeLabel(latest.outcome) : null;
          const face = latest?.checks.find((c) => c.method === "face_match");
          const timeline = steps(d.created_at, media.data, d.decisions);
          const took = latest ? duration(d.created_at, latest.completed_at) : null;
          const tone = o?.tone === "ok" ? "border-ok-solid bg-ok-bg" : o?.tone === "danger" ? "border-danger-solid bg-danger-bg" : o?.tone === "warn" ? "border-warn-fg bg-warn-bg" : "border-border bg-sunken";
          const Icon = o?.tone === "ok" ? Check : o?.tone === "danger" || o?.tone === "warn" ? AlertTriangle : HelpCircle;
          const disc = o?.tone === "ok" ? "bg-ok-solid" : o?.tone === "danger" ? "bg-danger-solid" : o?.tone === "warn" ? "bg-warn-fg" : "bg-ink-muted";
          return (
            <div className="grid items-start gap-5 lg:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-5">
                <section aria-label="Result" className={`flex flex-wrap items-center gap-4 rounded-2xl border-2 p-4 sm:p-5 ${tone}`}>
                  <span aria-hidden="true" className={`flex size-14 shrink-0 items-center justify-center rounded-full text-white ${disc}`}><Icon className="size-7" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Result</p>
                    <p className="text-base font-semibold text-ink">{o ? o.label : "Not decided yet"}</p>
                    <p className="text-sm text-ink-muted">{latest?.reason_codes.length ? latest.reason_codes.map(reasonText).join(" ") : "There is no decision yet."}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {latest?.risk ? <Badge tone={riskLevel(latest.risk.level).tone}>{riskLevel(latest.risk.level).label}</Badge> : null}
                      {d.country ? <Badge tone="neutral">{d.country}</Badge> : null}
                      {(latest?.sandbox ?? d.mode === "sandbox") ? <Badge tone="info">Sandbox test</Badge> : <Badge tone="neutral">Live</Badge>}
                    </div>
                  </div>
                </section>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Tile label="Started" value={when(d.created_at)} edge="border-l-brand-500" />
                  <Tile label="Finished" value={when(latest?.completed_at ?? d.completed_at)} edge="border-l-ok-solid" />
                  <Tile label="State" value={sessionState(d.status).label} edge="border-l-warn-fg" />
                  <Tile label="Application" value={d.application_name} edge="border-l-sky-400" />
                </div>
                <Card className="rounded-2xl shadow-sm" icon={ClipboardCheck} title="Decision timeline" description="Start here: the most useful things to open first">
                  <ol className="space-y-4" aria-label="Decision timeline">
                    {timeline.map((s, i) => (
                      <li key={`${s.at}-${i}`} className="flex gap-3">
                        <span aria-hidden="true" className={`mt-1 size-4 shrink-0 rounded-full ${DOT[s.tone]}`} />
                        <span>
                          <span className="block text-sm font-medium text-ink">{s.title}</span>
                          <span className="block text-xs text-ink-muted">{when(s.at)}{s.note ? ` · ${s.note}` : ""}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                  {took ? <p className="mt-4 rounded-lg bg-sunken px-3 py-2 text-sm text-ink">From start to result: <span className="font-medium">{took}</span></p> : null}
                </Card>
                <Card className="rounded-2xl shadow-sm" icon={ShieldCheck} title="How it was decided">
                  {latest ? (
                    <div className="space-y-3">
                      <ul className="space-y-2" aria-label="Checks">
                        {latest.checks.map((c) => {
                          const pass = c.result.toLowerCase() === "pass";
                          return (
                            <li key={c.method} className={`flex items-center gap-3 rounded-xl border p-3 ${pass ? "border-ok-solid/30 bg-ok-bg" : "border-border bg-sunken"}`}>
                              <span aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-full text-white ${pass ? "bg-ok-solid" : "bg-ink-muted"}`}>{pass ? <Check className="size-4" /> : <AlertTriangle className="size-4" />}</span>
                              <span className="min-w-0 text-sm">
                                <span className="block font-medium text-ink">{checkLabel(c.method).replace(/^./, (x) => x.toUpperCase())}</span>
                                <span className="block text-ink-muted">{c.result.charAt(0).toUpperCase() + c.result.slice(1)}{scoreLine(c) ? ` · ${scoreLine(c)}` : ""}</span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                      {latest.reason_codes.length ? <p className="text-xs text-ink-muted">Reasons: {latest.reason_codes.map((r) => <code key={r} className="mr-1 rounded bg-sunken px-1.5 py-0.5">{r}</code>)}</p> : null}
                      {d.decisions.length > 1 ? (
                        <ul className="space-y-1 rounded-lg bg-sunken p-3 text-sm">
                          {historyLines(d.decisions).map((l) => <li key={l.id} className={l.current ? "font-medium text-ink" : "text-ink-muted"}>{l.text}</li>)}
                        </ul>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-sm text-ink-muted">No decision yet.</p>
                  )}
                </Card>
                <Card className="rounded-2xl shadow-sm" icon={Layers} title="Recheck">
                  <div className="space-y-3">
                    {d.recheck_of ? <p className="text-sm text-ink-muted">This is a recheck of <Link className="underline" href={`/verify-api/results/${d.recheck_of}`}>the earlier check</Link>.</p> : null}
                    {d.rechecks.length ? (
                      <ul className="space-y-2 text-sm">
                        {d.rechecks.map((r) => (
                          <li key={r.session_id} className="flex flex-wrap items-center gap-2">
                            <Badge tone={sessionState(r.status).tone}>{sessionState(r.status).label}</Badge>
                            <span className="text-xs text-ink-muted">{when(r.created_at)}</span>
                            <Link className="text-sm underline" href={`/verify-api/results/${r.session_id}`}>Open</Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {made?.launch_url ? (
                      <Banner tone="info" title="Send this link to your customer">
                        <a className="break-all text-brand-600 underline" href={made.launch_url} target="_blank" rel="noreferrer noopener">{made.launch_url}</a>{" "}
                        It is shown only now and stops working after 30 minutes or when the check is finished.
                      </Banner>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-3">
                      <Button size="sm" isDisabled={!d.can_recheck || recheck.isPending} pending={recheck.isPending} onPress={() => recheck.mutate(undefined)}>Start a recheck</Button>
                      {!d.can_recheck ? <span className="text-xs text-ink-muted">A recheck can start once this verification has ended.</span> : null}
                    </div>
                    {recheck.error ? <ApiErrorView error={recheck.error} title="The recheck was not started" onRetry={() => recheck.reset()} /> : null}
                  </div>
                </Card>
              </div>
              <div className="flex min-w-0 flex-col gap-5">
                <Card className="rounded-2xl shadow-sm" icon={Layers} title="Face match">
                  <FaceMatch score={face?.score} threshold={face?.threshold} />
                </Card>
                <Card className="rounded-2xl shadow-sm" icon={ShieldCheck} title="Advice for reviewers">
                  {latest?.risk ? <RiskGraph risk={latest.risk} checks={latest.checks} gauge={false} /> : <p className="text-sm text-ink-muted">No risk summary was made for this verification. They are made for each decision from now on.</p>}
                </Card>
                <SessionPhotographs sessionId={sessionId} log={false} />
                <PhotographLog sessionId={sessionId} />
              </div>
            </div>
          );
        }}
      </QueryView>
    </>
  );
}
