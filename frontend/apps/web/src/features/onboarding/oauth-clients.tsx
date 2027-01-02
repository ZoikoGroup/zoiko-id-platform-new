"use client";

import type { OAuthClientCreate, OAuthClientRecord, OAuthClientType } from "@zoiko/api-client";
import { Banner, Button, Card, Checkbox, DataTable, Dialog, EmptyState, RadioCards, StatusBadge, TextField, type Column } from "@zoiko/ui";
import { KeyRound, Plus } from "lucide-react";
import { useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

import { TOOLS, type ToolId } from "@/features/admin/identity-providers/connect-logic";

import { connectionConfig, download, makeKeyPair, type MadeKey } from "./client-keys";
import { stepProblem, typeForTool, WIZARD_STEPS, type WizardState } from "./wizard-logic";

export const CLIENTS_KEY = ["integration", "oauth-clients"];

const SCOPES: { id: string; label: string; hint: string }[] = [
  { id: "openid", label: "Sign people in", hint: "Always included." },
  { id: "email", label: "See the person's email", hint: "The person can decline it on the consent page." },
  { id: "verification:read", label: "Read verification results", hint: "See whether a person is verified." },
  { id: "verification:execute", label: "Start verifications", hint: "Ask Zoiko iD to verify a person." },
  { id: "presentation:request", label: "Request credentials", hint: "Ask a person to present a credential." },
];

/** One URL per line in the form's redirect box. */
export function lines(v: string): string[] {
  return v
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

const NOT_A_KEY = 'That is not a JSON key. Paste a JWK Set that looks like {"keys": [ … ]}.';

/** A pasted JWK Set, or a single JWK (wrapped), or the reason it cannot be read. */
export function parseKeys(v: string): { keys: Record<string, unknown>[] } | string {
  try {
    const j = JSON.parse(v) as unknown;
    if (j && typeof j === "object" && Array.isArray((j as { keys?: unknown }).keys)) return j as { keys: Record<string, unknown>[] };
    if (j && typeof j === "object" && "kty" in j) return { keys: [j as Record<string, unknown>] };
  } catch {
    /* fall through to the message */
  }
  return NOT_A_KEY;
}

/** The body's optional sign-in fields: after-sign-out addresses, and the app's reason for asking for email (only when it asks). */
export function signInExtras(scopes: string[], afterSignOut: string, emailWhy: string): Pick<OAuthClientCreate, "post_logout_redirect_uris" | "claim_purposes"> {
  const out: Pick<OAuthClientCreate, "post_logout_redirect_uris" | "claim_purposes"> = {};
  const back = lines(afterSignOut);
  if (back.length > 0) out.post_logout_redirect_uris = back;
  if (scopes.includes("email") && emailWhy.trim()) out.claim_purposes = { email: emailWhy.trim() };
  return out;
}

export function CreateClient({ onClose, initialTool }: { onClose: () => void; initialTool?: ToolId }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [tool, setTool] = useState<ToolId | null>(initialTool ?? null);
  const [type, setType] = useState<OAuthClientType>(initialTool ? typeForTool(initialTool, "PUBLIC") : "PUBLIC");
  const [redirects, setRedirects] = useState("");
  const [afterSignOut, setAfterSignOut] = useState("");
  const [emailWhy, setEmailWhy] = useState("");
  const [scopes, setScopes] = useState<string[]>(["openid"]);
  const [keys, setKeys] = useState("");
  const [keyError, setKeyError] = useState<string | undefined>();
  const [created, setCreated] = useState<OAuthClientRecord | null>(null);
  const [made, setMade] = useState<MadeKey | null>(null);
  const connection = useCellQuery(["onboarding", "connection"], (api) => api.onboarding.connection());
  const create = useCellMutation((api, body: OAuthClientCreate) => api.integration.createOauthClient(body), {
    invalidate: [CLIENTS_KEY],
    success: "Application created",
    onSuccess: (c) => setCreated(c),
  });

  const state: WizardState = { name, tool, type, redirects, keys, scopes, emailWhy };
  const problem = stepProblem(step, state);
  const last = step === WIZARD_STEPS.length - 1;

  function submit() {
    setKeyError(undefined);
    let jwks: OAuthClientCreate["jwks"] = null;
    if (type === "CONFIDENTIAL") {
      const parsed = parseKeys(keys);
      if (typeof parsed === "string") {
        setStep(1);
        return setKeyError(parsed);
      }
      jwks = parsed;
    }
    create.mutate({ name: name.trim(), client_type: type, redirect_uris: lines(redirects), scopes, jwks, ...signInExtras(scopes, afterSignOut, emailWhy) });
  }
  function next() {
    if (problem) return;
    if (step === 1 && type === "CONFIDENTIAL") {
      const parsed = parseKeys(keys);
      if (typeof parsed === "string") return setKeyError(parsed);
      setKeyError(undefined);
    }
    setStep(step + 1);
  }

  if (created) {
    return (
      <Dialog
        isOpen
        onOpenChange={(o) => !o && onClose()}
        title="Your client ID"
        description="Give this to your developers. There is no secret to keep."
        footer={<Button onPress={onClose}>Done</Button>}
      >
        <div className="space-y-4">
          <p className="select-all rounded-card border border-border bg-surface-muted p-3 font-mono text-sm text-ink" data-testid="new-client-id">
            {created.client_id}
          </p>
          <Banner tone="info" title="Why there is no secret">
            {created.client_type === "PUBLIC"
              ? "Browser and mobile apps sign in with PKCE, which proves each sign-in without a stored secret."
              : "Your server proves itself by signing a short-lived token with the private key you kept. Zoiko iD only holds the public half."}
          </Banner>
          <div className="space-y-2">
            <p className="text-sm font-medium text-ink">Connect your app</p>
            <div className="flex flex-wrap gap-2">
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
                        clientId: created.client_id,
                        clientType: created.client_type,
                        redirectUris: created.redirect_uris,
                        scopes: created.scopes,
                        keyId: made?.kid,
                      }),
                      null,
                      2,
                    ),
                  )
                }
              >
                Download connection file
              </Button>
              {made ? (
                <Button variant="secondary" size="sm" onPress={() => download("private-key.pem", made.privateKeyPem, "application/x-pem-file")}>
                  Download private key
                </Button>
              ) : null}
            </div>
            {made ? (
              <Banner tone="warn" title="Keep the private key safe">
                Keep the private key safe. We cannot show it again.
              </Banner>
            ) : null}
            <p className="text-xs text-ink-subtle">
              The connection file holds no secret.
            </p>
          </div>
          <p className="text-sm text-ink-muted">
            To enforce access decisions, use this ID as the <strong>enforcement point client ID</strong> when you register the application.
          </p>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !create.isPending && onClose()}
      title="New application"
      description={`Step ${step + 1} of ${WIZARD_STEPS.length}: ${WIZARD_STEPS[step]}`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" isDisabled={create.isPending} onPress={step === 0 ? onClose : () => setStep(step - 1)}>
            {step === 0 ? "Cancel" : "Back"}
          </Button>
          {last ? (
            <Button pending={create.isPending} onPress={submit}>
              Create application
            </Button>
          ) : (
            <Button isDisabled={problem !== null} onPress={next}>
              Continue
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <ol className="flex gap-1.5" aria-label="Steps">
          {WIZARD_STEPS.map((label, i) => (
            <li key={label} aria-current={i === step ? "step" : undefined} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-brand-600" : "bg-sunken"}`} title={label} />
          ))}
        </ol>
        {step === 0 ? (
          <>
            <TextField
              label="Application name"
              isRequired
              value={name}
              onChange={setName}
              placeholder="Payroll web app"
              description="Becomes the start of the client ID, so it is easy to recognise."
            />
            <RadioCards
              label="What do you build it with?"
              columns={3}
              value={tool ?? ""}
              onChange={(v) => {
                setTool(v as ToolId);
                setType(typeForTool(v as ToolId, type));
              }}
              options={TOOLS.map((t) => ({ id: t.id, label: t.label, description: t.where }))}
            />
            {tool === "other" ? (
              <RadioCards
                label="What kind of application is it?"
                value={type}
                onChange={(v) => setType(v as OAuthClientType)}
                options={[
                  { id: "PUBLIC", label: "Browser or mobile app", description: "Runs on the person's device. Signs in with PKCE." },
                  { id: "CONFIDENTIAL", label: "Server application", description: "Runs on your servers and holds a private key." },
                ]}
              />
            ) : tool ? (
              <p className="text-sm text-ink-muted">
                This will be registered as a {type === "PUBLIC" ? "browser or mobile app" : "server application"}.
              </p>
            ) : null}
          </>
        ) : null}
        {step === 1 ? (
          type === "PUBLIC" ? (
            <Banner tone="info" title="Nothing to set up here">
              A browser or mobile app proves each sign-in with PKCE. It has no secret and no key to keep.
            </Banner>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-ink-muted">Your server proves itself with a private key that only you keep. Zoiko iD holds the public half.</p>
              <Button
                variant="secondary"
                size="sm"
                icon={<KeyRound aria-hidden className="size-4" />}
                onPress={() =>
                  void makeKeyPair().then((k) => {
                    setMade(k);
                    setKeys(JSON.stringify(k.publicKeySet, null, 2));
                    setKeyError(undefined);
                  })
                }
              >
                {made ? "Make a different key pair" : "Make a key pair for me"}
              </Button>
              {made ? (
                <Banner tone="info">
                  A key pair was made in your browser. Only the public half is filled in below. You can download the private key after you create the application.
                </Banner>
              ) : null}
              <TextField
                label="Public key (JWK Set)"
                isRequired
                multiline
                rows={5}
                mono
                value={keys}
                onChange={setKeys}
                errorMessage={keyError}
                placeholder='{"keys": [{"kty": "EC", "crv": "P-256", "kid": "key-1", "x": "…", "y": "…"}]}'
                description="The public half only. Never paste a private key: it will be refused."
              />
            </div>
          )
        ) : null}
        {step === 2 ? (
          <>
            <TextField
              label="Return addresses"
              isRequired
              multiline
              rows={3}
              mono
              value={redirects}
              onChange={setRedirects}
              placeholder="https://app.example.com/callback"
              description="One per line, exact addresses. People are sent back here after signing in. Use https. Testing on your own computer? Plain http is allowed only for 127.0.0.1, for example http://127.0.0.1:4001/callback."
            />
            <TextField
              label="After sign-out URLs"
              multiline
              rows={2}
              mono
              value={afterSignOut}
              onChange={setAfterSignOut}
              placeholder="https://app.example.com/signed-out"
              description="Optional. One per line. After a person signs out, they are sent back only to one of these exact addresses. Without one, they see Zoiko iD's own signed-out page."
            />
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-ink">What may it ask for?</legend>
              {SCOPES.map((s) => (
                <Checkbox
                  key={s.id}
                  isDisabled={s.id === "openid"}
                  isSelected={scopes.includes(s.id)}
                  onChange={() => setScopes((l) => (l.includes(s.id) ? l.filter((x) => x !== s.id) : [...l, s.id]))}
                >
                  {s.label} <span className="text-xs text-ink-subtle">{s.hint}</span>
                </Checkbox>
              ))}
            </fieldset>
            {scopes.includes("email") ? (
              <TextField
                label="Why does your app need the email address?"
                isRequired
                value={emailWhy}
                onChange={setEmailWhy}
                placeholder="Send payslips"
                description="Shown to the person on the consent page, in your words."
              />
            ) : null}
          </>
        ) : null}
        {step === 3 ? (
          <dl className="divide-y divide-border rounded-card border border-border text-sm">
            {(
              [
                ["Name", name.trim()],
                ["Built with", TOOLS.find((t) => t.id === tool)?.label ?? ""],
                ["Kind", type === "PUBLIC" ? "Browser or mobile app (PKCE, no key)" : "Server application (private key)"],
                ["Return addresses", lines(redirects).join("\n")],
                ["After sign-out", lines(afterSignOut).join("\n") || "None: Zoiko iD's own page is shown"],
                ["Asks for", scopes.join(", ")],
                ...(scopes.includes("email") ? ([["Reason for email", emailWhy.trim()]] as [string, string][]) : []),
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="grid gap-1 px-3 py-2.5 sm:grid-cols-3 sm:gap-2">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="whitespace-pre-line break-all font-mono text-xs text-ink sm:col-span-2">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {problem && step < WIZARD_STEPS.length - 1 ? <p className="text-xs text-ink-subtle">{problem}</p> : null}
        {create.error ? <ApiErrorView error={create.error} title="The application was not created" /> : null}
      </div>
    </Dialog>
  );
}

/** The company's OAuth clients, with the id a developer needs to hand to an application (no secret exists). */
export function OAuthClientsCard() {
  const clients = useCellQuery(CLIENTS_KEY, (api) => api.integration.oauthClients());
  const [adding, setAdding] = useState(false);
  const retire = useCellMutation((api, id: string) => api.integration.retireOauthClient(id), {
    invalidate: [CLIENTS_KEY],
    success: "Client retired",
  });

  const columns: Column<OAuthClientRecord>[] = [
    { key: "id", header: "Client ID", pinned: true, render: (c) => <span className="select-all font-mono text-xs">{c.client_id}</span>, sortValue: (c) => c.client_id },
    { key: "type", header: "Kind", render: (c) => (c.client_type === "PUBLIC" ? "Browser or mobile" : "Server") },
    { key: "redirects", header: "Redirect URLs", render: (c) => <span className="text-xs">{c.redirect_uris.join(", ")}</span> },
    { key: "status", header: "Status", render: (c) => <StatusBadge state={c.status} kind="Application" size="xs" /> },
    {
      key: "actions",
      header: "",
      align: "end",
      render: (c) =>
        c.first_party || c.status === "RETIRED" ? null : (
          <Button size="sm" variant="secondary" pending={retire.isPending && retire.variables === c.client_id} onPress={() => retire.mutate(c.client_id)}>
            Retire
          </Button>
        ),
    },
  ];

  return (
    <Card
      padded={false}
      title="Application keys (OAuth clients)"
      description="Each application has a key that identifies it to Zoiko iD. Adding an application makes one for you; make one here only if you need it separately."
      actions={
        <Button size="sm" icon={<Plus aria-hidden className="size-4" />} onPress={() => setAdding(true)}>
          Create client
        </Button>
      }
    >
      {retire.error ? <ApiErrorView error={retire.error} title="The client was not retired" /> : null}
      <QueryView query={clients}>
        {(r) =>
          r.items.length ? (
            <DataTable caption="OAuth clients" columns={columns} rows={r.items} rowKey={(c) => c.client_id} />
          ) : (
            <EmptyState title="No OAuth clients yet" icon={KeyRound}>
              Create one for each application, then use its client ID when you register the application below.
            </EmptyState>
          )
        }
      </QueryView>
      {adding ? <CreateClient onClose={() => setAdding(false)} /> : null}
    </Card>
  );
}
