/** The shared registry blocks of Agents and Mandates: count cards with a share bar, status chips with counts, a clearable search, and a steady avatar colour. */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CircleCheck } from "lucide-react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { Avatar, RegistryToolbar, Stat, StatRow, StatusChips } from "./registry-parts";

afterEach(cleanup);

const OPTIONS = [
  { id: "", label: "All statuses", count: 5 },
  { id: "ACTIVE", label: "Active", count: 3 },
  { id: "DRAFT", label: "Draft", count: 0 },
];

function Toolbar() {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  return (
    <>
      <RegistryToolbar search={search} onSearch={setSearch} searchLabel="Search agents" placeholder="Search" filterLabel="Filter by status" filter={filter} onFilter={setFilter} options={OPTIONS} />
      <output data-testid="state">{`${search}|${filter}`}</output>
    </>
  );
}

describe("count cards", () => {
  it("shows the number and the label, and a share bar only when a whole is given", () => {
    const { container, rerender } = render(
      <StatRow>
        <Stat value={3} label="Active" icon={CircleCheck} tone="ok" of={12} />
      </StatRow>,
    );
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect((container.querySelector('[role="presentation"] > div') as HTMLElement).style.width).toBe("25%");

    rerender(
      <StatRow>
        <Stat value={3} label="Active" />
      </StatRow>,
    );
    expect(container.querySelector('[role="presentation"]')).toBeNull();
  });

  it("never draws a bar for a whole of zero, and caps one that overshoots", () => {
    const { container, rerender } = render(<Stat value={0} label="None" of={0} />);
    expect(container.querySelector('[role="presentation"]')).toBeNull();
    rerender(<Stat value={9} label="Over" of={3} />);
    expect((container.querySelector('[role="presentation"] > div') as HTMLElement).style.width).toBe("100%");
  });
});

describe("status chips", () => {
  it("say how many rows each holds and mark the chosen one as pressed", async () => {
    render(<Toolbar />);
    const group = screen.getByRole("group", { name: "Filter by status" });
    expect(group).toBeTruthy();
    expect(screen.getByRole("button", { name: /All statuses/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Active/ }).textContent).toContain("3");
    await userEvent.click(screen.getByRole("button", { name: /Active/ }));
    expect(screen.getByRole("button", { name: /Active/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /All statuses/ }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("state").textContent).toBe("|ACTIVE");
  });

  it("clear back to all", async () => {
    const seen: string[] = [];
    render(<StatusChips label="Filter" value="ACTIVE" onChange={(v) => seen.push(v)} options={OPTIONS} />);
    await userEvent.click(screen.getByRole("button", { name: /All statuses/ }));
    expect(seen).toEqual([""]);
  });
});

describe("search", () => {
  it("offers a clear button only when there is text, and it empties the box", async () => {
    render(<Toolbar />);
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    await userEvent.type(screen.getByRole("textbox", { name: "Search agents" }), "dhara");
    expect(screen.getByTestId("state").textContent).toBe("dhara|");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByTestId("state").textContent).toBe("|");
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  });
});

describe("avatar", () => {
  it("shows the first letter in capitals, the same colour every time, and a question mark for no name", () => {
    const { container, rerender } = render(<Avatar name="ledger bot" />);
    const first = container.firstElementChild?.className;
    expect(container.textContent).toBe("L");
    rerender(<Avatar name="ledger bot" />);
    expect(container.firstElementChild?.className).toBe(first);
    rerender(<Avatar name="  " />);
    expect(container.textContent).toBe("?");
  });
});
