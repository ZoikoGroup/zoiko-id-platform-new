import { describe, expect, it } from "vitest";

import { advanceHold, analyseFrame, cropToFrame, documentFaceProblem, documentHint, DWELL_MS, faceHint, FRAME_ASPECT, hintFor, outlineReady, outlineSides, STALE_MS, stillProblem } from "./capture-logic";

function frame(w: number, h: number, pixel: (x: number, y: number) => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = pixel(x, y);
      out.set([v, v, v, 255], (y * w + x) * 4);
    }
  }
  return out;
}

describe("the guided capture's hints", () => {
  it("sees a white frame as glare, a black one as dark, and an empty one as nothing", () => {
    expect(analyseFrame(frame(20, 20, () => 255), 20, 20).glare).toBe(1);
    expect(analyseFrame(frame(20, 20, () => 0), 20, 20).dark).toBe(1);
    expect(analyseFrame(new Uint8ClampedArray(0), 0, 0)).toEqual({ glare: 0, dark: 0, sharpness: 0, brightness: 0 });
  });
  it("measures a flat frame as unsharp and a high-contrast one as sharp", () => {
    const flat = analyseFrame(frame(32, 32, () => 128), 32, 32);
    const checks = analyseFrame(frame(32, 32, (x, y) => ((x + y) % 2 === 0 ? 40 : 200)), 32, 32);
    expect(flat.sharpness).toBe(0);
    expect(checks.sharpness).toBeGreaterThan(1000);
  });
  it("says one thing at a time, in the order dark, glare, sharp", () => {
    expect(hintFor({ glare: 0.5, dark: 0.9, sharpness: 0, brightness: 10 }).text).toMatch(/too dark/);
    expect(hintFor({ glare: 0.5, dark: 0, sharpness: 0, brightness: 200 }).text).toMatch(/glare/);
    expect(hintFor({ glare: 0, dark: 0, sharpness: 1, brightness: 120 }).text).toMatch(/not sharp/);
    expect(hintFor({ glare: 0, dark: 0, sharpness: 80, brightness: 120 })).toMatchObject({ ok: true });
  });
  it("crops the middle of the picture to the passport page's shape, whatever the camera's shape", () => {
    for (const [w, h] of [[1920, 1080], [1080, 1920], [640, 480], [800, 800]] as const) {
      const c = cropToFrame(w, h);
      expect(c.sx + c.sw).toBeLessThanOrEqual(w);
      expect(c.sy + c.sh).toBeLessThanOrEqual(h);
      expect(Math.abs(c.sw / c.sh - FRAME_ASPECT)).toBeLessThan(0.02);
      expect(Math.abs(c.sx - (w - c.sw - c.sx))).toBeLessThanOrEqual(1);
    }
  });
});

describe("the check on the photograph that was really taken", () => {
  const good = { glare: 0, dark: 0, sharpness: 80, brightness: 120 };
  it("accepts a clear, large enough photograph", () => {
    expect(stillProblem(good, 1728, 1217, "document")).toBeNull();
    expect(stillProblem(good, 640, 480, "face")).toBeNull();
  });
  it("says in words what is wrong with a poor one", () => {
    expect(stillProblem({ ...good, sharpness: 1 }, 1728, 1217, "document")).toMatch(/blurry/);
    expect(stillProblem({ ...good, glare: 0.5 }, 1728, 1217, "document")).toMatch(/glare/);
    expect(stillProblem({ ...good, dark: 0.9 }, 1728, 1217, "face")).toMatch(/too dark/);
    expect(stillProblem(good, 400, 280, "document")).toMatch(/too small/);
  });
});

describe("the selfie's face checks", () => {
  const W = 1280;
  const H = 960;
  const face = (h: number, cx = W / 2, cy = H / 2) => ({ x: cx - h / 2, y: cy - h / 2, width: h, height: h });
  it("is ready for one face, centred and about the right size", () => {
    expect(faceHint([face(H * 0.78 * 0.7)], W, H)).toMatchObject({ ok: true });
  });
  it("asks for a face when none is found and for one person when there are two", () => {
    expect(faceHint([], W, H).ok).toBe(false);
    expect(faceHint([face(300), face(300)], W, H).text).toMatch(/Only you/);
  });
  it("says closer, farther or centre, one at a time", () => {
    expect(faceHint([face(H * 0.78 * 0.3)], W, H).text).toMatch(/closer/);
    expect(faceHint([face(H * 0.78 * 0.95)], W, H).text).toMatch(/farther/);
    expect(faceHint([face(H * 0.78 * 0.7, W * 0.9)], W, H).text).toMatch(/Center/);
  });
});

describe("the document hint", () => {
  const good = { glare: 0, dark: 0, sharpness: 80, brightness: 120 };
  it("is ok only when the picture is big enough, bright, and sharp", () => {
    expect(documentHint(good, 1728, 1217)).toMatchObject({ ok: true });
    expect(documentHint(good, 640, 480)).toMatchObject({ ok: true }); // the server's own minimum is 480 px on the short side
  });
  it("says so when the camera is too small to read an ID", () => {
    expect(documentHint(good, 576, 405)).toMatchObject({ ok: false });
    expect(documentHint(good, 576, 405).text).toMatch(/too low in quality/);
  });
  it("calls a dim picture too dark, even when its grain looks sharp", () => {
    const dim = { glare: 0, dark: 0.1, sharpness: 200, brightness: 70 };
    expect(documentHint(dim, 1280, 720)).toMatchObject({ ok: false });
    expect(documentHint(dim, 1280, 720).text).toMatch(/too dark/);
  });
});

