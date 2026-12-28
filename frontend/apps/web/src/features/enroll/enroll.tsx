"use client";

import { ApiError } from "@zoiko/api-client";
import { Banner, Button, ButtonLink, Card, TextField } from "@zoiko/ui";
import { Fingerprint } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";

import { useRuntime } from "@/lib/runtime";
import {
  browserSupportsWebAuthn,
  completeAppSession,
  createPasskey,
  getPasskey,
  passkeyErrorMessage,
} from "@/lib/webauthn";

const noSubscribe = () => () => {};

/** Where to land after the first sign-in: a same-site path only (never `//host` or a URL); the
 * company details from registration (`carry`, already validated) ride along. */
function landing(next: string | undefined): string {
  return next && /^\/[A-Za-z0-9/_-]*$/.test(next) && !next.startsWith("//") ? next : "/account";
}

/** First passkey for an account, from a one-time enrollment ticket; then signs straight in. */
export function Enroll({
  ticket,
  workspace,
  selected,
  label,
  company,
  next,
  carry,
}: {
  ticket?: string;
  workspace?: string;
  selected?: boolean;
  label?: string;
  company?: string;
  next?: string;
  carry?: string;
}) {
  const { flow } = useRuntime();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [registered, setRegistered] = useState(false);
  const supported = useSyncExternalStore(noSubscribe, browserSupportsWebAuthn, () => true);

  // An invitee's browser has no company selected yet, and the page learns its company when the server renders it.
  // So choose the company the link names, then load the page again once (`selected`) so every request below
  // carries the right one. A company that cannot be found stops here with a clear message.
  const [selectFailed, setSelectFailed] = useState(false);

  // A link that was emailed to the person lets them create a password instead of a passkey. The cell says which kind this is:
  // undefined while asking, null for a passkey link, otherwise the address it was emailed to.
  const ready = Boolean(ticket) && (!workspace || Boolean(selected));
  const [invited, setInvited] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!ready || !ticket) return;
    let live = true;
    void flow.invitationLookup(ticket).then(
      (r) => live && setInvited(r?.email ?? null),
      () => live && setInvited(null),
    );
    return () => {
      live = false;
    };
  }, [flow, ready, ticket]);
  useEffect(() => {
    if (!workspace || selected) return;
    void (async () => {
      try {
        const res = await fetch("/api/workspace", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ workspace }),
        });
        if (!res.ok) throw new Error("not found");
        const url = new URL(window.location.href);
        url.searchParams.set("selected", "1");
        window.location.replace(url.toString());
      } catch {
        setSelectFailed(true);
      }
    })();
  }, [workspace, selected]);

  async function signIn() {
    const options = await flow.passkeyOptions();
    await flow.passkeyVerify(await getPasskey(options));
    await completeAppSession();
    window.location.assign(`${landing(next)}?welcome=1${carry ? `&${carry}` : ""}`);
  }

  async function enroll() {
    setPending(true);
    setFailure(null);
    try {
      if (!registered) {
        const options = await flow.registrationOptions({ enrollment_ticket: ticket ?? null });
        await flow.registrationVerify(await createPasskey(options), label ? `${label.slice(0, 50)}'s passkey` : undefined);
        setRegistered(true);
      }
      await signIn();
    } catch (e) {
      setFailure(passkeyErrorMessage(e));
      setPending(false);
    }
  }

  if (workspace && !selected) {
    return (
      <div className="space-y-3 text-center" role="status">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{selectFailed ? "Company not found" : "Preparing your invitation…"}</h1>
        <p className="text-sm text-ink-muted">
          {selectFailed ? "The company named in this link could not be found. Ask the person who invited you for a new link." : "Selecting your company."}
        </p>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="space-y-4 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Enrollment link needed</h1>
        <p className="text-sm text-ink-muted">Open the passkey setup link you were sent. Links work once and expire.</p>
        <ButtonLink href="/sign-in" variant="ghost" size="sm">
          Already have a passkey? Sign in
        </ButtonLink>
      </div>
    );
  }

  if (invited === undefined) {
    return (
      <p className="text-center text-sm text-ink-muted" role="status">
        Opening your link…
      </p>
    );
  }

  if (invited) {
    return <CreatePassword ticket={ticket} email={invited} company={company} next={next} />;
  }

  return (
    <div className="space-y-5">
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Set up your passkey</h1>
        {company ? <p className="mt-1 text-sm font-medium text-ink">{company}</p> : null}
        <p className="mt-1 text-sm text-ink-muted">Create a passkey on this device or a security key. You&apos;ll use it to sign in.</p>
      </div>

      {registered && !failure ? (
        <Banner tone="info" title="Passkey created">
          Confirm it once more to sign in.
        </Banner>
      ) : null}
      {failure ? (
        <Banner tone="danger" live="assertive" title={registered ? "Couldn't sign you in" : "Couldn't create your passkey"}>
          {failure}
        </Banner>
      ) : null}
      {!supported ? (
        <Banner tone="warn" title="This browser can't use passkeys">
          Use a current version of Chrome, Edge, Safari or Firefox.
        </Banner>
      ) : null}

      <Card>
        <Button
          size="lg"
          className="w-full"
          pending={pending}
          isDisabled={!supported}
          icon={<Fingerprint aria-hidden className="size-5" />}
          onPress={() => void enroll()}
        >
          {registered ? "Sign in with your new passkey" : "Create passkey"}
        </Button>
      </Card>
    </div>
  );
}

/** The invitee's first password, for the address the invitation was emailed to; then straight in to their profile. */
function CreatePassword({ ticket, email, company, next }: { ticket: string; email: string; company?: string; next?: string }) {
  const { flow } = useRuntime();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const short = password.length > 0 && password.length < 12;
  const differs = again.length > 0 && again !== password;
  const usable = password.length >= 12 && password.length <= 128 && again === password;

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!usable) return;
    setPending(true);
    setFailure(null);
    try {
      await flow.invitationPassword(ticket, password);
      await completeAppSession();
      window.location.assign(`${landing(next)}?welcome=1`);
    } catch (e) {
      setFailure(
        e instanceof ApiError && e.code === "EMAIL_IN_USE"
          ? "This email address already has a password. Sign in with it instead."
          : "Your password could not be created. The link may have been used or expired: ask the person who invited you to send it again.",
      );
      setPending(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={(e) => void create(e)}>
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Create your password</h1>
        {company ? <p className="mt-1 text-sm font-medium text-ink">{company}</p> : null}
        <p className="mt-1 text-sm text-ink-muted">
          You&apos;ll sign in with <span className="font-medium text-ink">{email}</span> and this password.
        </p>
      </div>
      {failure ? (
        <Banner tone="danger" live="assertive" title="Couldn't finish">
          {failure}
        </Banner>
      ) : null}
      <Card>
        <div className="space-y-4">
          <input type="email" name="username" value={email} readOnly autoComplete="username" className="sr-only" tabIndex={-1} aria-hidden />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            description="At least 12 characters."
            errorMessage={short ? "Use at least 12 characters." : undefined}
          />
          <TextField
            label="Repeat password"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={setAgain}
            errorMessage={differs ? "The two passwords are not the same." : undefined}
          />
          <Button type="submit" size="lg" className="w-full" pending={pending} isDisabled={!usable}>
            Create password
          </Button>
        </div>
      </Card>
    </form>
  );
}
