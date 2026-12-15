"use client";

import { LockedButton } from "@/components/plan-lock";
import type {
  PolicyReleaseSummary,
  PolicySimulation,
  PolicyTestCase,
  PolicyValidation,
} from "@zoiko/api-client";
import {
  Badge,
  Banner,
  Button,
  Card,
  Code,
  DataTable,
  DateTime,
  Dialog,
  EmptyState,
  KeyValues,
  PageHeader,
  StatusBadge,
  TextField,
  type Column,
} from "@zoiko/ui";
import { Download, FileCode2, Plus, Search, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import {
  ApiErrorView,
  QueryView,
  useCellMutation,
  useCellQuery,
} from "@/lib/cell";

const KEY = ["policies", "releases"];
const BASE_CONTEXT = {
  tenant_match: true,
  authority_valid: true,
  authority_stale: false,
  security_state: "NORMAL",
  risk_class: 1,
  purpose: "",
};

const TEMPLATE_POLICY = `// Tenant policy narrows what authority already allows; the platform floor always applies on top.
@id("permit-with-authority")
permit (principal, action, resource) when { context.authority_valid };
`;
const TEMPLATE_CASES: PolicyTestCase[] = [
  {
    name: "authority permits",
    principal: "p",
    action: "resource.write",
    resource: "r",
    context: BASE_CONTEXT,
    expect_allow: true,
  },
  {
    name: "no authority denies",
    principal: "p",
    action: "resource.write",
    resource: "r",
    context: { ...BASE_CONTEXT, authority_valid: false },
    expect_allow: false,
  },
];

function parseCases(text: string): {
  cases?: PolicyTestCase[];
  error?: string;
} {
  try {
    const v = JSON.parse(text) as unknown;
    if (!Array.isArray(v) || !v.length)
      return { error: "Give at least one allow and one deny case." };
    return { cases: v as PolicyTestCase[] };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Not valid JSON." };
  }
}

function Editor({
  initialPolicies,
  initialCases,
  onSave,
  pending,
  error,
  nameField,
}: {
  initialPolicies: string;
  initialCases: PolicyTestCase[];
  onSave: (policies: string, cases: PolicyTestCase[]) => void;
  pending: boolean;
  error: unknown;
  nameField?: ReactNode;
}) {
  const [policies, setPolicies] = useState(initialPolicies);
  const [casesText, setCasesText] = useState(
    JSON.stringify(initialCases, null, 2),
  );
  const parsed = parseCases(casesText);
  return (
    <div className="space-y-4">
      {nameField}
      <TextField
        label="Cedar policies"
        isRequired
        multiline
        rows={10}
        mono
        value={policies}
        onChange={setPolicies}
      />
      <TextField
        label="Test cases (JSON)"
        isRequired
        multiline
        rows={10}
        mono
        value={casesText}
        onChange={setCasesText}
        errorMessage={parsed.error}
        description="Every change needs allow and deny cases (AUTHZ §18.1). Context: tenant_match, authority_valid, authority_stale, security_state, risk_class, purpose."
      />
      <Button
        pending={pending}
        isDisabled={!policies.trim() || !parsed.cases}
        onPress={() => parsed.cases && onSave(policies, parsed.cases)}
      >
        Save draft
      </Button>
      {error ? <ApiErrorView error={error} title="Not saved" /> : null}
    </div>
  );
}

function NewRelease({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const create = useCellMutation(
    (api, v: { policies: string; cases: PolicyTestCase[] }) =>
      api.policies.createDraft({ name: name.trim(), ...v }),
    {
      invalidate: [KEY],
      success: "Draft created",
      onSuccess: (r) => onCreated(r.release_id),
    },
  );
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !create.isPending && onClose()}
      title="New policy release"
      size="lg"
      footer={
        <Button variant="secondary" onPress={onClose}>
          Cancel
        </Button>
      }
    >
      <Editor
        initialPolicies={TEMPLATE_POLICY}
        initialCases={TEMPLATE_CASES}
        pending={create.isPending}
        error={create.error}
        onSave={(policies, cases) =>
          /^[a-z][a-z0-9-]{1,62}$/.test(name.trim()) &&
          create.mutate({ policies, cases })
        }
        nameField={
          <TextField
            label="Policy name"
            isRequired
            mono
            value={name}
            onChange={setName}
            placeholder="payments"
            description="Lower-case letters, digits and hyphens. Each save of a published policy is a new version."
          />
        }
      />
    </Dialog>
  );
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const key = [...KEY, id];
  const q = useCellQuery(key, (api) => api.policies.release(id));
  const [report, setReport] = useState<PolicyValidation | null>(null);
  const [sim, setSim] = useState<PolicySimulation | null>(null);
  const [simReq, setSimReq] = useState(
    JSON.stringify(
      {
        principal: "p",
        action: "resource.write",
        resource: "r",
        context: BASE_CONTEXT,
      },
      null,
      2,
    ),
  );
  const refresh = [KEY, key];
  const edit = useCellMutation(
    (api, v: { policies: string; cases: PolicyTestCase[] }) =>
      api.policies.editDraft(id, v),
    {
      invalidate: refresh,
      success: "Draft saved",
      onSuccess: () => setReport(null),
    },
  );
  const validate = useCellMutation((api) => api.policies.validate(id), {
    invalidate: refresh,
    onSuccess: setReport,
  });
  const simulate = useCellMutation(
    (api) =>
      api.policies.simulate(
        id,
        JSON.parse(simReq) as {
          principal: string;
          action: string;
          resource: string;
          context: Record<string, unknown>;
        },
      ),
    { onSuccess: setSim },
  );
  const keep = useCellMutation(
    (api) =>
      api.policies.compare(id, [
        JSON.parse(simReq) as {
          principal: string;
          action: string;
          resource: string;
          context: Record<string, unknown>;
        },
      ]),
    { success: "Comparison signed and kept" },
  );
  const review = useCellMutation((api) => api.policies.review(id), {
    invalidate: refresh,
    success: "Review recorded",
  });
  const publish = useCellMutation((api) => api.policies.publish(id), {
    invalidate: refresh,
    success: "Release published",
  });
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && onClose()}
      title="Policy release"
      size="lg"
      footer={<Button onPress={onClose}>Close</Button>}
    >
      <QueryView query={q}>
        {(r) => (
          <div className="space-y-4">
            <KeyValues
              columns={3}
              items={[
                [
                  "Status",
                  <StatusBadge
                    key="s"
                    state={r.status}
                    kind="Release"
                    size="xs"
                  />,
                ],
                [
                  "Content hash",
                  <Code key="h">{r.content_hash.slice(0, 16)}…</Code>,
                ],
                [
                  "Reviewers",
                  r.reviewers.length
                    ? `${r.reviewers.length}${r.high_risk ? " of 2" : " of 1"}`
                    : r.high_risk
                      ? "0 of 2"
                      : "0 of 1",
                ],
                [
                  "Published",
                  r.released_at ? (
                    <DateTime key="p" value={r.released_at} />
                  ) : (
                    "—"
                  ),
                ],
                [
                  "Risk",
                  r.high_risk ? (
                    <Badge key="r" tone="danger">
                      R3: two reviewers
                    </Badge>
                  ) : (
                    "Standard"
                  ),
                ],
              ]}
            />
            {r.status === "DRAFT" ? (
              <Editor
                initialPolicies={r.policies}
                initialCases={r.cases}
                onSave={(policies, cases) => edit.mutate({ policies, cases })}
                pending={edit.isPending}
                error={edit.error}
              />
            ) : (
              <pre className="max-h-64 overflow-auto rounded-control bg-canvas p-3 font-mono text-xs">
                {r.policies}
              </pre>
            )}
            <div className="flex flex-wrap gap-2">
              {r.status === "DRAFT" ? (
                <Button
                  icon={<ShieldCheck aria-hidden className="size-4" />}
                  pending={validate.isPending}
                  onPress={() => validate.mutate(undefined)}
                >
                  Validate
                </Button>
              ) : null}
              {r.status === "REVIEW" ? (
                <>
                  <Button
                    variant="secondary"
                    pending={review.isPending}
                    onPress={() => review.mutate(undefined)}
                  >
                    Approve as reviewer
                  </Button>
                  <Button
                    pending={publish.isPending}
                    onPress={() => publish.mutate(undefined)}
                  >
                    Publish
                  </Button>
                </>
              ) : null}
            </div>
            {validate.error ? <ApiErrorView error={validate.error} /> : null}
            {review.error ? <ApiErrorView error={review.error} /> : null}
            {publish.error ? <ApiErrorView error={publish.error} /> : null}
            {report ? (
              report.problems.length ? (
                <Banner tone="danger" title="Blocking checks failed">
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                    {report.problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </Banner>
              ) : (
                <Banner tone="ok" title="All checks passed: ready for review">
                  Newly allowed:{" "}
                  {report.privilege_diff.newly_allowed.join(", ") || "none"} ·
                  Newly denied:{" "}
                  {report.privilege_diff.newly_denied.join(", ") || "none"}
                </Banner>
              )
            ) : null}
            <Card
              title="Simulate a request"
              description="Evaluated under this release and under the active one; nothing changes."
            >
              <div className="space-y-3">
                <TextField
                  label="Request (JSON)"
                  multiline
                  rows={6}
                  mono
                  value={simReq}
                  onChange={setSimReq}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  pending={simulate.isPending}
                  onPress={() => simulate.mutate(undefined)}
                >
                  Simulate
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  pending={keep.isPending}
                  onPress={() => keep.mutate(undefined)}
                >
                  Keep as a signed comparison
                </Button>
                {keep.data ? (
                  <p className="text-sm text-ink-muted">
                    Kept as analysis {keep.data.analysis_id.slice(0, 8)}: {keep.data.claims.summary.counts.NEWLY_ALLOWED ?? 0} newly allowed, {keep.data.claims.summary.counts.NEWLY_DENIED ?? 0} newly denied, {keep.data.claims.summary.counts.UNCHANGED ?? 0} unchanged. It describes what would change and never alters a decision receipt.
                  </p>
                ) : null}
                {keep.error ? <ApiErrorView error={keep.error} /> : null}
                {simulate.error ? (
                  <ApiErrorView error={simulate.error} />
                ) : null}
                {sim ? (
                  <KeyValues
                    columns={2}
                    items={[
                      [
                        "This release",
                        sim.candidate ? (
                          <StatusBadge
                            key="c"
                            state={sim.candidate.allowed ? "ALLOW" : "DENY"}
                            kind="Decision"
                          />
                        ) : (
                          "—"
                        ),
                      ],
                      [
                        "Active release",
                        sim.active ? (
                          <StatusBadge
                            key="a"
                            state={sim.active.allowed ? "ALLOW" : "DENY"}
                            kind="Decision"
                          />
                        ) : (
                          "same / none"
                        ),
                      ],
                    ]}
                  />
                ) : null}
              </div>
            </Card>
          </div>
        )}
      </QueryView>
    </Dialog>
  );
}

