"use client";

import type {
  Connector,
  ConnectorType,
} from "@zoiko/api-client";
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  DataTable,
  Dialog,
  EmptyState,
  PageHeader,
  RelativeTime,
  Select,
  StatusBadge,
  TextField,
  type Column,
} from "@zoiko/ui";
import { Cable, Globe, KeyRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { ApprovalStep } from "./shared";
import { UserText } from "@/lib/user-text";

const CONNECTORS_KEY = ["integration", "connectors"];

const TYPES: Partial<Record<ConnectorType, string>> = {
  OIDC_IDP: "OpenID Connect identity provider",
  SAML_IDP: "SAML identity provider",
  SCIM: "SCIM directory",
  HRIS: "HR system (HRIS)",
  SIGNALS: "Shared signals (SSF)",
  WEBHOOK: "Webhook",
  DIRECTORY: "Directory lookup",
};
const QUARANTINE_REASONS = [
  { id: "SUSPECTED_COMPROMISE", label: "Suspected compromise" },
  { id: "CONFIGURATION_DRIFT", label: "Configuration drift" },
  { id: "DATA_QUALITY", label: "Data quality problem" },
  { id: "MAINTENANCE", label: "Planned maintenance" },
];

/* ------------------------------------------------------------------------------- connectors */

function CredentialDialog({ connector, onClose }: { connector: Connector; onClose: () => void }) {
  const [secret, setSecret] = useState("");
  const [notAfter, setNotAfter] = useState("");
  const save = useCellMutation(
    (api) => api.integration.setCredential(connector.connector_id, secret, notAfter ? new Date(notAfter).toISOString() : null),
    { invalidate: [CONNECTORS_KEY], success: (r) => `Credential version ${r.version} stored`, onSuccess: onClose },
  );
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={`Credential for ${connector.display_name}`}
      size="md"
      footer={
        <>
          <Button variant="secondary" isDisabled={save.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={save.isPending} isDisabled={secret.length < 16} onPress={() => save.mutate(undefined)}>
            Store credential
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Banner tone="info" icon={KeyRound}>
          Write-only: the value is sealed with the cell&apos;s data key and never shown again, not even to administrators. Storing a new one rotates
          it; the previous version keeps working for the overlap window.
        </Banner>
        <TextField label="Secret" type="password" isRequired mono value={secret} onChange={setSecret} autoComplete="new-password" description="At least 16 characters." />
        <TextField label="Expires" type="datetime-local" value={notAfter} onChange={setNotAfter} description="Optional. Expiry alerts start 30 days before." />
        {save.error ? <ApiErrorView error={save.error} title="The credential was not stored" /> : null}
      </div>
    </Dialog>
  );
}

function QuarantineDialog({ connector, onClose }: { connector: Connector; onClose: () => void }) {
  const [reason, setReason] = useState("SUSPECTED_COMPROMISE");
  const q = useCellMutation((api) => api.integration.quarantine(connector.connector_id, reason), {
    invalidate: [CONNECTORS_KEY],
    success: "Connector quarantined",
    onSuccess: onClose,
  });
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !q.isPending && onClose()}
      title={`Quarantine ${connector.display_name}`}
      size="md"
      footer={
        <>
          <Button variant="secondary" isDisabled={q.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button variant="danger" pending={q.isPending} onPress={() => q.mutate(undefined)}>
            Quarantine
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">
          Its facts stop being trusted at once: high-risk decisions that depend on it fail closed, and dependants follow its disable behaviour.
          Its stored secret is cancelled, so enter it again after a release. Releasing it needs a second administrator.
        </p>
        <Select label="Reason" value={reason} onChange={setReason} options={QUARANTINE_REASONS} />
        {q.error ? <ApiErrorView error={q.error} /> : null}
      </div>
    </Dialog>
  );
}

function ReleaseDialog({ connector, onClose }: { connector: Connector; onClose: () => void }) {
  const r = useCellMutation((api, id: string) => api.integration.release(connector.connector_id, id), {
    invalidate: [CONNECTORS_KEY],
    success: "Connector released",
    onSuccess: onClose,
  });
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} title={`Release ${connector.display_name}`} size="lg" footer={<Button variant="secondary" onPress={onClose}>Close</Button>}>
      <ApprovalStep
        action="integration.connector.manage"
        resource={`integration_connector:${connector.connector_id}`}
        change="RELEASE"
        label="Release from quarantine"
        onRun={(id) => r.mutate(id)}
        pending={r.isPending}
        error={r.error}
      />
    </Dialog>
  );
}

function ConnectorsSection() {
  const connectors = useCellQuery(CONNECTORS_KEY, (api) => api.integration.connectors(), { refetchInterval: 30_000 });
  const [dialog, setDialog] = useState<{ kind: "credential" | "quarantine" | "release"; c: Connector } | null>(null);
  const columns: Column<Connector>[] = [
    { key: "name", header: "Connector", pinned: true, render: (c) => <span className="font-medium text-ink"><UserText>{c.display_name}</UserText></span>, sortValue: (c) => c.display_name },
    { key: "type", header: "Type", render: (c) => TYPES[c.connector_type] ?? c.connector_type },
    { key: "health", header: "Health", render: (c) => <StatusBadge state={c.health} kind="Connector health" size="xs" />, sortValue: (c) => c.health },
    { key: "last", header: "Last success", render: (c) => <RelativeTime value={c.last_success_at} /> },
    { key: "failures", header: "Failures", align: "end", render: (c) => c.consecutive_failures },
    {
      key: "actions",
      header: "",
      align: "end",
      render: (c) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button size="xs" variant="secondary" onPress={() => setDialog({ kind: "credential", c })}>
            Credential
          </Button>
          {c.health === "QUARANTINED" ? (
            <Button size="xs" onPress={() => setDialog({ kind: "release", c })}>
              Release
            </Button>
          ) : (
            <Button size="xs" variant="ghost" onPress={() => setDialog({ kind: "quarantine", c })}>
              Quarantine
            </Button>
          )}
        </div>
      ),
    },
  ];
  return (
    <div className="space-y-4">
      <Card padded={false}>
        <QueryView query={connectors}>
          {(r) =>
            r.items.length ? (
              <DataTable caption="Connectors" columns={columns} rows={r.items} rowKey={(c) => c.connector_id} />
            ) : (
              <EmptyState title="No connectors yet" icon={Cable}>
                A connector appears here by itself when you add an <Link className="font-medium underline" href="/admin/identity-providers">identity provider</Link> with its secret, or a
                directory sync under <Link className="font-medium underline" href="/admin/provisioning">Provisioning</Link>.
              </EmptyState>
            )
          }
        </QueryView>
      </Card>
      {dialog?.kind === "credential" ? <CredentialDialog connector={dialog.c} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "quarantine" ? <QuarantineDialog connector={dialog.c} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "release" ? <ReleaseDialog connector={dialog.c} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

/** Integrations (UX-001 §15; OVERLAY-001 §15, §24): the connections the company's sign-in and directory set up, their health, their secret and their off switch. */
export function IntegrationsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Globe}
        title="Integrations"
        description="The connections your sign-in and directory setup made: see their health, change a secret or switch one off."
        actions={
          <ButtonLink href="/admin/applications" variant="secondary">
            Applications
          </ButtonLink>
        }
      />
      <ConnectorsSection />
    </div>
  );
}
