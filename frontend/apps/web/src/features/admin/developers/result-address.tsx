"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { WebhookEndpoint } from "@zoiko/api-client";
import { Badge, Button, Card, TextField } from "@zoiko/ui";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { addressProblem, isIdentityEvent } from "./result-address-logic";
import { ENDPOINTS_KEY, EVENT_TYPES_KEY } from "./shared";

/** Where we send each result. Saving an address is enough: it is used straight away. An application (a project) can have any number of addresses and receives only its own results. */
export function ResultAddress({ appId = "", apps = [], onAppChange }: { appId?: string; apps?: { application_id: string; name: string }[]; onAppChange?: (id: string) => void }) {
  const qc = useQueryClient();
  const eps = useCellQuery(ENDPOINTS_KEY, (api) => api.webhooks.endpoints());
  const types = useCellQuery(EVENT_TYPES_KEY, (api) => api.webhooks.eventTypes());
  const [urls, setUrls] = useState([""]);
  const refresh = () => void qc.invalidateQueries({ queryKey: ENDPOINTS_KEY });

  const save = useCellMutation(
    async (api, v: { urls: string[] }) => {
      const events = (types.data?.items ?? []).map((t) => t.type).filter(isIdentityEvent);
      // one after another, and a saved one leaves the form: after a failure only the unsaved addresses are left to retry
      for (const url of v.urls) {
        await api.webhooks.createEndpoint({ url, event_types: events, activate: true, ...(appId ? { application_id: appId } : {}) });
        setUrls((all) => all.filter((u) => u.trim() !== url));
        refresh();
      }
    },
    {
      success: "Saved. Results will be sent to these addresses.",
      onSuccess: () => setUrls([""]),
    },
  );
  const remove = useCellMutation((api, e: WebhookEndpoint) => api.webhooks.retireEndpoint(e.endpoint_id), { onSuccess: refresh });

  const typed = [...new Set(urls.map((u) => u.trim()).filter(Boolean))];
  const ready = typed.length > 0 && typed.every((u) => addressProblem(u) === null) && (types.data?.items ?? []).some((t) => isIdentityEvent(t.type));
  const change = (index: number, value: string) => setUrls((all) => (all.length ? all : [""]).map((u, i) => (i === index ? value : u)));
  const boxes = urls.length ? urls : [""];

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
                  {boxes.map((url, i) => (
                    <TextField
                      key={i}
                      label={i ? `Address ${i + 1}` : mine.length ? "Add another address" : "Result address"}
                      mono
                      value={url}
                      onChange={(v) => change(i, v)}
                      placeholder="https://your-server.example/zoiko-id/webhook"
                      description={i ? undefined : "The full address, including the path, exactly as your server serves it."}
                      errorMessage={addressProblem(url) ?? undefined}
                    />
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button pending={save.isPending} isDisabled={!ready} onPress={() => save.mutate({ urls: typed })}>
                      {typed.length > 1 ? "Save addresses" : "Save address"}
                    </Button>
                    <Button variant="secondary" isDisabled={save.isPending} onPress={() => setUrls([...boxes, ""])}>
                      + One more address
                    </Button>
                  </div>
                  {save.error ? <ApiErrorView error={save.error} title="The address was not saved" onRetry={() => save.reset()} /> : null}
                </div>
              </div>
            </Card>
          );
        }}
      </QueryView>

    </div>
  );
}
