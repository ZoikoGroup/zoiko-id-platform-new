"use client";

import type {
  Connector,
  ConnectorAuthProfile,
  ConnectorCapability,
  ConnectorType,
} from "@zoiko/api-client";
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  Checkbox,
  Code,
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
import { Cable, Globe, KeyRound, Plus } from "lucide-react";
import { useState } from "react";

import { missingFeature } from "@/components/plan-notice-logic";
import { ApiErrorView, QueryView, UpgradeAsk, useCellMutation, useCellQuery } from "@/lib/cell";

import { ApprovalStep } from "./shared";
import { UserText } from "@/lib/user-text";

const CONNECTORS_KEY = ["integration", "connectors"];

const TYPES: { id: ConnectorType; label: string; prefix?: string }[] = [
  { id: "OIDC_IDP", label: "OpenID Connect identity provider", prefix: "federation_connection:" },
  { id: "SAML_IDP", label: "SAML identity provider", prefix: "federation_connection:" },
  { id: "SCIM", label: "SCIM directory", prefix: "provisioning_source:" },
  { id: "HRIS", label: "HR system (HRIS)", prefix: "provisioning_source:" },
  { id: "SIGNALS", label: "Shared signals (SSF)" },
  { id: "WEBHOOK", label: "Webhook" },
  { id: "DIRECTORY", label: "Directory lookup" },
];
const CAPABILITIES: { id: ConnectorCapability; label: string }[] = [
  { id: "AUTHN", label: "Sign-in" },
  { id: "PROVISIONING", label: "Provisioning" },
  { id: "GROUPS", label: "Groups" },
  { id: "HR_LIFECYCLE", label: "HR lifecycle" },
  { id: "SIGNALS", label: "Security signals" },
  { id: "WEBHOOK", label: "Webhooks" },
  { id: "DIRECTORY_LOOKUP", label: "Directory lookup" },
];
const AUTH: { id: ConnectorAuthProfile; label: string }[] = [
  { id: "OAUTH_CLIENT", label: "OAuth client" },
  { id: "MTLS", label: "Mutual TLS" },
  { id: "WORKLOAD_IDENTITY", label: "Workload identity" },
  { id: "SECRET", label: "Shared secret" },
];
const QUARANTINE_REASONS = [
  { id: "SUSPECTED_COMPROMISE", label: "Suspected compromise" },
  { id: "CONFIGURATION_DRIFT", label: "Configuration drift" },
  { id: "DATA_QUALITY", label: "Data quality problem" },
  { id: "MAINTENANCE", label: "Planned maintenance" },
];

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

/* ------------------------------------------------------------------------------- connectors */

function RegisterConnector({ onClose }: { onClose: () => void }) {
  const [type, setType] = useState<ConnectorType>("OIDC_IDP");
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [caps, setCaps] = useState<ConnectorCapability[]>(["AUTHN"]);
  const [auth, setAuth] = useState<ConnectorAuthProfile>("OAUTH_CLIENT");
  const [fresh, setFresh] = useState("");
  const prefix = TYPES.find((t) => t.id === type)?.prefix;
  const create = useCellMutation(
    (api) =>
      api.integration.createConnector({
        connector_type: type,
        display_name: name.trim(),
        source_ref: source.trim() || null,
        capabilities: caps,
        auth_profile: auth,
        freshness_minutes: fresh ? Number(fresh) : null,
      }),
    { invalidate: [CONNECTORS_KEY], success: "Connector registered", onSuccess: onClose },
  );
  const sourceOk = !prefix || source.trim().startsWith(prefix);
  const freshOk = !fresh || (/^\d+$/.test(fresh) && Number(fresh) >= 1 && Number(fresh) <= 10080);
  const valid = name.trim() && caps.length && sourceOk && freshOk;
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !create.isPending && onClose()}
      title="Register a connector"
      description="A system Zoiko iD takes identity facts from: an identity provider, directory, HR system or signal stream."
      size="lg"
      footer={
        <>
          <Button variant="secondary" isDisabled={create.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button pending={create.isPending} isDisabled={!valid} onPress={() => create.mutate(undefined)}>
            Register
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Type" value={type} onChange={(v) => setType(v as ConnectorType)} options={TYPES} />
          <TextField label="Name" isRequired value={name} onChange={setName} placeholder="Okta workforce" />
        </div>
        <TextField
          label="Source"
          mono
          isRequired={!!prefix}
          value={source}
          onChange={setSource}
          placeholder={prefix ? `${prefix}<id>` : "optional"}
          description={
            prefix ? (
              <>
                The {prefix === "federation_connection:" ? "identity provider connection" : "provisioning source"} it represents, as{" "}
                <Code>{`${prefix}<id>`}</Code>. Create it first under {prefix === "federation_connection:" ? "Identity providers" : "Provisioning"}.
              </>
            ) : undefined
          }
          errorMessage={source && !sourceOk ? `Must start with ${prefix}` : undefined}
        />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-ink">What it provides</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {CAPABILITIES.map((c) => (
              <Checkbox key={c.id} isSelected={caps.includes(c.id)} onChange={() => setCaps((l) => toggle(l, c.id))}>
                {c.label}
              </Checkbox>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="How Zoiko iD authenticates to it" value={auth} onChange={(v) => setAuth(v as ConnectorAuthProfile)} options={AUTH} />
          <TextField
            label="Freshness (minutes)"
            inputMode="numeric"
            value={fresh}
            onChange={setFresh}
            description="How old its facts may be before high-risk decisions fail closed. Default by type."
            errorMessage={!freshOk ? "1 to 10080 minutes." : undefined}
          />
        </div>
        {create.error ? <ApiErrorView error={create.error} title="The connector was not registered" /> : null}
      </div>
    </Dialog>
  );
}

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
          Releasing it later needs a second administrator.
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