/** The states a person acts on: a release waiting for review, or one that was refused or taken back. */
const ATTENTION = new Set(["VALIDATING", "REVIEW", "REVOKED"]);
const STATUS_FILTERS = [
  { id: "ALL", label: "All states" },
  { id: "ACTIVE", label: "Active" },
  { id: "SCHEDULED", label: "Scheduled" },
  { id: "DRAFT", label: "Draft" },
  { id: "REVIEW", label: "In review" },
  { id: "VALIDATING", label: "Validating" },
  { id: "RETIRED", label: "Retired" },
  { id: "REVOKED", label: "Revoked" },
];

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-card border border-border bg-canvas px-3 py-2.5">
      <div className="text-xl font-semibold leading-none text-ink">{value}</div>
      <div className="mt-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-subtle">{label}</div>
    </div>
  );
}

/** Downloads what is listed (names, versions, states, hashes), never the policy text itself. */
function exportMetadata(rows: PolicyReleaseSummary[]) {
  const body = rows.map((r) => ({
    release_id: r.release_id,
    policy: r.policy_name,
    version: r.version,
    status: r.status,
    content_hash: r.content_hash,
    published_at: r.released_at,
    test_cases: r.case_count,
    reviewers: r.reviewers.length,
  }));
  const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "access-policies.json";
  a.click();
  URL.revokeObjectURL(url);
}

