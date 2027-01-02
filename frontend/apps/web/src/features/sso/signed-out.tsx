import { ButtonLink } from "@zoiko/ui";
import { CheckCircle2 } from "lucide-react";

/** Shown after an app asked to end the person's Zoiko iD sign-in. Says only what is true: Zoiko iD ended its
 * own sign-in; it cannot promise that the app, or other apps, have forgotten the person (contract C4: unknown). */
export function SignedOut() {
  return (
    <div className="space-y-5 text-center">
      <span
        aria-hidden="true"
        className="mx-auto flex size-12 items-center justify-center rounded-full bg-ok-bg text-ok-fg ring-1 ring-inset ring-ok-fg/20"
      >
        <CheckCircle2 className="size-6" />
      </span>
      <h1 className="text-2xl font-bold tracking-tight text-ink">You are signed out of Zoiko iD</h1>
      <p className="text-sm leading-relaxed text-ink-muted">
        Next time an app asks you to sign in with Zoiko iD, you will be asked for your password or passkey again. Some apps may still show you as signed in until you sign out of them too.
      </p>
      <ButtonLink href="/sign-in" variant="primary" size="lg" className="w-full justify-center">
        Sign in again
      </ButtonLink>
    </div>
  );
}
