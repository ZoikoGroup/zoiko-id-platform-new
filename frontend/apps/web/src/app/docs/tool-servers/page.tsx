import type { Metadata } from "next";

import { TOOL_SERVER_SECTIONS } from "@/features/docs/tool-server-docs";
import { DocsView } from "@/features/docs/verify-api-docs-view";

export const metadata: Metadata = {
  title: "Tool servers for AI agents",
  description: "Accept the one-use grant an AI agent presents: verify it, redeem it once, then act.",
};

/** The tool server guide: public, so a tool builder can read it before they have an account. */
export default function Page() {
  return (
    <article className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Tool servers for AI agents</h1>
        <p className="text-ink-muted">Host a tool an AI agent calls, and accept only calls the platform has approved for exactly these arguments.</p>
        <p className="text-sm">
          <a className="text-brand-600 underline" href="/docs">
            Developer home
          </a>
        </p>
      </div>
      <DocsView sections={TOOL_SERVER_SECTIONS} />
    </article>
  );
}
