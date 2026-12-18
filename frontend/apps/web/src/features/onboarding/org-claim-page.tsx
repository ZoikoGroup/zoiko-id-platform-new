"use client";

import type { OrgClaimCandidate, OrgClaimCreate, OrgClaimStatus } from "@zoiko/api-client";
import { Badge, Banner, Button, ButtonLink, Card, DateTime, PageHeader, SearchSelect, Select, TextField } from "@zoiko/ui";
import { Building2, Plus, Search, Send, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { COUNTRY_CODES } from "@/features/pricing/logic";
import { verifyThenGo } from "@/lib/continue";

import { AppealCard, EstablishCard, TasksCard } from "./org-claim-review";
import { ProofsCard } from "./org-claim-proofs";
import {
  CHECKS,
  CHECK_TONE,
  CHECK_WORDS,
  MANDATE_KINDS,
  PROOF_KINDS,
  RELATIONSHIPS,
  type AuthorityChoice,
  type OwnerRow,
  EMPTY_MANUAL,
  type ManualCompany,
  attemptId,
  buildCountryOptions,
  buildScreening,
  claimKey,
  gleifClaimBody,
  manualClaimBody,
  manualCompanyErrors,
  emptyOwner,
  mandateProblem,
  nextStep,
  outcomeCopy,
  ownerRowErrors,
  tidy,
} from "./org-claim";
import { UserText } from "@/lib/user-text";

const claimBase = (id: string) => `/admin/organization/claim/${encodeURIComponent(id)}`;

/** WF-13B-01 Find organization. The country is where the company is incorporated, not where you live. */
export function FindOrganizationPage() {
  const router = useRouter();
  const [attempt] = useState(attemptId);
  const [country, setCountry] = useState("GB");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<OrgClaimCandidate | null>(null);
  const [manual, setManual] = useState<ManualCompany | null>(null); // null: the form is closed
  const [showErrors, setShowErrors] = useState(false);
  // The list of countries is reference data, kept for a day by the server; if it cannot be had, the built-in ISO list is used and the page still works.
  const listed = useCellQuery(["org-claim-countries"], (api) => api.orgClaims.countries());
  const countries = useMemo(() => buildCountryOptions(listed.data?.countries, COUNTRY_CODES), [listed.data]);
  const search = useCellMutation((api, v: { country: string; query: string }) => api.orgClaims.search(v.country, v.query));
  const [searched, setSearched] = useState<{ country: string; query: string } | null>(null);
  // A claim is opened on the server and then the person goes on. Found in GLEIF or typed in, it is the same claim and the same checks.
  const create = useCellMutation(
    (api, v: { body: OrgClaimCreate; key: string }) => api.orgClaims.create(v.body, v.key),
    {
      // The company is recorded. A company typed in goes straight to the claim's status page, where its certificate is uploaded and read. A company found in GLEIF follows the earlier
      // route: if this person is not identity-verified yet that is the next step, otherwise the status page opens.
      onSuccess: (s: OrgClaimStatus, v) => {
        const status = claimBase(s.claim_id) + "/status?welcome=1";
        router.push(v.body.company_source === "MANUAL" || s.checks.person_assurance === "COMPLETED" ? status : verifyThenGo("/admin/onboarding"));
      },
    },
  );
  const found = search.data?.candidates ?? [];
  const noMatch = search.data != null && found.length === 0;
  const manualErrors = manual ? manualCompanyErrors(manual) : {};
  const countryName = countries.find((c) => c.id === country)?.label ?? country;

  const run = () => {
    setPicked(null);
    setManual(null);
    setShowErrors(false);
    if (tidy(query).length >= 2) {
      setSearched({ country, query: tidy(query) });
      search.mutate({ country, query: tidy(query) });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Building2}
        title="Find your organization"
        description="Choose the company's country of incorporation and search an official source. Finding a company does not verify it."
        breadcrumbs={[{ label: "Company verification", href: "/admin/organization" }, { label: "Find your organization" }]}
      />
      <Card title="1. Search" description="Search by the exact registration number or the legal name.">
        <form
          className="grid gap-4 sm:grid-cols-[18rem_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <SearchSelect
            label="Country of incorporation"
            value={country}
            onChange={(c) => {
              setCountry(c);
              setPicked(null);
            }}
            options={countries}
            isRequired
            description={listed.data?.source === "unavailable" ? "The live country list is unavailable; showing the standard list." : undefined}
          />
          <TextField label="Registration number or legal name" value={query} onChange={setQuery} isRequired />
          <Button type="submit" pending={search.isPending} isDisabled={tidy(query).length < 2} icon={<Search aria-hidden className="size-4" />}>
            Search
          </Button>
        </form>
        {search.error ? (
          <div className="mt-4">
            <ApiErrorView error={search.error} title="The search could not be run" />
          </div>
        ) : null}
      </Card>
      {search.data ? (
        <Card
          title="2. Choose your company"
          description="The closest matches are listed first. Nothing is chosen for you, and a match is not a verification."
        >
          {noMatch ? (
            <Banner tone="info" title="We couldn't find a matching record">
              Can&apos;t find your company? You can enter your company details manually and submit them for verification. This does not mean the company does not exist.
              {!manual ? (
                <span className="mt-3 flex">
                  <Button
                    variant="secondary"
                    onPress={() => setManual({ ...EMPTY_MANUAL, legalName: searched?.query && !/^[0-9 ./-]+$/.test(searched.query) ? searched.query : "", registrationNumber: searched && /^[0-9 ./-]+$/.test(searched.query) ? searched.query : "" })}
                  >
                    Enter Company Details Manually
                  </Button>
                </span>
              ) : null}
            </Banner>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line" aria-label="Matching companies">
              {found.map((c) => {
                const key = `${c.jurisdiction}-${c.registration_number}-${c.lei ?? ""}`;
                const selected = picked != null && `${picked.jurisdiction}-${picked.registration_number}-${picked.lei ?? ""}` === key;
                return (
                  <li key={key} className="flex flex-wrap items-center gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-ink"><UserText>{c.legal_name}</UserText></p>
                      <p className="text-xs text-ink-muted">
                        <span className="font-mono">{c.registration_number}</span> · {c.jurisdiction} · {c.status || "status unknown"} · from the{" "}
                        {c.register.replace(/-/g, " ")} record
                      </p>
                      <dl className="mt-1 grid gap-x-4 text-xs text-ink-muted sm:grid-cols-2">
                        {c.lei ? (
                          <div>
                            <dt className="inline font-medium">LEI: </dt>
                            <dd className="inline font-mono">{c.lei}</dd>
                            {c.lei_status ? <dd className="inline"> ({c.lei_status.toLowerCase()})</dd> : null}
                          </div>
                        ) : null}
                        {c.registration_authority_id ? (
                          <div>
                            <dt className="inline font-medium">Registration authority: </dt>
                            <dd className="inline font-mono">{c.registration_authority_id}</dd>
                          </div>
                        ) : null}
                        {c.address ? (
                          <div className="sm:col-span-2">
                            <dt className="inline font-medium">Registered address: </dt>
                            <dd className="inline"><UserText>{c.address}</UserText></dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>
                    <Badge tone={selected ? "brand" : "neutral"}>{selected ? "Selected" : "Match"}</Badge>
                    <Button variant={selected ? "primary" : "secondary"} size="sm" onPress={() => setPicked(c)}>
                      {selected ? "Selected" : "Select"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {!noMatch ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                isDisabled={!picked}
                pending={create.isPending}
                onPress={() => picked && create.mutate({ body: gleifClaimBody(picked), key: claimKey(picked.jurisdiction, picked.registration_number, attempt) })}
              >
                Continue with the selected company
              </Button>
              <span className="text-xs text-ink-muted">This opens a provisional claim: it is not a verified organization.</span>
              {!manual ? (
                <Button variant="secondary" size="sm" onPress={() => setManual({ ...EMPTY_MANUAL })}>
                  Not listed? Enter details manually
                </Button>
              ) : null}
            </div>
          ) : null}
          {manual ? (
            <form
              className="mt-4 space-y-4 rounded-lg border border-line p-4"
              aria-label="Company details"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                setShowErrors(true);
                if (Object.keys(manualErrors).length > 0 || create.isPending) return;
                create.mutate({ body: manualClaimBody(country, manual), key: claimKey(country, tidy(manual.registrationNumber), attempt) });
              }}
            >
              <Banner tone="info" title="Entered details are not verified">
                Details you enter yourself are checked, not trusted. You will upload your company certificate next; we read it and compare it with what you enter here, and a person
                reviews anything that does not match. The company has no LEI.
              </Banner>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Legal company name"
                  value={manual.legalName}
                  onChange={(legalName) => setManual({ ...manual, legalName })}
                  errorMessage={showErrors ? manualErrors.legalName : undefined}
                  isRequired
                />
                <TextField
                  label="Company registration number"
                  value={manual.registrationNumber}
                  onChange={(registrationNumber) => setManual({ ...manual, registrationNumber })}
                  errorMessage={showErrors ? manualErrors.registrationNumber : undefined}
                  isRequired
                />
                <TextField label="Country of registration" value={countryName} onChange={() => undefined} isReadOnly description="Taken from the country you chose above." />
                <TextField
                  label="Company website (optional)"
                  value={manual.website}
                  onChange={(website) => setManual({ ...manual, website })}
                  errorMessage={showErrors ? manualErrors.website : undefined}
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" pending={create.isPending}>
                  Continue to upload documents
                </Button>
                <Button variant="secondary" onPress={() => setManual(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}
          {create.error ? (
            <div className="mt-4">
              <ApiErrorView error={create.error} title="The claim could not be opened" />
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}

function OwnerEditor({ owner, index, onChange, onRemove }: { owner: OwnerRow; index: number; onChange: (o: OwnerRow) => void; onRemove: () => void }) {
  const errors = owner.name || owner.sharesPct || owner.votesPct ? ownerRowErrors(owner) : [];
  return (
    <fieldset className="space-y-3 rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-medium text-ink">Owner or controller {index + 1}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Full legal name" value={owner.name} onChange={(name) => onChange({ ...owner, name })} isRequired />
        <TextField label="Birth year (optional)" value={owner.birthYear} onChange={(birthYear) => onChange({ ...owner, birthYear })} inputMode="numeric" />
        <TextField label="Share of the company, %" value={owner.sharesPct} onChange={(sharesPct) => onChange({ ...owner, sharesPct })} inputMode="decimal" />
        <TextField label="Share of the votes, %" value={owner.votesPct} onChange={(votesPct) => onChange({ ...owner, votesPct })} inputMode="decimal" />
      </div>
      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" checked={owner.boardControl} onChange={(e) => onChange({ ...owner, boardControl: e.target.checked })} />
        Can appoint or remove most of the board
      </label>
      {errors.length > 0 ? (
        <div role="alert">
          <ul className="space-y-1 text-xs font-medium text-danger-fg">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <Button variant="secondary" size="sm" onPress={onRemove} icon={<Trash2 aria-hidden className="size-4" />}>
        Remove
      </Button>
    </fieldset>
  );
}

/** WF-13B-02 Establish representative authority. What you declare here is a claim for review, never proof. */
export function AuthorityPage({ claimId }: { claimId: string }) {
  const router = useRouter();
  const status = useCellQuery(["org-claims", claimId], (api) => api.orgClaims.status(claimId));
  const [name, setName] = useState("");
  const [owners, setOwners] = useState<OwnerRow[]>([emptyOwner()]);
  const [authority, setAuthority] = useState<AuthorityChoice>({ relationship: "DIRECTOR_OR_OFFICER", proofId: "", expires: "" });
  const proofs = useCellQuery(["org-claims", claimId, "proofs"], (api) => api.orgClaims.proofs(claimId));
  const mandates = (proofs.data?.proofs ?? []).filter((p) => MANDATE_KINDS.includes(p.kind));
  const declared = status.data?.screening != null;
  const submit = useCellMutation(
    (api) =>
      declared
        ? api.orgClaims.amendScreening(claimId, buildScreening(name, owners, authority))
        : api.orgClaims.screening(claimId, buildScreening(name, owners, authority)),
    {
    invalidate: [["org-claims", claimId]],
    onSuccess: () => router.push(claimBase(claimId) + "/status"),
  });
  const ownersOk = owners.every((o) => ownerRowErrors(o).length === 0);
  const mandateIssue = mandateProblem(authority.relationship, authority.proofId, authority.expires, new Date());
  const ok = tidy(name).length > 1 && ownersOk && owners.length > 0 && mandateIssue === null;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Building2}
        title="Your authority and the company's owners"
        description="Tell us who you are acting as and who owns or controls the company. We check this; your word alone does not verify anything."
        breadcrumbs={[{ label: "Company verification", href: "/admin/organization" }, { label: "Authority" }]}
      />
      <QueryView query={status}>
        {(s) => (
          <>
            <Banner tone="info" title="Company on this claim">
              <span className="font-mono">{s.registration_number}</span> ({s.jurisdiction}). Your authority is established from the register
              and the authority held for you, never from this form.
            </Banner>
            <form
              className="space-y-6"
              onSubmit={(e) => {
                e.preventDefault();
                if (ok) submit.mutate(undefined);
              }}
            >
              <Card title="You" description="Your full legal name, as on your identity document.">
                <TextField label="Your full legal name" value={name} onChange={setName} isRequired />
              </Card>
              <Card title="How you act for the company" description="Your authority is something we establish, not something you tell us.">
                <div className="space-y-4">
                  <Select
                    label="Your relationship to the company"
                    value={authority.relationship}
                    onChange={(v) => setAuthority({ relationship: v as AuthorityChoice["relationship"], proofId: "", expires: "" })}
                    options={RELATIONSHIPS.map((r) => ({ id: r.id, label: r.label }))}
                  />
                  <p className="text-sm text-ink-muted">{RELATIONSHIPS.find((r) => r.id === authority.relationship)?.help}</p>
                  {authority.relationship !== "DIRECTOR_OR_OFFICER" ? (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Select
                        label="The document that gives you authority"
                        value={authority.proofId}
                        onChange={(v) => setAuthority({ ...authority, proofId: v })}
                        options={[
                          { id: "", label: mandates.length ? "Choose a document" : "None uploaded yet" },
                          ...mandates.map((p) => ({ id: p.proof_id, label: `${PROOF_KINDS.find((k) => k.id === p.kind)?.label ?? "Document"}: ${p.label}` })),
                        ]}
                      />
                      <TextField label="The date this authority ends" type="date" value={authority.expires} onChange={(v) => setAuthority({ ...authority, expires: v })} isRequired />
                    </div>
                  ) : null}
                  {authority.relationship !== "DIRECTOR_OR_OFFICER" ? (
                    <Banner tone="info" title="A person reads your document">
                      Upload it on the <a className="font-medium underline" href={claimBase(claimId) + "/status"}>status page</a> under Supporting documents. It counts only once a
                      person at Zoiko iD has read it and confirmed it, and it stops counting on the end date.
                    </Banner>
                  ) : null}
                  {mandateIssue && authority.relationship !== "DIRECTOR_OR_OFFICER" ? <p className="text-sm text-warn-fg">{mandateIssue}</p> : null}
                </div>
              </Card>
              <Card title="Owners and controllers" description="Anyone who owns or controls the company in the way your country's rules count.">
                <div className="space-y-4">
                  {owners.map((o, i) => (
                    <OwnerEditor
                      key={i}
                      owner={o}
                      index={i}
                      onChange={(next) => setOwners(owners.map((x, j) => (j === i ? next : x)))}
                      onRemove={() => setOwners(owners.length > 1 ? owners.filter((_, j) => j !== i) : [emptyOwner()])}
                    />
                  ))}
                  <Button variant="secondary" size="sm" onPress={() => setOwners([...owners, emptyOwner()])} icon={<Plus aria-hidden className="size-4" />}>
                    Add another owner or controller
                  </Button>
                </div>
              </Card>
              <Banner tone="info" title="What happens next">
                We screen the people you list against the sanctions lists the country requires and review the ownership. You will see only the
                outcome and the next step, never the lists. Holdings you declare are checked, not accepted.
              </Banner>
              <Button type="submit" pending={submit.isPending} isDisabled={!ok}>
                Submit for checking
              </Button>
              {submit.error ? <ApiErrorView error={submit.error} title="The details could not be submitted" /> : null}
            </form>
          </>
        )}
      </QueryView>
    </div>
  );
}

/** WF-13B-03 Review and track. Each check has its own state, so "company found" can sit beside "identity pending". */
export function VerificationStatusPage({ claimId }: { claimId: string }) {
  const status = useCellQuery(["org-claims", claimId], (api) => api.orgClaims.status(claimId));
  const refresh = useCellMutation((api) => api.orgClaims.refresh(claimId), { invalidate: [["org-claims", claimId], ["org-onboarding"]] });
  const send = useCellMutation((api) => api.orgClaims.submit(claimId), { invalidate: [["org-claims", claimId]], success: "Sent for review" });
  const withdraw = useCellMutation((api) => api.orgClaims.withdraw(claimId), { invalidate: [["org-claims", claimId]], success: "Claim withdrawn" });
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Building2}
        title="Verification status"
        description="Two checks: your company and your identity."
        breadcrumbs={[{ label: "Company verification", href: "/admin/organization" }, { label: "Status" }]}
      />
      <QueryView query={status}>
        {(s) => {
          const out = outcomeCopy(s.outcome);
          const step = nextStep(s);
          return (
            <div className="space-y-6">
              <Banner tone={out.tone} title={out.title}>
                {out.body}
              </Banner>
              <Card title="Checks">
                <ul className="divide-y divide-line" aria-label="Verification checks">
                  {CHECKS.map((c) => (
                    <li key={c.key} className="flex flex-wrap items-start gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink">{c.label}</p>
                        <p className="text-xs text-ink-muted">{c.help}</p>
                      </div>
                      <Badge tone={CHECK_TONE[s.checks[c.key]]}>{CHECK_WORDS[s.checks[c.key]]}</Badge>
                    </li>
                  ))}
                </ul>
              </Card>
              {s.company.expires_at ? (
                <p className="text-sm text-ink-muted">
                  The company check stands until <DateTime value={s.company.expires_at} />, then it is refreshed.
                </p>
              ) : null}
              {s.screening ? <p className="text-sm text-ink-muted">{s.screening.next_action}</p> : null}
              <p className="text-sm text-ink-muted" data-testid="claim-state">
                {s.state === "DRAFT" ? "Not sent for review yet." : null}
                {s.state === "SUBMITTED" && s.submitted_at ? (
                  <>
                    Sent for review on <DateTime value={s.submitted_at} />.
                  </>
                ) : null}
                {s.closed_at ? (
                  <>
                    Closed on <DateTime value={s.closed_at} />.
                  </>
                ) : null}
              </p>
              {s.closed_at ? (
                <ButtonLink href="/admin/organization/claim">Start a new claim</ButtonLink>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {step === "submit" ? (
                    <Button pending={send.isPending} onPress={() => send.mutate(undefined)} icon={<Send aria-hidden className="size-4" />}>
                      Send for review
                    </Button>
                  ) : null}
                  <Button variant="secondary" pending={refresh.isPending} onPress={() => refresh.mutate(undefined)}>
                    Check again
                  </Button>
                  {s.outcome !== "VERIFIED" ? (
                    <Button variant="secondary" onPress={() => setConfirming(true)}>
                      Withdraw this claim
                    </Button>
                  ) : null}
                </div>
              )}
              {confirming && !s.closed_at ? (
                <Banner tone="warn" title="Withdraw this claim?">
                  Nothing is deleted and you can start a new claim, but nobody will be checked for this one any more.
                  <span className="mt-2 flex flex-wrap gap-3">
                    <Button
                      variant="secondary"
                      pending={withdraw.isPending}
                      onPress={() => withdraw.mutate(undefined, { onSettled: () => setConfirming(false) })}
                    >
                      Yes, withdraw it
                    </Button>
                    <Button variant="secondary" onPress={() => setConfirming(false)}>
                      Keep it
                    </Button>
                  </span>
                </Banner>
              ) : null}
              {refresh.error ? <ApiErrorView error={refresh.error} title="The check could not be refreshed" /> : null}
              {send.error ? <ApiErrorView error={send.error} title="The claim could not be sent" /> : null}
              {withdraw.error ? <ApiErrorView error={withdraw.error} title="The claim could not be withdrawn" /> : null}
              {s.closed_at ? null : (
                <>
                  <EstablishCard claimId={s.claim_id} status={s} />
                  <TasksCard claimId={s.claim_id} status={s} />
                  <AppealCard claimId={s.claim_id} status={s} />
                  <ProofsCard claimId={s.claim_id} />
                </>
              )}
            </div>
          );
        }}
      </QueryView>
    </div>
  );
}
