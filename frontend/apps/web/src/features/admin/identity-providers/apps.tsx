"use client";

import type { OAuthClientRecord } from "@zoiko/api-client";
import { Button, Card, CopyId, DataTable, Dialog, EmptyState, StatusBadge, TextField, type Column } from "@zoiko/ui";
import { AppWindow, Plus, Search } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { CLIENTS_KEY, CreateClient } from "@/features/onboarding/oauth-clients";

import { APPROVAL_LABEL, ApprovalDialog } from "./approval";
import { isSignInApp } from "./overview-logic";

/** Zitadel-style application detail modal: shows only real client configuration, with zero repeated steps. */
function AppDetailDialog({ app, onClose }: { app: OAuthClientRecord; onClose: () => void }) {
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && onClose()}
      title="Application configuration"
      description={app.client_id}
      size="lg"
      footer={<Button onPress={onClose}>Close</Button>}
    >
      <div className="space-y-5">
        <div className="grid gap-4 rounded-card border border-border bg-sunken/40 p-4 sm:grid-cols-3">
          <div className="min-w-0 sm:col-span-2">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Client ID</p>
            <div className="mt-1">
              <CopyId value={app.client_id} label="Client ID" />
            </div>
          </div>
          <div className="flex flex-col items-start gap-1.5 sm:items-end">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Status</p>
            <StatusBadge state={app.status} kind="Application" size="xs" />
          </div>
        </div>

        <dl className="grid gap-4 rounded-card border border-border bg-surface p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Application type</dt>
            <dd className="mt-1 font-medium text-ink">
              {app.client_type === "PUBLIC" ? "Browser or mobile app" : "Server application"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Allowed scopes</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {app.scopes.map((scope) => (
                <span key={scope} className="rounded-md bg-sunken px-2 py-0.5 font-mono text-xs text-ink">
                  {scope}
                </span>
              ))}
            </dd>
          </div>
        </dl>

        <Card title="Redirect URIs" description="Exact addresses people can return to after signing in.">
          <ul className="space-y-2">
            {app.redirect_uris.map((uri) => (
              <li
                key={uri}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-sunken/40 px-3 py-2"
              >
                <span className="min-w-0 break-all font-mono text-xs text-ink">{uri}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </Dialog>
  );
}

/** Zitadel-style Applications list: clean table, search filter, detail modal, and confirmed retire action. */
export function SignInAppsSection() {
  const clients = useCellQuery(CLIENTS_KEY, (api) => api.integration.oauthClients());
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<OAuthClientRecord | null>(null);
  const [retiring, setRetiring] = useState<OAuthClientRecord | null>(null);
  const [query, setQuery] = useState("");
  const [approving, setApproving] = useState<string | null>(null);
  const retire = useCellMutation((api, id: string) => api.integration.retireOauthClient(id), {
    invalidate: [CLIENTS_KEY],
    success: "Application retired",
    onSuccess: () => setRetiring(null),
  });

  const columns: Column<OAuthClientRecord>[] = [
    { key: "id", header: "Client ID", pinned: true, sortValue: (c) => c.client_id, render: (c) => <CopyId value={c.client_id} label="client" /> },
    {
      key: "type",
      header: "Type",
      sortValue: (c) => c.client_type,
      render: (c) => (
        <span className="inline-flex items-center rounded-md bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
          {c.client_type === "PUBLIC" ? "Browser / mobile" : "Server"}
        </span>
      ),
    },
    { key: "redirects", header: "Redirect URIs", render: (c) => <span className="font-mono text-xs text-ink-muted">{c.redirect_uris.join(", ")}</span> },
    { key: "scopes", header: "Scopes", render: (c) => <span className="font-mono text-xs text-ink-muted">{c.scopes.join(", ")}</span> },
    { key: "status", header: "Status", sortValue: (c) => c.status, render: (c) => <StatusBadge state={c.status} kind="Application" size="xs" /> },
    { key: "approval", header: "Approval", render: (c) => <span className="text-xs">{APPROVAL_LABEL[c.approval_status ?? "NOT_SUBMITTED"]}</span> },
    {
      key: "actions",
      header: "",
      align: "end",
      render: (c) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button size="sm" variant="ghost" onPress={() => setViewing(c)}>
            View
          </Button>
          {c.first_party ? null : (
            <Button size="sm" variant="ghost" onPress={() => setApproving(c.client_id)}>
              Approval
            </Button>
          )}
          {c.status === "RETIRED" ? null : (
            <Button size="sm" variant="secondary" onPress={() => setRetiring(c)}>
              Retire
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <Card
      padded={false}
      title="Applications"
      description="Clients registered to sign people in with Zoiko iD."
      actions={
        <Button size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
          New application
        </Button>
      }
    >
      <div className="border-b border-border px-4 py-3">
        <div className="flex max-w-sm items-center gap-2">
          <Search aria-hidden className="size-4 shrink-0 text-ink-subtle" />
          <TextField
            label="Search applications"
            aria-label="Search applications"
            value={query}
            onChange={setQuery}
            placeholder="Filter by client ID or redirect URI…"
            className="w-full"
          />
        </div>
      </div>
      {retire.error ? <div className="px-4 pt-3"><ApiErrorView error={retire.error} title="The application was not retired" /></div> : null}
      <QueryView query={clients}>
        {(r) => {
          const q = query.trim().toLowerCase();
          const rows = r.items.filter(isSignInApp).filter((c) => {
            if (!q) return true;
            return c.client_id.toLowerCase().includes(q) || c.redirect_uris.some((u) => u.toLowerCase().includes(q));
          });
          return rows.length ? (
            <DataTable caption="Applications that sign in with Zoiko iD" columns={columns} rows={rows} rowKey={(c) => c.client_id} />
          ) : (
            <EmptyState title={q ? "No matching applications" : "No applications yet"} icon={AppWindow}>
              {q ? "Try a different client ID or redirect URI." : "Add an application to let people sign in to it with Zoiko iD."}
            </EmptyState>
          );
        }}
      </QueryView>
      {adding ? <CreateClient onClose={() => setAdding(false)} /> : null}
      {approving ? <ApprovalDialog clientId={approving} onClose={() => setApproving(null)} /> : null}
      {viewing ? <AppDetailDialog app={viewing} onClose={() => setViewing(null)} /> : null}
      {retiring ? (
        <Dialog
          isOpen
          onOpenChange={(o) => !o && !retire.isPending && setRetiring(null)}
          title="Retire this application?"
          size="sm"
          footer={
            <>
              <Button variant="secondary" isDisabled={retire.isPending} onPress={() => setRetiring(null)}>
                Cancel
              </Button>
              <Button variant="danger" pending={retire.isPending} onPress={() => retire.mutate(retiring.client_id)}>
                Retire application
              </Button>
            </>
          }
        >
          <p className="text-sm text-ink-muted">
            People will not be able to sign in to <span className="font-mono font-medium text-ink">{retiring.client_id}</span> anymore. This cannot be undone.
          </p>
        </Dialog>
      ) : null}
    </Card>
  );
}
