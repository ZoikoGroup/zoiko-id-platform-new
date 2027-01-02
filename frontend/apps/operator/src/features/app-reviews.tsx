"use client";

import { ApiError, type AppApproval, type AppApprovalQueue } from "@zoiko/api-client";
import { Banner, Button, Card, DataTable, EmptyState, PageHeader, StatusBadge, TextField, type Column } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/op";

export type AppAction = "approve" | "reject" | "suspend" | "reinstate";

const ACTION_LABEL: Record<AppAction, string> = { approve: "Approve", reject: "Reject", suspend: "Suspend now", reinstate: "Reinstate" };

/** What can be done with an app where it stands. The cell refuses anything else. */
export function actionsFor(app: Pick<AppApproval, "application_status" | "approval_status">): AppAction[] {
  const out: AppAction[] = [];
  if (app.approval_status === "SUBMITTED") {
    if (app.application_status !== "RETIRED") out.push("approve");
    out.push("reject");
  }
  if (app.application_status === "ACTIVE") out.push("suspend");
  if (app.application_status === "SUSPENDED") out.push("reinstate");
  return out;
}

const ERROR_HELP: Record<string, string> = {
  APP_NOT_FOUND: "No partner app with this client ID.",
  APP_NOT_ACTIVE: "Only an active app can be suspended.",
  APP_NOT_SUSPENDED: "Only a suspended app can be reinstated.",
  APP_RETIRED: "A retired app cannot be approved.",
  APPROVAL_NOT_SUBMITTED: "Nothing is waiting for review on this app.",
  REVIEWER_IS_SUBMITTER: "You sent this app for review, so someone else decides it.",
};

function ReviewError({ error }: { error: unknown }) {
  if (error instanceof ApiError && !error.isStepUpRequired && !error.isApprovalRequired) {
    if (error.code === "OPERATOR_CAPABILITY_REQUIRED") {
      return <EmptyState title="Withheld for your role">Reviewing partner apps needs the sso.app.review permission. Nothing was changed.</EmptyState>;
    }
    const help = ERROR_HELP[String(error.code)];
    if (help) {
      return (
        <Banner tone="danger" title="Not done" live="assertive">
          {help}
        </Banner>
      );
    }
  }
  return <ApiErrorView error={error} />;
}

function Facts({ app }: { app: AppApproval }) {
  const e = app.evidence;
  const rows: [string, string][] = e
    ? [
        ["Contract", `${e.contract_reference} · signed ${e.contract_signed_date}`],
        ["Privacy notice", e.privacy_notice_url],
        ["Data processing agreement", e.dpa_signed ? `Signed · ${e.dpa_reference ?? ""}` : "Not signed"],
        ["Incident contact", `${e.incident_contact_email} · ${e.incident_contact_phone}`],
        ["Security contact", e.security_contact_email],
        ["Domain proof", `${e.domain_proof.method} · ${e.domain_proof.reference}`],
      ]
    : [];
  if (app.review.reason) rows.push(["Review note", app.review.reason]);
  if (app.suspension) rows.push(["Suspended because", app.suspension.reason]);
  return rows.length ? (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-ink-muted">{label}</dt>
          <dd className="break-words font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  ) : (
    <p className="text-sm text-ink-muted">The company has not sent anything for review.</p>
  );
}

function Decide({ app }: { app: AppApproval }) {
  const [reason, setReason] = useState("");
  const decide = useCellMutation(
    (api, action: AppAction) =>
      action === "reject" || action === "suspend" ? api.appReviews[action](app.client_id, reason.trim()) : api.appReviews[action](app.client_id),
    { invalidate: [["operator", "app-reviews"]], success: "Recorded", onSuccess: () => setReason("") },
  );
  const actions = actionsFor(app);
  if (actions.length === 0) return null;
  const needsReason = actions.includes("reject") || actions.includes("suspend");
  return (
    <Card title="Your decision">
      <div className="space-y-3">
        {needsReason ? (
          <TextField
            label="Reason"
            multiline
            rows={3}
            value={reason}
            onChange={setReason}
            description="Needed to reject or suspend, at least 10 characters. The company can read it."
          />
        ) : null}
        {decide.error ? <ReviewError error={decide.error} /> : null}
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <Button
              key={a}
              variant={a === "suspend" ? "danger" : a === "approve" || a === "reinstate" ? "primary" : "secondary"}
              pending={decide.isPending && decide.variables === a}
              isDisabled={decide.isPending || ((a === "reject" || a === "suspend") && reason.trim().length < 10)}
              onPress={() => decide.mutate(a)}
            >
              {ACTION_LABEL[a]}
            </Button>
          ))}
        </div>
      </div>
    </Card>
  );
}

function AppDetail({ clientId }: { clientId: string }) {
  const detail = useCellQuery(["operator", "app-reviews", "app", clientId], (api) => api.appReviews.app(clientId));
  if (detail.isError) return <ReviewError error={detail.error} />;
  return (
    <QueryView query={detail}>
      {(app: AppApproval) => (
        <div className="space-y-4">
          <Card title={app.client_id} description={`Approval: ${app.approval_status.replace("_", " ").toLowerCase()}`}>
            <div className="space-y-3">
              <StatusBadge state={app.application_status} kind="Application" size="xs" />
              <Facts app={app} />
            </div>
          </Card>
          <Decide app={app} />
        </div>
      )}
    </QueryView>
  );
}

/** Apps waiting for a person, oldest first, and a way to reach any partner app by its client ID (to suspend or reinstate it). */
function Queue({ onOpen }: { onOpen: (id: string) => void }) {
  const [clientId, setClientId] = useState("");
  const queue = useCellQuery(["operator", "app-reviews", "queue"], (api) => api.appReviews.queue());
  if (queue.isError) return <ReviewError error={queue.error} />;
  const columns: Column<AppApprovalQueue["items"][number]>[] = [
    { key: "app", header: "App", pinned: true, render: (r) => <span className="font-mono text-xs">{r.client_id}</span> },
    { key: "sent", header: "Sent for review", render: (r) => new Date(r.submitted_at).toLocaleString() },
  ];
  return (
    <div className="space-y-4">
      <QueryView query={queue}>
        {(q) =>
          q.items.length === 0 ? (
            <EmptyState title="Nothing waiting">No app has been sent for review.</EmptyState>
          ) : (
            <Card title="Waiting for review" padded={false}>
              <DataTable caption="Apps waiting for review" columns={columns} rows={q.items} rowKey={(r) => r.client_id} onRowAction={(r) => onOpen(r.client_id)} />
            </Card>
          )
        }
      </QueryView>
      <Card title="Find an app" description="Suspend or reinstate any partner app, whether or not it is waiting for review.">
        <form
          aria-label="Find an app"
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (clientId.trim()) onOpen(clientId.trim());
          }}
        >
          <TextField label="Client ID" value={clientId} onChange={setClientId} mono className="flex-1" />
          <Button type="submit" variant="secondary" isDisabled={!clientId.trim()}>
            Open
          </Button>
        </form>
      </Card>
    </div>
  );
}

export function AppReviewsPage() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="App reviews"
        description="Partner apps that sign people in with Zoiko iD. Approve or reject what a company sent, and suspend an app that must stop at once."
        breadcrumbs={[{ label: "App reviews" }]}
      />
      {open ? (
        <div className="space-y-4">
          <Button variant="secondary" onPress={() => setOpen(null)}>
            Back to the list
          </Button>
          <AppDetail clientId={open} />
        </div>
      ) : (
        <Queue onOpen={setOpen} />
      )}
    </>
  );
}
