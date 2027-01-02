import { Banner, ButtonLink } from "@zoiko/ui";
import { AlertCircle } from "lucide-react";

import { ERROR_TEXT, errorCode, supportRef } from "./logic";

/** Where Zoiko iD sends a person when an app's sign-in can't continue (CR-214 contract C5).
 * Shows a fixed message per code and an optional support reference; nothing else from the address. */
export function SsoError({ code, reference }: { code?: string; reference?: string }) {
  const text = ERROR_TEXT[errorCode(code)];
  const ref = supportRef(reference);
  return (
    <div className="space-y-5">
      <div className="text-center">
        <span
          aria-hidden="true"
          className="mx-auto flex size-12 items-center justify-center rounded-full bg-danger-bg text-danger-fg ring-1 ring-inset ring-danger-fg/20"
        >
          <AlertCircle className="size-6" />
        </span>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink">{text.title}</h1>
      </div>
      <Banner tone="danger" live="polite" title="Why you're seeing this">
        {text.reason}
      </Banner>
      <p className="text-sm leading-relaxed text-ink-muted">{text.next}</p>
      {ref ? (
        <p className="rounded-lg border border-border bg-sunken/70 px-3 py-2 text-xs text-ink-muted">
          Quote this reference if you contact support:{" "}
          <span className="font-mono font-semibold text-ink">{ref}</span>
        </p>
      ) : null}
      <ButtonLink href="/sign-in" variant="primary" size="lg" className="w-full justify-center">
        Back to sign in
      </ButtonLink>
    </div>
  );
}
