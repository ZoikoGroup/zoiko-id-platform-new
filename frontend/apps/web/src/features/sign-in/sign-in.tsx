"use client";

import { ApiError, createFlowApi, createTransport } from "@zoiko/api-client";
import { Banner } from "@zoiko/ui";
import { Building2, ChevronRight, Eye, EyeOff, Fingerprint, Lock, Mail } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore, type FormEvent } from "react";

import { AuthFrame } from "@/features/sign-in/auth-frame";
import { PLAIN_BRAND, safeLogo, themeVars, type WorkspaceBrand } from "@/features/sign-in/brand-theme";
import { WorkspacePicker } from "@/features/sign-in/workspace-picker";
import { useRuntime } from "@/lib/runtime";
import { browserSupportsWebAuthn, completeAppSession, getPasskey, passkeyErrorMessage } from "@/lib/webauthn";

const ERRORS: Record<string, string> = {
  login_required: "Sign in to continue.",
  login_expired: "The sign-in took too long. Please try again.",
  access_denied: "Sign-in was cancelled or denied.",
  unknown_connection: "That sign-in option is not available.",
  token_exchange_failed: "Sign-in could not be completed. Please try again.",
  invalid_id_token: "Sign-in could not be verified. Please try again.",
  temporarily_unavailable: "Sign-in is temporarily unavailable.",
  account_not_linked:
    "Your company sign-in worked, but this account is not linked to a person in this workspace yet. Ask an administrator to invite you or link your account, or use your passkey or email and password.",
  account_conflict: "That company identity is already linked to a different account here. Ask an administrator to sort it out.",
  federation_failed: "Company sign-in could not be completed. Please try again, or use your passkey or email and password.",
  workspace_unknown: "This browser remembered a workspace this server does not have. Choose your workspace again.",
};

const noSubscribe = () => () => {};

function safePath(v: string | undefined) {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") ? v : "/account";
}

const ROW =
  "flex min-h-9 w-full items-center gap-3 py-1 rounded-lg border border-border-strong bg-white px-3.5 text-start text-sm font-medium text-ink shadow-sm outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-50";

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

const FIELD =
  "h-9 w-full rounded-lg border border-border-strong bg-white ps-10 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500/40";

