/** Case reviews, rendered for real against a mocked client: a person rules, the system never does, and a screening decision can be decided again. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "@zoiko/api-client";
import { ToastProvider } from "@zoiko/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

// jsdom has no CSS.escape, which the select list needs when it opens
if (typeof globalThis.CSS === "undefined" || typeof globalThis.CSS.escape !== "function") {
  (globalThis as unknown as { CSS: { escape: (v: string) => string } }).CSS = { escape: (v: string) => v };
}

const CASE = "11111111-2222-4333-8444-555555555555";

const fake = vi.hoisted(() => ({
  caseReviews: { screening: vi.fn(), replay: vi.fn(), screeningRuling: vi.fn(), kybRuling: vi.fn(), kybQueue: vi.fn(), kybCase: vi.fn() },
}));

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({ api: fake, protect: <T,>(run: () => Promise<T>) => run(), session: { authenticated: true, subject: { sub: "op-1" }, csrf: "x" } }),
}));

import { CaseReviewsPage, errorText, isCaseId, mandateAllowed, rulingReady } from "./case-reviews";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <main>
          <CaseReviewsPage />
        </main>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("rules in words", () => {
  it("accepts only a case id shaped like one and a reason of ten characters", () => {
    expect(isCaseId(CASE)).toBe(true);
    expect(isCaseId(` ${CASE.toUpperCase()} `)).toBe(true);
    expect(isCaseId("not-an-id")).toBe(false);
    expect(rulingReady("too short")).toBe(false);
    expect(rulingReady("a proper reason")).toBe(true);
  });
  it("lets only a verifying screening ruling confirm the mandate", () => {
    expect(mandateAllowed("SCREENING", "VERIFIED")).toBe(true);
    expect(mandateAllowed("SCREENING", "REJECTED")).toBe(false);
    expect(mandateAllowed("KYB", "VERIFIED")).toBe(false);
  });
  it("says a known refusal in words and an unknown one as itself", () => {
    expect(errorText(new ApiError({ status: 404, code: "CASE_NOT_FOUND", message: "x" }))).toBe("No case with this id.");
    expect(errorText(new ApiError({ status: 409, code: "SOMETHING_NEW", message: "m" }))).toBe("SOMETHING_NEW: m");
  });
});

const COMPANY = {
  case_id: CASE,
  status: "VERIFIED",
  review_reason: null,
  reasons: ["LEI_REFERENCE_ONLY"],
  version: 3,
  jurisdiction: "GB",
  registration_number: "00445790",
  legal_name: "TESCO PLC",
  submitted_at: "2026-12-11T07:58:54Z",
  closed_reason: null,
};
const WAITING = { case_id: CASE, jurisdiction: "GB", registration_number: "00445790", status: "VERIFIED", review_reason: null, submitted_at: "2026-12-11T07:58:54Z" };

describe("the page", { timeout: 20_000 }, () => {
  it("lists the companies waiting for a person and asks for no case id", async () => {
    fake.caseReviews.kybQueue.mockResolvedValue({ items: [WAITING] });
    mount();
    expect(await screen.findByText("GB · 00445790")).toBeTruthy();
    expect(screen.queryByLabelText(/Case id/)).toBeNull();
    expect(screen.queryByText("Kind of case")).toBeNull();
  });

  it("says plainly when nothing is waiting", async () => {
    fake.caseReviews.kybQueue.mockResolvedValue({ items: [] });
    mount();
    expect(await screen.findByText("Nothing waiting")).toBeTruthy();
  });

  it("says Withheld, not an empty list, to a role that may not review", async () => {
    fake.caseReviews.kybQueue.mockRejectedValue(new ApiError({ status: 403, code: "protected_action_denied", message: "no" }));
    mount();
    expect(await screen.findByText("Withheld for your role")).toBeTruthy();
  });

  it("opens one from the list, shows the company, and records a ruling with the reason", async () => {
    fake.caseReviews.kybQueue.mockResolvedValue({ items: [WAITING] });
    fake.caseReviews.kybCase.mockResolvedValue(COMPANY);
    fake.caseReviews.kybRuling.mockResolvedValue({ case_id: CASE, status: "VERIFIED", version: 4 });
    mount();
    await userEvent.click(await screen.findByText("GB · 00445790"));
    expect(await screen.findByText("Company verification case")).toBeTruthy();
    expect(await screen.findByText("TESCO PLC")).toBeTruthy();
    expect(screen.getByText("LEI_REFERENCE_ONLY")).toBeTruthy();
    expect(screen.queryByText(/delegated mandate/)).toBeNull();
    await waitFor(() => expect(fake.caseReviews.kybCase).toHaveBeenCalledWith(CASE));
    const submit = screen.getByRole("button", { name: "Record ruling" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true); // no reason yet
    await userEvent.type(screen.getByLabelText(/Reason/), "Register extract matches the claim.");
    await userEvent.click(submit);
    await waitFor(() => expect(fake.caseReviews.kybRuling).toHaveBeenCalledWith(CASE, { outcome: "REJECTED", rationale: "Register extract matches the claim." }));
  });

  it("goes back to the list", async () => {
    fake.caseReviews.kybQueue.mockResolvedValue({ items: [WAITING] });
    fake.caseReviews.kybCase.mockResolvedValue(COMPANY);
    mount();
    await userEvent.click(await screen.findByText("GB · 00445790"));
    await userEvent.click(await screen.findByRole("button", { name: "Back to the list" }));
    expect(await screen.findByText("GB · 00445790")).toBeTruthy();
  });
});

describe("the two-reviewer position", () => {
  it("says in words where a company case stands after a ruling", async () => {
    const { positionText, POSITION_TEXT } = await import("./case-reviews");
    expect(positionText("AWAITING_SECOND_REVIEWER")).toMatch(/first finding/);
    expect(positionText("ESCALATED_TO_COMPLIANCE")).toMatch(/disagree/);
    expect(positionText("APPROVED_BY_TWO_REVIEWERS")).toMatch(/Two independent reviewers/);
    expect(positionText(undefined)).toBeNull();
    expect(positionText("SOMETHING_NEW")).toBeNull();
    expect(Object.keys(POSITION_TEXT)).toContain("DECIDED_BY_COMPLIANCE");
  });
  it("words the two new refusals", async () => {
    const { errorText } = await import("./case-reviews");
    for (const code of ["REVIEWER_NOT_INDEPENDENT", "ESCALATION_NEEDS_COMPLIANCE", "REVIEWER_IS_REQUESTER"]) {
      expect(errorText(new ApiError({ status: 403, code, message: "x" }))).not.toContain(code);
    }
  });
});