/** Registering a provider is free on every plan; signing people in through it is Enterprise SSO, which some plans do not include. Said here, before anyone sets it up. */
function SsoPlanNote() {
  const view = useCellQuery(["billing", "effective"], (api) => api.billing.effective());
  const f = missingFeature("/admin/identity-providers", view.data);
  if (!f) return null;
  return (
    <Banner tone="info" title="Registering a provider works on your plan. Signing people in through it does not.">
      <span className="block">
        Signing people in through an identity provider is {f.name}, which your plan does not include. You can register the provider now and use it once your plan includes it.
      </span>
      <span className="mt-2 block">
        <UpgradeAsk reason={`${f.name} is not part of your plan.`} />
      </span>
    </Banner>
  );
}

function ConnectorsSection() {
  const connectors = useCellQuery(CONNECTORS_KEY, (api) => api.integration.connectors(), { refetchInterval: 30_000 });
  const [adding, setAdding] = useState(false);
  const [dialog, setDialog] = useState<{ kind: "credential" | "quarantine" | "release"; c: Connector } | null>(null);
  const columns: Column<Connector>[] = [
    { key: "name", header: "Connector", pinned: true, render: (c) => <span className="font-medium text-ink"><UserText>{c.display_name}</UserText></span>, sortValue: (c) => c.display_name },
    { key: "type", header: "Type", render: (c) => TYPES.find((t) => t.id === c.connector_type)?.label ?? c.connector_type },
    { key: "health", header: "Health", render: (c) => <StatusBadge state={c.health} kind="Connector health" size="xs" />, sortValue: (c) => c.health },
    { key: "fresh", header: "Fresh until", render: (c) => <RelativeTime value={c.fresh_until} /> },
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
      <SsoPlanNote />
      <div className="flex justify-end">
        <Button icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
          Register connector
        </Button>
      </div>
      <Card padded={false}>
        <QueryView query={connectors}>
          {(r) =>
            r.items.length ? (
              <DataTable caption="Connectors" columns={columns} rows={r.items} rowKey={(c) => c.connector_id} />
            ) : (
              <EmptyState title="No connectors yet" icon={Cable}>
                Register the identity provider, directory or HR system your company already uses.
              </EmptyState>
            )
          }
        </QueryView>
      </Card>
      {adding ? <RegisterConnector onClose={() => setAdding(false)} /> : null}
      {dialog?.kind === "credential" ? <CredentialDialog connector={dialog.c} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "quarantine" ? <QuarantineDialog connector={dialog.c} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "release" ? <ReleaseDialog connector={dialog.c} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

/** Integrations (UX-001 §15; OVERLAY-001 §11, §14-15, §24): connectors and their health, write-only
 * credentials. */
export function IntegrationsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Globe}
        title="Integrations"
        description="The systems your company already runs and how Zoiko iD connects to them."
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
