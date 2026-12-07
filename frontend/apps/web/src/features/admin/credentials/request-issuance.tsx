"use client";

import { Button, CopyId, DataTable, Dialog, EmptyState, type Column } from "@zoiko/ui";
import type { CredentialConfigurationItem } from "@zoiko/api-client";
import { Wallet } from "lucide-react";

import { useCellQuery } from "@/lib/cell";

import { AdminQueryView } from "../identity-providers/shared";
import { CONFIGURATIONS_KEY } from "./configurations";

/**
 * Issuance in this cell is wallet-driven (OpenID4VCI): a wallet obtains a credential from an active configuration, and nothing is
 * issued from the console. This dialog shows what a wallet can request, so a person asking for issuance knows which configuration to name.
 */
export function RequestIssuanceDialog({ onClose }: { onClose: () => void }) {
  const configs = useCellQuery(CONFIGURATIONS_KEY, (api) => api.credentials.configurations());

  const columns: Column<CredentialConfigurationItem>[] = [
    { key: "type", header: "Credential type", pinned: true, render: (c) => <span className="break-all font-mono text-xs">{c.credential_type}</span> },
    { key: "format", header: "Format", render: (c) => <span className="font-mono text-xs">{c.format}</span> },
    { key: "claims", header: "Required claims", render: (c) => c.required_claims.join(", ") || "—" },
    { key: "id", header: "Configuration", render: (c) => <CopyId value={c.configuration_id} label="configuration" /> },
  ];

  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} title="Request issuance" size="lg">
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">
          A wallet obtains a credential from an active configuration. Nothing is issued from this console, and an issuance request never carries a document or a personal
          identifier. Give the wallet holder the configuration below.
        </p>
        <AdminQueryView query={configs}>
          {(r) => {
            const active = r.items.filter((c) => c.status === "ACTIVE");
            return active.length ? (
              <DataTable caption="Configurations a wallet can request" columns={columns} rows={active} rowKey={(c) => c.configuration_id} />
            ) : (
              <EmptyState icon={Wallet} title="No active configuration">
                Activate a credential configuration under Configurations before a wallet can request issuance.
              </EmptyState>
            );
          }}
        </AdminQueryView>
        <div className="flex justify-end">
          <Button variant="secondary" onPress={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
