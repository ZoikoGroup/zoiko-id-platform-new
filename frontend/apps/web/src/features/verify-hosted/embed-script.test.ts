import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync(join(process.cwd(), "public/embed/zoiko-verify.js"), "utf8");
const TOKEN = "zvl_" + "b".repeat(43);

type Api = { open: (o: Record<string, unknown>) => { close: () => void } };

/** Runs the script the way a company's page does: loaded from the Zoiko iD address, then called. */
function load(): Api {
  delete (window as unknown as { ZoikoVerify?: unknown }).ZoikoVerify;
  const el = document.createElement("script");
  el.src = "https://id.example/embed/zoiko-verify.js";
  Object.defineProperty(document, "currentScript", { configurable: true, value: el });
  new Function(SOURCE)();
  return (window as unknown as { ZoikoVerify: Api }).ZoikoVerify;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the embed script on a company's page", () => {
  it("opens the verification in a frame that may use the camera, naming this page as its parent", () => {
    document.body.innerHTML = '<div id="verify"></div>';
    load().open({ link: `https://id.example/verify/session/${TOKEN}`, container: "#verify" });
    const f = document.querySelector("iframe")!;
    const u = new URL(f.src);
    expect(u.origin).toBe("https://id.example");
    expect(u.pathname).toBe(`/verify/session/${TOKEN}`);
    expect(u.searchParams.get("embed")).toBe("1");
    expect(u.searchParams.get("parent")).toBe(window.location.origin);
    expect(f.getAttribute("allow")).toBe("camera");
    expect(f.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("refuses something that is not a launch link, and a missing container", () => {
    expect(() => load().open({ link: "https://id.example/somewhere", container: "#verify" })).toThrow();
    expect(() => load().open({ link: TOKEN, container: "#nope" })).toThrow();
  });

  it("passes on only messages from its own frame, from the Zoiko iD address, in the agreed shape", () => {
    document.body.innerHTML = '<div id="verify"></div>';
    const seen = vi.fn();
    load().open({ link: TOKEN, container: "#verify", onEvent: seen });
    const win = document.querySelector("iframe")!.contentWindow as Window;
    const send = (data: unknown, origin: string, source: MessageEventSource | null) => window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
    send({ source: "zoiko-verify", version: 1, type: "ready" }, "https://id.example", win);
    send({ source: "zoiko-verify", version: 1, type: "step", step: "x" }, "https://evil.example", win); // wrong address
    send({ source: "zoiko-verify", version: 1, type: "step", step: "x" }, "https://id.example", window); // not our frame
    send({ source: "other", version: 1, type: "ready" }, "https://id.example", win); // not our shape
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0]![0]).toMatchObject({ type: "ready" });
  });

  it("removes itself, and stops listening, on close", () => {
    document.body.innerHTML = '<div id="verify"></div>';
    const seen = vi.fn();
    const flow = load().open({ link: TOKEN, container: "#verify", onEvent: seen });
    const win = document.querySelector("iframe")!.contentWindow as Window;
    flow.close();
    expect(document.querySelector("iframe")).toBeNull();
    window.dispatchEvent(new MessageEvent("message", { data: { source: "zoiko-verify", version: 1, type: "ready" }, origin: "https://id.example", source: win }));
    expect(seen).not.toHaveBeenCalled();
  });
});
