"use client";

import { ApiError, type ConsentRequest } from "@zoiko/api-client";
import { useQuery } from "@tanstack/react-query";
import { Banner, Button, ButtonLink, Card, Checkbox, Dialog, LoadingRows, RelativeTime } from "@zoiko/ui";
import { CheckCircle2, Info } from "lucide-react";
import { useState } from "react";

import { useRuntime } from "@/lib/runtime";

import { claimLabel, claimsToSend, otherScopes } from "./logic";
import { scopeDescription } from "./scopes";

type Loaded = { ok: true; request: ConsentRequest } | { ok: false; error: unknown };

/** Why a consent request can't be shown. The cell answers 404 for unknown, expired, used, or
 * another session's requests alike, so the copy stays generic. */
function loadFailure(e: unknown): { title: string; body: string } {
  if (e instanceof ApiError && (e.code === "login_required" || e.status === 401)) {
    return { title: "Your sign-in ended", body: "Go back to the app and start again. You'll be asked to sign in." };
  }
  if (e instanceof ApiError && e.code === "access_denied") {
    return {
      title: "This request belongs to another sign-in",
      body: "Finish it in the browser where you started, or go back to the app and start again.",
    };
  }
  if (e instanceof ApiError && e.status === 404) {
    return {
      title: "This request has expired",
      body: "Permission requests are valid for 10 minutes and can be answered once. Go back to the app and start again.",
    };
  }
  return { title: "Couldn't load this request", body: e instanceof Error ? e.message : "Please go back to the app and try again." };
}

/** Third-party OAuth consent. The cell redirects here with `?consent_request=<ref>`; the decision is
 * made by the same cell session that started the authorization and returns the client redirect. */
export function Consent({ consentRef }: { consentRef?: string }) {
  const { flow } = useRuntime();
  // Errors are returned as data so the app-wide "sign in again" redirect never fires here:
  // signing in again would start a different session, which can't answer this request.
  const query = useQuery({
    queryKey: ["consent-request", consentRef],
    queryFn: async (): Promise<Loaded> => {
      try {
        return { ok: true, request: await flow.consentRequest(consentRef!) };
      } catch (error) {
        return { ok: false, error };
      }
    },
    enabled: Boolean(consentRef),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const [deciding, setDeciding] = useState<null | "approve" | "deny">(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [declined, setDeclined] = useState<string[]>([]);
  const [helpOpen, setHelpOpen] = useState(false);

  async function decide(decision: "approve" | "deny") {
    if (!consentRef) return;
    setDeciding(decision);
    setFailure(null);
    try {
      const claims = query.data?.ok ? (query.data.request.claims ?? []) : [];
      const { redirect_to } = await flow.decideConsent(
        consentRef,
        decision,
        decision === "approve" && claims.length ? claimsToSend(claims, declined) : undefined,
      );
      window.location.assign(redirect_to);
    } catch (e) {
      setFailure(e instanceof ApiError && e.status === 404 ? loadFailure(e).body : e instanceof Error ? e.message : "Please try again.");
      setDeciding(null);
    }
  }

  if (!consentRef) {
    return (
      <div className="space-y-4 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Nothing to approve</h1>
        <p className="text-sm text-ink-muted">This page opens when an app asks to use your Zoiko iD. Go back to the app and try again.</p>
        <ButtonLink href="/account" variant="ghost" size="sm">
          Go to my account
        </ButtonLink>
      </div>
    );
  }

  if (query.isPending) return <LoadingRows rows={4} label="Loading request" />;

  const data = query.data;
  if (!data || !data.ok) {
    const f = loadFailure(data?.error ?? query.error);
    return (
      <div className="space-y-4">
        <Banner tone="warn" live="polite" title={f.title}>
          {f.body}
        </Banner>
      </div>
    );
  }

  const { request } = data;
  const busy = deciding !== null;
  const claims = request.claims ?? [];
  const appName = request.app_name ?? request.client_id;
  const initial = (appName.trim()[0] ?? "A").toUpperCase();

  return (
    <div className="space-y-5">
      <div className="text-center">
        <span
          aria-hidden="true"
          className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-brand-50 text-xl font-bold text-brand-700 ring-1 ring-inset ring-brand-200"
        >
          {initial}
        </span>
        <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink">{appName} wants to know who you are</h1>
        {request.publisher ? <p className="mt-1 text-sm text-ink-muted">Published by {request.publisher}</p> : null}
      </div>

      {failure ? (
        <Banner tone="danger" live="assertive" title="Couldn't record your answer">
          {failure}
        </Banner>
      ) : null}

      <Card title="Information it asks for">
        <ul className="space-y-2.5" aria-label="Requested permissions">
          {otherScopes(request.scopes, claims).map((s) => (
            <li key={s} className="flex items-start gap-2.5 rounded-lg border border-border bg-sunken/40 p-3 text-sm">
              <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-600" />
              <span className="min-w-0 flex-1 text-ink">{scopeDescription(s)}</span>
              <span className="shrink-0 rounded-full bg-neutral-bg px-2 py-0.5 text-[11px] font-semibold text-neutral-fg">
                Required
              </span>
            </li>
          ))}
        </ul>
        {claims.length ? (
          <ul className="mt-3 space-y-2.5" aria-label="Requested information">
            {claims.map((c) => (
              <li key={c.name} className="rounded-lg border border-border bg-surface p-3">
                <div className="flex items-start justify-between gap-2">
                  <Checkbox
                    isSelected={c.required || !declined.includes(c.name)}
                    isDisabled={c.required || busy}
                    onChange={(on) => setDeclined(on ? declined.filter((x) => x !== c.name) : [...declined, c.name])}
                    description={c.purpose ? c.purpose : undefined}
                  >
                    {claimLabel(c.name)}
                  </Checkbox>
                  {c.required ? (
                    <span className="shrink-0 rounded-full bg-neutral-bg px-2 py-0.5 text-[11px] font-semibold text-neutral-fg">
                      Required
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-4 flex items-start gap-2 rounded-lg bg-info-bg p-3 text-xs text-info-fg">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <p>{appName} will get a private ID for you that is different from other apps.</p>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-ink-subtle">
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="font-semibold text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            What does this mean?
          </button>
          <span>
            Expires <RelativeTime value={request.expires_at} />
          </span>
        </div>
      </Card>

      <div className="flex flex-col-reverse gap-2.5 sm:grid sm:grid-cols-2 sm:gap-3">
        <Button variant="secondary" size="lg" className="w-full" pending={deciding === "deny"} isDisabled={busy} onPress={() => void decide("deny")}>
          Not now
        </Button>
        <Button size="lg" className="w-full" pending={deciding === "approve"} isDisabled={busy} onPress={() => void decide("approve")}>
          Allow
        </Button>
      </div>

      <Dialog
        isOpen={helpOpen}
        onOpenChange={setHelpOpen}
        title="What does this mean?"
        size="sm"
        footer={<Button onPress={() => setHelpOpen(false)}>Got it</Button>}
      >
        <p className="text-sm leading-relaxed text-ink-muted">
          Allowing lets {appName} see only the ticked items above. It never sees your password or passkey. You can remove access anytime under Connected apps in your Zoiko iD account.
        </p>
      </Dialog>
    </div>
  );
}
