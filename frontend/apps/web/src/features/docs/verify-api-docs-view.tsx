import { AlertTriangle, Info } from "lucide-react";

import { CodeTabs, SingleCodeBlock } from "./docs-code-tabs";
import type { Block, Section } from "./verify-api-docs";

function BlockView({ b }: { b: Block }) {
  switch (b.kind) {
    case "p":
      return <p className="text-[15px] leading-relaxed text-ink-muted">{b.text}</p>;
    case "list":
      return (
        <ul className="list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-ink-muted">
          {b.items.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      );
    case "note":
      return (
        <div
          role="note"
          className={`flex gap-3 rounded-xl border p-4 text-sm ${
            b.tone === "warn"
              ? "border-amber-200 bg-amber-50/70 text-amber-950"
              : "border-brand-200 bg-brand-50/60 text-ink"
          }`}
        >
          {b.tone === "warn" ? (
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-600" />
          ) : (
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-700" />
          )}
          <div className="space-y-1">
            <p className="font-semibold text-ink">{b.title}</p>
            <p className="leading-relaxed text-ink-muted">{b.text}</p>
          </div>
        </div>
      );
    case "json":
      return (
        <figure className="space-y-1.5">
          <figcaption className="text-xs font-medium text-ink-muted">{b.caption}</figcaption>
          <SingleCodeBlock code={b.code} label="JSON" />
        </figure>
      );
    case "code":
      return (
        <figure className="space-y-1.5">
          <figcaption className="text-xs font-medium text-ink-muted">{b.caption}</figcaption>
          <CodeTabs examples={b.examples} />
        </figure>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-sunken/70">
              <tr>
                {b.head.map((h) => (
                  <th key={h} scope="col" className="border-b border-border px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-white">
              {b.rows.map((r) => (
                <tr key={r.join("|")} className="align-top transition-colors hover:bg-sunken/30">
                  {r.map((c, i) => (
                    <td
                      key={i}
                      className={`px-3.5 py-2.5 ${i === 0 ? "font-mono text-xs font-medium text-ink" : "text-ink-muted"}`}
                    >
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** Veriff DevDocs-style article layout: main content column + sticky right-side "On this page" TOC on xl screens. */
export function DocsView({ sections }: { sections: Section[] }) {
  return (
    <div className="flex items-start gap-10">
      <div className="min-w-0 max-w-3xl flex-1 space-y-10">
        {/* Compact On-This-Page for smaller viewports */}
        <nav aria-label="Contents" className="rounded-xl border border-border bg-sunken/40 p-4 xl:hidden">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-subtle">On this page</p>
          <ul className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
            {sections.map((s) => (
              <li key={s.id}>
                <a className="text-brand-700 underline-offset-2 hover:underline" href={`#${s.id}`}>
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {sections.map((s) => (
          <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-28 space-y-4 border-t border-border pt-8 first:border-t-0 first:pt-0">
            <h2 id={`${s.id}-h`} className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
              {s.title}
            </h2>
            {s.blocks.map((b, i) => (
              <BlockView key={i} b={b} />
            ))}
          </section>
        ))}
      </div>

      {/* Sticky Right Table of Contents (Veriff DevDocs style) */}
      <aside aria-label="On this page" className="hidden w-56 shrink-0 xl:block">
        <div className="sticky top-28 border-s border-border ps-4">
          <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-ink-subtle">On this page</p>
          <ul className="space-y-1.5 text-xs">
            {sections.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="block py-0.5 leading-snug text-ink-muted transition-colors hover:text-brand-700"
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
