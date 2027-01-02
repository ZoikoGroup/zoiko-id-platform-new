import { Banner, ButtonLink } from "@zoiko/ui";
import { CheckCircle2 } from "lucide-react";

/** Shown after an app asked to end the person's Zoiko iD sign-in. Says only what is true: Zoiko iD ended its
 * own sign-in; it cannot promise that the app, or other apps, have forgotten the person (contract C4: unknown). */
export function SignedOut({ unconfirmed = false }: { unconfirmed?: boolean }) {
  if (unconfirmed) return <NotConfirmed />;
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

/** The request did not name a sign-in we could end, so the person may well still be signed in. */
function NotConfirmed() {
  return (
    <div className="space-y-5 text-center">
      <Banner tone="warn" live="polite" title="We couldn't confirm that you were signed out">
        You may still be signed in to Zoiko iD. To be sure, check your sessions and sign out there, especially on a shared computer.
      </Banner>
      <ButtonLink href="/account/sessions" variant="primary" size="lg" className="w-full justify-center">
        Check my sessions
      </ButtonLink>
    </div>
  );
}
