/** The guided camera capture's rules (CR-124). Everything here is a HINT to help a person take a better photograph. The platform decides on the photograph it receives, never on these numbers. */

export type FrameAnalysis = { glare: number; dark: number; sharpness: number; brightness: number };

/** A passport's data page is about 125 by 88 millimetres: the on-screen frame keeps that shape so the page fills it and nothing else does. */
export const FRAME_ASPECT = 1.42;
/** The share of the width the frame takes. */
export const FRAME_WIDTH_SHARE = 0.9;

/** Hint thresholds on a small preview frame. They are starting points, unmeasured against real photographs; the server's own checks on the full photograph decide. */
export const HINT_LIMITS = { glareMax: 0.4, darkMax: 0.5, sharpMin: 12 } as const;

/** Glare (near-white share), darkness (near-black share), sharpness (variance of a Laplacian over the grey frame) and average brightness, from RGBA pixels. */
export function analyseFrame(rgba: ArrayLike<number>, width: number, height: number): FrameAnalysis {
  const n = width * height;
  if (n === 0 || rgba.length < n * 4) return { glare: 0, dark: 0, sharpness: 0, brightness: 0 };
  const grey = new Float32Array(n);
  let glare = 0;
  let dark = 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const g = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
    grey[i] = g;
    sum += g;
    if (g >= 245) glare += 1;
    if (g < 40) dark += 1; // the server counts grey levels 0 to 39 as near-black, so the hint and the verdict agree
  }
  let mean = 0;
  let m2 = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const lap = grey[i - 1]! + grey[i + 1]! + grey[i - width]! + grey[i + width]! - 4 * grey[i]!;
      count += 1;
      const d = lap - mean;
      mean += d / count;
      m2 += d * (lap - mean);
    }
  }
  return { glare: glare / n, dark: dark / n, sharpness: count > 1 ? m2 / (count - 1) : 0, brightness: sum / n };
}

/** What to tell the person right now. The first problem found is the one said, so the advice is one thing at a time. */
export function hintFor(a: FrameAnalysis): { ok: boolean; text: string } {
  if (a.dark > HINT_LIMITS.darkMax) return { ok: false, text: "It is too dark. Move to where there is more light." };
  if (a.glare > HINT_LIMITS.glareMax) return { ok: false, text: "There is glare. Tilt the page a little so the light does not bounce into the camera." };
  if (a.sharpness < HINT_LIMITS.sharpMin) return { ok: false, text: "It is not sharp. Hold still and move a little closer or further away until the text is crisp." };
  return { ok: true, text: "Light and focus look fine. Fit your whole ID inside the frame." };
}

/** How long every check must keep passing before the photograph is taken by itself (ZID-CAP-001 seeds: ID 600 ms, selfie 800 ms). Starting points, not measured values. */
export const DWELL_MS = { document: 600, face: 800 } as const;
/** A reading older than this is stale: the green is cleared even if no new reading arrives. */
export const STALE_MS = 600;
/** After this many photographs that failed their re-check on one screen, the camera stops taking them by itself and the person uses the button, an upload, or their phone. */
export const MAX_AUTO_FAILS = 5;

export type HoldState = { since: number | null; lastAt: number | null };
export type HoldStep = { state: HoldState; progress: number; fire: boolean };

/** One step of the hold clock. A passing reading starts or continues the clock; any failing or stale reading resets it at once (nothing is smoothed over). `fire` is true once, when the clock reaches the dwell. */
export function advanceHold(prev: HoldState, ok: boolean, now: number, dwellMs: number): HoldStep {
  const stale = prev.lastAt !== null && now - prev.lastAt > STALE_MS;
  if (!ok || stale) return { state: { since: ok ? now : null, lastAt: now }, progress: 0, fire: false };
  const since = prev.since ?? now;
  const progress = Math.min(1, (now - since) / dwellMs);
  return { state: { since, lastAt: now }, progress, fire: progress >= 1 };
}

/** The server (idv_image.py, min_short_side) refuses a document photograph whose short side is under 480 px. The page checks the same number on what it sends, so it never says "good" for a photograph the server will refuse. */
export const MIN_DOCUMENT_SHORT_SIDE = 480;

