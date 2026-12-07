import type { CredentialInventory } from "@zoiko/api-client";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const inventory: CredentialInventory = {
  items: [
    {
      credential_ref: "cred_demo_01",
      claim_category: "Identity",
      credential_type: "PersonIdentity",
      format: "SD_JWT_VC",
      state: "ACTIVE",
      status: "VALID",
      reasons: [],
      issued_at: "2026-11-01T00:00:00Z",
      expires_at: "2026-12-20T00:00:00Z",
      issuer_identifier: "https://demo.issuer.test",
      issuer_label: "demo.issuer.test",
      source_resolved: true,
    },
    {
      credential_ref: "cred_demo_03",
      claim_category: "Qualification",
      credential_type: "ProfessionalLicence",
      format: "SD_JWT_VC",
      state: "ATTENTION",
      status: "VALID",
      reasons: ["SOURCE_UNRESOLVED"],
      issued_at: "2026-11-01T00:00:00Z",
      expires_at: null,
      issuer_identifier: "https://unknown.test",
      issuer_label: null,
      source_resolved: false,
    },
  ],
  summary: { active: 1, attention: 1, by_state: { ACTIVE: 1, ATTENTION: 1, SUSPENDED: 0, REVOKED: 0, EXPIRED: 0 }, total: 2, as_of: "2026-12-02T14:30:00Z" },
  facets: { claims: ["Identity", "Qualification"], issuers: ["https://demo.issuer.test", "https://unknown.test"] },
  matched: 2,
  page: 1,
  page_size: 25,
  capped: false,
  synthetic: true,
};

vi.mock("@/lib/cell", async (orig) => ({
  ...(await orig<typeof import("@/lib/cell")>()),
  useCellQuery: (key: unknown[]) => {
    if (key.includes("inventory")) return { data: inventory, isPending: false, isError: false, error: null };
    if (key.includes("evidence-uploads")) {
      return { data: { items: [{ state: "READY" }, { state: "READY" }, { state: "REJECTED" }] }, isPending: false, isError: false, error: null };
    }
    return { data: { items: [] }, isPending: false, isError: false, error: null };
  },
  useCellMutation: () => ({ isPending: false, error: null, data: undefined, mutate: vi.fn(), mutateAsync: vi.fn(), reset: vi.fn() }),
}));

import { CredentialsAdminPage } from "./page";

afterEach(cleanup);

describe("CredentialsAdminPage", () => {
  it("renders the Credentials & Evidence header, the warning banner and the four top tabs", () => {
    render(<CredentialsAdminPage />);
    expect(screen.getByRole("heading", { name: "Credentials & Evidence" })).toBeTruthy();
    expect(screen.getByText("VALID IS NOT SUFFICIENT")).toBeTruthy();
    const top = screen.getByRole("tablist", { name: "Credentials and evidence" });
    expect(within(top).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Credentials", "Evidence", "Sharing & status", "Pass schemas"]);
    const sub = screen.getByRole("tablist", { name: "Credential views" });
    expect(within(sub).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Credential", "Verify a presentation"]);
  });

  it("shows the summary tiles, opaque references and 'Source unresolved'", () => {
    render(<CredentialsAdminPage />);
    expect(within(screen.getByRole("group", { name: "Active" })).getByText("1")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Attention" })).getByText("1")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Evidence" })).getByText("2")).toBeTruthy();
    // the cell says it is synthetic, so the page says so; a real cell never shows these words
    expect(screen.getByText("Sandbox · as of 14:30 UTC. Sample values.")).toBeTruthy();
    expect(screen.getByText(/Sample data is synthetic/)).toBeTruthy();
    expect(screen.getByText("2 synthetic records")).toBeTruthy();
    expect(screen.getByText("cred_demo_01")).toBeTruthy();
    expect(screen.getByText("Source unresolved")).toBeTruthy();
    expect(screen.getByText("demo.issuer.test")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Inspect cred_demo_03" })).toBeTruthy();
    expect(screen.getByText("No raw documents or personal identifiers in the list")).toBeTruthy();
  });

  it("never lists a subject, a document or a raw credential id", () => {
    render(<CredentialsAdminPage />);
    expect(screen.queryByText(/subject/i)).toBeNull();
    expect(screen.queryByText(/[0-9a-f]{8}-[0-9a-f]{4}-/)).toBeNull();
  });
});
