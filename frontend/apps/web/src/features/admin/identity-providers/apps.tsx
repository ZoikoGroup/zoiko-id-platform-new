"use client";

import type { OAuthClientRecord } from "@zoiko/api-client";
import { Banner, Button, Card, CopyId, DataTable, Dialog, EmptyState, StatusBadge, TextField, type Column } from "@zoiko/ui";
import { AppWindow, CheckCircle2, Circle, Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { CLIENTS_KEY, CreateClient } from "@/features/onboarding/oauth-clients";

import { isSignInApp } from "./overview-logic";

const TIMELINE = ["Draft", "Testing", "Submitted", "Approved", "Live"] as const;

function timelineIndex(status: string): number {
  if (status === "ACTIVE") return 4;
  if (status === "APPROVED") return 3;
  if (status === "SUBMITTED") return 2;
  if (status === "TESTING") return 1;
  return 0;
}

/** App detail dialog combining B4 (Sign-out settings) and B5 (Approval timeline & readiness checklist). */
function AppDetailDialog({ app, onClose }: { app: OAuthClientRecord; onClose: () => void }) {
  const httpsOk = app.redirect_uris.length > 0 && app.redirect_uris.every((u) => u.startsWith("https://"));
  const stageIdx = timelineIndex(app.status);
  const checklist = [
    { label: "Return addresses use https", ok: httpsOk, hint: httpsOk ? "All registered return addresses use HTTPS." : "One or more return addresses do not start with https://." },
    { label: "Scopes are configured", ok: app.scopes.length > 0, hint: app.scopes.join(", ") || "None set." },
    { label: "Client type registered", ok: true, hint: app.client_type === "PUBLIC" ? "Browser or mobile app (public client)" : "Server app (private key client)" },
    { label: "Domain proof provided", ok: httpsOk && app.status === "ACTIVE", hint: app.status === "ACTIVE" ? "Verified for this workspace." : "Required before external production approval." },
  ];

  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && onClose()}
      title="Application details"
      description={app.client_id}
      size="lg"
      footer={<Button onPress={onClose}>Close</Button>}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-sunken/50 p-3">
          <CopyId value={app.client_id} label="Client ID" />
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-neutral-bg px-2.5 py-0.5 text-xs font-medium text-neutral-fg">
              {app.client_type === "PUBLIC" ? "Browser or mobile" : "Server"}
            </span>
            <StatusBadge state={app.status} kind="Application" size="xs" />
          </div>
        </div>

        {/* B5: Approval timeline & checklist */}
        <Card title="Approval status" description="How an app moves from draft to live for Sign in with Zoiko iD.">
          <ol className="mb-4 grid grid-cols-5 gap-2" aria-label="Approval timeline">
            {TIMELINE.map((label, i) => {
              const reached = app.status !== "RETIRED" && i <= stageIdx;
              return (
                <li key={label} className="flex flex-col items-center gap-1.5 text-center">
                  <span
                    className={`grid size-7 place-items-center rounded-full text-xs font-semibold ${
                      reached ? "bg-brand-600 text-white" : "bg-sunken text-ink-subtle"
                    }`}
                  >
                    {reached ? <CheckCircle2 aria-hidden className="size-4" /> : i + 1}
                  </span>
                  <span className={`text-[11px] font-medium ${reached ? "text-ink" : "text-ink-subtle"}`}>{label}</span>
                </li>
              );
            })}
          </ol>

          <ul className="divide-y divide-border rounded-card border border-border text-sm">
            {checklist.map((item) => (
              <li key={item.label} className="flex items-start gap-2.5 px-3 py-2.5">
                {item.ok ? (
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-solid" />
                ) : (
                  <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-subtle" />
                )}
                <div className="min-w-0">
                  <p className="font-medium text-ink">{item.label}</p>
                  <p className="text-xs text-ink-muted">{item.hint}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        {/* B4: Sign-out settings */}
        <Card title="Sign-out settings" description="Only these addresses are used after sign-out.">
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-subtle">Return addresses</p>
              <ul className="space-y-1.5">
                {app.redirect_uris.map((uri) => (
                  <li key={uri} className="rounded-lg border border-border bg-sunken/40 px-3 py-2 font-mono text-xs text-ink">
                    {uri}
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-1.5 border-t border-border pt-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-ink">Back-channel logout address</span>
                <span className="rounded-full bg-info-bg px-2 py-0.5 text-[11px] font-semibold text-info-fg">
                  Coming soon
                </span>
              </div>
              <input
                type="url"
                disabled
                placeholder="Not available yet"
                aria-label="Back-channel logout address"
                className="h-9 w-full rounded-control border border-border bg-sunken px-3 text-sm text-ink-subtle"
              />
            </div>
          </div>
        </Card>
      </div>
    </Dialog>
  );
}

/** Apps that let people sign in with Zoiko iD: the list, search, detail view (B4/B5), confirmed retire, and the form to add one. */
export function SignInAppsSection() {
  const clients = useCellQuery(CLIENTS_KEY, (api) => api.integration.oauthClients());
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<OAuthClientRecord | null>(null);
  const [retiring, setRetiring] = useState<OAuthClientRecord | null>(null);
  const [query, setQuery] = useState("");
  const retire = useCellMutation((api, id: string) => api.integration.retireOauthClient(id), {
    invalidate: [CLIENTS_KEY],
    success: "Application retired",
    onSuccess: () => setRetiring(null),
  });

  const columns: Column<OAuthClientRecord>[] = [
    { key: "id", header: "Client ID", pinned: true, sortValue: (c) => c.client_id, render: (c) => <CopyId value={c.client_id} label="client" /> },
    { key: "type", header: "Kind", sortValue: (c) => c.client_type, render: (c) => (c.client_type === "PUBLIC" ? "Browser or mobile" : "Server") },
    { key: "redirects", header: "Return addresses", render: (c) => <span className="text-xs">{c.redirect_uris.join(", ")}</span> },
    { key: "scopes", header: "Asks for", render: (c) => <span className="text-xs">{c.scopes.join(", ")}</span> },
    { key: "status", header: "Status", sortValue: (c) => c.status, render: (c) => <StatusBadge state={c.status} kind="Application" size="xs" /> },
    {
      key: "actions",
      header: "",
      align: "end",
      render: (c) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button size="sm" variant="ghost" onPress={() => setViewing(c)}>
            View
          </Button>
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
      description="Apps that let people sign in with Zoiko iD. Each has a client ID; there is no secret to keep."
      actions={
        <Button size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
          New application
        </Button>
      }
    >
      <div className="space-y-3 p-4 pb-0">
        <Banner tone="info" icon={ShieldCheck}>
          A browser or mobile app needs only its client ID. A server app also registers a public key and keeps the private key to itself.
        </Banner>
        <div className="max-w-sm">
          <TextField label="Search applications" value={query} onChange={setQuery} placeholder="Filter by client ID or address…" />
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
            <div className="mt-3">
              <DataTable caption="Applications that sign in with Zoiko iD" columns={columns} rows={rows} rowKey={(c) => c.client_id} />
            </div>
          ) : (
            <EmptyState title="No applications yet" icon={AppWindow}>
              {q ? "No applications match your search." : "Add an application to let people sign in to it with Zoiko iD."}
            </EmptyState>
          );
        }}
      </QueryView>
      {adding ? <CreateClient onClose={() => setAdding(false)} /> : null}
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