/** The result of looking at the photograph that was actually taken (not the preview): the same light, glare and sharpness checks, and the size. `null` means it passes. */
export function stillProblem(a: FrameAnalysis, width: number, height: number, kind: "document" | "face"): string | null {
  if (kind === "document" && Math.min(width, height) < MIN_DOCUMENT_SHORT_SIDE) return "The camera gives too small a picture to read an ID. Use Upload a picture or your device camera.";
  if (a.dark > HINT_LIMITS.darkMax) return "That photo was too dark. Move to where there is more light and try again.";
  if (a.glare > HINT_LIMITS.glareMax) return "That photo had glare. Tilt it a little so the light does not bounce into the camera, and try again.";
  if (a.sharpness < HINT_LIMITS.sharpMin) return "That photo was blurry. Hold still and try again.";
  return null;
}

export type Box = { x: number; y: number; width: number; height: number };
/** The oval's share of the picture height, and the share of the oval the face should fill (spec seed 55 to 85%). */
export const OVAL_HEIGHT_SHARE = 0.78;
export const FACE_OF_OVAL = { min: 0.55, max: 0.85 } as const;
export const FACE_CENTRE_TOLERANCE = 0.12;

/** What to tell a person from the faces the browser found, on a picture of `w` by `h`. One thing at a time; `ok` only for exactly one face, centred in the oval and about the right size. */
export function faceHint(faces: Box[], w: number, h: number): { ok: boolean; text: string } {
  if (w <= 0 || h <= 0 || faces.length === 0) return { ok: false, text: "Center your face in the oval." };
  if (faces.length > 1) return { ok: false, text: "Only you should be in the picture." };
  const f = faces[0]!;
  const share = f.height / (h * OVAL_HEIGHT_SHARE);
  if (share < FACE_OF_OVAL.min) return { ok: false, text: "Move closer." };
  if (share > FACE_OF_OVAL.max) return { ok: false, text: "Move farther away." };
  const dx = (f.x + f.width / 2) / w - 0.5;
  const dy = (f.y + f.height / 2) / h - 0.5;
  if (Math.abs(dx) > FACE_CENTRE_TOLERANCE || Math.abs(dy) > FACE_CENTRE_TOLERANCE) return { ok: false, text: "Center your face in the oval." };
  return { ok: true, text: "Hold still. We will take the photo automatically." };
}

/** A document in good light is bright. A dim or covered camera gives a grainy, dark picture whose noise looks like sharpness, so a document picture whose average brightness is under this is called too dark. A starting value, unmeasured. */
export const MIN_DOCUMENT_BRIGHTNESS = 100;

/** Does the picture have an outline like an ID filling the frame? The guide asks the person to fill the frame with the ID, so each of its four edges should show as one straight, strong line close to that side of the frame. For each side a band (the outer 12% of the picture, on the side's own axis) is searched column by column (row by row for the left and right): the strongest step across the band is found (measured over 4 pixels, so a soft or slightly blurred edge still counts). The side counts when most positions have a strong step AND those steps lie on one straight line, which may be tilted a little (a hand-held card never sits exactly level). Grain, a plain wall or a face has no such line; a few straight lines, such as window blinds, can still give a side or two, so all four are required. Starting values, unmeasured on real cards: tune them. */
export const OUTLINE = { band: 0.12, step: 28, share: 0.5, tolerance: 2.5, lineShare: 0.7, maxSlope: 0.18, sidesNeeded: 3 } as const;
export type Edges = { top: boolean; bottom: boolean; left: boolean; right: boolean };
/** Enough of an outline to start: at least three (sidesNeeded) -- at least `sidesNeeded` edges, and at least one across (top or bottom) AND one up and down (left or right). A hand-held card rarely shows all four edges, and window blinds give only straight lines in one direction, so two edges that are both horizontal never count. */
export function outlineReady(e: Edges): boolean {
  const count = [e.top, e.bottom, e.left, e.right].filter(Boolean).length;
  return count >= OUTLINE.sidesNeeded && (e.top || e.bottom) && (e.left || e.right);
}
export function outlineEdges(rgba: ArrayLike<number>, width: number, height: number): Edges {
  const none: Edges = { top: false, bottom: false, left: false, right: false };
  if (width < 40 || height < 40 || rgba.length < width * height * 4) return none;
  const grey = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) grey[i] = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  const at = (x: number, y: number) => grey[y * width + x]!;
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  /** `along` positions of one side, `across` positions of its band; `value(a, c)` reads the picture at (along a, across c) in that side's own axes. */
  function side(alongLen: number, acrossFrom: number, acrossTo: number, value: (a: number, c: number) => number): boolean {
    const margin = Math.floor(alongLen * 0.1);
    const peaks: { a: number; c: number }[] = [];
    let positions = 0;
    for (let a = margin; a < alongLen - margin; a += 1) {
      positions += 1;
      let best = 0;
      let bestAt = -1;
      for (let c = Math.max(2, acrossFrom); c < acrossTo - 2; c += 1) {
        const step = Math.abs(value(a, c + 2) - value(a, c - 2));
        if (step > best) {
          best = step;
          bestAt = c;
        }
      }
      if (best >= OUTLINE.step) peaks.push({ a, c: bestAt });
    }
    if (positions === 0 || peaks.length / positions < OUTLINE.share || peaks.length < 8) return false;
    // one straight line through the peaks, tilted by at most maxSlope: the median slope between peaks a quarter of the way apart, then the median offset
    const gap = Math.max(1, Math.floor(peaks.length / 4));
    const slopes: number[] = [];
    for (let k = 0; k + gap < peaks.length; k += 1) slopes.push((peaks[k + gap]!.c - peaks[k]!.c) / (peaks[k + gap]!.a - peaks[k]!.a));
    const slope = median(slopes);
    if (Math.abs(slope) > OUTLINE.maxSlope) return false;
    const offset = median(peaks.map((p) => p.c - slope * p.a));
    return peaks.filter((p) => Math.abs(p.c - (offset + slope * p.a)) <= OUTLINE.tolerance).length / peaks.length >= OUTLINE.lineShare;
  }
  const bh = Math.max(5, Math.floor(height * OUTLINE.band));
  const bw = Math.max(5, Math.floor(width * OUTLINE.band));
  return {
    top: side(width, 0, bh, (x, y) => at(x, y)), // top edge: columns, searched down the top band
    bottom: side(width, height - bh, height, (x, y) => at(x, y)),
    left: side(height, 0, bw, (y, x) => at(x, y)), // left edge: rows, searched across the left band
    right: side(height, width - bw, width, (y, x) => at(x, y)),
  };
}
/** How many of the four edges were found. */
export const outlineSides = (rgba: ArrayLike<number>, width: number, height: number): number => Object.values(outlineEdges(rgba, width, height)).filter(Boolean).length;

