"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { WebhookEndpoint } from "@zoiko/api-client";
import { Badge, Button, Card, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { ADDRESS_RULES, addressProblem, isIdentityEvent } from "./result-address-logic";
import { ENDPOINTS_KEY, EVENT_TYPES_KEY } from "./shared";

/** Where we send each result. Saving an address is enough: it is used straight away. An application (a project) can have any number of addresses and receives only its own results. */
export function ResultAddress({ appId = "", apps = [], onAppChange }: { appId?: string; apps?: { application_id: string; name: string }[]; onAppChange?: (id: string) => void }) {
  const qc = useQueryClient();
  const eps = useCellQuery(ENDPOINTS_KEY, (api) => api.webhooks.endpoints());
  const types = useCellQuery(EVENT_TYPES_KEY, (api) => api.webhooks.eventTypes());
  const [url, setUrl] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: ENDPOINTS_KEY });

  const save = useCellMutation(
    async (api, v: { url: string }) => {
      const events = (types.data?.items ?? []).map((t) => t.type).filter(isIdentityEvent);
      return api.webhooks.createEndpoint({ url: v.url.trim(), event_types: events, activate: true, ...(appId ? { application_id: appId } : {}) });
    },
    {
      success: "Saved. Results will be sent to this address.",
      onSuccess: () => {
        setUrl("");
        refresh();
      },
    },
  );
  const remove = useCellMutation((api, e: WebhookEndpoint) => api.webhooks.retireEndpoint(e.endpoint_id), { onSuccess: refresh });

  const problem = addressProblem(url);
  const ready = url.trim() !== "" && problem === null && (types.data?.items ?? []).some((t) => isIdentityEvent(t.type));

  return (
    <div className="space-y-4">
      <QueryView query={eps} loadingRows={2}>
        {(d) => {
          const mine = d.items.filter((e) => e.status !== "RETIRED" && (!e.application_id || e.application_id === appId));
          return (
            <Card title="Where should we send the results?" description="When a check ends, we send its result to these addresses, signed, so your system can act on it straight away. Add as many as you need.">
              <div className="space-y-4">
                {apps.length > 1 ? (
                  <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    Project
                    <select className="h-9 rounded-control border border-border-strong bg-surface px-3 text-sm" value={appId} onChange={(e) => onAppChange?.(e.target.value)}>
                      {apps.map((a) => (
                        <option key={a.application_id} value={a.application_id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {mine.length ? (
                  <ul className="space-y-2">
                    {mine.map((e) => (
                      <li key={e.endpoint_id} className="flex flex-wrap items-center gap-2">
                        <Badge tone={e.status === "ACTIVE" ? "ok" : "warn"}>{e.status === "ACTIVE" ? "Active" : "Not in use"}</Badge>
                        <code className="min-w-0 flex-1 break-all font-mono text-sm">{e.url}</code>
                        {!e.application_id ? <span className="text-xs text-ink-muted">all projects</span> : null}
                        <Button size="sm" variant="secondary" aria-label={`Remove ${e.url}`} pending={remove.isPending} onPress={() => remove.mutate(e)}>
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {remove.error ? <ApiErrorView error={remove.error} /> : null}
                <div className="space-y-3">
                  <TextField
                    label={mine.length ? "Add another address" : "Result address"}
                    mono
                    value={url}
                    onChange={setUrl}
                    placeholder="https://your-server.example/zoiko-id/webhook"
                    description="The full address, including the path, exactly as your server serves it."
                    errorMessage={problem ?? undefined}
                  />
                  <Button pending={save.isPending} isDisabled={!ready} onPress={() => save.mutate({ url })}>
                    Save address
                  </Button>
                  {save.error ? <ApiErrorView error={save.error} title="The address was not saved" onRetry={() => save.reset()} /> : null}
                </div>
              </div>
            </Card>
          );
        }}
      </QueryView>

      <Card title="What the address has to do">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-muted">
          {ADDRESS_RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-ink-muted">
          No server code yet? You can skip this: ask for each result from your server with the decision call, or watch the Verifications tab. A webhook is what lets a result reach you even when the person never comes back
          to your site.
        </p>
      </Card>
    </div>
  );
}
