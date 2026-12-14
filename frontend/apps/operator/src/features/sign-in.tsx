"use client";

import { Banner, Button, TextField } from "@zoiko/ui";
import { useEffect, useState } from "react";

import { useRuntime } from "@/lib/runtime";
import { withBase } from "@/lib/base-path";
import { completeAppSession, passkeyErrorMessage } from "@/lib/webauthn";

/** The company sign-in address shown to a customer who opened this page by mistake. Only a plain http(s) address is ever used; anything else, or nothing, shows no link. */
export function companySignInHref(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

const GENERAL_GOOGLE_WHY = "Google could not confirm your sign-in. Try again, or use your email and password.";

const GOOGLE_WHY: Record<string, string> = {
  not_operator: "That Google account is not an operator of this console. Sign in with the Google account that uses your operator email.",
  denied: "Google sign-in was cancelled.",
  expired: "The Google sign-in took too long or was opened from another browser. Try again.",
  unavailable: "Google sign-in is not available right now. Sign in with your email and password.",
  failed: GENERAL_GOOGLE_WHY,
};

/** The message for a Google sign-in that did not work, from the `why` the cell put in the address; null when nothing went wrong. */
export function googleFailure(google: string | undefined, why: string | undefined): string | null {
  if (google !== "failed") return null;
  return GOOGLE_WHY[why ?? ""] ?? GENERAL_GOOGLE_WHY;
}

const ROW =
  "flex min-h-11 w-full items-center justify-center gap-3 rounded-lg border border-border-strong bg-white px-3.5 text-sm font-medium text-ink shadow-sm outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500";

/** Google's own four-colour G. */
function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="size-5">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function safePath(v: string | undefined) {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") ? v : "/";
}

/** Operators sign in with an email and password only (the cell must have operator logins configured): no passkey on this page,
 * no federation shortcut, no recovery link on this origin (operator recovery is never self-service here). */
export function OperatorSignIn({
  returnTo,
  reason,
  companyUrl,
  googleEnabled = false,
  google,
  googleWhy,
}: {
  returnTo?: string;
  reason?: string;
  companyUrl?: string;
  /** The cell has "Continue with Google" on. */
  googleEnabled?: boolean;
  /** `ok` when Google has just signed the operator in on the cell (the console now finishes the session); `failed` when it did not. */
  google?: string;
  googleWhy?: string;
}) {
  const { flow, clientId } = useRuntime();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [googleSoon, setGoogleSoon] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const target = safePath(returnTo);
  const companyHref = companySignInHref(companyUrl);
  const googleProblem = googleFailure(google, googleWhy);

  // Google has signed the operator in on the cell: finish the console session the same way the password sign-in does.
  const finishing = google === "ok" && !failure;
  useEffect(() => {
    if (google !== "ok") return;
    completeAppSession()
      .then(() => window.location.assign(withBase(target)))
      .catch((e) => setFailure(passkeyErrorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [google]);

  async function signInWithPassword() {
    setPending(true);
    setFailure(null);
    try {
      await flow.operatorPasswordSignIn(email, password);
      await completeAppSession();
      window.location.assign(withBase(target));
    } catch (e) {
      setFailure(passkeyErrorMessage(e));
      setPending(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight text-ink">Operator sign-in</h1>
        <p className="mt-1 text-sm text-ink-muted">Operator accounts only. Customer accounts cannot sign in here.</p>
      </div>
      {reason === "expired" && !failure ? <Banner tone="info" title="Your operator session ended">Sign in again to continue.</Banner> : null}
      {googleProblem && !failure ? (
        <Banner tone="danger" live="assertive" title="Couldn't sign you in with Google">
          {googleProblem}
        </Banner>
      ) : null}
      {failure ? (
        <Banner tone="danger" live="assertive" title="Couldn't sign you in">
          {failure}
        </Banner>
      ) : null}
      <div>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void signInWithPassword();
          }}
        >
          <TextField inputClassName="min-h-11" label="Email" type="email" value={email} onChange={setEmail} autoComplete="username" isRequired />
          <TextField inputClassName="min-h-11" label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" isRequired />
          <Button size="lg" type="submit" className="w-full" pending={pending || finishing} isDisabled={!email || !password}>
            Sign in
          </Button>
        </form>
      </div>
      <div className="space-y-4">
        <div className="flex items-center gap-3 text-xs text-ink-muted" aria-hidden="true">
          <span className="h-px flex-1 bg-border" />
          or
          <span className="h-px flex-1 bg-border" />
        </div>
        {googleEnabled ? (
          <>
            <a href={withBase(`/authn/operator/google/start?client_id=${encodeURIComponent(clientId)}&return_to=${encodeURIComponent(target)}`)} className={ROW}>
              <GoogleMark />
              Continue with Google
            </a>
            <p className="text-center text-xs text-ink-muted">Works only for the Google account that uses your operator sign-in email.</p>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setGoogleSoon(true)} className={ROW} aria-describedby={googleSoon ? "google-soon" : undefined}>
              <GoogleMark />
              Continue with Google
            </button>
            {googleSoon ? (
              <div id="google-soon">
                <Banner tone="info" live="polite" title="Google sign-in is coming soon">
                  It is not available yet. For now, sign in with your operator email and password above.
                </Banner>
              </div>
            ) : null}
          </>
        )}
      </div>
      {companyHref ? (
        <p className="text-center text-sm text-ink-muted">
          Have a company account instead?{" "}
          <a className="font-medium text-brand-700 underline" href={companyHref}>
            Sign in on the company site
          </a>
          .
        </p>
      ) : null}
    </div>
  );
}
