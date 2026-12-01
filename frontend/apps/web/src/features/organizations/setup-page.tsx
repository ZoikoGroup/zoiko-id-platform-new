"use client";

import { ApiError, type OrgOnboarding } from "@zoiko/api-client";
import { Badge, Banner, Button, DateTime, EmptyState, LoadingRows, cn } from "@zoiko/ui";
import { Building2, ClipboardCheck, ListChecks, MapPin, Rocket, ShieldCheck, UserCheck, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { Panel } from "@/components/panel";
import { PageHero } from "@/components/page-hero";
import { trustItem } from "@/features/onboarding/company-check";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { READINESS_WORDS, SOLO_MESSAGE, ackKey, blockerLines, inboxHref, itemTone, remediationHref, remediationKeyFor } from "./logic";
import { ChecklistItem, StatusWord } from "./parts";
import { useOrgId } from "./shared";

const KEY = ["org-onboarding"];

/** WF-13C-01: separate completed verification facts from setup tasks, say why anything is restricted, and activate only when the server says so. */
export function SetupPage({ orgParam }: { orgParam: string }) {
  const { orgId, loading, error } = useOrgId(orgParam);
  const q = useCellQuery([...KEY, orgId], (api) => api.org.onboarding(orgId as string), { enabled: Boolean(orgId), refetchInterval: 20_000 });
  if (!orgId) {
    if (loading) return <LoadingRows rows={4} />;
    return error ? <ApiErrorView error={error} /> : <EmptyState title="No organization">Sign in to an organization to see its setup.</EmptyState>;
  }
  return (
    <div className="space-y-4">
      <PageHero
        icon={Building2}
        title="Organization Setup"
        description="Verification facts come from the trust services and cannot be edited here. Setup steps are yours to complete. Nothing on this page can be bought or skipped."
        actions={
          <Link
            className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-control border border-border-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-hover sm:w-auto"
            href={inboxHref(orgId)}
          >
            <ClipboardCheck aria-hidden className="size-4" /> Approvals
          </Link>
        }
      />
      <QueryView query={q}>{(d) => <Checklist orgId={orgId} d={d} />}</QueryView>
    </div>
  );
}

/** One of the four facts across the top, all read from the same setup record the checklists below come from. */
function Fact({ icon: Icon, label, children, note }: { icon: LucideIcon; label: string; children: ReactNode; note?: string }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3 shadow-card sm:p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
        <Icon aria-hidden className="size-5" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-xs text-ink-muted sm:text-sm">{label}</span>
        <span className="mt-0.5 block font-display text-base font-bold leading-tight text-ink sm:text-lg">{children}</span>
        {note ? <span className="block truncate text-xs text-ink-muted">{note}</span> : null}
      </span>
    </li>
  );
}

