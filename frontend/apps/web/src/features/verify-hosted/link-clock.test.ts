import { describe, expect, it } from "vitest";

import { linkWarning } from "./logic";

describe("the link's time warning (CR-192)", () => {
  it("says nothing while there is plenty of time", () => {
    expect(linkWarning(301, "Acme")).toBeNull();
  });
  it("warns in whole minutes from five minutes before the end", () => {
    expect(linkWarning(300, "Acme")?.title).toBe("About 5 minutes left");
    expect(linkWarning(20, "Acme")?.title).toBe("About 1 minute left");
  });
  it("says whom to ask once the link has ended", () => {
    expect(linkWarning(0, "Acme")).toEqual({ title: "This link has ended", text: "Ask Acme for a new link." });
  });
});
