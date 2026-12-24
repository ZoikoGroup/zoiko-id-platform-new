import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssistantWidget } from "../src";
import { baseRoutes, BASE, mockApi, packet } from "./helpers";

class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
  constructor() {
    FakeRecognition.last = this;
  }
  hear(text: string, isFinal: boolean) {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
  }
}

const spoken: string[] = [];
const cancel = vi.fn();

beforeEach(() => {
  spoken.length = 0;
  cancel.mockClear();
  FakeRecognition.last = null;
  vi.stubGlobal("SpeechRecognition", FakeRecognition);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      lang = "";
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    },
  );
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak: (u: { text: string }) => spoken.push(u.text), cancel } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "speechSynthesis");
});

async function open() {
  const api = mockApi(baseRoutes({ "POST /messages": { status: 200, body: packet({ answer_text: "Zoiko iD is identity infrastructure." }) } }));
  const user = userEvent.setup();
  render(<AssistantWidget apiBase={BASE} fetchImpl={api.fetchImpl} />);
  await user.click(screen.getByRole("button", { name: /open the zoiko id assistant/i }));
  await screen.findByLabelText(/ask a question/i);
  return { api, user };
}

describe("voice input and read-aloud", () => {
  it("a spoken question is sent on its own and its answer is read aloud without another click", async () => {
    const { api, user } = await open();
    await user.click(screen.getByRole("button", { name: /ask by voice/i }));
    const rec = FakeRecognition.last!;
    expect(rec.start).toHaveBeenCalled();
    act(() => rec.hear("what is zoiko id", true));
    await user.click(screen.getByRole("button", { name: /stop listening and send/i }));
    await screen.findByRole("article");
    expect(api.calls.filter((c) => c.method === "POST" && c.path === "/messages")).toHaveLength(1);
    expect(spoken).toEqual(["Zoiko iD is identity infrastructure."]);
  });

  it("a typed question is not read aloud until the speaker button is pressed", async () => {
    const { user } = await open();
    await user.type(screen.getByLabelText(/ask a question/i), "What is Zoiko iD?");
    await user.click(screen.getByRole("button", { name: /^send$/i }));
    await screen.findByRole("article");
    expect(spoken).toEqual([]);
    await user.click(await screen.findByRole("button", { name: /read this answer aloud/i }));
    expect(spoken).toEqual(["Zoiko iD is identity infrastructure."]);
    expect(screen.getByRole("button", { name: /stop reading/i }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a blocked microphone is explained and nothing is sent", async () => {
    const { api, user } = await open();
    await user.click(screen.getByRole("button", { name: /ask by voice/i }));
    act(() => FakeRecognition.last!.onerror?.({ error: "not-allowed" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/microphone is blocked/i);
    expect(api.calls.some((c) => c.method === "POST" && c.path === "/messages")).toBe(false);
  });

  it("shows no mic or speaker where the browser has neither", async () => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, "speechSynthesis");
    await open();
    expect(screen.queryByRole("button", { name: /ask by voice/i })).toBeNull();
  });
});
