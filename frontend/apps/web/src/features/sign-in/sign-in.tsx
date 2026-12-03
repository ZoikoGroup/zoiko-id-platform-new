"use client";

import { ApiError } from "@zoiko/api-client";
import { Banner, Button } from "@zoiko/ui";
import { ArrowRight, Building2, Eye, EyeOff, Fingerprint, Lock, Mail } from "lucide-react";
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
  workspace_unknown: "This browser remembered a workspace this server does not have. Choose your workspace again.",
};

const noSubscribe = () => () => {};

function safePath(v: string | undefined) {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") ? v : "/account";
}

const FIELD =
  "h-10 w-full rounded-control border border-border-strong bg-surface ps-10 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500/40";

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
  // The workspace form opens only when asked for (the Company SSO button, or a passkey this workspace does not know), so the page stays one screen.
  const [choosing, setChoosing] = useState(false);
  const [ssoNote, setSsoNote] = useState(false);
  const [failure, setFailure] = useState<string | null>(error ? (ERRORS[error] ?? "Sign-in failed. Please try again.") : null);
  // Assume support on the server so hydration matches; the client snapshot is the real check.
  const supported = useSyncExternalStore(noSubscribe, browserSupportsWebAuthn, () => true);
  const target = safePath(returnTo);

  /** The saved workspace (zid_workspace cookie) names a client this cell does not know, e.g. after switching to another local database:
   * forget it, so the next attempt is not stuck on the same unknown client, and ask for the workspace again. */
  async function forgetWorkspace(): Promise<boolean> {
    await fetch("/api/workspace", { method: "DELETE", credentials: "same-origin" }).catch(() => null);
    window.location.assign(`/sign-in?error=workspace_unknown&returnTo=${encodeURIComponent(target)}`);
    return true;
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
          ? "This passkey is not registered in the default workspace. If your account is in another workspace, choose it below with Company SSO, then sign in again."
          : passkeyErrorMessage(e),
      );
      if (e instanceof ApiError && e.code === "AUTHENTICATOR_NOT_ACTIVE" && !workspace) setChoosing(true);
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
      setPwPending(false);
    }
  }

  return (
    <AuthFrame tab="login" style={themeVars(brand.accent_hex)}>
      <div className="space-y-4">
        <div className="text-center">
          {safeLogo(brand.logo) ? (
            <img src={safeLogo(brand.logo) ?? ""} alt={workspace ?? "Company logo"} className="mx-auto mb-3 max-h-14 max-w-48 object-contain" />
          ) : null}
          <h1 className="font-display text-[1.4rem] font-bold tracking-tight text-ink sm:text-[1.6rem]">Welcome back!</h1>
          <p className="mt-1 text-sm text-ink-muted">{brand.welcome_text || "Sign in to your Zoiko iD account."}</p>
        </div>

        {workspace !== null || choosing ? <WorkspacePicker current={workspace} startOpen={workspace === null} /> : null}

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

        <div className="space-y-2">
          <Button
            size="lg"
            className="w-full"
            pending={pending}
            isDisabled={!supported || pwPending}
            icon={<Fingerprint aria-hidden className="size-5" />}
            onPress={() => void signInWithPasskey()}
          >
            Sign in with a passkey
          </Button>
          {connections.map((c) => (
            <a
              key={c.id}
              href={`/auth/federation/${encodeURIComponent(c.id)}?returnTo=${encodeURIComponent(target)}`}
              className="flex h-10 w-full items-center gap-3 rounded-control border border-border-strong bg-surface px-3 text-sm font-medium text-ink shadow-sm hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <Building2 aria-hidden className="size-5 text-ink-muted" />
              <span className="flex-1">Continue with {c.label.replace(/^(sign[ -]?in|log ?in)( with| to)?\s+/i, "")}</span>
              <ArrowRight aria-hidden className="size-4 text-ink-subtle" />
            </a>
          ))}
          {connections.length === 0 ? (
            <button
              type="button"
              onClick={() => (workspace === null ? setChoosing(true) : setSsoNote(true))}
              className="flex h-10 w-full items-center gap-3 rounded-control border border-border-strong bg-surface px-3 text-start text-sm font-medium text-ink shadow-sm hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <Building2 aria-hidden className="size-5 text-ink-muted" />
              <span className="flex-1">Continue with Company SSO</span>
              <ArrowRight aria-hidden className="size-4 text-ink-subtle" />
            </button>
          ) : null}
          {ssoNote && connections.length === 0 ? (
            <p role="status" className="text-xs text-ink-muted">
              Single sign-on is not set up for {workspace ?? "this workspace"} yet. An administrator adds it under Integrations; until then use your passkey or your email and password.
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-3 text-xs text-ink-subtle">
          <span className="h-px flex-1 bg-border" />
          or sign in with email
          <span className="h-px flex-1 bg-border" />
        </div>

        <form className="space-y-3" onSubmit={(e) => void signInWithPassword(e)} aria-label="Sign in with email and password">
          <div>
            <label htmlFor="signin-email" className="mb-1 block text-sm font-medium text-ink">
              Work email address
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
            <label htmlFor="signin-password" className="mb-1 block text-sm font-medium text-ink">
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
          <Button type="submit" size="lg" variant="primary" className="w-full min-h-10" pending={pwPending} isDisabled={pending || !email.trim() || !password} icon={<ArrowRight aria-hidden className="size-5" />}>
            Log in
          </Button>
        </form>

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
