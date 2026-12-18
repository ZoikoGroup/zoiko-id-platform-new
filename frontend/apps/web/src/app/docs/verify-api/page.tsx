import type { Metadata } from "next";

import { SECTIONS } from "@/features/docs/verify-api-docs";
import { DocsView } from "@/features/docs/verify-api-docs-view";

export const metadata: Metadata = {
  title: "Verify API documentation",
  description: "Verify your own customers from your own server: quickstart, the sandbox, webhooks and errors.",
};

/** The Verify API documentation: public, so a developer can read it before they have an account. */
export default function Page() {
  return (
    <article className="space-y-6">
      <div className="max-w-3xl space-y-3 pb-2">
        <p className="text-xs font-bold uppercase tracking-widest text-brand-700">API Reference</p>
        <h1 className="text-3xl font-extrabold tracking-tight text-ink">Verify API</h1>
        <p className="text-base text-ink-muted">Check your own customers from your own server. Start in the sandbox; nothing real is checked there.</p>
        <div className="flex flex-wrap gap-3 pt-1 text-xs font-medium">
          <a className="inline-flex items-center rounded-md border border-border bg-sunken/50 px-3 py-1.5 text-brand-700 hover:bg-sunken" href="/docs/verify-api/openapi.json" download="zoiko-verify-api.openapi.json">
            Download OpenAPI description
          </a>
          <a className="inline-flex items-center rounded-md border border-border bg-sunken/50 px-3 py-1.5 text-brand-700 hover:bg-sunken" href="/docs/verify-api/trust">
            Trust statements
          </a>
        </div>
      </div>
      <DocsView sections={SECTIONS} />
    </article>
  );
}