describe("the hold clock behind the automatic photograph", () => {
  const idle = { since: null, lastAt: null };
  it("fires once the checks have passed for the whole dwell, and not before", () => {
    let st = advanceHold(idle, true, 1000, DWELL_MS.document);
    expect(st).toMatchObject({ progress: 0, fire: false });
    st = advanceHold(st.state, true, 1300, DWELL_MS.document);
    expect(st.fire).toBe(false);
    expect(st.progress).toBeCloseTo(0.5);
    st = advanceHold(st.state, true, 1000 + DWELL_MS.document, DWELL_MS.document);
    expect(st).toMatchObject({ progress: 1, fire: true });
  });
  it("starts again from nothing the moment one check fails", () => {
    let st = advanceHold(idle, true, 0, DWELL_MS.document);
    st = advanceHold(st.state, true, 400, DWELL_MS.document);
    st = advanceHold(st.state, false, 500, DWELL_MS.document);
    expect(st).toMatchObject({ progress: 0, fire: false });
    st = advanceHold(st.state, true, 600, DWELL_MS.document);
    expect(st.progress).toBe(0); // the clock restarted
    expect(advanceHold(st.state, true, 600 + DWELL_MS.document - 1, DWELL_MS.document).fire).toBe(false);
  });
  it("treats a reading that is too old as a failure even though it passes", () => {
    const first = advanceHold(idle, true, 0, DWELL_MS.face);
    expect(advanceHold(first.state, true, STALE_MS + 1, DWELL_MS.face)).toMatchObject({ progress: 0, fire: false });
  });
});

describe("the ID outline check", () => {
  const W = 160;
  const H = 112;
  // a bright card with a margin of dark table round it: all four edges are straight lines near the frame's sides
  const card = frame(W, H, (x, y) => (x >= 8 && x < 152 && y >= 6 && y < 106 ? 200 : 50));
  it("finds all four edges of a card that fills the frame", () => {
    expect(outlineSides(card, W, H)).toBe(4);
  });
  it("finds a card that is tilted a little and whose edges are soft", () => {
    // each edge slopes by about 2 degrees across the picture, and goes from dark to bright over about 5 pixels
    const soft = (d: number) => Math.max(0, Math.min(1, 0.5 + d / 5));
    const tilted = frame(W, H, (x, y) => {
      const top = 8 + x * 0.035;
      const bottom = 104 + x * 0.035;
      const left = 9 + y * 0.035;
      const right = 150 + y * 0.035;
      const inside = Math.min(soft(y - top), soft(bottom - y), soft(x - left), soft(right - x));
      return Math.round(50 + 150 * inside);
    });
    expect(outlineSides(tilted, W, H)).toBe(4);
  });
  it("finds none on a plain wall or on camera grain", () => {
    expect(outlineSides(frame(W, H, () => 140), W, H)).toBe(0);
    // grain: a different random value at every pixel, from a fixed seed so the test never changes
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    expect(outlineSides(frame(W, H, () => 70 + Math.floor(rand() * 40)), W, H)).toBe(0);
  });
  it("does not take window blinds for a card: straight lines in one direction give only two sides", () => {
    const blinds = frame(W, H, (_x, y) => (Math.floor(y / 8) % 2 === 0 ? 90 : 160));
    expect(outlineSides(blinds, W, H)).toBeLessThan(4);
  });
  it("finds nothing in a picture too small to judge", () => {
    expect(outlineSides(new Uint8ClampedArray(0), 0, 0)).toBe(0);
  });
  it("starts with three edges, one across and one up and down, and not with fewer", () => {
    const none = { top: false, bottom: false, left: false, right: false };
    expect(outlineReady({ ...none, top: true, left: true, right: true })).toBe(true);
    expect(outlineReady({ ...none, bottom: true, left: true, right: true })).toBe(true);
    expect(outlineReady({ ...none, top: true, left: true })).toBe(false); // two edges are not enough: a face and a window corner give two
    expect(outlineReady({ ...none, top: true, bottom: true })).toBe(false); // window blinds: straight lines one way only
    expect(outlineReady({ ...none, left: true, right: true })).toBe(false);
    expect(outlineReady({ ...none, top: true })).toBe(false);
    expect(outlineReady({ top: true, bottom: true, left: true, right: true })).toBe(true);
  });
  it("tells the person how many edges it sees, and says a blurry picture is blurry before the outline", () => {
    const good = { glare: 0, dark: 0, sharpness: 80, brightness: 120 };
    const none = { top: false, bottom: false, left: false, right: false };
    expect(documentHint(good, 1280, 720, { ...none, top: true })).toMatchObject({ ok: false });
    expect(documentHint(good, 1280, 720, { ...none, top: true }).text).toMatch(/at least three.*edges 1 of 4/);
    expect(documentHint(good, 1280, 720, { ...none, top: true, left: true })).toMatchObject({ ok: false });
    expect(documentHint(good, 1280, 720, { ...none, top: true, left: true, right: true })).toMatchObject({ ok: true });
    expect(documentHint({ ...good, sharpness: 1 }, 1280, 720, none).text).toMatch(/not sharp/);
});
});

describe("a face is not a document", () => {
  it("refuses a large face and accepts the small portrait printed on a card", () => {
    expect(documentFaceProblem([{ x: 400, y: 100, width: 300, height: 400 }], 720)).toMatch(/face is in the picture/);
    expect(documentFaceProblem([{ x: 800, y: 300, width: 60, height: 70 }], 720)).toBeNull();
    expect(documentFaceProblem([], 720)).toBeNull();
  });
});
