import { describe, expect, it, vi } from "vitest";

import { emitterFor } from "./embed-events";

describe("telling the company's page where the person is", () => {
  it("posts a versioned message to the registered address only", () => {
    const post = vi.fn();
    emitterFor("https://shop.example", { postMessage: post })({ type: "step", step: "document" });
    expect(post).toHaveBeenCalledWith({ source: "zoiko-verify", version: 1, type: "step", step: "document" }, "https://shop.example");
  });

  it("does nothing when the page is not inside a registered page", () => {
    const post = vi.fn();
    emitterFor(null, { postMessage: post })({ type: "ready" });
    emitterFor("https://shop.example", null)({ type: "ready" });
    expect(post).not.toHaveBeenCalled();
  });
});
