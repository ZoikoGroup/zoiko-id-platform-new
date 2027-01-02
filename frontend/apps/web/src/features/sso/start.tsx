"use client";

import { ApiError, type SsoRequest } from "@zoiko/api-client";
import { useQuery } from "@tanstack/react-query";
import { Banner, Button, ButtonLink, LoadingRows } from "@zoiko/ui";
import { ShieldCheck } from "lucide-react";

import { useRuntime } from "@/lib/runtime";

import { continueTo } from "./logic";

/** The page an app's sign-in request lands on first (CR-214 contract C1): says which app is asking, then
 * sends the person to the normal sign-in and back to the cell to finish. */
export function SsoStart({ request }: { request?: string }) {
  const { flow } = useRuntime();
  const query = useQuery({
    queryKey: ["sso-request", request],
    queryFn: (): Promise<SsoRequest> => flow.ssoRequest(request!),
    enabled: Boolean(request),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });

  if (!request) return <Expired />;
  if (query.isPending) return <LoadingRows rows={3} label="Loading sign-in request" />;
  if (query.isError) {
    const gone = query.error instanceof ApiError && query.error.status === 404;
    return gone ? (
      <Expired />
    ) : (
      <Banner tone="warn" live="polite" title="Couldn't load this sign-in">
        Please go back to the app and try again.
      </Banner>
    );
  }

  const r = query.data;
  const next = continueTo(r.resume_path);
  if (!next) return <Expired />;
  const initial = (r.app_name.trim()[0] ?? "A").toUpperCase();
  return (
    <div className="space-y-6 text-center">
      <div className="space-y-3">
        <span
          aria-hidden="true"
          className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-brand-50 text-xl font-bold text-brand-700 ring-1 ring-inset ring-brand-200"
        >
          {initial}
        </span>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Continue to {r.app_name}</h1>
          {r.publisher ? <p className="mt-1 text-sm text-ink-muted">Published by {r.publisher}</p> : null}
        </div>
      </div>

      <Button size="lg" className="w-full" onPress={() => window.location.assign(next)}>
        Continue to sign in
      </Button>

      <p className="flex items-center justify-center gap-1.5 text-xs text-ink-muted">
        <ShieldCheck aria-hidden className="size-4 shrink-0 text-brand-600" />
        <span>You are signing in to {r.app_name} using Zoiko iD.</span>
      </p>
    </div>
  );
}

function Expired() {
  return (
    <div className="space-y-5 text-center">
      <Banner tone="warn" live="polite" title="This sign-in link has expired">
        This sign-in link has expired. Go back to the app and try again.
      </Banner>
      <ButtonLink href="/sign-in" variant="secondary" size="sm" className="w-full justify-center">
        Back to sign in
      </ButtonLink>
    </div>
  );
}
