"use client";

import { Banner, Button, Card, DateTime, Select } from "@zoiko/ui";
import { Check, CheckCircle2, Info, KeyRound } from "lucide-react";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";

import { checklistHeadline, errorGuidance, formatDuration, sdkAction, sdkProblem, sdkStateWords } from "./developer-logic";

/** For each of the five steps: where to go, and one plain sentence about it, so a first customer is never left wondering what to press. */
const NEXT_HINT: { tab: string; button: string; text: string }[] = [
  { tab: "verify-api", button: "Open applications and keys", text: "Open your application, then press Create a credential. Copy the secret straight away: it is shown only once." },
  { tab: "try", button: "Open Try it", text: "Your server trades the client ID and secret for a short-lived access token. Try it does this for you and shows the exact request." },
  { tab: "try", button: "Open Try it", text: "Create a test verification session. It returns a link where a customer photographs a document and takes a selfie." },
  { tab: "endpoints", button: "Open the result address", text: "Paste the address on your server where we send each result and press Save and test. We send one test message and tell you in plain words what the address answered." },
  { tab: "endpoints", button: "Open the result address", text: "When a real result arrives, your server checks our signature and answers 200. Then this step turns green." },
];

/** The five steps from a new credential to a signed webhook your server confirmed. Ready means confirmed, not "a key was made". Pressing a step shows what really happened for it. */
export function DeveloperHomeSection({ onGo }: { onGo?: (tab: string) => void }) {
  const apps = useCellQuery(["developers", "applications"], (api) => api.verifyApi.applications());
  const [id, setId] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const list = apps.data?.items ?? [];
  const chosen = id || list[0]?.application_id || "";
  const app = list.find((a) => a.application_id === chosen);
  const q = useCellQuery(["developers", "onboarding", chosen], (api) => api.verifyApi.onboarding(chosen), { enabled: chosen !== "" });
  const done = q.data ? q.data.steps.filter((s) => s.done).length : null;
  return (
    <section aria-label="Your first verification" className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-[0_2px_8px_rgba(7,20,38,0.05)]">
      <div className="space-y-1.5 border-b border-border/80 px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-brand-50 dark:text-brand-500">
              <KeyRound aria-hidden="true" className="size-5" />
            </span>
            <h2 className="font-serif text-lg font-bold leading-snug text-ink sm:text-xl">Your first verification</h2>
          </div>
          {q.data && done !== null ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EFF6FF] px-2.5 py-1 text-xs font-bold text-[#1D4ED8] dark:bg-brand-50 dark:text-brand-400">
              <CheckCircle2 aria-hidden="true" className="size-3.5" />
              {done} of {q.data.steps.length} done
            </span>
          ) : null}
        </div>
        <p className="text-sm text-ink-muted">
          Five steps, each backed by something that really happened{app ? ` · ${app.name} (${app.environment.toLowerCase()})` : ""}.
        </p>
      </div>
      <div className="space-y-4 px-5 py-5">
        <QueryView query={apps} loadingRows={1}>
          {(d) =>
            d.items.length > 1 ? (
              <Select label="Application" value={chosen} onChange={(v) => (setId(v), setPicked(null))} options={d.items.map((a) => ({ id: a.application_id, label: `${a.name} (${a.environment.toLowerCase()})` }))} />
            ) : d.items.length === 0 ? (
              <p className="text-sm text-ink-muted">Create an application in Applications and keys to begin.</p>
            ) : null
          }
        </QueryView>
        {chosen ? (
          <QueryView query={q} loadingRows={4}>
            {(c) => {
              const h = checklistHeadline(c);
              const next = c.steps.findIndex((s) => !s.done);
              const hint = next >= 0 ? NEXT_HINT[next] : undefined;
              const doneCount = c.steps.filter((s) => s.done).length;
              const shown = c.steps.find((s) => s.step === picked);
              return (
                <div className="space-y-4">
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-sunken" role="progressbar" aria-valuemin={0} aria-valuemax={c.steps.length} aria-valuenow={doneCount} aria-label="Steps done">
                    <div className="h-full rounded-full bg-[#16A34A] transition-all" style={{ width: `${(doneCount / Math.max(c.steps.length, 1)) * 100}%` }} />
                  </div>
                  <ol className="space-y-1">
                    {c.steps.map((s, n) => {
                      const isNext = n === next;
                      return (
                        <li key={s.step}>
                          <button
                            type="button"
                            aria-pressed={picked === s.step}
                            onClick={() => setPicked(picked === s.step ? null : s.step)}
                            className={`flex w-full items-start gap-3 rounded-lg px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-canvas focus-visible:ring-2 focus-visible:ring-[#2563EB] ${picked === s.step ? "bg-canvas" : ""}`}
                          >
                            {s.done ? (
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#16A34A] text-white">
                                <Check aria-label="done" className="size-4" />
                              </span>
                            ) : (
                              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${isNext ? "bg-[#2563EB] text-white" : "bg-[#E2E8F0] text-ink-muted dark:bg-sunken"}`} aria-label="not done">
                                {n + 1}
                              </span>
                            )}
                            <span className="min-w-0">
                              <span className={`block font-semibold ${isNext ? "text-[#2563EB] dark:text-brand-500" : "text-ink"}`}>{s.title}</span>
                              <span className="block text-xs text-ink-muted">
                                {s.done ? s.at ? <DateTime value={s.at} /> : "Done - date not shown" : isNext ? "Do this next" : "Not done yet"}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                  <p className="rounded-lg bg-[#F1F5F9] px-3 py-2 text-xs text-ink-muted dark:bg-sunken">
                    {shown
                      ? shown.done
                        ? `${shown.title}: done${shown.evidence ? `. Recorded as ${shown.evidence}` : ""}.`
                        : `${shown.title}: not done yet.`
                      : "Select a step to see what happened."}
                  </p>
                  {!c.ready && hint && onGo ? (
                    <div className="space-y-2 rounded-xl border border-border p-4 text-sm">
                      <p className="text-xs font-medium text-ink-muted">
                        Do this next · step {next + 1} of {c.steps.length}
                      </p>
                      <p className="font-semibold text-ink">{c.steps[next]?.title}</p>
                      <p className="text-ink-muted">{hint.text}</p>
                      <Button className="w-full" onPress={() => onGo(hint.tab)}>
                        {hint.button}
                      </Button>
                    </div>
                  ) : null}
                  <div className={`rounded-xl border px-4 py-3 text-sm ${c.ready ? "border-[#86EFAC] bg-[#F0FDF4] dark:border-emerald-700/60 dark:bg-emerald-950/40" : "border-[#BFDBFE] bg-[#EFF6FF] dark:border-brand-500/40 dark:bg-brand-50"}`}>
                    <p className="flex items-start gap-2">
                      <Info aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${c.ready ? "text-[#16A34A]" : "text-[#2563EB]"}`} />
                      <span>
                        <span className={`font-bold uppercase tracking-wide ${c.ready ? "text-[#15803D]" : "text-[#1D4ED8]"}`}>{c.ready ? "Working in the sandbox" : "Not ready yet"}</span>{" "}
                        <span className="text-ink">{h.text}</span>
                      </span>
                    </p>
                  </div>
                  <details className="text-sm">
                    <summary className="cursor-pointer font-semibold text-ink">How it works</summary>
                    <p className="mt-2 text-ink-muted">
                      Your website sends a customer to a verification page we host. They photograph a document and take a selfie, we compare the two, and we tell your server the result. Press the button under{" "}
                      <strong>Do this next</strong> and work down the list; nothing else on this page is needed to get started.
                    </p>
                  </details>
                  <p className="text-xs text-ink-muted">
                    Time to your first verified webhook: {formatDuration(c.seconds_to_first_verified_webhook)}. {c.note}
                  </p>
                </div>
              );
            }}
          </QueryView>
        ) : null}
      </div>
    </section>
  );
}

/** What the SDKs in the repository really are today. A package earns a download button only with a signed release and a current test run. */
export function SdkRegisterSection() {
  const q = useCellQuery(["developers", "sdks"], (api) => api.verifyApi.sdkRegister());
  return (
    <Card title="SDKs" description="What each package is today. This lists what has been proved, not what is planned.">
      <QueryView query={q} loadingRows={3}>
        {(r) => (
          <div className="space-y-3">
            <Banner tone={r.ga_count ? "info" : "warn"} title={r.statement}>
              {r.note}
            </Banner>
            <ul className="space-y-3">
              {r.items.map((s) => (
                <li key={s.id} className="rounded border border-line p-3 text-sm">
                  <p className="font-medium">
                    {s.name} <span className="text-ink-muted">({s.language})</span>
                  </p>
                  <p className="text-ink-muted">{sdkStateWords(s)}. {s.purpose}</p>
                  {s.problems.length ? <ul className="list-disc pl-5 text-xs text-ink-muted">{s.problems.map((p) => <li key={p}>{sdkProblem(p)}</li>)}</ul> : null}
                  <p className="mt-1 text-xs">{sdkAction(s)}: <span className="font-mono">{s.id}</span></p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </QueryView>
    </Card>
  );
}

/** The error classes a server can meet and what to do about each. */
export function ErrorCatalogSection() {
  const q = useCellQuery(["developers", "errors"], (api) => api.verifyApi.errorCatalog());
  return (
    <Card title="Errors" description="Every error your server can meet, and what to do about it.">
      <QueryView query={q} loadingRows={4}>
        {(c) => (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-ink-muted">
                <th className="py-1 pr-3">Code</th>
                <th className="pr-3">HTTP</th>
                <th className="pr-3">What it means</th>
                <th>What to do</th>
              </tr>
            </thead>
            <tbody>
              {c.errors.map((e) => (
                <tr key={e.code} className="border-t border-line align-top">
                  <td className="py-1 pr-3 font-mono text-xs">{e.code}</td>
                  <td className="pr-3">{e.http_status}</td>
                  <td className="pr-3">{e.meaning}</td>
                  <td>{errorGuidance(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryView>
    </Card>
  );
}
