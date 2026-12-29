"use client";

import { Banner, Button, TextField } from "@zoiko/ui";
import { useEffect, useState } from "react";

import { CameraStep } from "@/features/account/idv/camera-step";
import { documentLabel, hasBack, IDENTITY_DOCUMENTS } from "@/features/account/idv/documents";
import { fileToBase64 } from "@/features/account/idv/logic";

import type { EmbedEvent } from "./embed-events";
import { askedTurns, withinLimits, type Turn } from "./liveness-logic";
import { LivenessStep, type Recording } from "./liveness-step";
import { attemptsText, captureProblem, DECLINED_TEXT, detailsProblem, EXHAUSTED_TEXT, finishedLive, nextAfter, noticeLines, REVIEW_TEXT, refusalText, type CaptureAnswer } from "./live-logic";
import { safeReturn } from "./logic";

type Call = (body: unknown) => Promise<{ ok: boolean; data?: unknown }>;

type Step =
  | { kind: "notice" }
  | { kind: "details" }
  | { kind: "type" }
  | { kind: "document" }
  | { kind: "back" }
  | { kind: "selfie" }
  | { kind: "sending" }
  | { kind: "end"; text: string; back: string | null; outcome: "completed" | "declined" | "exhausted" };

/** The person's side of a live check: the notice first and a plain choice, then the document, then the face, then a truthful end. Camera screens are the identity page's own. The page never shows a
 * score, a result or an accusation, and never stores a photograph: the two files live in memory until they are sent, and a retake discards them. */
