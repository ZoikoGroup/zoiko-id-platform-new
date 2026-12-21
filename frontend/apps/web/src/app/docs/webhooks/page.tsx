import type { Metadata } from "next";

import { DocsView } from "@/features/docs/verify-api-docs-view";
import { WEBHOOK_SECTIONS } from "@/features/docs/webhooks-docs";

export const metadata: Metadata = {
  title: "Webhooks guide",
  description: "Receive Zoiko iD events on your server: the address rules, the signature check, repeats and retries.",
};

/** The webhook guide: public, so a developer can build the receiver before they have an account. */
export default function Page() {
  return (
    <article className="space-y-6">
      <div className="max-w-3xl space-y-2 pb-2">
        <p className="text-xs font-bold uppercase tracking-widest text-brand-700">Technical Guide</p>
        <h1 className="text-3xl font-extrabold tracking-tight text-ink">Webhooks</h1>
        <p className="text-base text-ink-muted">Hear from Zoiko iD on your own server, and check that each message really came from us.</p>
      </div>
      <DocsView sections={WEBHOOK_SECTIONS} />
    </article>
  );
}
