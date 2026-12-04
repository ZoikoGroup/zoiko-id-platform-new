import { describe, expect, it } from "vitest";

import { askedTurns, framesFor, instructionAt, MAX_FRAMES, MIN_FRAMES, timeline, totalMs, withinLimits, type Turn } from "./liveness-logic";

const asked: Turn[] = ["left", "right", "left"];

describe("the head-turn challenge on the page", () => {
  it("reads the turns the server asked for and nothing else", () => {
    expect(askedTurns({ challenge: ["left", "right", "left"] })).toEqual(asked);
    expect(askedTurns({ challenge: ["left", "up", "down"] })).toEqual(["left", "up", "down"]);
    expect(askedTurns({ challenge: ["left", "sideways"] })).toBeNull();
    expect(askedTurns({ challenge: [] })).toBeNull();
    expect(askedTurns({ challenge: "left" })).toBeNull();
    expect(askedTurns({})).toBeNull();
    expect(askedTurns(null)).toBeNull();
    expect(askedTurns({ challenge: Array.from({ length: 9 }, () => "left") })).toBeNull();
  });

  it("shows straight first, each turn followed by straight, and straight at the end, with no gap and no overlap", () => {
    const t = timeline(asked);
    expect(t.map((i) => i.turn)).toEqual(["straight", "left", "straight", "right", "straight", "left", "straight", "straight"]);
    expect(t[0]!.fromMs).toBe(0);
    t.slice(1).forEach((i, n) => expect(i.fromMs).toBe(t[n]!.untilMs));
    expect(t.at(-1)!.untilMs).toBe(totalMs(asked));
  });

  it("gives every pose time to be held for several frames after a person has reacted", () => {
    for (const i of timeline(asked)) {
      expect(i.untilMs - i.fromMs).toBeGreaterThanOrEqual(1400);
    }
    const turns = timeline(asked).filter((i) => i.turn !== "straight");
    for (const i of turns) expect((i.untilMs - i.fromMs) / 500).toBeGreaterThanOrEqual(5); // 5+ frames in a turn window, more than the server's minimum run even after a slow start
  });

  it("takes a number of frames the server accepts", () => {
    expect(framesFor(asked)).toBeGreaterThanOrEqual(MIN_FRAMES);
    expect(framesFor(asked)).toBeLessThanOrEqual(MAX_FRAMES);
    expect(withinLimits(asked)).toBe(true);
    expect(withinLimits(Array.from({ length: 6 }, () => "left" as Turn))).toBe(false); // too long a run for the 40 frames the server takes
  });

  it("says the right thing at any moment and keeps the last instruction after the end", () => {
    expect(instructionAt(asked, 0).turn).toBe("straight");
    expect(instructionAt(asked, 1600).text).toMatch(/turn your head to your left/i);
    expect(instructionAt(asked, 1600 + 2800 + 100).turn).toBe("straight");
    expect(instructionAt(asked, totalMs(asked) + 5000).text).toMatch(/hold still/i);
  });

  it("tells the person to tilt their head for up and down, and keeps the same timing as a sideways turn", () => {
    const t = timeline(["up", "down", "left"]);
    expect(t.map((x) => x.turn)).toEqual(["straight", "up", "straight", "down", "straight", "left", "straight", "straight"]);
    expect(t[1]!.text).toMatch(/tilt your head up/i);
    expect(t[3]!.text).toMatch(/tilt your head down/i);
    expect(t[5]!.text).toMatch(/turn your head to your left/i);
    expect(totalMs(["up", "down", "left"])).toBe(totalMs(["left", "right", "left"]));
  });
});
