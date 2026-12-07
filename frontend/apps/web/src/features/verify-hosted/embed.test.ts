import { describe, expect, it, vi } from "vitest";

import { cleanParent, embedParent } from "./embed";

const TOKEN = "zvl_" + "a".repeat(40);
const page = (q: string) => new URL(`https://id.example/verify/session/${TOKEN}${q}`);
const answer = (origins: string[], ok = true) => vi.fn(async () => new Response(JSON.stringify({ data: { origins } }), { status: ok ? 200 : 404 })) as unknown as typeof fetch;

describe("showing the verification inside a company's own page", () => {
  it("accepts only a bare https address (or localhost for development) as the parent", () => {
    expect(cleanParent("https://shop.example")).toBe("https://shop.example");
    expect(cleanParent("https://shop.example:8443")).toBe("https://shop.example:8443");
    expect(cleanParent("http://localhost:5173")).toBe("http://localhost:5173");
    for (const bad of ["http://shop.example", "https://shop.example/checkout", "https://a:b@shop.example", "https://shop.example?x=1", "javascript:alert(1)", "*", "", null]) {
      expect(cleanParent(bad as string | null)).toBeNull();
    }
  });

  it("allows framing by the parent only when that exact address is registered", async () => {
    expect(await embedParent(page("?embed=1&parent=https%3A%2F%2Fshop.example"), "http://cell", answer(["https://shop.example"]))).toBe("https://shop.example");
    expect(await embedParent(page("?embed=1&parent=https%3A%2F%2Fevil.example"), "http://cell", answer(["https://shop.example"]))).toBeNull();
  });

  it("does not ask the cell and does not allow framing for a plain visit, a bad link or a failed lookup", async () => {
    const f = answer(["https://shop.example"]);
    expect(await embedParent(page(""), "http://cell", f)).toBeNull();
    expect(await embedParent(page("?parent=https%3A%2F%2Fshop.example"), "http://cell", f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(await embedParent(new URL("https://id.example/verify/session/short?embed=1&parent=https%3A%2F%2Fshop.example"), "http://cell", f)).toBeNull();
    expect(await embedParent(page("?embed=1&parent=https%3A%2F%2Fshop.example"), "http://cell", answer([], false))).toBeNull();
    const down = vi.fn(async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect(await embedParent(page("?embed=1&parent=https%3A%2F%2Fshop.example"), "http://cell", down)).toBeNull();
  });
});
