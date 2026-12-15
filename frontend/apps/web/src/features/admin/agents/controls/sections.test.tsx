/**
 * ZID-CP-WF07 (CR-169): the agent controls screens themselves. The components are the real ones; only the calls to the cell are stood in for.
 * What these hold: nothing is stopped before its reach has been looked at, a private key never leaves the page, an unknown outcome never reads
 * as success, a confirmation is offered only where one is missing, and no screen claims more than it can see.
 */
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cell = vi.hoisted(() => ({ data: {} as Record<string, unknown>, api: {} as Record<string, ReturnType<typeof vi.fn>> }));

vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }) }));
vi.mock("@/lib/cell", async () => {
  const { useState } = await import("react");
  return {
    // the part of the query key after ["admin", "agents", "controls"] says which list is asked for
    useCellQuery: (key: string[], _fn: unknown, opts?: { enabled?: boolean }) => ({ data: opts?.enabled === false ? undefined : cell.data[key[3]!] }),
    QueryView: ({ query, children }: { query: { data: unknown }; children: (d: never) => ReactNode }) => (query.data ? children(query.data as never) : null),
    ApiErrorView: ({ title }: { title: string }) => <div role="alert">{title}</div>,
    useCellMutation: (fn: (api: unknown, v: unknown) => unknown, opts?: { onSuccess?: (r: unknown) => void }) => {
      const [error, setError] = useState<unknown>(null);
      return {
        mutate: (v: unknown) => void Promise.resolve(fn({ agents: cell.api }, v)).then((r) => opts?.onSuccess?.(r), setError),
        isPending: false,
        error,
        reset: () => setError(null),
      };
    },
  };
});

import { ActionsSection, CredentialsSection, MandateSigningSection, ProvidersSection, RiskSection, StopsSection } from "./sections";

const MANDATE = "01a268b7-9907-70b0-b02b-677b7f0d353b";
const PUBLIC_KEY = JSON.stringify({ kty: "EC", crv: "P-256", kid: "k1", x: "x", y: "y" });
const PRIVATE_KEY = JSON.stringify({ kty: "EC", crv: "P-256", kid: "k1", x: "x", y: "y", d: "secret" });

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const disabled = (name: string | RegExp) => (button(name) as HTMLButtonElement).disabled;
const field = (label: string | RegExp) => screen.getByLabelText(label);
// userEvent.type treats braces as special; paste puts the text in whole, as a person would
async function fill(label: string | RegExp, text: string) {
  const u = userEvent.setup();
  await u.click(field(label));
  await u.paste(text);
}
const press = (name: string | RegExp) => userEvent.setup().click(button(name));

const plan = (agents: number) => ({
  would_stop: { agent_count: agents, live_mandate_count: 1, grants_not_yet_spent: 2 },
  would_not_change: { actions_already_running_or_unknown: 3, note: "Calls already made are not undone." },
  enforcement: { enforced_everywhere: false, unsupported: ["erp"] },
});

beforeEach(() => {
  cell.data = { stops: { items: [] } };
  cell.api = {};
});
afterEach(cleanup);

describe("Stops", () => {
  it("stops nothing until the reach has been looked at, and again after the choice changes", async () => {
    cell.api = { stopPlan: vi.fn().mockResolvedValue(plan(1)), stop: vi.fn().mockResolvedValue({}) };
    render(<StopsSection />);
    expect(disabled("Stop now")).toBe(true);
    await fill("Agent ID", "agent-1");
    await fill("Why", "  it paid the wrong bill ");
    expect(disabled("Stop now")).toBe(true);

    await press("See what it would do");
    await waitFor(() => expect(disabled("Stop now")).toBe(false));
    expect(screen.getByText(/Calls already made are not undone\./)).toBeTruthy();
    expect(screen.getByText(/1 tool server is not told to stop work already begun/)).toBeTruthy();

    await fill("Agent ID", "2");
    expect(disabled("Stop now")).toBe(true); // the plan was for another agent

    await press("See what it would do");
    await waitFor(() => expect(disabled("Stop now")).toBe(false));
    await press("Stop now");
    expect(cell.api.stop).toHaveBeenCalledWith("AGENT", "agent-12", "it paid the wrong bill");
  });

  it("offers no stop where the plan would reach no agent", async () => {
    cell.api = { stopPlan: vi.fn().mockResolvedValue(plan(0)) };
    render(<StopsSection />);
    await fill("Agent ID", "agent-1");
    await fill("Why", "checking");
    await press("See what it would do");
    await waitFor(() => expect(screen.getByLabelText("What this stop would do")).toBeTruthy());
    expect(disabled("Stop now")).toBe(true);
  });

  it("asks for a note before a stop can be closed", async () => {
    cell.data = {
      stops: {
        items: [{ event_id: "e1", state: "OPEN", epoch: 4, scope: "TENANT", effective_at: "2026-12-01T10:00:00Z", reason: "emergency", targets: { agent_count: 2, mandates_paused: 1, bindings_revoked: 0 }, enforcement: { enforced_everywhere: true, unsupported: [] } }],
      },
    };
    cell.api = { closeStop: vi.fn().mockResolvedValue({}) };
    render(<StopsSection />);
    expect(disabled("Close")).toBe(true);
    await fill("Close this stop (not the person who made it)", "reviewed the logs");
    await press("Close");
    expect(cell.api.closeStop).toHaveBeenCalledWith("e1", "reviewed the logs");
  });
});

