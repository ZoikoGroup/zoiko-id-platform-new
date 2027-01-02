"use client";

import { PageHeader, Tabs } from "@zoiko/ui";

import { SignInAppsSection } from "./apps";
import { ConnectSection } from "./connect";
import { IntegrationsSection } from "./integrations";
import { SsoOverviewSection } from "./overview";
import { TrustAnchorsSection } from "./trust-anchors";

export function IdentityProvidersPage() {
  return (
    <div className="space-y-5">
      <PageHeader
        title="Identity providers"
        description="Manage external sign-in providers and applications that sign people in with Zoiko iD."
      />
      <Tabs
        label="Identity provider configuration"
        tabs={[
          { id: "overview", label: "Overview", content: <SsoOverviewSection /> },
          { id: "apps", label: "Applications", content: <SignInAppsSection /> },
          { id: "connect", label: "Connect your project", content: <ConnectSection /> },
          { id: "integrations", label: "Providers", content: <IntegrationsSection /> },
          { id: "anchors", label: "Trust anchors", content: <TrustAnchorsSection /> },
        ]}
      />
    </div>
  );
}
