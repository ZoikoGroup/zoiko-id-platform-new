import type { Metadata } from "next";

import { SIGN_IN_SECTIONS } from "@/features/docs/sign-in-docs";
import { DocsView } from "@/features/docs/verify-api-docs-view";

export const metadata: Metadata = {
  title: "Sign in with Zoiko iD",
  description: "Let people sign in to your product with their Zoiko iD account: OpenID Connect, authorization code with PKCE.",
};

/** The sign-in guide: public, so a developer can plan the integration before they have an account. */
export default function Page() {
  return (
    <article className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Sign in with Zoiko iD</h1>
        <p className="text-ink-muted">Let people sign in to your product with the account they already trust. Standard OpenID Connect, nothing to install.</p>
        <p className="text-sm">
          <a className="text-brand-600 underline" href="/docs">
            Developer home
          </a>
        </p>
      </div>
      <DocsView sections={SIGN_IN_SECTIONS} />
    </article>
  );
}
