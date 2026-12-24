import { describe, expect, it, vi } from "vitest";

import { cameraBlockedByPolicy, reloadForCameraPolicy } from "./camera-policy";

const doc = (allows: boolean | null) => ({ permissionsPolicy: allows === null ? undefined : { allowsFeature: () => allows } }) as unknown as Document;
const win = (href = "https://app.example/account/identity-proofing") => ({
  location: { href, replace: vi.fn() },
  history: { state: { keep: 1 }, replaceState: vi.fn() },
}) as unknown as Window;

describe("a camera blocked by the page the person came from", () => {
  it("is blocked only when the browser says so", () => {
    expect(cameraBlockedByPolicy(doc(false))).toBe(true);
    expect(cameraBlockedByPolicy(doc(true))).toBe(false);
    expect(cameraBlockedByPolicy(doc(null))).toBe(false);
  });
  it("reloads once, to the same page with a mark, and never loops", () => {
    const w = win();
    expect(reloadForCameraPolicy(doc(false), w)).toBe(true);
    expect(w.location.replace).toHaveBeenCalledWith("https://app.example/account/identity-proofing?_cp=1");
    const again = win("https://app.example/account/identity-proofing?_cp=1");
    expect(reloadForCameraPolicy(doc(false), again)).toBe(false);
    expect(again.location.replace).not.toHaveBeenCalled();
  });
  it("does nothing when the camera is allowed, and tidies the mark away", () => {
    const clean = win();
    expect(reloadForCameraPolicy(doc(true), clean)).toBe(false);
    expect(clean.history.replaceState).not.toHaveBeenCalled();
    const marked = win("https://app.example/account/identity-proofing?x=1&_cp=1");
    expect(reloadForCameraPolicy(doc(true), marked)).toBe(false);
    expect(marked.history.replaceState).toHaveBeenCalledWith({ keep: 1 }, "", "/account/identity-proofing?x=1");
  });
});
