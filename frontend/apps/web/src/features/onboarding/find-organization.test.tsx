/** Find your organization: the full country list, the "not found" state and the manual company form, which leads to the claim's status page (where the certificate is uploaded and read). */
import type { OrgClaimSearch } from "@zoiko/api-client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => ({
  push: vi.fn(),
  searchResult: { candidates: [], manual_review_available: true } as unknown as OrgClaimSearch,
  searchCalls: [] as unknown[],
  createCalls: [] as { body: Record<string, unknown>; key: string }[],
  onCreateSuccess: undefined as undefined | ((s: unknown, v: unknown) => void),
  countries: { countries: [{ code: "GB", name: "United Kingdom" }, { code: "TV", name: "Tuvalu" }], source: "gleif", stale: false } as unknown,
  searchOptions: undefined as unknown,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: shared.push }) }));
vi.mock("@/lib/cell", () => ({
  useCellQuery: () => ({ data: shared.countries, isPending: false }),
  useCellMutation: (fn: { toString(): string }, opts: { onSuccess?: (s: unknown, v: unknown) => void }) => {
    const isCreate = String(fn).includes("create");
    if (isCreate) shared.onCreateSuccess = opts?.onSuccess;
    return {
      mutate: (v: { country: string; query: string } & { body: Record<string, unknown>; key: string }) => (isCreate ? shared.createCalls.push(v) : shared.searchCalls.push(v)),
      isPending: false,
      error: null,
      data: isCreate ? undefined : shared.searchResult,
    };
  },
  ApiErrorView: () => null,
  QueryView: () => null,
}));
vi.mock("@/lib/user-text", () => ({ UserText: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("./org-claim-review", () => ({ AppealCard: () => null, EstablishCard: () => null, TasksCard: () => null }));
vi.mock("./org-claim-proofs", () => ({ ProofsCard: () => null }));
vi.mock("@zoiko/ui", () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Banner: ({ title, children }: { title: string; children?: ReactNode }) => (
    <div role="status">
      <b>{title}</b>
      {children}
    </div>
  ),
  Button: ({ children, onPress, type, isDisabled }: { children: ReactNode; onPress?: () => void; type?: "submit"; isDisabled?: boolean }) => (
    <button type={type ?? "button"} disabled={isDisabled} onClick={onPress}>
      {children}
    </button>
  ),
  ButtonLink: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  Card: ({ title, children }: { title: string; children?: ReactNode }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
  DateTime: () => null,
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
  SearchSelect: ({ label, options, value }: { label: string; options: { id: string; label: string }[]; value: string }) => (
    <ul aria-label={label} data-value={value}>
      {options.map((o) => (
        <li key={o.id}>{o.label}</li>
      ))}
    </ul>
  ),
  Select: () => null,
  TextField: ({ label, value, onChange, errorMessage, isReadOnly }: { label: string; value: string; onChange: (v: string) => void; errorMessage?: string; isReadOnly?: boolean }) => (
    <label>
      {label}
      <input aria-label={label} value={value} readOnly={isReadOnly} onChange={(e) => onChange(e.target.value)} />
      {errorMessage ? <span role="alert">{errorMessage}</span> : null}
    </label>
  ),
}));

import { FindOrganizationPage } from "./org-claim-page";

function search(text: string) {
  fireEvent.change(screen.getByLabelText("Registration number or legal name"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
}

describe("Find your organization", () => {
  beforeEach(() => {
    shared.push.mockReset();
    shared.searchCalls.length = 0;
    shared.createCalls.length = 0;
    shared.searchResult = { candidates: [], manual_review_available: true } as unknown as OrgClaimSearch;
  });
  afterEach(cleanup);

  it("lists the countries it was given, not five", () => {
    render(<FindOrganizationPage />);
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["Tuvalu (TV)", "United Kingdom (GB)"]);
  });

  it("sends the chosen country and the typed name to the search", () => {
    render(<FindOrganizationPage />);
    search("Acme Trading");
    expect(shared.searchCalls).toEqual([{ country: "GB", query: "Acme Trading" }]);
  });

  it("says so when nothing is found, offers the manual form, keeps the country and the typed name, and checks it before sending", () => {
    render(<FindOrganizationPage />);
    search("Acme Trading");
    expect(screen.getByText(/Can't find your company\? You can enter your company details manually and submit them for verification\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Enter Company Details Manually" }));
    expect((screen.getByLabelText("Legal company name") as HTMLInputElement).value).toBe("Acme Trading");
    expect((screen.getByLabelText("Country of registration") as HTMLInputElement).value).toContain("(GB)");
    expect(screen.getByText(/Entered details are not verified/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Continue to upload documents" })); // no number yet
    expect(shared.createCalls).toHaveLength(0);
    expect(screen.getByText("Enter the company registration number.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Company registration number"), { target: { value: "12345678" } });
    fireEvent.change(screen.getByLabelText("Company website (optional)"), { target: { value: "acme.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to upload documents" }));
    expect(shared.createCalls).toHaveLength(1);
    expect(shared.createCalls[0]!.body).toEqual({ country: "GB", registration_number: "12345678", legal_name: "Acme Trading", company_source: "MANUAL", website: "acme.example" });
    expect(shared.createCalls[0]!.body).not.toHaveProperty("lei");
  });

  it("a number searched for is carried into the manual form's number field", () => {
    render(<FindOrganizationPage />);
    search("12345678");
    fireEvent.click(screen.getByRole("button", { name: "Enter Company Details Manually" }));
    expect((screen.getByLabelText("Company registration number") as HTMLInputElement).value).toBe("12345678");
    expect((screen.getByLabelText("Legal company name") as HTMLInputElement).value).toBe("");
  });

  it("goes to the claim's status page (the document upload) after a company is entered by hand, even before identity is verified", () => {
    render(<FindOrganizationPage />);
    shared.onCreateSuccess?.({ claim_id: "c1", checks: { person_assurance: "PENDING" } }, { body: { company_source: "MANUAL" } });
    expect(shared.push).toHaveBeenCalledWith("/admin/organization/claim/c1/status?welcome=1");
  });

  it("shows what GLEIF holds for a match and sends its LEI when chosen", () => {
    shared.searchResult = {
      manual_review_available: true,
      candidates: [{ jurisdiction: "GB", registration_number: "12345678", legal_name: "ACME TRADING LIMITED", status: "ACTIVE", confidence: 1, register: "gleif", lei: "5493001KJTIIGC8Y1R12", lei_status: "ISSUED", registration_authority_id: "RA000585", address: "1 High Street, London" }],
    } as unknown as OrgClaimSearch;
    render(<FindOrganizationPage />);
    search("Acme");
    expect(screen.getByText("5493001KJTIIGC8Y1R12")).toBeTruthy();
    expect(screen.getByText("RA000585")).toBeTruthy();
    expect(screen.getByText("1 High Street, London")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue with the selected company" }));
    expect(shared.createCalls[0]!.body).toMatchObject({ company_source: "GLEIF", lei: "5493001KJTIIGC8Y1R12", registration_number: "12345678" });
  });
});
