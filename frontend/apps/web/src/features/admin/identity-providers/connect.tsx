"use client";

import type { OAuthClientRecord } from "@zoiko/api-client";
import { Banner, Button, Card, EmptyState, RadioCards, Select } from "@zoiko/ui";
import { Check, Copy, PlugZap } from "lucide-react";
import { useState } from "react";

import { QueryView, useCellQuery } from "@/lib/cell";
import { connectionConfig, download } from "@/features/onboarding/client-keys";
import { CLIENTS_KEY } from "@/features/onboarding/oauth-clients";

import { guideFor, TOOLS, type ToolId } from "./connect-logic";
import { isSignInApp } from "./overview-logic";

function CopyBtn({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function onCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard may be blocked in non-HTTPS contexts */
    }
  }
  return (
    <button
      type="button"
      onClick={() => void onCopy()}
      aria-label={`Copy ${label}`}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      {copied ? <Check aria-hidden className="size-3.5 text-ok-solid" /> : <Copy aria-hidden className="size-3.5" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/** Saves the application's connection file. It holds no secret, so it can be downloaded again at any time. */
export function DownloadConnectionFile({ app }: { app: OAuthClientRecord }) {
  const connection = useCellQuery(["onboarding", "connection"], (api) => api.onboarding.connection());
  return (
    <div className="space-y-1.5">
      <Button
        variant="secondary"
        size="sm"
        isDisabled={!connection.data}
        onPress={() =>
          connection.data &&
          download(
            "zoiko-id-connection.json",
            JSON.stringify(
              connectionConfig({
                issuer: connection.data.api_base,
                clientId: app.client_id,
                clientType: app.client_type,
                redirectUris: app.redirect_uris,
                scopes: app.scopes,
                keyId: app.client_type === "CONFIDENTIAL" ? app.key_ids[0] : undefined,
              }),
              null,
              2,
            ),
          )
        }
      >
        Download connection file
      </Button>
      <p className="text-xs text-ink-muted">
        Safe to download again at any time: it has no secret in it.
        {app.client_type === "CONFIDENTIAL" ? " The private key is not kept by Zoiko iD and cannot be downloaded again. If you lost it, make a new application." : ""}
      </p>
    </div>
  );
}

/** "Connect your project": pick the application, say which tool you use, and get the matching steps with your own settings filled in. */
export function ConnectSection() {
  const clients = useCellQuery(CLIENTS_KEY, (api) => api.integration.oauthClients());
  const connection = useCellQuery(["onboarding", "connection"], (api) => api.onboarding.connection());
  const [clientId, setClientId] = useState("");
  const [toolId, setToolId] = useState<ToolId>("node");

  return (
    <QueryView query={clients}>
      {(r) => {
        const apps = r.items.filter((c) => isSignInApp(c) && c.status === "ACTIVE");
        if (!apps.length) {
          return (
            <EmptyState icon={PlugZap} title="No application to connect yet">
              Add an application on the Applications tab first. Then come back here for the steps.
            </EmptyState>
          );
        }
        const app = apps.find((a) => a.client_id === clientId) ?? apps[0]!;
        const tool = TOOLS.find((t) => t.id === toolId)!;
        const guide = connection.data
          ? guideFor(toolId, { clientId: app.client_id, issuer: connection.data.api_base, redirectUri: app.redirect_uris[0] ?? "", kind: tool.kind })
          : null;
        const mismatch = app.client_type !== tool.kind;
        return (
          <div className="space-y-5">
            <Card title="Which application, and which tool?" description="The steps below carry this application's own settings. Nothing here is secret.">
              <div className="space-y-4">
                <Select
                  label="Application"
                  value={app.client_id}
                  onChange={setClientId}
                  options={apps.map((a) => ({ id: a.client_id, label: `${a.client_id} (${a.client_type === "PUBLIC" ? "browser or mobile" : "server"})` }))}
                />
                <DownloadConnectionFile app={app} />
                <RadioCards
                  label="What do you build it with?"
                  columns={3}
                  value={toolId}
                  onChange={(v) => setToolId(v as ToolId)}
                  options={TOOLS.map((t) => ({ id: t.id, label: t.label, description: t.where }))}
                />
              </div>
            </Card>
            {mismatch ? (
              <Banner tone="warn" title="This application is the wrong kind for this tool">
                {tool.label} should be registered as a {tool.kind === "PUBLIC" ? "browser or mobile app" : "server application"}, but this one is a{" "}
                {app.client_type === "PUBLIC" ? "browser or mobile app" : "server application"}. Add a new application of the right kind.
              </Banner>
            ) : null}
            {guide ? (
              <Card title={`Connect ${tool.label}`}>
                <div className="space-y-4">
                  <ol className="list-decimal space-y-1 pl-5 text-sm text-ink">
                    {guide.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                  {guide.code ? (
                    <div className="overflow-hidden rounded-card border border-slate-800 bg-code-bg text-code-fg">
                      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
                        <span className="font-mono text-xs text-slate-300">{guide.code.name}</span>
                        <CopyBtn value={guide.code.text} label={guide.code.name} />
                      </div>
                      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">{guide.code.text}</pre>
                    </div>
                  ) : null}
                  <div>
                    <p className="mb-1.5 text-sm font-medium text-ink">Settings</p>
                    <dl className="divide-y divide-border rounded-card border border-border text-sm">
                      {guide.settings.map(([k, v]) => (
                        <div key={k} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0 flex-1 sm:grid sm:grid-cols-3 sm:gap-2">
                            <dt className="text-ink-muted">{k}</dt>
                            <dd className="select-all break-all font-mono text-xs text-ink sm:col-span-2">{v}</dd>
                          </div>
                          <CopyBtn value={v} label={k} />
                        </div>
                      ))}
                    </dl>
                  </div>
                  {guide.note ? <Banner tone="info">{guide.note}</Banner> : null}
                </div>
              </Card>
            ) : (
              <QueryView query={connection}>{() => null}</QueryView>
            )}
          </div>
        );
      }}
    </QueryView>
  );
}
