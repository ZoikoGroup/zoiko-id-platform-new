import { cleanup, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it } from "vitest";

import { LivenessStep } from "./liveness-step";

afterEach(cleanup);

async function violations(container: HTMLElement) {
  const r = await axe.run(container, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, rules: { "color-contrast": { enabled: false } } });
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

describe("the head-turn recording step", () => {
  it("with no camera says so in plain words, cannot be started, can still go back, and has no accessibility violation", async () => {
    const { container } = render(
      <main>
        <LivenessStep asked={["left", "right", "left"]} onBack={() => undefined} onDone={() => undefined} />
      </main>,
    );
    await waitFor(() => expect(screen.getByText(/could not open your camera/i)).toBeTruthy());
    expect((screen.getByRole("button", { name: /^start$/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /back/i }) as HTMLButtonElement).disabled).toBe(false);
    expect(await violations(container)).toEqual([]);
  });
});
