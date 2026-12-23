import { describe, expect, it, vi } from "vitest";

import { cameraBlockedByPolicy, reloadForCameraPolicy } from "./camera-policy";

const doc = (allows: boolean | null) => ({ permissionsPolicy: allows === null ? undefined : { allowsFeature: () => allows } }) as unknown as Document;
const win = () => {
  const store = new Map<string, string>();
  return {
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    location: { reload: vi.fn() },
  } as unknown as Window;
};

describe("a camera blocked by the page the person came from", () => {
  it("is blocked only when the browser says so", () => {
    expect(cameraBlockedByPolicy(doc(false))).toBe(true);
    expect(cameraBlockedByPolicy(doc(true))).toBe(false);
    expect(cameraBlockedByPolicy(doc(null))).toBe(false);
  });
  it("reloads once and never loops", () => {
    const w = win();
    expect(reloadForCameraPolicy(doc(false), w)).toBe(true);
    expect(reloadForCameraPolicy(doc(false), w)).toBe(false);
    expect(w.location.reload).toHaveBeenCalledTimes(1);
  });
  it("does nothing when the camera is allowed, and forgets an earlier try", () => {
    const w = win();
    reloadForCameraPolicy(doc(false), w);
    expect(reloadForCameraPolicy(doc(true), w)).toBe(false);
    expect(reloadForCameraPolicy(doc(false), w)).toBe(true);
  });
});
