"use client";

import { Card, EmptyState, Stat } from "@zoiko/ui";
import { AppWindow, KeyRound, Network } from "lucide-react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { CLIENTS_KEY } from "@/features/onboarding/oauth-clients";

import { INTEGRATIONS_KEY } from "./integration-form";
import { summarize } from "./overview-logic";

/** Zitadel-style summary view: real counts only, split cleanly into external providers vs sign-in apps. */
export function SsoOverviewSection() {
  const integrations = useCellQuery(INTEGRATIONS_KEY, (api) => api.federation.integrations());
  const clients = useCellQuery(CLIENTS_KEY, (api) => api.integration.oauthClients());
  return (
    <QueryView query={integrations}>
      {(i) => (
        <QueryView query={clients}>
          {(c) => {
            const s = summarize(i.items, c.items);
            if (s.signIn.total + s.apps.total === 0) {
              return (
                <EmptyState icon={Network} title="No single sign-on configured yet">
                  Add an external provider on the Providers tab, or register an app on the Applications tab.
                </EmptyState>
              );
            }
            return (
              <div className="grid gap-5 lg:grid-cols-2">
                <Card
                  title={
                    <span className="inline-flex items-center gap-2">
                      <KeyRound aria-hidden className="size-4 text-brand-600" />
                      External providers
                    </span>
                  }
                  description="Sign in to Zoiko iD using an existing OpenID Connect or SAML 2.0 provider."
                >
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Stat label="Total" value={s.signIn.total} hint={`${s.signIn.active} active`} />
                    <Stat label="OpenID Connect" value={s.signIn.oidc} />
                    <Stat label="SAML 2.0" value={s.signIn.saml} />
                  </div>
                </Card>
                <Card
                  title={
                    <span className="inline-flex items-center gap-2">
                      <AppWindow aria-hidden className="size-4 text-brand-600" />
                      Applications
                    </span>
                  }
                  description="Apps configured to sign people in with Zoiko iD."
                >
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Stat label="Total" value={s.apps.total} hint={`${s.apps.active} active`} />
                    <Stat label="Browser / mobile" value={s.apps.browserOrMobile} />
                    <Stat label="Server" value={s.apps.server} />
                  </div>
                </Card>
              </div>
            );
          }}
        </QueryView>
      )}
    </QueryView>
  );
}