describe("Calls and receipts", () => {
  it("never shows an unknown outcome as done, and says when a receipt does not verify", async () => {
    cell.data = {
      actions: { items: [{ action_id: "a1", tool_id: "invoices.approve", resource: "bill:1", state: "UNKNOWN", updated_at: "2026-12-01T10:00:00Z" }] },
      receipts: { items: [{ receipt_id: "r1", revision: 2, state: "UNKNOWN", issued_at: "2026-12-01T10:00:00Z", signature_valid: false, payload: { limits: "What this receipt does not show." } }] },
    };
    render(<ActionsSection />);
    // the words also sit in the state filter's choices, so look only at the table and then the receipts
    const table = screen.getByRole("table", { name: "Authorized tool calls" });
    expect(within(table).getByText("Outcome unknown")).toBeTruthy();
    expect(within(table).queryByText("Done, as the tool reported")).toBeNull();
    await userEvent.setup().click(within(table).getByText("invoices.approve"));
    const receipts = await screen.findByRole("dialog");
    expect(within(receipts).getByText("Does not verify")).toBeTruthy();
    expect(within(receipts).getByText(/Any capacity held for it stays held/)).toBeTruthy();
    expect(within(receipts).queryByText("Signature verifies")).toBeNull();
    expect(within(receipts).queryByText("Done, as the tool reported")).toBeNull();
  });
});

describe("Outside providers", () => {
  it("says the profiles are not certified and will not bind a private key", async () => {
    cell.data = { bindings: { items: [] } };
    cell.api = { createIdpBinding: vi.fn() };
    render(<ProvidersSection />);
    expect(screen.getByText(/not certified against a real Okta or Entra tenant/)).toBeTruthy();
    await press("Bind a provider");
    await fill("Agent ID", "agent-1");
    await fill("Issuer (https address)", "https://idp.example.com");
    await fill("The provider's identifier for the agent", "svc-1");
    await fill("Audience the provider uses", "zoiko");
    await fill("The provider's public key (JSON)", PRIVATE_KEY);
    expect(screen.getByText(/holds private material/)).toBeTruthy();
    expect(disabled("Bind")).toBe(true);
    expect(cell.api.createIdpBinding).not.toHaveBeenCalled();
  });
});

describe("Credentials", () => {
  beforeEach(() => {
    cell.data = { credentials: { items: [] } };
  });

  it("refuses a private key, and shows an issued credential once", async () => {
    cell.api = { issueAgentCredential: vi.fn().mockResolvedValue({ credential_id: "c1", credential: "eyJ.the-credential.sig" }) };
    render(<CredentialsSection />);
    await press("Issue a credential");
    await fill("Agent ID", "agent-1");
    await fill("The agent's public key (JSON)", PRIVATE_KEY);
    expect(disabled("Issue")).toBe(true);

    await userEvent.setup().clear(field("The agent's public key (JSON)"));
    await fill("The agent's public key (JSON)", PUBLIC_KEY);
    await press("Issue");
    expect(await screen.findByText("eyJ.the-credential.sig")).toBeTruthy();
    expect(screen.getByText("This is shown once. Give it to the agent.")).toBeTruthy();
    expect(JSON.stringify(cell.api.issueAgentCredential!.mock.calls[0])).not.toContain("secret");
    await press("Done");
    await waitFor(() => expect(screen.queryByText("eyJ.the-credential.sig")).toBeNull());
  });

  it("reports a check in words, and that authority was not looked at", async () => {
    cell.api = { verifyAgentCredential: vi.fn().mockResolvedValue({ verdict: "VALID_BUT_POSSESSION_NOT_SHOWN", reason_codes: ["AGENT_SUSPENDED", "SOMETHING_NEW"] }) };
    render(<CredentialsSection />);
    expect(disabled("Check")).toBe(true);
    await fill("Credential", "eyJhbGciOiJFUzI1NiJ9.payload.signature");
    await fill("Who is asking (relying party)", "shop.example.com");
    await press("Check");
    expect(await screen.findByText("Valid, holder not shown")).toBeTruthy();
    expect(screen.getByText("The agent is stopped.")).toBeTruthy();
    expect(screen.getByText("SOMETHING_NEW")).toBeTruthy(); // an unknown code is shown, not hidden
  });
});

describe("Mandate signing", () => {
  it("offers only the confirmation that is missing, over the terms that were read", async () => {
    cell.data = {
      mandate: { signing: { required: ["GRANTOR", "APPROVER"], missing: ["APPROVER"], complete: false }, canonical_terms: { cap: "2000 USD" }, canonical_hash: "sha256:abc", signatures: [], note: "A fingerprint, not a qualified signature." },
    };
    cell.api = { signMandate: vi.fn().mockResolvedValue({}) };
    render(<MandateSigningSection />);
    expect(disabled("Read it")).toBe(true);
    await fill("Mandate ID", MANDATE);
    await press("Read it");
    expect(disabled(/Confirm as the person/)).toBe(true);
    await press("Give the second confirmation");
    expect(cell.api.signMandate).toHaveBeenCalledWith(MANDATE, "sha256:abc", "countersign");
    expect(screen.getByText("Still needed: an independent second person.")).toBeTruthy();
  });
});

describe("Places to look", () => {
  it("does not read an empty list as all clear", () => {
    cell.data = { risk: { signals: [], cannot_see: ["What an agent does outside the gateway."] } };
    render(<RiskSection />);
    expect(screen.getByText(/That is not proof that nothing is wrong/)).toBeTruthy();
    expect(screen.getByText("What an agent does outside the gateway.")).toBeTruthy();
    expect(screen.getByText(/none of them changes what an agent may do/)).toBeTruthy();
  });
});
