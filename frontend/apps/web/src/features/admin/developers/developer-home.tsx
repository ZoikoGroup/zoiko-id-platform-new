"use client";

import { Banner, Button, Card, DateTime, Select } from "@zoiko/ui";
import { Check, Info, KeyRound } from "lucide-react";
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

/** The five steps from a new credential to a signed webhook your server confirmed. Ready means confirmed, not "a key was made". The chosen application can be held by the page (so its name shows in the header) or, on its own, here. */
export function DeveloperHomeSection({ onGo, appId, onAppChange }: { onGo?: (tab: string) => void; appId?: string; onAppChange?: (id: string) => void }) {
  const apps = useCellQuery(["developers", "applications"], (api) => api.verifyApi.applications());
  const [own, setOwn] = useState("");
  const id = appId ?? own;
  const setId = onAppChange ?? setOwn;
  const list = apps.data?.items ?? [];
  const chosen = id || list[0]?.application_id || "";
  const app = list.find((a) => a.application_id === chosen);
  const q = useCellQuery(["developers", "onboarding", chosen], (api) => api.verifyApi.onboarding(chosen), { enabled: chosen !== "" });
  return (
    <Card
      title="Your first verification"
      icon={KeyRound}
      description={`Five steps, each backed by something that really happened.${app ? ` · ${app.name} (${app.environment.toLowerCase()})` : ""}`}
    >
      <div className="space-y-5">
        {list.length > 1 ? (
          <Select label="Application" value={chosen} onChange={setId} options={list.map((a) => ({ id: a.application_id, label: `${a.name} (${a.environment.toLowerCase()})` }))} />
        ) : null}
        {chosen ? (
          <QueryView query={q} loadingRows={4}>
            {(c) => {
              const h = checklistHeadline(c);
              const next = c.steps.findIndex((s) => !s.done);
              const hint = next >= 0 ? NEXT_HINT[next] : undefined;
              const done = c.steps.filter((s) => s.done).length;
              return (
                <div className="space-y-5">
                  <div>
                    <h3 className="font-display text-lg font-bold text-ink">How it works</h3>
                    <p className="mt-1 text-sm text-ink-muted">
                      Your website sends a customer to a verification page we host. They photograph a document and take a selfie, we compare the two, and we tell your server the result.
                    </p>
                    <div className="mt-3" role="progressbar" aria-label="Steps done" aria-valuemin={0} aria-valuemax={c.steps.length} aria-valuenow={done}>
                      <div className="h-3 overflow-hidden rounded-full bg-sunken">
                        <div className="h-3 rounded-full bg-ok-solid" style={{ width: `${c.steps.length ? (done / c.steps.length) * 100 : 0}%` }} />
                      </div>
                    </div>
                  </div>
                  <ol className="space-y-3">
                    {c.steps.map((s, n) => {
                      const current = n === next;
                      return (
                        <li key={s.step} className="flex items-start gap-3">
                          <span
                            aria-label={s.done ? "done" : current ? "next" : "not done"}
                            className={`flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${s.done ? "bg-ok-solid text-white" : current ? "bg-brand-600 text-on-brand" : "bg-sunken text-ink-muted"}`}
                          >
                            {s.done ? <Check aria-hidden className="size-5" /> : n + 1}
                          </span>
                          <span className="min-w-0">
                            <span className={`block text-sm font-semibold ${current ? "text-brand-600" : "text-ink"}`}>{s.title}</span>
                            <span className="block text-xs text-ink-muted">
                              {s.at ? <DateTime value={s.at} /> : s.done ? "Done · date not shown" : current ? "Do this next" : "Not done yet"}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                  {!c.ready && hint && onGo ? (
                    <div className="space-y-2 rounded-2xl border-2 border-brand-600 bg-surface p-4 text-sm">
                      <p className="text-xs font-medium text-ink-muted">Do this next · step {next + 1} of {c.steps.length}</p>
                      <p className="font-display text-base font-bold text-ink">{c.steps[next]?.title}</p>
                      <p className="text-ink-muted">{hint.text}</p>
                      <Button onPress={() => onGo(hint.tab)}>{hint.button}</Button>
                    </div>
                  ) : null}
                  <div className={`flex items-start gap-3 rounded-2xl border p-4 ${h.tone === "ok" ? "border-ok-fg/25 bg-ok-bg text-ok-fg" : "border-brand-200 bg-info-bg text-ink"}`}>
                    <Info aria-hidden className="mt-0.5 size-5 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold uppercase tracking-wide">{c.ready ? "Working in the sandbox" : "Not ready yet"}</p>
                      <p className="mt-1 text-sm">{h.text}</p>
                    </div>
                  </div>
                  <p className="text-xs text-ink-muted">
                    <strong>Time to your first verified webhook:</strong> {formatDuration(c.seconds_to_first_verified_webhook)}. {c.note}
                  </p>
                </div>
              );
            }}
          </QueryView>
        ) : null}
      </div>
    </Card>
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
