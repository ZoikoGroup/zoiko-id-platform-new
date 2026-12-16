/** The Sanctions sources dashboard shows what the platform reports and nothing else: a source with no address says why, and nothing is called fresh unless it is. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@zoiko/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ screeningSources: vi.fn(), capabilities: vi.fn(), screeningReleases: vi.fn() }));

vi.mock("@/lib/runtime", () => ({
  useRuntime: () => ({
    api: { regulatory: fake, capabilities: fake.capabilities },
    protect: <T,>(run: () => Promise<T>) => run(),
    session: { authenticated: true, subject: { sub: "op-1" }, csrf: "x" },
  }),
}));

import { ScreeningSourcesPage } from "./sources";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const source = (id: string, over: object = {}) => ({
  source_id: id,
  address_on_record: true,
  freshness: "NEVER_RELEASED",
  last_validated_at: null,
  snapshot: null,
  awaiting_approval: 0,
  quarantined: 0,
  max_age_hours: 48,
  unavailable_reason: null,
  publisher: "A publisher",
  publisher_hosts: ["files.example"],
  format: "csv",
  file_count: 1,
  active_release: null,
  latest_release: null,
  release_count: 0,
  ...over,
});

describe("sanctions sources dashboard", () => {
  it("shows each source as the platform reports it, with the reason when one cannot be fetched", async () => {
    fake.capabilities.mockResolvedValue({ items: [], separation_of_duties: [], break_glass_max_minutes: 60, mode: "governed", single_approver: true });
    fake.screeningSources.mockResolvedValue({
      items: [
        source("UN_SC", { freshness: "FRESH", last_validated_at: "2026-12-16T11:00:00Z", release_count: 1, active_release: { release_id: "r1", sha256: "a".repeat(64), item_count: 1008, fetched_at: "2026-12-16T10:00:00Z", published_at: null, activated_at: "2026-12-16T11:00:00Z" } }),
        source("UK_SANCTIONS", { address_on_record: false, unavailable_reason: "The EU files are served only to a registered account with a token." }),
        source("EU_CONSOLIDATED"),
        source("OFAC_SDN"),
      ],
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>
          <main>
            <ScreeningSourcesPage />
          </main>
        </ToastProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole("article", { name: "UN_SC" })).toBeTruthy());
    expect(screen.getByRole("article", { name: "UN_SC" }).textContent).toMatch(/Fresh/);
    expect(screen.getByRole("article", { name: "UN_SC" }).textContent).toMatch(/1,008/);
    expect(screen.getByRole("article", { name: "UK_SANCTIONS" }).textContent).toMatch(/Cannot be fetched/);
    expect(screen.getByRole("article", { name: "UK_SANCTIONS" }).textContent).toMatch(/registered account with a token/);
    expect(screen.queryByRole("article", { name: "EU_CONSOLIDATED" })).toBeNull();
    expect(screen.getByRole("article", { name: "OFAC_SDN" }).textContent).toMatch(/Not yet released/);
    expect(screen.getByRole("article", { name: "OFAC_SDN" }).textContent).not.toMatch(/Fresh/);
  });
});
