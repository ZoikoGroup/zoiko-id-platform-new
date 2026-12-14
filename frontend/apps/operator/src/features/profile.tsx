"use client";

import type { OperatorProfile } from "@zoiko/api-client";
import { Banner, Button, Card, CopyId, KeyValues, PageHeader, StatusBadge, TextField } from "@zoiko/ui";
import { Clock, KeyRound, Mail, ShieldCheck, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/op";

export const PROFILE_KEY = ["operator", "profile"];
const MIN = 12;
const MAX = 128;
const EMAIL_RE = /^[^@\s<>,;:"\\]{1,64}@[^@\s<>,;:"\\]+\.[A-Za-z]{2,}$/;

/** What a new password must be, in words; null when it is fine. The server checks the same rules again. */
export function passwordProblem(current: string, password: string, confirm: string): string | null {
  if (password.length < MIN) return `Use at least ${MIN} characters. A few random words is a good way to get there.`;
  if (password.length > MAX) return `Use at most ${MAX} characters.`;
  if (password === current) return "The new password must be different from the current one.";
  if (confirm !== password) return "The two passwords are not the same.";
  return null;
}

export function emailProblem(current: string, next: string): string | null {
  const value = next.trim();
  if (!EMAIL_RE.test(value)) return "Enter a plain email address, such as name@company.com.";
  if (value.toLowerCase() === current.toLowerCase()) return "That is already your sign-in email.";
  return null;
}

function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

const ASSURANCE: Record<number, string> = { 1: "Basic (password)", 2: "Password sign-in (AAL-Z2)", 3: "Passkey (AAL-Z3)" };

function AccountCard({ p }: { p: OperatorProfile }) {
  const direct = p.mode === "direct";
  return (
    <Card icon={ShieldCheck} title="Your account" description="Who you are on the Operator Console. These details come from your operator record and cannot be edited here.">
      <KeyValues
        columns={3}
        items={[
          ["Sign-in email", <span key="e" className="break-all">{p.email}</span>],
          ["Principal ID", <CopyId key="p" value={p.principal_id} short={false} label="principal" />],
          ["Operator tenant", <CopyId key="t" value={p.tenant_id} short={false} label="tenant" />],
          ["Status", <StatusBadge key="s" state={p.status ?? "UNKNOWN"} kind="Operator" size="xs" />],
          ["Role", direct ? "Single operator" : p.roles.length ? p.roles.map((r) => r.charAt(0) + r.slice(1).toLowerCase()).join(", ") : "No operator role"],
          ["Jurisdiction", p.jurisdiction ?? "—"],
          ["Mode", direct ? "Single operator (no second approver)" : "Governed (access requests and approvals)"],
          ["Environment", p.environment],
          ["Cell", <span key="c" className="font-mono">{p.cell_id}</span>],
        ]}
      />
    </Card>
  );
}

function SessionCard({ p }: { p: OperatorProfile }) {
  const s = p.session;
  return (
    <Card icon={Clock} title="This session" description="The sign-in you are using right now.">
      <KeyValues
        columns={3}
        items={[
          ["Signed in", when(s.signed_in_at)],
          ["Session ends", when(s.expires_at)],
          ["Last activity", when(s.last_seen_at)],
          ["Signed in with", s.method],
          ["Assurance", ASSURANCE[s.assurance_level] ?? `Level ${s.assurance_level}`],
        ]}
      />
    </Card>
  );
}

function EmailForm({ p }: { p: OperatorProfile }) {
  const [email, setEmail] = useState("");
  const [current, setCurrent] = useState("");
  const problem = email ? emailProblem(p.email, email) : null;
  const save = useCellMutation((api, v: { current: string; email: string }) => api.profile.changeEmail(v.current, v.email.trim()), {
    invalidate: [PROFILE_KEY],
    success: (r) => `Sign-in email changed to ${r.email}`,
    onSuccess: () => {
      setEmail("");
      setCurrent("");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!emailProblem(p.email, email) && current) save.mutate({ current, email });
  };
  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Change sign-in email">
      <h3 className="text-sm font-semibold text-ink">Change sign-in email</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="New email address" type="email" autoComplete="email" value={email} onChange={setEmail} errorMessage={problem ?? undefined} />
        <TextField label="Current password" type="password" autoComplete="current-password" value={current} onChange={setCurrent} />
      </div>
      <p className="text-xs text-ink-subtle">The new address replaces the old one straight away: the old address will no longer sign in. We ask for your current password to be sure it is you.</p>
      <Button type="submit" size="sm" icon={<Mail aria-hidden className="size-4" />} isDisabled={!email || Boolean(emailProblem(p.email, email)) || !current} pending={save.isPending}>
        Change email
      </Button>
      {save.isError ? <ApiErrorView error={save.error} title="The email was not changed" onRetry={() => save.reset()} /> : null}
    </form>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const problem = password || confirm ? passwordProblem(current, password, confirm) : null;
  const save = useCellMutation((api, v: { current: string; next: string }) => api.profile.changePassword(v.current, v.next), {
    invalidate: [PROFILE_KEY],
    success: "Password changed",
    onSuccess: () => {
      setCurrent("");
      setPassword("");
      setConfirm("");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (current && !passwordProblem(current, password, confirm)) save.mutate({ current, next: password });
  };
  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Change password">
      <h3 className="text-sm font-semibold text-ink">Change password</h3>
      <TextField label="Current password" type="password" autoComplete="current-password" value={current} onChange={setCurrent} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="New password" type="password" autoComplete="new-password" value={password} onChange={setPassword} />
        <TextField label="Type it again" type="password" autoComplete="new-password" value={confirm} onChange={setConfirm} errorMessage={problem && confirm ? problem : undefined} />
      </div>
      <p className="text-xs text-ink-subtle">At least {MIN} characters. We never show or email a password, and we cannot read it. Five wrong current passwords in a row lock sign-in for fifteen minutes.</p>
      <Button
        type="submit"
        size="sm"
        icon={<KeyRound aria-hidden className="size-4" />}
        isDisabled={!current || Boolean(passwordProblem(current, password, confirm))}
        pending={save.isPending}
      >
        Change password
      </Button>
      {save.isError ? <ApiErrorView error={save.error} title="The password was not changed" onRetry={() => save.reset()} /> : null}
    </form>
  );
}

function SignInCard({ p }: { p: OperatorProfile }) {
  return (
    <Card icon={Mail} title="Email and password" description="How you sign in to the Operator Console. Changing either one takes effect immediately and stays after a restart.">
      <div className="space-y-5">
        {p.credential_source === "deployment" ? (
          <Banner tone="info" title="You are still using the sign-in your deployment was set up with">
            Set your own password below so the configured one stops working.
          </Banner>
        ) : null}
        <KeyValues
          columns={2}
          items={[
            ["Sign-in email", <span key="e" className="break-all">{p.email}</span>],
            ["Password", p.password_changed_at ? `Changed ${when(p.password_changed_at)}` : "Set by your deployment, not changed yet"],
            ["Continue with Google", p.google_sign_in ? "On: use the Google account with this sign-in email" : "Not set up in this deployment"],
          ]}
        />
        <EmailForm p={p} />
        <div className="border-t border-border pt-5">
          <PasswordForm />
        </div>
      </div>
    </Card>
  );
}

/** The operator's own page: who they are, the session in use, and the sign-in email and password they can change. Everything shown comes from the cell. */
export function ProfilePage() {
  const profile = useCellQuery(PROFILE_KEY, (api) => api.profile.get());
  return (
    <div className="space-y-4">
      <PageHeader icon={UserRound} title="Profile" description="Who you are on the Operator Console, the session you are using, and the email and password you sign in with." />
      <QueryView query={profile}>
        {(p) => (
          <>
            <AccountCard p={p} />
            <SessionCard p={p} />
            <SignInCard p={p} />
          </>
        )}
      </QueryView>
    </div>
  );
}