export function LiveCheck({ requestedBy, noticeVersion, attemptsLeft, photosKeptDays = 0, liveness = false, cameraOnly = false, nameSource = "person", call, onEvent }: { requestedBy: string; noticeVersion: string | null; attemptsLeft: number; photosKeptDays?: number; liveness?: boolean; cameraOnly?: boolean; nameSource?: "person" | "company" | "none"; call: Call; onEvent?: (e: EmbedEvent) => void }) {
  const [step, setStep] = useState<Step>({ kind: "notice" });
  // tell the company's page (when this is shown inside one) where the person is
  useEffect(() => {
    if (step.kind === "end") onEvent?.({ type: "finished", outcome: step.outcome });
    else onEvent?.({ type: "step", step: step.kind });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one message per change of step
  }, [step.kind]);
  const [doc, setDoc] = useState<File | null>(null);
  // which document, only to know whether to ask for its back. The back is kept for a person to look at; nothing reads it.
  const [docType, setDocType] = useState("");
  const [back, setBack] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const [nonce, setNonce] = useState<string | null>(null);
  const [asked, setAsked] = useState<Turn[] | null>(null);
  const [left, setLeft] = useState(attemptsLeft);
  const [retry, setRetry] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function answerNotice(consented: boolean) {
    setBusy(true);
    setProblem(null);
    try {
      const r = await call({ action: "consent", consented, notice_version: noticeVersion ?? "" });
      if (!r.ok) {
        setProblem("That could not be sent. The link may have ended. Ask the company for a new one.");
        return;
      }
      if (!consented) {
        setStep({ kind: "end", text: DECLINED_TEXT, back: safeReturn((r.data as { return_origin?: string }).return_origin), outcome: "declined" });
        return;
      }
      await freshNonce();
      // the person types a name only when the company did not send it (or turn the check off)
      setStep({ kind: nameSource === "person" ? "details" : "type" });
    } catch {
      setProblem("That could not be sent right now. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function freshNonce(): Promise<boolean> {
    const n = await call({ action: "nonce" });
    if (!n.ok) return false;
    const d = n.data as { nonce?: string; attempts_left?: number };
    setNonce(d.nonce ?? null);
    const turns = askedTurns(n.data);
    setAsked(turns && withinLimits(turns) ? turns : null);
    if (typeof d.attempts_left === "number") setLeft(d.attempts_left);
    return Boolean(d.nonce);
  }

  async function send(document: File, selfie: File, recording?: Recording["frames"]) {
    const why = captureProblem({ document, selfie });
    if (why || !nonce) {
      setProblem(why ?? "This could not be started. Please begin again.");
      return;
    }
    setStep({ kind: "sending" });
    setProblem(null);
    try {
      const r = await call({
        action: "capture",
        nonce,
        captured_at: new Date().toISOString(),
        image_base64: await fileToBase64(document),
        selfie_base64: await fileToBase64(selfie),
        ...(back && hasBack(docType) ? { back_image_base64: await fileToBase64(back) } : {}),
        ...(nameSource === "person" ? { name: name.trim() } : {}),
        ...(number.trim() ? { number: number.trim() } : {}),
        ...(recording ? { liveness_frames: recording } : {}),
      });
      if (!r.ok) {
        // the name was not on the document, or the document could not be read: nothing was decided or spent, so the person corrects the name or retakes the photograph
        const why = refusalText(r.data);
        setProblem(why ?? "That could not be sent. Please try again. If it keeps happening, the link may have ended.");
        setStep({ kind: why && nameSource === "person" ? "details" : "document" });
        setDoc(null);
        await freshNonce();
        return;
      }
      const a = r.data as CaptureAnswer;
      const next = nextAfter(a);
      if (next.kind === "done") {
        setStep({ kind: "end", text: next.review ? REVIEW_TEXT(requestedBy) : next.exhausted ? EXHAUSTED_TEXT(requestedBy) : finishedLive(requestedBy), back: safeReturn(a.return_origin), outcome: next.exhausted && !next.review ? "exhausted" : "completed" });
        return;
      }
      // a retake: the files are dropped, the reason is shown with the tries left, and a new one-time value is fetched
      setRetry(next.text);
      setLeft(next.left);
      setDoc(null);
      await freshNonce();
      setStep({ kind: "document" });
    } catch {
      setProblem("That could not be sent right now. Please try again.");
      setDoc(null);
      setStep({ kind: "document" });
    }
  }

  if (step.kind === "end") {
    return (
      <section className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Thank you</h1>
        <p role="status" className="text-ink-muted">
          {step.text}
        </p>
        {step.back ? (
          <a className="inline-block text-brand-600 underline" href={step.back} rel="noreferrer noopener">
            Back to {requestedBy}
          </a>
        ) : null}
      </section>
    );
  }
  if (step.kind === "details") {
    const why = detailsProblem(name);
    return (
      <section className="space-y-4">
        <p className="text-sm font-medium text-ink-muted" aria-live="polite">
          {attemptsText(left)}
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Your details</h1>
        <p className="text-ink-muted">Type your name exactly as it is written on the document you will photograph. We check it against the document. It is not kept.</p>
        {problem ? (
          <p role="alert" className="text-sm text-danger-fg">
            {problem}
          </p>
        ) : null}
        <TextField label="Full name on the document" isRequired value={name} onChange={setName} />
        <TextField label="Document number (optional)" mono value={number} onChange={setNumber} />
        <Button
          isDisabled={why !== null}
          onPress={() => {
            setProblem(null);
            setStep({ kind: "type" });
          }}
        >
          Continue
        </Button>
      </section>
    );
  }
  if (step.kind === "sending") {
    return (
      <p role="status" className="text-ink-muted">
        We have your photographs and are checking them. This takes a few seconds.
      </p>
    );
  }
  if (step.kind === "type") {
    return (
      <section className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Which document will you use?</h1>
        <p className="text-ink-muted">Choose a document with your photograph on it. For a card, we ask for both sides.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {IDENTITY_DOCUMENTS.map((d) => (
            <Button
              key={d.value}
              variant="secondary"
              onPress={() => {
                setDocType(d.value);
                setDoc(null);
                setBack(null);
                setStep({ kind: "document" });
              }}
            >
              {d.label}
            </Button>
          ))}
        </div>
      </section>
    );
  }
  if (step.kind === "back") {
    return (
      <section className="space-y-3">
        <p className="text-sm font-medium text-ink-muted" aria-live="polite">
          {attemptsText(left)}
        </p>
        <CameraStep
          key="back"
          title={`Back of your ${documentLabel(docType).toLowerCase()}`}
          hint="Turn the card over and photograph the back, flat, in good light, all four corners in view."
          facing="environment"
          frame="document"
          allowUpload={!cameraOnly}
          skipReviewWhenAuto
          uploadLabel="Upload a photograph of the back"
          deviceLabel="Take a photograph of the back with your device's camera app"
          onBack={() => setStep({ kind: "document" })}
          onUse={(f) => {
            setBack(f);
            setStep({ kind: "selfie" });
          }}
        />
      </section>
    );
  }
  if (step.kind === "document" || step.kind === "selfie") {
    const isDoc = step.kind === "document";
    return (
      <section className="space-y-3">
        <p className="text-sm font-medium text-ink-muted" aria-live="polite">
          Step {isDoc ? "1" : "2"} of 2 · {attemptsText(left)}
        </p>
        {retry && isDoc ? (
          <Banner tone="info" title="Let us try again">
            {retry}
          </Banner>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-danger-fg">
            {problem}
          </p>
        ) : null}
        {isDoc ? (
          <CameraStep
            key="document"
            title={hasBack(docType) ? `Front of your ${documentLabel(docType).toLowerCase()}` : "Photograph your identity document"}
            hint="Put the document on a plain surface and fit it inside the frame. The photograph of your face on it must be clear."
            facing="environment"
            frame="document"
            allowUpload={!cameraOnly}
            skipReviewWhenAuto
            uploadLabel="Upload a photograph of the document"
            deviceLabel="Take a photograph of the document with your device's camera app"
            onBack={() => setStep({ kind: "type" })}
            onUse={(f) => {
              setDoc(f);
              setRetry(null);
              setStep({ kind: hasBack(docType) ? "back" : "selfie" });
            }}
          />
        ) : liveness && asked ? (
          <LivenessStep
            key="liveness"
            asked={asked}
            onBack={() => setStep({ kind: "document" })}
            onDone={(r) => {
              if (doc) void send(doc, r.selfie, r.frames);
            }}
          />
        ) : (
          <CameraStep
            key="selfie"
            title="Take a photograph of your face"
            hint="Face the camera in good light. Take off glasses or a hat. Only you should be in the picture."
            facing="user"
            frame="face"
            deviceLabel="Take a photograph of your face with your device's camera app"
            onBack={() => setStep({ kind: "document" })}
            onUse={(f) => {
              if (doc) void send(doc, f);
            }}
          />
        )}
      </section>
    );
  }
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-ink">Before we start</h1>
      <ul className="list-disc space-y-2 pl-5 text-ink-muted">
        {noticeLines(requestedBy, photosKeptDays, liveness).map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button isDisabled={busy} pending={busy} onPress={() => void answerNotice(true)}>
          I understand and want to continue
        </Button>
        <Button variant="secondary" isDisabled={busy} onPress={() => void answerNotice(false)}>
          No thanks
        </Button>
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-danger-fg">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