/** What to tell the person about the document right now: the camera's size, then light, glare and sharpness. It cannot tell that a card is in the frame (a pixel rule cannot tell a card from a busy room), so "ok" only means the picture is bright, sharp and large enough to read. */
export function documentHint(a: FrameAnalysis, cropWidth: number, cropHeight: number, edges?: Edges): { ok: boolean; text: string } {
  if (Math.min(cropWidth, cropHeight) < MIN_DOCUMENT_SHORT_SIDE) return { ok: false, text: "This camera is too low in quality to read an ID. Use Upload a picture or your device camera." };
  if (a.brightness < MIN_DOCUMENT_BRIGHTNESS || a.dark > HINT_LIMITS.darkMax) return { ok: false, text: "It is too dark. Move to where there is more light." };
  const quality = hintFor(a);
  if (!quality.ok) return quality;
  // the outline is checked last, so a blurry or dark picture is told so first; the count is shown while the check is being tuned on real cards
  if (edges !== undefined && !outlineReady(edges)) {
    const found = [edges.top, edges.bottom, edges.left, edges.right].filter(Boolean).length;
    return { ok: false, text: `Fit your ID inside the frame so at least three of its edges, including one across and one up and down, are in view. (edges ${found} of 4)` };
  }
  return { ok: true, text: "Looks clear. Hold still: the photo is taken automatically." };
}

/** The part of the camera picture inside the on-screen frame, centred, so what is sent is what the person framed. */
export function cropToFrame(videoWidth: number, videoHeight: number): { sx: number; sy: number; sw: number; sh: number } {
  let sw = Math.floor(videoWidth * FRAME_WIDTH_SHARE);
  let sh = Math.floor(sw / FRAME_ASPECT);
  if (sh > videoHeight) {
    sh = Math.floor(videoHeight * FRAME_WIDTH_SHARE);
    sw = Math.floor(sh * FRAME_ASPECT);
  }
  return { sx: Math.floor((videoWidth - sw) / 2), sy: Math.floor((videoHeight - sh) / 2), sw, sh };
}

/** A large face in the picture is not a document. The portrait printed on an ID card is small (about a tenth of the picture height); a person's own face is far bigger. */
export const DOCUMENT_FACE_MAX = 0.3;
export function documentFaceProblem(faces: Box[], height: number): string | null {
  return faces.some((f) => f.height / height > DOCUMENT_FACE_MAX) ? "A face is in the picture. Show only the ID card to the camera, and keep your face out of it." : null;
}
