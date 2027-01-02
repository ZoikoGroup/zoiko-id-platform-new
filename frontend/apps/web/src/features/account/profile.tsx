"use client";

import type { PasswordStatus } from "@zoiko/api-client";
import { Banner, Button, Card, CopyId, EmptyState, KeyValues, LoadingRows, PageHeader, StatusBadge, TextField } from "@zoiko/ui";
import { ChevronRight, Eye, EyeOff, KeyRound, Mail, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";

import { AccountHighlights } from "@/features/account/overview";
import { standing, useTenant } from "@/features/onboarding/shared";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { useRuntime } from "@/lib/runtime";

const PASSWORD_KEY = ["me", "password"];
const MIN = 8;
const MAX = 128;
const EMAIL_RE = /^[^@\s<>,;:"\\]{1,64}@[^@\s<>,;:"\\]+\.[A-Za-z]{2,}$/;

/** What a new password must be, in words; null when it is fine. The server checks the same rules again. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN) return `Use at least ${MIN} characters. A few random words is a good way to get there.`;
  if (password.length > MAX) return `Use at most ${MAX} characters.`;
  if (confirm !== password) return "The two passwords are not the same.";
  return null;
}

const LINKS: { href: string; label: string; hint: string }[] = [
  { href: "/account/passkeys", label: "Passkeys", hint: "The devices and keys you sign in with" },
  { href: "/account/sessions", label: "Sessions", hint: "Where you are signed in right now" },
  { href: "/account/connected-apps", label: "Connected apps", hint: "Apps you let use your Zoiko iD, and what they can see" },
  { href: "/account/recovery", label: "Recovery codes", hint: "A way back in if you lose every passkey" },
  { href: "/account/limits", label: "Limits & permissions", hint: "What you may do, and up to how much" },
];

function Section({ children }: { children: ReactNode }) {
  return <div className="space-y-4">{children}</div>;
}

/** Add an address, then confirm it from the link we send there. Only a confirmed address can be used to sign in. */
function EmailStep({ status }: { status: PasswordStatus }) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const valid = EMAIL_RE.test(email.trim());
  // The sign-in email is the person's security email: the platform's one verified address, changed only by opening the link it sends.
  const send = useCellMutation((api, address: string) => api.contacts.setMine(address), {
    invalidate: [PASSWORD_KEY],
    success: "Check your inbox: we sent a confirmation link",
    onSuccess: (r) => {
      setSentTo(r.address);
      setEmail("");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) send.mutate(email.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Add an email address">
      {sentTo ? (
        <Banner tone="info" title={`We sent a link to ${sentTo}`}>
          Open it while you are signed in to confirm the address. It works once and expires. Enter an address below to send a new one.
        </Banner>
      ) : null}
      <TextField
        label={status.email_verified ? "Use a different email address" : "Email address"}
        type="email"
        autoComplete="email"
        value={email}
        onChange={setEmail}
        errorMessage={email && !valid ? "Enter a plain email address, such as name@company.com." : undefined}
        description="This becomes your security email too. We send one link to confirm this inbox is yours; nothing changes until you open it."
      />
      <Button type="submit" size="sm" icon={<Mail aria-hidden className="size-4" />} isDisabled={!valid} pending={send.isPending}>
        Send confirmation link
      </Button>
      {send.isError ? <ApiErrorView error={send.error} title="The link was not sent" onRetry={() => send.reset()} /> : null}
    </form>
  );
}

function PasswordForm({ changing, onDone }: { changing: boolean; onDone?: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // the eye shows or hides what is being typed in both fields, so a long password can be checked before it is saved
  const [visible, setVisible] = useState(false);
  const problem = password || confirm ? passwordProblem(password, confirm) : null;
  const save = useCellMutation((api, value: string) => api.me.setPassword(value), {
    invalidate: [PASSWORD_KEY],
    success: changing ? "Password changed" : "Password set: you can now sign in with your email and password",
    onSuccess: () => {
      setPassword("");
      setConfirm("");
      onDone?.();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!passwordProblem(password, confirm)) save.mutate(password);
  };
  return (
    <form onSubmit={submit} className="space-y-3" aria-label={changing ? "Change password" : "Set a password"}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label={changing ? "New password" : "Password"} type={visible ? "text" : "password"} autoComplete="new-password" value={password} onChange={setPassword} />
        <TextField label="Type it again" type={visible ? "text" : "password"} autoComplete="new-password" value={confirm} onChange={setConfirm} errorMessage={problem && confirm ? problem : undefined} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-subtle">At least {MIN} characters. We never show or email a password, and we cannot read it.</p>
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-ink-muted outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-500/40"
        >
          {visible ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
          {visible ? "Hide password" : "Show password"}
        </button>
      </div>
      <Button type="submit" size="sm" icon={<KeyRound aria-hidden className="size-4" />} isDisabled={Boolean(passwordProblem(password, confirm))} pending={save.isPending}>
        {changing ? "Change password" : "Set password"}
      </Button>
      {save.isError ? <ApiErrorView error={save.error} title="The password was not saved" onRetry={() => save.reset()} /> : null}
    </form>
  );
}

function EmailAndPassword() {
  const status = useCellQuery(PASSWORD_KEY, (api) => api.me.passwordStatus());
  const remove = useCellMutation((api) => api.me.removePassword(), { invalidate: [PASSWORD_KEY], success: "Password removed" });
  const [changingEmail, setChangingEmail] = useState(false);
  // With a password already set, the two new-password fields stay closed until the person asks to change it; with none set they are the form to set one.
  const [changingPassword, setChangingPassword] = useState(false);
  return (
    <Card
      icon={Mail}
      title="Email and password"
      description="A backup way to sign in, for example if you lose your passkey. Your sign-in email is your confirmed security email. Your passkey stays the strongest way in."
    >
      <QueryView query={status}>
        {(s) => (
          <Section>
            <Banner tone="info" title="A password is a lighter sign-in">
              Signing in with a password works for everyday use. Sensitive actions, such as changing security settings or approving something, may ask for your passkey, depending on how your platform is set up.
            </Banner>
            <KeyValues
              columns={2}
              items={[
                ["Sign-in email", s.email_verified && s.email_masked ? <span key="e" className="break-all">{s.email ?? s.email_masked}</span> : <span key="e" className="text-ink-muted">Not set</span>],
                [
                  "Email status",
                  <StatusBadge key="v" state={s.email_verified ? "VERIFIED" : s.pending_email_masked ? "PENDING" : "NONE"} kind="Email" size="xs" />,
                ],
                [
                  "Password",
                  s.has_password ? (
                    <span key="p" className="inline-flex items-center gap-2">
                      <span aria-hidden className="tracking-widest">••••••••••••</span>
                      <span>Set</span>
                    </span>
                  ) : (
                    "Not set"
                  ),
                ],
              ]}
            />

            {!s.email_verified || changingEmail ? <EmailStep status={s} /> : null}

            {s.email_verified && !changingEmail ? (
              <>
                {s.has_password && !changingPassword ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-sm text-ink-muted">Want to change your password?</p>
                    <Button size="sm" icon={<KeyRound aria-hidden className="size-4" />} onPress={() => setChangingPassword(true)}>
                      Change password
                    </Button>
                  </div>
                ) : (
                  <>
                    <PasswordForm changing={s.has_password} onDone={() => setChangingPassword(false)} />
                    {s.has_password ? (
                      <Button size="sm" variant="ghost" onPress={() => setChangingPassword(false)}>
                        Cancel
                      </Button>
                    ) : null}
                  </>
                )}
                <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                  <Button size="sm" variant="secondary" onPress={() => setChangingEmail(true)}>
                    Use a different email
                  </Button>
                  {s.has_password ? (
                    <Button size="sm" variant="danger-outline" pending={remove.isPending} onPress={() => remove.mutate(undefined)}>
                      Remove password sign-in
                    </Button>
                  ) : null}
                </div>
                {remove.isError ? <ApiErrorView error={remove.error} title="The password was not removed" onRetry={() => remove.reset()} /> : null}
              </>
            ) : null}
            {changingEmail ? (
              <Button size="sm" variant="ghost" onPress={() => setChangingEmail(false)}>
                Cancel
              </Button>
            ) : null}
          </Section>
        )}
      </QueryView>
    </Card>
  );
}

/** The person's own page, and the one place for it: "Profile" in the menu and "My account" in the sidebar both open this. Who they are on this platform, the
 * account at a glance, the backup email and password, and the settings that belong to them. */
export function ProfilePage({ welcome = false }: { welcome?: boolean }) {
  const { session } = useRuntime();
  const tenant = useTenant();
  const authenticators = useCellQuery(["me", "authenticators", "profile"], (api) => api.me.authenticators());
  const userinfo = useCellQuery(["me", "userinfo"], (api) => api.me.userinfo());
  const me = standing(tenant.data);
  if (!session?.authenticated) return <EmptyState icon={UserRound} title="Sign in to see your profile" />;
  const passkeys = (authenticators.data?.items ?? []).filter((a) => a.status === "ACTIVE").length;
  return (
    <div className="space-y-4">
      <PageHeader icon={UserRound} title="Profile" description="Who you are on Zoiko iD, how you sign in, the apps you have connected and the settings that belong to you." />
      <AccountHighlights welcome={welcome} />
      <Card icon={ShieldCheck} title="Your account">
        {tenant.isPending && tenant.fetchStatus !== "idle" ? (
          <LoadingRows rows={2} />
        ) : (
          <KeyValues
            columns={3}
            items={[
              ["Principal ID", <CopyId key="p" value={session.subject.sub} short={false} label="principal" />],
              ["Role", me.roleLabel ?? "No role"],
              ["Sign-in strength", session.subject.acr ?? "—"],
              ["Workspace", tenant.data?.display_name ?? "—"],
              ["Tenant ID", userinfo.data ? <CopyId key="t" value={userinfo.data.tenant_id} short={false} label="tenant" /> : "—"],
              ["Passkeys", authenticators.isSuccess ? `${passkeys} active` : "—"],
            ]}
          />
        )}
      </Card>

      <EmailAndPassword />

      <Card icon={UserRound} title="Settings" padded={false}>
        <ul className="divide-y divide-border">
          {LINKS.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="flex items-center justify-between gap-3 px-5 py-3 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500">
                <span>
                  <span className="block text-sm font-medium text-ink">{l.label}</span>
                  <span className="block text-xs text-ink-muted">{l.hint}</span>
                </span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-subtle rtl:rotate-180" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
