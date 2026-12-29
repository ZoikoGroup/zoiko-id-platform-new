/** Who supplies the name the document is checked against (CR-187): the person types it only when the company did not send it and has not turned the check off. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { LiveCheck } from "./live-check";

afterEach(cleanup);

const ok = async (body: unknown): Promise<{ ok: boolean; data?: unknown }> => {
  const action = (body as { action?: string }).action;
  if (action === "nonce") return { ok: true, data: { nonce: "n".repeat(16), attempts_left: 3 } };
  return { ok: true, data: { return_origin: null } };
};

function view(nameSource?: "person" | "company" | "none") {
  return render(
    <main>
      <LiveCheck requestedBy="Acme Bank" noticeVersion="2026-11" attemptsLeft={3} nameSource={nameSource} call={ok} />
    </main>,
  );
}

describe("who supplies the name", () => {
  it("asks the person to type it by default and when the page says so", async () => {
    for (const source of [undefined, "person" as const]) {
      const user = userEvent.setup();
      view(source);
      await user.click(screen.getByRole("button", { name: /continue/i }));
      await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: /your details/i })).toBeTruthy());
      cleanup();
    }
  });

  it("goes straight to the document photograph, with no name field, when the company sent the name", async () => {
    const user = userEvent.setup();
    view("company");
    await user.click(screen.getByRole("button", { name: /continue/i }));
    await user.click(await screen.findByRole("button", { name: "Passport" }));
    await waitFor(() => expect(screen.getByText(/step 1 of 2/i)).toBeTruthy());
    expect(screen.queryByLabelText(/full name on the document/i)).toBeNull();
    expect(screen.queryByRole("heading", { name: /your details/i })).toBeNull();
  });

  it("also skips the name step when the company turned the name check off", async () => {
    const user = userEvent.setup();
    view("none");
    await user.click(screen.getByRole("button", { name: /continue/i }));
    await user.click(await screen.findByRole("button", { name: "Passport" }));
    await waitFor(() => expect(screen.getByText(/step 1 of 2/i)).toBeTruthy());
    expect(screen.queryByLabelText(/full name on the document/i)).toBeNull();
  });
});
