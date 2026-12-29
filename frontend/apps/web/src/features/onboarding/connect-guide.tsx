"use client";

import type { IntegrationApplication, OnboardingConnection } from "@zoiko/api-client";
import { Button, ButtonLink } from "@zoiko/ui";
import { CheckCircle2, Circle } from "lucide-react";
import { useState } from "react";

import { useCellQuery } from "@/lib/cell";

export const CONNECTION_KEY = ["onboarding", "connection"];

/** This company's own addresses, for the example code. */
export function useConnection() {
  return useCellQuery(CONNECTION_KEY, (api) => api.onboarding.connection());
}

/* ------------------------------------------------------------------------------------ step 5: connect */

/**
 * The connection in plain words, for someone who has never done it. Four steps, each with a clear next action and a
 * check mark when it is done; the code is one click away and already carries this company's own addresses.
 */
export function ConnectGuide({ apps, onManage }: { apps: IntegrationApplication[]; onManage?: () => void }) {
  const connection = useConnection();
  const first = apps[0];
  const clientId = apps.find((a) => a.pep_client_id)?.pep_client_id ?? null;
  const c = connection.data;

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">
        Your application asks Zoiko iD <em>&ldquo;may this person do this?&rdquo;</em> before it lets something happen. In shadow your
        current system still decides: <strong>nothing changes for your users</strong>.
      </p>
      <ol className="space-y-3">
        <Item done={apps.length > 0} title="Tell us about your application">
          {apps.length > 0 ? (
            <>{apps.length === 1 ? `"${first?.name}" is registered.` : `${apps.length} applications are registered.`}</>
          ) : (
            <>Give it a name and say which details it will always send with each question.</>
          )}
          {onManage ? (
            <Button size="sm" variant="secondary" className="mt-2" onPress={onManage}>
              {apps.length > 0 ? "Manage applications" : "Register an application"}
            </Button>
          ) : (
            <ButtonLink href="/admin/applications" size="sm" variant="secondary" className="mt-2">
              {apps.length > 0 ? "Manage applications" : "Register an application"}
            </ButtonLink>
          )}
        </Item>
        <Item done={Boolean(clientId)} title="Give it a key to identify itself">
          {clientId ? (
            <>
              Its key (client id) is <code className="rounded bg-sunken px-1 font-mono text-xs">{clientId}</code>. Your application uses it to
              prove who it is.
            </>
          ) : (
            <>Once the application is registered, it gets a key here. Keep its secret safe: we never show it again.</>
          )}
        </Item>
        <Item done={false} title="Send us each access question">
          Add a few lines to your application. Copy the example below and fill in the parts in capitals.
          <Snippets evaluationUrl={c?.evaluation_url} tokenUrl={c?.token_url} clientId={clientId} />
        </Item>
        <Item done={false} title="Start shadow">
          Start shadow (step 7). Zoiko iD answers your application&rsquo;s questions without enforcing anything.
        </Item>
      </ol>
    </div>
  );
}

function Item({ done, title, children }: { done: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      {done ? <CheckCircle2 aria-label="Done" className="mt-0.5 size-6 shrink-0 text-ok-600" /> : <Circle aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-subtle" />}
      <div className="min-w-0 text-sm text-ink-muted">
        <p className="font-medium text-ink">{title}</p>
        <div className="mt-0.5">{children}</div>
      </div>
    </li>
  );
}

/* A ready-to-copy example with this company's own addresses filled in. Three languages, one click each. */
const LANGS = ["curl", "Node.js", "Python"] as const;

function Snippets({ evaluationUrl, tokenUrl, clientId }: { evaluationUrl?: string; tokenUrl?: string; clientId: string | null }) {
  const [lang, setLang] = useState<(typeof LANGS)[number]>("curl");
  const [copied, setCopied] = useState(false);
  const eval_ = evaluationUrl ?? "https://YOUR-ZOIKO-API/access/v1/evaluation";
  const code = snippet(lang, eval_, tokenUrl ?? "https://YOUR-ZOIKO-API/oauth2/token", clientId ?? "YOUR_APPLICATION_KEY");
  return (
    <details className="mt-2 rounded-md border border-border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-brand-700">Show the example code</summary>
      <div className="border-t border-border p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2" role="tablist" aria-label="Language">
          {LANGS.map((l) => (
            <Button key={l} size="xs" variant={l === lang ? "primary" : "secondary"} onPress={() => setLang(l)}>
              {l}
            </Button>
          ))}
          <Button
            size="xs"
            variant="secondary"
            onPress={() => {
              void navigator.clipboard?.writeText(code).then(() => setCopied(true));
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <pre className="max-h-72 overflow-auto rounded-md bg-sunken p-3 text-xs leading-5">
          <code>{code}</code>
        </pre>
        <p className="mt-2 text-xs text-ink-subtle">
          Ask once per protected action. Add every detail you
          listed when you registered the application, for example <code>purpose</code>.
        </p>
      </div>
    </details>
  );
}

function snippet(lang: (typeof LANGS)[number], url: string, tokenUrl: string, clientId: string): string {
  const body = `{ "subject":  { "type": "principal", "id": "WHO_IS_ASKING" },
  "action":   { "name": "THE_ACTION" },
  "resource": { "type": "document", "id": "WHAT_THEY_WANT" },
  "context":  { "purpose": "WHY" } }`;
  const note = `Step 1: get an access token for client "${clientId}" from ${tokenUrl}
(client credentials; prove who you are with the key pair you registered).`;
  if (lang === "curl")
    return `# ${note.replaceAll("\n", "\n# ")}
# Step 2: ask the question
curl -X POST ${url} \\
  -H "Authorization: Bearer $ACCESS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${body.replaceAll("\n", " ")}'`;
  if (lang === "Node.js")
    return `// ${note.replaceAll("\n", "\n// ")}
// Step 2: ask the question
const res = await fetch("${url}", {
  method: "POST",
  headers: { Authorization: \`Bearer \${accessToken}\`, "Content-Type": "application/json" },
  body: JSON.stringify(${body}),
});
const { decision, context } = await res.json(); // decision is true only for ALLOW`;
  return `# ${note.replaceAll("\n", "\n# ")}
# Step 2: ask the question
import requests
r = requests.post("${url}",
    headers={"Authorization": f"Bearer {access_token}"},
    json=${body.replaceAll("{", "{").replaceAll("}", "}")})
decision = r.json()["decision"]  # True only for ALLOW`;
}

export type { OnboardingConnection };
