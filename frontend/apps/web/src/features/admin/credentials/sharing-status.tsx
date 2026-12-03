"use client";

import { Banner, Card, Tabs } from "@zoiko/ui";
import { Share2 } from "lucide-react";

import { useCellQuery } from "@/lib/cell";

import { AdminQueryView } from "../identity-providers/shared";
import { AssuranceSection } from "./assurance";
import { ConfigurationsSection } from "./configurations";
import { DossierSection } from "./dossier";
import { INVENTORY_KEY, STATES } from "./inventory-logic";
import { IssuerTrustSection } from "./issuer-trust";
import { RegistrySection } from "./registry";
import { RelyingPartiesSection } from "./relying-parties";

/** Where credentials are accepted and how their status stands: the status breakdown, then the trust and sharing records behind it. */
export function SharingStatusSection() {
  const inventory = useCellQuery([...INVENTORY_KEY, "status"], (api) => api.credentials.inventory({ page_size: 1 }));

  return (
    <div className="space-y-6">
      <Banner tone="info" icon={Share2}>
        Status is published to the lists verifiers check. Credentials are shared only with relying parties registered for a purpose, and only the claims that registration allows.
      </Banner>
      <Card title="Status">
        <AdminQueryView query={inventory}>
          {(d) => (
            <ul aria-label="Credentials by state" className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {STATES.map((s) => (
                <li key={s} className="rounded-card border border-border bg-canvas/50 p-3">
                  <div className="tabular text-2xl font-semibold text-ink">{d.summary.by_state[s]}</div>
                  <div className="text-xs font-medium uppercase tracking-wide text-ink-muted">{s}</div>
                </li>
              ))}
            </ul>
          )}
        </AdminQueryView>
      </Card>
      <Tabs
        label="Sharing and status records"
        tabs={[
          { id: "rps", label: "Relying parties", content: <RelyingPartiesSection /> },
          { id: "trust", label: "Issuer trust", content: <IssuerTrustSection /> },
          { id: "configurations", label: "Configurations", content: <ConfigurationsSection /> },
          { id: "registry", label: "Trust registry", content: <RegistrySection /> },
          { id: "dossier", label: "Person dossier", content: <DossierSection /> },
          { id: "assurance", label: "Assurance", content: <AssuranceSection /> },
        ]}
      />
    </div>
  );
}
