"use client";

import { Card, EmptyState, Stat } from "@zoiko/ui";
import { CheckCircle2, Circle, Network } from "lucide-react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { CLIENTS_KEY } from "@/features/onboarding/oauth-clients";

import { INTEGRATIONS_KEY } from "./integration-form";
import { summarize } from "./overview-logic";

const CHECKLIST = [
  { key: "create", label: "Create an application", detail: "Register a browser, mobile, or server app on the Applications tab." },
  { key: "connect", label: "Connect your project", detail: "Pick your tool and copy the ready-to-use settings into your app." },
  { key: "test", label: "Test sign-in", detail: "Try signing in and signing out in Dev and Test before going live." },
  { key: "approve", label: "Ask for approval", detail: "Submit your app for staff review so people can sign in." },
] as const;

/** One place to see both directions of single sign-on for this workspace, with counts from the real records. */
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
              return <EmptyState icon={Network} title="No single sign-on yet">Add a company sign-in, or an app that signs people in with Zoiko iD.</EmptyState>;
            }
            const hasApp = s.apps.total > 0;
            return (
              <div className="space-y-5">
                <Card title="Company sign-in" description="Your people enter Zoiko iD with their own company login.">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Stat label="Providers" value={s.signIn.total} hint={`${s.signIn.active} active`} />
                    <Stat label="OpenID Connect" value={s.signIn.oidc} />
                    <Stat label="SAML" value={s.signIn.saml} />
                  </div>
                </Card>
                <Card title="Apps that sign in with Zoiko iD" description="Other apps let people sign in with their Zoiko iD.">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Stat label="Apps" value={s.apps.total} hint={`${s.apps.active} active`} />
                    <Stat label="Browser or mobile" value={s.apps.browserOrMobile} />
                    <Stat label="Server" value={s.apps.server} />
                  </div>
                </Card>
                <Card title="Getting started" description="Follow these four steps to launch Sign in with Zoiko iD for your app.">
                  <ol className="divide-y divide-border">
                    {CHECKLIST.map((step, idx) => {
                      const done = step.key === "create" && hasApp;
                      return (
                        <li key={step.key} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                          {done ? (
                            <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-ok-solid" />
                          ) : (
                            <Circle aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-subtle" />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-ink">
                              {idx + 1}. {step.label}
                              {done ? <span className="ml-2 text-xs font-semibold text-ok-fg">Done</span> : null}
                            </p>
                            <p className="text-xs text-ink-muted">{step.detail}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </Card>
              </div>
            );
          }}
        </QueryView>
      )}
    </QueryView>
  );
}