export function SignIn({
  returnTo,
  error,
  reason,
  connections,
  workspace,
  brand = PLAIN_BRAND,
}: {
  returnTo?: string;
  error?: string;
  reason?: string;
  connections: { id: string; label: string }[];
  workspace: string | null;
  brand?: WorkspaceBrand;
}) {
  const { flow } = useRuntime();
  const [pending, setPending] = useState(false);
  const [pwPending, setPwPending] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // The workspace form opens only when asked for (the Company SSO button, or a passkey this workspace does not know), so the page stays one screen. It is already open when the
  // page says the remembered workspace is unknown: that message asks the person to choose again, so the form to do it must be there.
  const [choosing, setChoosing] = useState(error === "workspace_unknown");
  // Counts the sign-in attempts that failed. Each one re-opens the workspace form under the message (a new key), so a person who cannot sign in is always offered the way out:
  // type the email address or the workspace name, and that company's sign-in (and its passkeys) is the one used.
  const [helpKey, setHelpKey] = useState(0);
  const [note, setNote] = useState<"google" | "sso" | null>(null);
  const [failure, setFailure] = useState<string | null>(error ? (ERRORS[error] ?? "Sign-in failed. Please try again.") : null);
  // Assume support on the server so hydration matches; the client snapshot is the real check.
  const supported = useSyncExternalStore(noSubscribe, browserSupportsWebAuthn, () => true);
  const target = safePath(returnTo);
  const google = connections.find((c) => /google/i.test(`${c.id} ${c.label}`));
  const company = connections.filter((c) => c !== google);

  /** The saved workspace (zid_workspace cookie) names a client this cell does not know, e.g. after switching to another local database:
   * forget it, so the next attempt is not stuck on the same unknown client, and ask for the workspace again. */
  async function forgetWorkspace(): Promise<boolean> {
    await fetch("/api/workspace", { method: "DELETE", credentials: "same-origin" }).catch(() => null);
    window.location.assign(`/sign-in?error=workspace_unknown&returnTo=${encodeURIComponent(target)}`);
    return true;
  }

  /** The browser has no workspace this server knows (a new browser or computer), but the person has typed their email address: ask the cell which workspace that address belongs to,
   * save it, and reload the page on it, so they only have to press Log in again. False when the address has no account here. */
  async function findWorkspaceFor(address: string, typed?: { email: string; password: string }): Promise<boolean> {
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ email: address }),
    }).catch(() => null);
    if (!res?.ok) return false;
    // The person already typed their email and password, so use them once more on the workspace just found instead of asking again.
    // The page's own sign-in is bound to the old workspace, so a second one is made for the new one; nothing is kept or stored.
    const found = (await res.json().catch(() => ({}))) as { console_client_id?: unknown };
    if (typed && typeof found.console_client_id === "string") {
      try {
        await createFlowApi(createTransport({ baseUrl: "" }), found.console_client_id).passwordSignIn(typed.email, typed.password);
        await completeAppSession();
        window.location.assign(target);
        return true;
      } catch {
        // it did not sign in (a wrong password, a lock): fall through to the reloaded page, which now knows the workspace
      }
    }
    window.location.assign(`/sign-in?reason=workspace_found&returnTo=${encodeURIComponent(target)}`);
    return true;
  }

  /** A sign-in failed: show the workspace form, open, with its "not signing in?" help. */
  function askWorkspace() {
    setChoosing(true);
    setHelpKey((k) => k + 1);
  }

  async function signInWithPasskey() {
    setPending(true);
    setFailure(null);
    try {
      const options = await flow.passkeyOptions();
      const credential = await getPasskey(options);
      await flow.passkeyVerify(credential);
      await completeAppSession();
      window.location.assign(target);
    } catch (e) {
      if (e instanceof ApiError && e.code === "CLIENT_UNKNOWN") {
        await forgetWorkspace();
        return;
      }
      setFailure(
        e instanceof ApiError && e.code === "AUTHENTICATOR_NOT_ACTIVE" && !workspace
          ? "This passkey is not registered in the default workspace. If your account is in another workspace, enter your email address or workspace name below, then sign in again."
          : passkeyErrorMessage(e),
      );
      askWorkspace();
      setPending(false);
    }
  }

  async function signInWithPassword(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setPwPending(true);
    setFailure(null);
    try {
      await flow.passwordSignIn(email.trim(), password);
      await completeAppSession();
      window.location.assign(target);
    } catch (err) {
      if (err instanceof ApiError && err.code === "CLIENT_UNKNOWN") {
        if (await findWorkspaceFor(email.trim(), { email: email.trim(), password })) return;
        await forgetWorkspace();
        return;
      }
      setFailure(
        err instanceof ApiError && err.status === 401
          ? "That email and password did not match, or this account has no password yet. Use your passkey, or reset your access."
          : err instanceof ApiError && err.status === 429
            ? "Too many attempts. Wait a few minutes and try again."
            : "Sign-in could not be completed. Please try again.",
      );
      if (!(err instanceof ApiError && err.status === 429)) askWorkspace();
      setPwPending(false);
    }
  }

  return (
    <AuthFrame tab="login" style={themeVars(brand.accent_hex)}>
      <div className="space-y-2.5">
        <div>
          {safeLogo(brand.logo) ? (
            <img src={safeLogo(brand.logo) ?? ""} alt={workspace ?? "Company logo"} className="mb-3 max-h-14 max-w-48 object-contain" />
          ) : null}
          <h1 className="text-[1.6rem] font-extrabold leading-tight tracking-tight text-[#050b1f] sm:text-[1.85rem]">Welcome back!</h1>
          <p className="mt-1 text-sm text-ink-muted">{brand.welcome_text || "Sign in to your Zoiko iD account."}</p>
        </div>

        {workspace !== null || choosing ? <WorkspacePicker key={helpKey} current={workspace} startOpen={workspace === null || helpKey > 0} needHelp={helpKey > 0} /> : null}

        {reason === "workspace_found" && !failure ? (
          <Banner tone="info" title="We found your workspace">
            Enter your email address and password again to sign in.
          </Banner>
        ) : null}
        {reason === "expired" && !failure ? (
          <Banner tone="info" title="Your session ended">
            Sign in again to pick up where you left off.
          </Banner>
        ) : null}
        {failure ? (
          <Banner tone="danger" live="assertive" title="Couldn't sign you in">
            {failure}
          </Banner>
        ) : null}
        {!supported ? (
          <Banner tone="warn" title="This browser can't use passkeys">
            Use a current version of Chrome, Edge, Safari or Firefox, sign in with your organization, or use your email and password below.
          </Banner>
        ) : null}

        <form className="space-y-2" onSubmit={(e) => void signInWithPassword(e)} aria-label="Sign in with email and password">
          <div>
            <label htmlFor="signin-email" className="mb-0.5 block text-sm font-medium text-ink">
              Work Email address
            </label>
            <div className="relative">
              <Mail aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="signin-email"
                type="email"
                autoComplete="username"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className={`${FIELD} pe-3`}
              />
            </div>
          </div>
          <div>
            <label htmlFor="signin-password" className="mb-0.5 block text-sm font-medium text-ink">
              Password
            </label>
            <div className="relative">
              <Lock aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="signin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className={`${FIELD} pe-11`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide the password" : "Show the password"}
                className="absolute end-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-subtle outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                {showPassword ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
              </button>
            </div>
          </div>
          <div className="flex justify-end text-sm">
            <Link href="/recover" className="font-medium text-brand-700 hover:underline">
              Forgot password or passkey?
            </Link>
          </div>
          <button
            type="submit"
            disabled={pending || pwPending || !email.trim() || !password}
            className="h-10 w-full rounded-lg bg-gradient-to-r from-[#0b3f8f] to-[#1aa3d9] text-sm font-semibold text-white shadow-md outline-none transition-opacity hover:opacity-95 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pwPending ? "Signing in…" : "Log In"}
          </button>
        </form>

        <div className="flex items-center gap-3 text-xs text-ink-subtle">
          <span className="h-px flex-1 bg-border" />
          or sign in another way
          <span className="h-px flex-1 bg-border" />
        </div>

        <div className="space-y-1.5">
          <button type="button" disabled={!supported || pwPending || pending} onClick={() => void signInWithPasskey()} className={ROW}>
            <Fingerprint aria-hidden className="size-5 text-brand-700" />
            <span className="flex-1">{pending ? "Waiting for your passkey…" : "Sign in with a passkey"}</span>
            <ChevronRight aria-hidden className="size-4 text-ink-subtle" />
          </button>
          {google ? (
            <a href={`/auth/federation/${encodeURIComponent(google.id)}?returnTo=${encodeURIComponent(target)}`} className={ROW}>
              <GoogleMark />
              <span className="flex-1">Continue with Google</span>
              <ChevronRight aria-hidden className="size-4 text-ink-subtle" />
            </a>
          ) : (
            <button type="button" onClick={() => setNote("google")} className={ROW}>
              <GoogleMark />
              <span className="flex-1">Continue with Google</span>
              <ChevronRight aria-hidden className="size-4 text-ink-subtle" />
            </button>
          )}
          {company.map((c) => (
            <a key={c.id} href={`/auth/federation/${encodeURIComponent(c.id)}?returnTo=${encodeURIComponent(target)}`} className={ROW}>
              <Building2 aria-hidden className="size-5 text-ink-muted" />
              <span className="flex-1">Continue with {c.label.replace(/^(sign[ -]?in|log ?in)( with| to)?[ ]+/i, "")}</span>
              <ChevronRight aria-hidden className="size-4 text-ink-subtle" />
            </a>
          ))}
          {company.length === 0 ? (
            <button type="button" onClick={() => (workspace === null ? setChoosing(true) : setNote("sso"))} className={ROW}>
              <Building2 aria-hidden className="size-5 text-ink-muted" />
              <span className="flex-1">Continue with Company SSO</span>
              <ChevronRight aria-hidden className="size-4 text-ink-subtle" />
            </button>
          ) : null}
          {note === "google" ? (
            <p role="status" className="text-xs text-ink-muted">
              Google sign-in is not set up for {workspace ?? "this workspace"} yet. An administrator adds it under Integrations; until then use your passkey or your email and password.
            </p>
          ) : null}
          {note === "sso" && company.length === 0 ? (
            <p role="status" className="text-xs text-ink-muted">
              Single sign-on is not set up for {workspace ?? "this workspace"} yet. An administrator adds it under Integrations; until then use your passkey or your email and password.
            </p>
          ) : null}
        </div>

        <p className="text-center text-sm text-ink-muted">
          New to Zoiko iD?{" "}
          <Link href="/sign-up" className="font-semibold text-brand-700 hover:underline">
            Register
          </Link>
        </p>
      </div>
    </AuthFrame>
  );
}