function Checklist({ orgId, d }: { orgId: string; d: OrgOnboarding }) {
  const word = READINESS_WORDS[d.readiness];
  const company = trustItem(d, "company");
  const person = trustItem(d, "person_assurance");
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const accept = useCellMutation((api, a: { kind: OrgOnboarding["acknowledgements"][number]["kind"]; version: string }) =>
    api.org.acknowledge(orgId, { kind: a.kind, version: a.version, locale: typeof navigator === "undefined" ? undefined : navigator.language }, ackKey(a.kind, a.version)), {
    invalidate: [KEY],
    success: "Recorded",
  });
  const activate = useCellMutation((api) => api.org.activate(orgId), {
    invalidate: [KEY],
    success: (r) => (r.activated_now ? "Organization activated" : "Already active"),
    onSuccess: () => setBlocked(null),
  });
  const refusal = activate.error instanceof ApiError && activate.error.code === "ACTIVATION_BLOCKED" ? activate.error : null;
  const reasons = blocked ?? (refusal ? blockerLines(refusal.details, d.blockers) : d.blockers);
  const accepted = Object.fromEntries(d.acknowledgements.map((a) => [a.kind, a]));

  return (
    <div className="space-y-4">
      <Banner tone={word.tone} title={`${word.title}`} live="polite">
        {word.body}
        {d.activated_at ? (
          <span className="mt-1 block text-xs">
            Activated <DateTime value={d.activated_at} />. Data region {d.region}. Policy {d.policy_version}.
          </span>
        ) : (
          <span className="mt-1 block text-xs">
            Data region {d.region}. Policy {d.policy_version}.
          </span>
        )}
      </Banner>

      {/* The four facts, from the same record as the lists below: nothing here is computed from anywhere else. */}
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 sm:gap-4" aria-label="Setup summary">
        <Fact icon={Rocket} label="Organization setup">
          <StatusWord word={word.title} tone={word.tone} />
        </Fact>
        <Fact icon={ShieldCheck} label="Company verification">
          {company ? <StatusWord word={company.status} tone={itemTone(company)} /> : "—"}
        </Fact>
        <Fact icon={UserCheck} label="Your identity">
          {person ? <StatusWord word={person.status} tone={itemTone(person)} /> : "—"}
        </Fact>
        <Fact icon={MapPin} label="Data region" note={`Policy ${d.policy_version}`}>
          {d.region}
        </Fact>
      </ul>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <Panel icon={ShieldCheck} title="What has been verified" description="Read-only assertions from the trust services. A register match or a payment never completes one.">
            <ul className="divide-y divide-border px-4 sm:px-5" aria-label="Verification checks">
              {d.trust.map((i) => (
                <ChecklistItem key={i.key} item={i} />
              ))}
            </ul>
          </Panel>

          <Panel icon={ListChecks} title="Required setup" description="Server-derived. These cannot be hidden or switched off.">
            <ul className="divide-y divide-border px-4 sm:px-5" aria-label="Required setup">
              {d.required.map((i) => {
                const ack = i.key === "controls" ? accepted.ORGANIZATIONAL_CONTROLS : i.key === "region_policy" ? accepted.REGION_POLICY : undefined;
                return (
                  <ChecklistItem key={i.key} item={i}>
                    {ack && !ack.accepted ? (
                      <div className="mt-2 rounded-md bg-sunken p-3 text-sm">
                        <p className="font-medium text-ink">
                          {ack.title} <span className="text-xs font-normal text-ink-muted">version {ack.version}</span>
                        </p>
                        <p className="mt-1 text-ink-muted">{ack.summary}</p>
                        <Button
                          className="mt-2 min-h-11 w-full sm:w-auto"
                          pending={accept.isPending && accept.variables?.kind === ack.kind}
                          onPress={() => accept.mutate({ kind: ack.kind, version: ack.version })}
                        >
                          Accept {ack.title.toLowerCase()}
                        </Button>
                      </div>
                    ) : null}
                    {ack?.accepted ? <p className="text-xs text-ink-muted">Accepted version {ack.version}.</p> : null}
                  </ChecklistItem>
                );
              })}
            </ul>
            {accept.error ? <div className="px-4 pb-4 sm:px-5"><ApiErrorView error={accept.error} title="That could not be recorded" /></div> : null}
          </Panel>
        </div>

        <aside className="space-y-4 xl:content-start">
          <Panel icon={Users} title="Independent approvers" description="Recommended. Required before sensitive (A1) and critical (A2) changes can run. Ordinary use never waits for this.">
            <ul className="px-4 sm:px-5" aria-label="Approver readiness">
              <ChecklistItem item={d.approvers} />
            </ul>
            {d.solo ? (
              <p className="px-4 pb-4 text-sm text-ink-muted sm:px-5" data-solo>
                {SOLO_MESSAGE} You will be told what is needed; no second user is created for you.
              </p>
            ) : null}
          </Panel>

          <Panel icon={Rocket} title="Activation">
            <div className="px-4 py-4 sm:px-5">
              {d.readiness === "ACTIVE" ? (
                <p className="flex items-center gap-2 text-sm text-ink">
                  <ShieldCheck aria-hidden className="size-4 text-ok-solid" /> This organization is active.
                </p>
              ) : (
                <div className="space-y-3">
                  {!d.can_activate && reasons.length > 0 ? (
                    <div role="group" aria-labelledby="blockers-title" className="text-sm">
                      <p id="blockers-title" className="font-medium text-ink">
                        Activation is not available yet:
                      </p>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-muted">
                        {reasons.map((r) => {
                          const key = remediationKeyFor(r);
                          const href = key ? remediationHref(key) : null;
                          return (
                            <li key={r}>
                              {r}
                              {href ? (
                                <>
                                  {" "}
                                  <Link className="inline-flex min-h-10 items-center text-brand-700 underline" href={href}>
                                    Fix this
                                  </Link>
                                </>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                  <Button
                    className={cn("min-h-11 w-full sm:w-auto")}
                    isDisabled={!d.can_activate}
                    pending={activate.isPending}
                    onPress={() => activate.mutate(undefined)}
                    aria-describedby={!d.can_activate ? "blockers-title" : undefined}
                  >
                    Activate organization
                  </Button>
                  <p className="text-xs text-ink-muted">There is no payment, plan or override shortcut. The server decides from the facts above.</p>
                  {activate.error && !refusal ? <ApiErrorView error={activate.error} title="Activation did not complete" /> : null}
                  {refusal ? <Badge tone="warn">Refused by the server: {refusal.message}</Badge> : null}
                </div>
              )}
            </div>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
