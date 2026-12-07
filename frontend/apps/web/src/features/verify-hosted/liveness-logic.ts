/** The head-turn challenge on the person's page (CR-185): which instructions to show, for how long, and when a frame is taken. Pure, so the timing can be tested without a camera.
 *
 * The server chooses the order of turns (it is in the answer that carries the one-time capture value) and judges the recording against it; this page only shows the instructions and records. Each turn is
 * "turn your head to your left (or right)" and is followed by "now look straight at the camera", so the server can tell two turns the same way apart. Frames are taken every 500 ms from the first
 * instruction to the last and the straight one at the end is also the photograph that is compared with the document. The windows are long enough for a person to react and still be seen
 * holding each pose for several frames. */

export type Turn = "left" | "right" | "up" | "down"; // up and down only when the deployment asks for them

export const FRAME_INTERVAL_MS = 500;
export const MAX_FRAMES = 40;
export const MIN_FRAMES = 8;
const LEAD_MS = 1500; // look straight at the camera first: the person's own straight position is read from these frames
const TURN_MS = 2800;
const BACK_MS = 2100;
const TAIL_MS = 1500; // and hold straight at the end

export type Instruction = { text: string; turn: Turn | "straight"; fromMs: number; untilMs: number };

export const isTurn = (x: unknown): x is Turn => x === "left" || x === "right" || x === "up" || x === "down";

/** What the person is told for one turn. Left and right are the person's own left and right. */
export const turnText = (t: Turn): string =>
  t === "up" ? "Slowly tilt your head up" : t === "down" ? "Slowly tilt your head down" : `Slowly turn your head to your ${t}`;

/** The turns the server asked for, or null when the answer carries none or something that is not a list of turns. */
export function askedTurns(answer: unknown): Turn[] | null {
  const c = (answer as { challenge?: unknown } | null)?.challenge;
  if (!Array.isArray(c) || c.length < 1 || c.length > 6 || !c.every(isTurn)) return null;
  return c as Turn[];
}

/** What to say and when, for the turns asked: straight, then each turn followed by straight, then straight to the end. */
export function timeline(asked: Turn[]): Instruction[] {
  const out: Instruction[] = [{ text: "Look straight at the camera", turn: "straight", fromMs: 0, untilMs: LEAD_MS }];
  let at = LEAD_MS;
  for (const t of asked) {
    out.push({ text: turnText(t), turn: t, fromMs: at, untilMs: at + TURN_MS });
    at += TURN_MS;
    out.push({ text: "Now look straight at the camera", turn: "straight", fromMs: at, untilMs: at + BACK_MS });
    at += BACK_MS;
  }
  out.push({ text: "Hold still, looking straight at the camera", turn: "straight", fromMs: at, untilMs: at + TAIL_MS });
  return out;
}

export const totalMs = (asked: Turn[]): number => timeline(asked).at(-1)?.untilMs ?? 0;

/** How many frames the whole run takes, and whether that is inside what the server accepts. */
export function framesFor(asked: Turn[]): number {
  return Math.floor(totalMs(asked) / FRAME_INTERVAL_MS);
}
export const withinLimits = (asked: Turn[]): boolean => framesFor(asked) >= MIN_FRAMES && framesFor(asked) <= MAX_FRAMES;

/** The instruction showing at `ms` from the start (the last one holds after the end). */
export function instructionAt(asked: Turn[], ms: number): Instruction {
  const all = timeline(asked);
  return all.find((i) => ms >= i.fromMs && ms < i.untilMs) ?? all[all.length - 1]!;
}
