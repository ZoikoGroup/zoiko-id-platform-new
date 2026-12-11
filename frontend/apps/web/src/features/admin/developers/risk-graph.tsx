"use client";

import type { VerifyApiDecision } from "@zoiko/api-client";
import { Badge } from "@zoiko/ui";
import { useId, useState } from "react";

import { faceGauge, NOT_CHECKED, riskLevel, strengthOf } from "./results-logic";

type Risk = NonNullable<VerifyApiDecision["risk"]>;
const FILL = { ok: "var(--color-ok-solid)", warn: "var(--color-warn-solid, #b45309)", danger: "var(--color-danger-solid)", neutral: "var(--color-border-strong)" } as const;

/** The risk summary as a picture: where the face score sits against the matching line, and how strongly each signal counts. Hover, focus or press a bar to read why; a table view carries the same facts. Advice for reviewers only. */
export function RiskGraph({ risk, checks, gauge: showGauge = true }: { risk: Risk; checks: VerifyApiDecision["checks"]; gauge?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const lv = riskLevel(risk.level);
  const face = checks.find((c) => c.method === "face_match");
  const gauge = faceGauge(face?.score, face?.threshold);
  const shown = risk.reasons.find((r) => r.code === open) ?? null;

  return (
    <figure className={`space-y-4 ${showGauge ? "mt-3 border-t border-border pt-4" : ""}`} aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
        <Badge tone={lv.tone}>{lv.label}</Badge>
        <span className="text-xs font-normal text-ink-muted">Advice for reviewers (rules {risk.rules_version}). It never changes the result.</span>
      </figcaption>

      {gauge && showGauge ? (
        <div>
          <p className="mb-1 text-xs font-medium text-ink">Face match</p>
          <div className="relative h-6 overflow-visible" role="img" aria-label={`Face similarity ${gauge.score.toFixed(2)}, matching line ${gauge.line.toFixed(2)}: ${gauge.passed ? `${gauge.gap} over the line` : `${gauge.gap} under the line`}.`}>
            <div className="absolute inset-x-0 top-2.5 h-1 rounded bg-border" />
            <div className="absolute top-2.5 h-1 rounded" style={{ left: 0, width: `${gauge.score * 100}%`, background: gauge.passed ? FILL.ok : FILL.danger }} />
            <div className="absolute top-0 h-6 w-0.5 bg-ink" style={{ left: `${gauge.line * 100}%` }} title="Matching line" />
            <div className="absolute top-1 size-4 -translate-x-1/2 rounded-full border-2 border-surface" style={{ left: `${gauge.score * 100}%`, background: gauge.passed ? FILL.ok : FILL.danger }} />
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            Similarity <span className="tabular text-ink">{gauge.score.toFixed(2)}</span>, matching line <span className="tabular text-ink">{gauge.line.toFixed(2)}</span>:{" "}
            <span className="font-medium text-ink">{gauge.passed ? `${gauge.gap} over the line` : `${gauge.gap} under the line`}</span>. Visible to your administrators only.
          </p>
        </div>
      ) : null}

      <div>
        <p className="mb-1 text-xs font-medium text-ink">What counts, and how strongly</p>
        {risk.reasons.length ? (
          <ul className="space-y-1" aria-label="Signals">
            {risk.reasons.map((r) => {
              const st = strengthOf(r.weight);
              const on = open === r.code;
              return (
                <li key={r.code}>
                  <button
                    type="button"
                    aria-expanded={on}
                    onClick={() => setOpen(on ? null : r.code)}
                    onMouseEnter={() => setOpen(r.code)}
                    onFocus={() => setOpen(r.code)}
                    className="flex w-full items-center gap-3 rounded px-1 py-1 text-left hover:bg-sunken focus-visible:outline focus-visible:outline-2"
                  >
                    <span className="w-44 shrink-0 truncate text-xs text-ink">{r.code.replaceAll("_", " ").toLowerCase()}</span>
                    <span className="relative h-3 flex-1 rounded bg-sunken" aria-hidden="true">
                      <span className="absolute inset-y-0 left-0 rounded" style={{ width: `${st.share * 100}%`, background: FILL[st.tone] }} />
                    </span>
                    <span className="w-20 shrink-0 text-right text-xs font-medium text-ink">{st.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-ink-muted">Nothing unusual was recorded.</p>
        )}
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted" aria-label="Legend">
          {[1, 2, 3].map((w) => (
            <li key={w} className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ background: FILL[strengthOf(w).tone] }} />
              {strengthOf(w).label}
            </li>
          ))}
        </ul>
        <div className="mt-2 min-h-8 rounded-lg border border-border bg-sunken p-2 text-xs text-ink" role="status">
          {shown ? shown.text : "Hover or press a signal to read what it means."}
        </div>
      </div>

      <div>
        <p className="mb-1 text-xs font-medium text-ink">Not checked</p>
        <ul className="flex flex-wrap gap-2">
          {risk.not_available.map((k) => (
            <li key={k} className="rounded-full border border-dashed border-border-strong px-2.5 py-0.5 text-xs text-ink-muted">
              {NOT_CHECKED[k] ?? k.toLowerCase()}
            </li>
          ))}
        </ul>
      </div>

      <button type="button" className="text-xs text-ink-muted underline" onClick={() => setTable(!table)} aria-expanded={table}>
        {table ? "Hide the table" : "Show as a table"}
      </button>
      {table ? (
        <table className="w-full text-xs">
          <caption className="sr-only">Risk signals</caption>
          <thead><tr className="text-left text-ink-muted"><th scope="col" className="py-1 font-medium">Signal</th><th scope="col" className="py-1 font-medium">Strength</th><th scope="col" className="py-1 font-medium">What it means</th></tr></thead>
          <tbody>
            {risk.reasons.map((r) => (
              <tr key={r.code} className="border-t border-border"><th scope="row" className="py-1 pr-2 text-left font-normal">{r.code.replaceAll("_", " ").toLowerCase()}</th><td className="py-1 pr-2">{strengthOf(r.weight).label}</td><td className="py-1">{r.text}</td></tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </figure>
  );
}