/** Policy administration (UX-001 §10; AUTHZ-001 §18-19): draft, validate, simulate, review, publish. */
export function PoliciesPage() {
  const list = useCellQuery(KEY, (api) => api.policies.releases());
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const items = list.data?.items ?? [];
  const shown = items.filter(
    (r) =>
      (status === "ALL" || r.status === status) &&
      (!search.trim() || r.policy_name.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const columns: Column<PolicyReleaseSummary>[] = [
    {
      key: "name",
      header: "Policy",
      pinned: true,
      render: (r) => <span className="text-sm font-semibold text-ink">{r.policy_name}</span>,
      sortValue: (r) => r.policy_name,
    },
    {
      key: "status",
      header: "State",
      render: (r) => <StatusBadge state={r.status} kind="Release" size="xs" />,
      sortValue: (r) => r.status,
    },
    { key: "v", header: "Version", render: (r) => `v${r.version}`, sortValue: (r) => r.version },
    { key: "cases", header: "Test cases", align: "end", render: (r) => r.case_count },
    { key: "rev", header: "Reviewers", align: "end", render: (r) => r.reviewers.length },
    {
      key: "pub",
      header: "Published",
      render: (r) => (r.released_at ? <DateTime value={r.released_at} /> : <span className="text-ink-subtle">Not yet</span>),
      sortValue: (r) => r.released_at ?? "",
    },
    {
      key: "a",
      header: "Action",
      align: "end",
      render: (r) => (
        <Button size="xs" variant="secondary" onPress={() => setOpen(r.release_id)}>
          Inspect policy
        </Button>
      ),
    },
  ];
  return (
    <div className="space-y-4">
      <PageHeader
        icon={ShieldCheck}
        title="Access Policies"
        description="Define access. Prove authority. Enforce every decision."
      />
      <Banner tone="warn" title="Authentication is not authorization">
        No role, credential, agent or verified identity alone overrides a mandatory restriction.
      </Banner>
      <nav aria-label="Access sections" className="inline-flex rounded-control border border-border bg-surface p-0.5 text-sm">
        <span aria-current="page" className="rounded-[6px] bg-canvas px-3 py-1.5 font-semibold text-brand-700 shadow-card">
          Policies
        </span>
        <Link href="/admin/decisions" className="rounded-[6px] px-3 py-1.5 text-ink-muted hover:text-ink">
          Effective access
        </Link>
      </nav>
      <Card
        title="Policy library"
        description="A release is tested, reviewed by someone other than its author, then published. Published releases never change."
        actions={
          <div className="flex flex-wrap gap-2">
            <LockedButton size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setCreating(true)}>
              Create policy
            </LockedButton>
            <Button
              size="sm"
              variant="secondary"
              icon={<Download aria-hidden className="size-4" />}
              isDisabled={!items.length}
              onPress={() => exportMetadata(items)}
            >
              Export metadata
            </Button>
          </div>
        }
        padded={false}
      >
        <QueryView query={list}>
          {() => (
            <div>
              <div className="grid grid-cols-3 gap-2 p-3 sm:gap-3 sm:p-4">
                <Stat value={items.filter((r) => r.status === "ACTIVE").length} label="Published" />
                <Stat value={items.filter((r) => r.status === "DRAFT").length} label="Draft" />
                <Stat value={items.filter((r) => ATTENTION.has(r.status)).length} label="Needs attention" />
              </div>
              <p className="px-3 pb-3 text-xs text-ink-subtle sm:px-4">
                Needs attention: releases in review or validation, and revoked ones. Counts are live from your company&apos;s policy store.
              </p>
              <div className="flex flex-wrap gap-2 border-t border-border p-3 sm:p-4">
                <label className="relative min-w-0 flex-1 basis-48">
                  <span className="sr-only">Search policy</span>
                  <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search policy"
                    className="h-9 w-full rounded-control border border-border bg-surface ps-9 pe-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  />
                </label>
                <label>
                  <span className="sr-only">Filter by state</span>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="h-9 rounded-control border border-border bg-surface px-3 text-sm font-medium text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    {STATUS_FILTERS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {shown.length ? (
                <DataTable caption="Policy releases" columns={columns} rows={shown} rowKey={(x) => x.release_id} />
              ) : items.length ? (
                <EmptyState title="No policy matches" icon={FileCode2} compact>
                  Change the search or the state filter.
                </EmptyState>
              ) : (
                <EmptyState title="No policy releases" icon={FileCode2} compact>
                  The platform baseline applies until your company publishes its own policy.
                </EmptyState>
              )}
              <p className="border-t border-border px-3 py-2.5 text-xs text-ink-subtle sm:px-4">
                {shown.length} of {items.length} {items.length === 1 ? "release" : "releases"}
              </p>
            </div>
          )}
        </QueryView>
      </Card>
      {creating ? (
        <NewRelease
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      ) : null}
      {open ? <Detail id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
