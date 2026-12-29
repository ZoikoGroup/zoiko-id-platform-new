"use client";

import { ApiError, type IdvCase } from "@zoiko/api-client";
import { Banner, Button, Card, Checkbox, Select, TextField } from "@zoiko/ui";
import { ArrowLeft, ArrowRight, Camera, Check, ChevronDown, Clock, FileText, IdCard, Lock, ScanFace, ShieldCheck, Smartphone, Sparkles, UserCheck, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { QrCode } from "@/features/verify-session/qr";
import { useCellMutation, useCellQuery } from "@/lib/cell";

import { Answer } from "./answer";
import { CameraStep } from "./camera-step";
import { COUNTRIES } from "./countries";
import { IDENTITY_DOCUMENTS, documentLabel, hasBack, photographAdvice } from "./documents";
import { Failed } from "./failed";
import { FACE_ATTEMPTS, FACE_ROUTE, MY_IDV_KEY, fileToBase64 } from "./logic";
import { useObjectUrl } from "./use-object-url";
import {
  NO_WIZARD_DETAILS,
  STEP_TITLE,
  TOTAL_SCREENS,
  WIZARD_STEPS,
  detailsProblem,
  firstIncomplete,
  fullName,
  marketFor,
  phoneLink,
  resumeFrom,
  type WizardDetails,
  type WizardStep,
} from "./wizard-logic";

/** The labels of the screens in the progress bar, in order. The last, the result, is the check card that appears once a case exists. */
const STEP_NAMES = ["Start", "Details", "Guide", "Document", "Photo", "Selfie", "Review", "Result"];

/** Metadata displayed in the elevated step header: icon, subtle eyebrow label, and icon accent gradient. */
const STEP_META: Record<WizardStep, { icon: ReactNode; eyebrow: string; accent: string }> = {
  INTRO: { icon: <Sparkles className="size-5" aria-hidden />, eyebrow: "Getting started", accent: "from-brand-500 to-sky-500" },
  DETAILS: { icon: <UserRound className="size-5" aria-hidden />, eyebrow: "Personal details", accent: "from-brand-500 to-indigo-500" },
  HOW: { icon: <ScanFace className="size-5" aria-hidden />, eyebrow: "Quick walkthrough", accent: "from-sky-500 to-brand-600" },
  DOCUMENT: { icon: <IdCard className="size-5" aria-hidden />, eyebrow: "Document selection", accent: "from-brand-600 to-cyan-500" },
  DOCUMENT_PHOTO: { icon: <Camera className="size-5" aria-hidden />, eyebrow: "Document capture", accent: "from-brand-500 to-sky-500" },
  SELFIE: { icon: <ScanFace className="size-5" aria-hidden />, eyebrow: "Face check", accent: "from-cyan-500 to-brand-600" },
  REVIEW: { icon: <ShieldCheck className="size-5" aria-hidden />, eyebrow: "Final review", accent: "from-emerald-500 to-brand-600" },
};

/** Responsive 8-step progress indicator with glassmorphic surface, glowing active node, and animated track fill. */
function Progress({ position }: { position: number }) {
  const pct = Math.round((position / TOTAL_SCREENS) * 100);
  const currentName = STEP_NAMES[position - 1] ?? "";
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface-sunken/80 p-4 shadow-inner backdrop-blur-md sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-brand-600/20 to-sky-500/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-brand-700 ring-1 ring-inset ring-brand-500/30">
            <span aria-hidden className="size-1.5 rounded-full bg-brand-600" />
            Step {position} of {TOTAL_SCREENS}
          </span>
          <span className="text-xs font-semibold text-ink md:hidden">{currentName}</span>
        </div>
        <span className="rounded-md bg-surface/70 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-ink-muted ring-1 ring-border/60">
          {pct}%
        </span>
      </div>

      {/* Mobile progress bar */}
      <div className="mt-3.5 space-y-2 md:hidden">
        <div className="h-2 w-full overflow-hidden rounded-full bg-sunken" role="presentation">
          <div
            className="h-full rounded-full bg-gradient-to-r from-brand-500 via-sky-500 to-brand-700 transition-all duration-500 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex justify-between gap-1" aria-hidden="true">
          {STEP_NAMES.map((name, i) => {
            const n = i + 1;
            return (
              <span
                key={name}
                className={`h-1 flex-1 rounded-full transition-all duration-300 ${
                  n < position ? "bg-brand-600" : n === position ? "bg-sky-500" : "bg-border"
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Tablet & Desktop 8-step horizontal stepper */}
      <ol className="relative mt-5 hidden grid-cols-8 gap-1 md:grid" aria-label="Progress">
        <span aria-hidden="true" className="pointer-events-none absolute left-[6.25%] right-[6.25%] top-[17px] h-0.5 rounded-full bg-border" />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-[6.25%] top-[17px] h-0.5 rounded-full bg-gradient-to-r from-brand-600 via-sky-500 to-brand-500 shadow-[0_0_8px_rgba(37,99,235,0.45)] transition-all duration-500 ease-out"
          style={{ width: `${((position - 1) / (STEP_NAMES.length - 1)) * 87.5}%` }}
        />
        {STEP_NAMES.map((name, i) => {
          const n = i + 1;
          const state = n < position ? "done" : n === position ? "current" : "todo";
          return (
            <li
              key={name}
              className="relative z-10 flex flex-col items-center gap-2 text-center"
              aria-current={state === "current" ? "step" : undefined}
            >
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold transition-all duration-300 ${
                  state === "done"
                    ? "bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-md shadow-brand-600/25 ring-2 ring-brand-500/30"
                    : state === "current"
                      ? "bg-surface text-brand-700 shadow-lg shadow-brand-600/25 ring-[3px] ring-brand-500/70 ring-offset-2 ring-offset-surface-sunken"
                      : "bg-surface/90 text-ink-subtle ring-1 ring-border"
                }`}
              >
                {state === "done" ? <Check aria-hidden className="size-4 stroke-[2.5]" /> : n}
              </span>
              <span
                className={`text-[11px] leading-tight transition-colors ${
                  state === "current" ? "font-bold text-ink" : state === "done" ? "font-medium text-ink-muted" : "font-medium text-ink-subtle"
                }`}
              >
                {name}
                <span className="sr-only">{state === "done" ? " (done)" : state === "current" ? " (current step)" : ""}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Visual 3-stage journey strip shown at the top of Step 1 to give instant clarity and polish. */
function JourneyPreview() {
  const stages = [
    { icon: <IdCard className="size-4" aria-hidden />, label: "Scan ID", sub: "Photo or PDF", tone: "from-brand-500/20 to-brand-600/5 text-brand-700 ring-brand-500/25" },
    { icon: <ScanFace className="size-4" aria-hidden />, label: "Take Selfie", sub: "Quick live shot", tone: "from-sky-500/20 to-cyan-500/5 text-sky-600 dark:text-sky-400 ring-sky-500/25" },
    { icon: <UserCheck className="size-4" aria-hidden />, label: "Instant Match", sub: "Result in seconds", tone: "from-emerald-500/20 to-teal-500/5 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25" },
  ];
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-1 gap-3 rounded-2xl border border-border/80 bg-gradient-to-br from-surface-sunken/80 via-surface/50 to-brand-600/[0.04] p-4 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center sm:p-5"
    >
      {stages.flatMap((s, idx) => {
        const node = (
          <div key={s.label} className="flex items-center gap-3">
            <span className={`grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br ring-1 ring-inset ${s.tone}`}>
              {s.icon}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{s.label}</p>
              <p className="truncate text-xs text-ink-muted">{s.sub}</p>
            </div>
          </div>
        );
        return idx < stages.length - 1
          ? [node, <ArrowRight key={`arrow-${idx}`} className="hidden size-4 text-ink-subtle/70 sm:block" />]
          : [node];
      })}
    </div>
  );
}

function InfoCard({
  icon,
  title,
  tag,
  accent = "from-brand-500/15 to-brand-600/5 text-brand-700 ring-brand-500/25",
  children,
}: {
  icon: ReactNode;
  title: string;
  tag: string;
  accent?: string;
  children: ReactNode;
}) {
  return (
    <div className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-surface/80 p-5 shadow-sm transition-all duration-200 hover:-translate-y-1 hover:border-brand-500/50 hover:shadow-lg hover:shadow-brand-600/10">
      <div className="flex items-center justify-between gap-2">
        <span
          aria-hidden
          className={`grid size-11 place-items-center rounded-xl bg-gradient-to-br ring-1 ring-inset transition-transform duration-200 group-hover:scale-105 ${accent}`}
        >
          {icon}
        </span>
        <span className="font-mono text-[11px] font-bold tracking-wider text-ink-subtle/80">{tag}</span>
      </div>
      <h3 className="mt-4 text-sm font-bold text-ink">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">{children}</p>
    </div>
  );
}

function Numbered({
  n,
  title,
  icon,
  last = false,
  children,
}: {
  n: number;
  title: string;
  icon: ReactNode;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="relative flex gap-4">
      <div className="flex flex-col items-center">
        <span
          aria-hidden
          className="relative z-10 grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-bold text-white shadow-md shadow-brand-600/25"
        >
          {n}
        </span>
        {!last ? <span aria-hidden className="my-2 w-0.5 flex-1 rounded-full bg-gradient-to-b from-brand-500/50 to-border" /> : null}
      </div>
      <div className={`flex-1 rounded-xl border border-border/80 bg-surface-sunken/40 p-4 transition-colors hover:border-brand-500/40 ${last ? "mb-0" : "mb-4"}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-ink">{title}</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-muted">{children}</p>
          </div>
          <span aria-hidden className="hidden size-9 shrink-0 place-items-center rounded-lg bg-surface text-brand-700 ring-1 ring-border sm:grid">
            {icon}
          </span>
        </div>
      </div>
    </li>
  );
}

/** Back on the left, the way forward on the right. On a phone they stack with the way forward first, full width, where a thumb reaches it. */
function Nav({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col-reverse gap-2.5 border-t border-border/80 pt-5 sm:flex-row sm:items-center sm:justify-between [&>*]:w-full sm:[&>*]:w-auto">
      {children}
    </div>
  );
}

function Thumb({ file, caption, retake, onRetake }: { file: File | null; caption: string; retake: string; onRetake: () => void }) {
  const url = useObjectUrl(file);
  return (
    <figure className="group min-w-0 overflow-hidden rounded-2xl border border-border/80 bg-surface-sunken/40 p-2.5 shadow-sm transition-all duration-200 hover:border-brand-500/50 hover:shadow-md">
      <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-xl border border-border bg-sunken shadow-inner">
        {url ? (
          <img src={url} alt={caption} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        ) : (
          <span className="text-sm text-ink-subtle">Not added</span>
        )}
        <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-sm">
          {caption}
        </span>
      </div>
      <figcaption className="mt-2.5 flex items-center justify-between gap-2 px-1 text-xs">
        <span className="flex items-center gap-1.5 font-medium text-ink">
          {url ? <Check aria-hidden className="size-3.5 text-emerald-500" /> : null}
          {url ? "Ready to submit" : "Missing"}
        </span>
        <button
          type="button"
          aria-label={retake}
          onClick={onRetake}
          className="shrink-0 rounded-lg bg-brand-600/10 px-2.5 py-1 font-semibold text-brand-700 transition-colors hover:bg-brand-600/20"
        >
          Retake
        </button>
      </figcaption>
    </figure>
  );
}

/** "Continue on my phone": a collapsible QR handoff card styled cleanly for both dark and light modes. */
function PhoneHandoff() {
  const [open, setOpen] = useState(false);
  const here = typeof window === "undefined" ? "" : window.location.origin;
  const { link, problem } = phoneLink(here);
  return (
    <div className="overflow-hidden rounded-xl border border-border/80 bg-gradient-to-r from-surface-sunken/70 to-brand-600/[0.04] transition-colors hover:border-brand-500/40">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm"
      >
        <span className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-600/15 text-brand-700 ring-1 ring-inset ring-brand-500/25">
            <Smartphone className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block font-semibold text-brand-700">Continue on my phone</span>
            <span className="hidden text-xs text-ink-muted sm:block">Prefer mobile? Scan a QR code to capture sharper photos</span>
          </span>
        </span>
        <ChevronDown aria-hidden className={`size-4 shrink-0 text-ink-subtle transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="flex flex-col items-start gap-4 border-t border-border/80 px-4 py-4 sm:flex-row sm:items-center">
          {link ? (
            <div className="shrink-0 rounded-xl bg-white p-2.5 shadow-md ring-1 ring-black/10">
              <QrCode text={link} label="Scan with your phone's camera to open identity verification" size={144} />
            </div>
          ) : null}
          <div className="max-w-md space-y-1.5 text-sm text-ink-muted">
            {link ? (
              <>
                <p className="font-medium text-ink">Scan this with your phone&apos;s camera</p>
                <p>Sign in to the same account, and choose &quot;Pick up where you left off&quot;.</p>
                <p className="text-xs text-ink-subtle">Your photographs and details are not carried across: you take them on the phone. The code holds no personal information.</p>
              </>
            ) : (
              <p role="alert" className="text-ink-muted">{problem}</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Identity verification, one task at a time, as in the reference product: what you need, your details, how it works, which document, a photograph of it (the camera opens with
 * a guide), a selfie (an oval guide), and a review with the agreement before anything is sent. The same screens and the same documents for every country. Nothing here can mark
 * anyone verified: the server decides. */
export function IdentityWizard({ retake = null }: { retake?: IdvCase | null }) {
  const [step, setStep] = useState<WizardStep>("INTRO");
  const [details, setDetails] = useState<WizardDetails>(NO_WIZARD_DETAILS);
  const [docType, setDocType] = useState("");
  const [document, setDocument] = useState<File | null>(null);
  const [selfie, setSelfie] = useState<File | null>(null);
  // the back of a two-sided document; `side` is which of the two the document screen is taking
  const [back, setBack] = useState<File | null>(null);
  const [side, setSide] = useState<"front" | "back">("front");
  const [agreed, setAgreed] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // keyboard and screen-reader users: focus follows the person to each new screen's heading
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  // Progress is kept on the server: the screen, the document type and the country, and nothing else (no photograph, no name, no date of birth).
  const saved = useCellQuery(["idv-progress"], (api) => api.idv.progress());
  const resume = resumeFrom(saved.data);
  // said before anything is agreed: whether the company keeps the photographs, and for how long (0 keeps none)
  const keptDays = saved.data?.photos_kept_days ?? 0;
  const keptNote = keptDays > 0 ? `Your company keeps these photographs for ${keptDays} days. Its owner, and administrators the owner allows, can open them and must record why.` : "Neither photograph is kept when the platform decides.";
  const [dismissed, setDismissed] = useState(false);
  const save = useCellMutation<{ step: string; doc_type: string; country: string }, unknown>((api, b) => api.idv.saveProgress(b));
  const saveNow = save.mutate;
  useEffect(() => {
    if (step !== "INTRO" && !retake) saveNow({ step, doc_type: docType, country: details.country.trim().toUpperCase().slice(0, 2) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save only when the screen, document type or country changes, not when the mutation object does
  }, [step, docType, details.country]);

  // A photograph that could not be verified: stay on this page, show the reason, and ask for both photographs again from the document step. The details and the document type that
  // were typed are kept; the old photographs and the agreement are not, so the person takes both again and agrees again.
  const attemptsUsed = retake?.attempts?.CAPTURE ?? 0;
  const retakeKey = retake ? `${retake.case_id}:${attemptsUsed}` : null;
  const [seenRetake, setSeenRetake] = useState<string | null>(null);
  if (retakeKey && retakeKey !== seenRetake) {
    setSeenRetake(retakeKey);
    setDocument(null);
    setBack(null);
    setSide("front");
    setSelfie(null);
    setAgreed(false);
    setShown(null);
    // after a reload the document is not known, and without it the back of a card would not be asked for
    setStep(docType ? "DOCUMENT_PHOTO" : "DOCUMENT");
  }
  const startOver = useCellMutation<void, unknown>((api) => api.idv.abandon(retake?.case_id ?? ""), {
    invalidate: [MY_IDV_KEY],
    onSuccess: () => {
      setDocument(null);
      setBack(null);
      setSelfie(null);
      setAgreed(false);
      setStep("INTRO");
    },
  });

  const position = WIZARD_STEPS.indexOf(step) + 1;
  const set = (k: keyof WizardDetails) => (v: string) => setDetails((d) => ({ ...d, [k]: v }));
  const next = (to: WizardStep) => {
    setShown(null);
    setSide("front");
    setStep(to);
  };

  const submit = useCellMutation<void, unknown>(
    async (api) => {
      if (!document || !selfie) throw new Error("photographs missing");
      // a retake goes into the check that already exists, so it counts as the next attempt; a first send opens the check
      const openNew = async () => (await api.idv.open(marketFor(details.country), FACE_ROUTE)).case_id;
      const documentBase64 = await fileToBase64(document);
      const selfieBase64 = await fileToBase64(selfie);
      const backBase64 = back && hasBack(docType) ? await fileToBase64(back) : null;
      const send = async (caseId: string) => {
        const { nonce } = await api.idv.nonce(caseId);
        return api.idv.documentImage(caseId, {
          nonce,
          image_base64: documentBase64,
          captured_at: new Date().toISOString(),
          selfie_base64: selfieBase64,
          ...(backBase64 ? { back_image_base64: backBase64 } : {}),
          consent: agreed,
          ...(detailsProblem(details) ? {} : { details: { name: fullName(details), birth_date: details.birth } }),
        });
      };
      let sent;
      if (!retake) {
        sent = await send(await openNew());
      } else {
        try {
          sent = await send(retake.case_id);
        } catch (e) {
          // the rules changed after that check opened, so it can no longer take a photograph: carry on in a new check (a person's tries in the last 24 hours are counted across checks)
          if (!(e instanceof ApiError && e.code === "POLICY_CHANGED_SINCE_OPENED")) throw e;
          sent = await send(await openNew());
        }
      }
      await api.idv.clearProgress().catch(() => undefined); // a case exists now: the saved screen is no longer needed
      return sent;
    },
    { invalidate: [MY_IDV_KEY], success: "Received. Checking now" },
  );

  const docName = docType ? documentLabel(docType) : "document";

  return (
    <Card className="relative overflow-hidden">
      {/* Crisp top gradient accent bar */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-500 via-sky-400 to-indigo-500" />

      <div className="relative isolate mx-auto max-w-4xl space-y-6 pt-1">
        <div aria-hidden className="pointer-events-none absolute -right-28 -top-28 -z-10 size-96 rounded-full bg-brand-600/15 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -left-24 top-48 -z-10 size-72 rounded-full bg-sky-500/10 blur-3xl" />
        <Progress position={position} />

        <div className="flex items-center gap-4 pt-1">
          <span
            aria-hidden
            className={`grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br text-white shadow-lg shadow-brand-600/25 ${STEP_META[step].accent}`}
          >
            {STEP_META[step].icon}
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-widest text-brand-700">{STEP_META[step].eyebrow}</p>
            <h2 ref={heading} tabIndex={-1} className="truncate text-2xl font-extrabold tracking-tight text-ink outline-none sm:text-3xl">
              {STEP_TITLE[step]}
            </h2>
          </div>
        </div>

        {retake ? (
          <div className="space-y-3">
            <Answer c={retake} />
            <p className="inline-flex items-center rounded-full bg-surface-sunken px-3 py-1 text-xs font-semibold text-ink ring-1 ring-border">
              Attempt {Math.min(attemptsUsed + 1, FACE_ATTEMPTS)} of {FACE_ATTEMPTS}
            </p>
          </div>
        ) : null}

        {step !== "REVIEW" ? <PhoneHandoff /> : null}

        {step === "INTRO" && resume && !dismissed ? (
          <Banner tone="info" title="Pick up where you left off?">
            <p>You had reached &quot;{STEP_TITLE[resume.step]}&quot;. For your privacy we keep only where you got to, so you will type your details and take your photographs again.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                onPress={() => {
                  setDocType(resume.docType);
                  setDetails((d) => ({ ...d, country: resume.country }));
                  setDismissed(true);
                  next(resume.step);
                }}
              >
                Continue
              </Button>
              <Button variant="secondary" onPress={() => setDismissed(true)}>
                Start again
              </Button>
            </div>
          </Banner>
        ) : null}

        {step === "INTRO" ? (
          <div className="space-y-5">
            <JourneyPreview />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <InfoCard
                tag="01"
                icon={<FileText className="size-5" />}
                title="What you will need"
                accent="from-brand-500/20 to-brand-600/5 text-brand-700 ring-brand-500/25"
              >
                One government-issued identity document with your photograph (a passport, driving licence, national ID card, Aadhaar, or similar), a camera or a clear picture of it, and about five minutes.
              </InfoCard>
              <InfoCard
                tag="02"
                icon={<ScanFace className="size-5" />}
                title="How it works"
                accent="from-sky-500/20 to-cyan-500/5 text-sky-600 dark:text-sky-400 ring-sky-500/25"
              >
                You photograph your document and take a live photograph of your face. We compare the face on the document with your live photograph. If they match, you are verified; if we cannot be sure, a person looks at it.
              </InfoCard>
              <InfoCard
                tag="03"
                icon={<Lock className="size-5" />}
                title="Privacy"
                accent="from-emerald-500/20 to-teal-500/5 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25"
              >
                {keptDays > 0 ? keptNote : "We use your photographs for this check only."} Your details are compared once with the document and are not stored.
              </InfoCard>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-xl border border-border/80 bg-surface-sunken/50 px-4 py-3 text-xs font-medium text-ink-muted">
              <span className="flex items-center gap-2">
                <Clock aria-hidden className="size-4 text-brand-700" />
                Takes about five minutes. You can stop at any time.
              </span>
              <span className="flex items-center gap-2">
                <ShieldCheck aria-hidden className="size-4 text-emerald-500" />
                Encrypted in transit · never shared for marketing
              </span>
            </div>
            <Nav>
              <span className="hidden sm:block" />
              <Button icon={<ArrowRight aria-hidden className="size-4" />} onPress={() => next("DETAILS")}>
                Start
              </Button>
            </Nav>
          </div>
        ) : null}

        {step === "DETAILS" ? (
          <div className="space-y-5">
            <p className="text-sm text-ink-muted">Type your name and date of birth exactly as they appear on your document.</p>
            <div className="space-y-5 rounded-2xl border border-border bg-surface-sunken/40 p-4 sm:p-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <TextField label="Given name" isRequired value={details.given} onChange={set("given")} autoComplete="given-name" />
                <TextField label="Middle names (optional)" value={details.middle} onChange={set("middle")} autoComplete="additional-name" />
                <TextField label="Family name" isRequired value={details.family} onChange={set("family")} autoComplete="family-name" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-sm font-medium text-ink">
                  <span>
                    Date of birth <span aria-hidden className="text-danger-fg">*</span>
                  </span>
                  <input
                    type="date"
                    className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm font-normal text-ink shadow-sm transition-colors focus-visible:border-brand-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600/30"
                    value={details.birth}
                    onChange={(e) => set("birth")(e.target.value)}
                    max={new Date().toISOString().slice(0, 10)}
                    required
                    autoComplete="bday"
                  />
                </label>
                <Select
                  label="Country you live in (optional)"
                  value={details.country || null}
                  onChange={set("country")}
                  options={COUNTRIES}
                  placeholder="Choose…"
                  description="For the record only. It does not change which documents you can use."
                />
              </div>
            </div>
            {shown && step === "DETAILS" ? <Banner tone="warn" title="Check your details">{shown}</Banner> : null}
            <Nav>
              <Button variant="secondary" icon={<ArrowLeft aria-hidden className="size-4" />} onPress={() => next("INTRO")}>
                Back
              </Button>
              <Button
                icon={<ArrowRight aria-hidden className="size-4" />}
                onPress={() => {
                  const p = detailsProblem(details);
                  if (p) return setShown(p);
                  next("HOW");
                }}
              >
                Continue
              </Button>
            </Nav>
          </div>
        ) : null}

        {step === "HOW" ? (
          <div className="space-y-5">
            <ol className="rounded-2xl border border-border/80 bg-surface/60 p-5 shadow-sm sm:p-6">
              <Numbered n={1} title="Photograph your document" icon={<FileText className="size-4" />}>
                Flat, in good light, all of it in view. Your camera opens with a guide, or you can upload a clear picture (JPEG or PNG).
              </Numbered>
              <Numbered n={2} title="Take a quick selfie" icon={<ScanFace className="size-4" />}>
                Look at the camera, in good light, with only you in the picture. Fit your face inside the oval.
              </Numbered>
              <Numbered n={3} title="We decide, or a person does" icon={<ShieldCheck className="size-4" />} last>
                We compare the face on your document with your live photograph, and you see the result straight away. If we cannot be sure, a person looks at it. {keptNote}
              </Numbered>
            </ol>
            <Banner tone="info" title="Before the camera check">
              You will be asked to agree that a program compares your live photograph with the photograph on your document. This check does not prove a document is genuine, and it is not a check that you are physically present.
            </Banner>
            <Nav>
              <Button variant="secondary" icon={<ArrowLeft aria-hidden className="size-4" />} onPress={() => next("DETAILS")}>
                Back
              </Button>
              <Button icon={<Camera aria-hidden className="size-4" />} onPress={() => next("DOCUMENT")}>
                Continue
              </Button>
            </Nav>
          </div>
        ) : null}

        {step === "DOCUMENT" ? (
          <div className="space-y-5">
            <fieldset className="space-y-3">
              <legend className="text-base font-semibold text-ink">Which document will you use?</legend>
              <p className="text-sm text-ink-muted">Choose a document with your photograph on it. Only the face on it is compared with your selfie.</p>
              <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Identity document">
                {IDENTITY_DOCUMENTS.map((d) => {
                  const on = docType === d.value;
                  return (
                    <button
                      key={d.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setDocType(d.value)}
                      className={`group flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left text-sm font-medium transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 sm:px-4 sm:py-3.5 ${
                        on
                          ? "border-brand-600 bg-brand-600/10 text-ink shadow-sm ring-1 ring-brand-600/30"
                          : "border-border bg-surface/80 text-ink hover:border-brand-600/50 hover:bg-surface-sunken"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span
                          aria-hidden
                          className={`grid size-9 shrink-0 place-items-center rounded-lg transition-colors ${
                            on ? "bg-brand-600 text-white" : "bg-surface-sunken text-ink-subtle group-hover:text-brand-700"
                          }`}
                        >
                          <IdCard className="size-4" />
                        </span>
                        <span className="truncate">{d.label}</span>
                      </span>
                      <span
                        aria-hidden
                        className={`grid size-5 shrink-0 place-items-center rounded-full transition-colors ${
                          on ? "bg-brand-600 text-white" : "border border-border-strong bg-surface"
                        }`}
                      >
                        {on ? <Check className="size-3.5 stroke-[2.5]" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <Nav>
              <Button variant="secondary" icon={<ArrowLeft aria-hidden className="size-4" />} onPress={() => next("HOW")}>
                Back
              </Button>
              <Button isDisabled={!docType} icon={<Camera aria-hidden className="size-4" />} onPress={() => next("DOCUMENT_PHOTO")}>
                Continue
              </Button>
            </Nav>
          </div>
        ) : null}

        {step === "DOCUMENT_PHOTO" && side === "front" ? (
          <CameraStep
            key="document"
            title={`Photograph of your ${docName.toLowerCase()}`}
            hint={`Photograph ${photographAdvice(docType)}. You can also upload a clear picture of it, or a PDF (its first page is used).`}
            facing="environment"
            frame="document"
            allowUpload
            acceptPdf
            skipReviewWhenAuto
            uploadLabel="Document photograph"
            deviceLabel="Document photograph from your device camera"
            busy={submit.isPending}
            onBack={() => next("DOCUMENT")}
            onUse={(f) => {
              setDocument(f);
              if (hasBack(docType)) setSide("back");
              else next("SELFIE");
            }}
          />
        ) : null}

        {step === "DOCUMENT_PHOTO" && side === "back" ? (
          <CameraStep
            key="document-back"
            title={`Back of your ${docName.toLowerCase()}`}
            hint="Turn the card over and photograph the back, flat, in good light, all four corners in view."
            facing="environment"
            frame="document"
            allowUpload
            acceptPdf
            skipReviewWhenAuto
            uploadLabel="Back of the document"
            deviceLabel="Back of the document from your device camera"
            busy={submit.isPending}
            onBack={() => setSide("front")}
            onUse={(f) => {
              setBack(f);
              next("SELFIE");
            }}
          />
        ) : null}

        {step === "SELFIE" ? (
          <CameraStep
            key="selfie"
            title="A clear photograph of your face"
            hint="Face the camera in good light, looking straight ahead. Remove sunglasses or a hat, and make sure only you are in the picture."
            facing="user"
            frame="face"
            deviceLabel="Live photograph"
            busy={submit.isPending}
            onBack={() => next("DOCUMENT_PHOTO")}
            onUse={(f) => {
              setSelfie(f);
              next("REVIEW");
            }}
          />
        ) : null}

        {step === "REVIEW" ? (
          <div className="space-y-5">
            <p className="text-sm text-ink-muted">Check that your face is clearly visible in both pictures, then submit. We compare the face on your {docName.toLowerCase()} with your selfie.</p>
            <div className="space-y-4">
              <section aria-label="Your photographs" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Thumb file={document} caption="Identity document" retake="Retake the document photograph" onRetake={() => next("DOCUMENT_PHOTO")} />
                {hasBack(docType) ? <Thumb file={back} caption="Back of the document" retake="Retake both sides" onRetake={() => next("DOCUMENT_PHOTO")} /> : null}
                <Thumb file={selfie} caption="Selfie" retake="Retake the selfie" onRetake={() => next("SELFIE")} />
              </section>
              <section aria-label="Your details" hidden={!!retake && !!detailsProblem(details)} className="rounded-2xl border border-border bg-surface-sunken/40 p-4 sm:p-5">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <h3 className="text-sm font-semibold text-ink">Your details</h3>
                  <button
                    type="button"
                    onClick={() => next("DETAILS")}
                    className="rounded-md px-2 py-1 text-xs font-semibold text-brand-700 transition-colors hover:bg-brand-600/10 hover:underline"
                  >
                    Change
                  </button>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                  <div className="min-w-0">
                    <dt className="text-xs font-medium uppercase tracking-wider text-ink-subtle">Name</dt>
                    <dd className="mt-1 truncate font-semibold text-ink">{fullName(details)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium uppercase tracking-wider text-ink-subtle">Date of birth</dt>
                    <dd className="mt-1 font-semibold tabular-nums text-ink">{details.birth}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium uppercase tracking-wider text-ink-subtle">Country you live in</dt>
                    <dd className="mt-1 truncate font-semibold text-ink">{COUNTRIES.find((c) => c.id === details.country)?.label ?? "Not given"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium uppercase tracking-wider text-ink-subtle">Document</dt>
                    <dd className="mt-1 truncate font-semibold text-ink">{docType ? documentLabel(docType) : "-"}</dd>
                  </div>
                </dl>
              </section>
            </div>

            <div className={`rounded-2xl border p-4 transition-all duration-200 sm:p-5 ${agreed ? "border-brand-600 bg-brand-600/10 ring-1 ring-brand-600/25" : "border-border bg-surface/80"}`}>
              <div className="flex items-start gap-3">
                <span aria-hidden className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${agreed ? "bg-brand-600 text-white" : "bg-surface-sunken text-brand-700"}`}>
                  <ShieldCheck className="size-4" />
                </span>
                <Checkbox isSelected={agreed} onChange={setAgreed}>
                  I agree that a program compares my live photograph with the photograph on my document. {keptNote}
                </Checkbox>
              </div>
            </div>
            <Banner tone="info" title="What happens next">
              We compare the two photographs and show you the outcome when it is ready; if we cannot be sure, two people look at it. Finishing these steps is not the same as being verified, and this is not a finding about who you are.
            </Banner>
            {submit.error ? <Failed error={submit.error} /> : null}
            {retake ? (
              <div>
                <Button variant="secondary" pending={startOver.isPending} onPress={() => startOver.mutate(undefined)}>
                  Choose a different document
                </Button>
                {startOver.error ? <Failed error={startOver.error} /> : null}
              </div>
            ) : null}
            <Nav>
              <Button variant="secondary" isDisabled={submit.isPending} icon={<ArrowLeft aria-hidden className="size-4" />} onPress={() => next("SELFIE")}>
                Back
              </Button>
              <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
                <Button
                  pending={submit.isPending}
                  isDisabled={!agreed}
                  icon={<ShieldCheck aria-hidden className="size-4" />}
                  onPress={() => {
                    const missing = firstIncomplete({ details, docType, document, back, selfie });
                    // on a retake the typed details may be gone (the page was reloaded): only the two photographs are needed again
                    if (missing && !(retake && (missing === "DETAILS" || missing === "DOCUMENT"))) return next(missing);
                    submit.mutate();
                  }}
                >
                  Submit for verification
                </Button>
                {!agreed ? <span className="text-center text-xs text-ink-subtle sm:text-right">Tick the agreement above to submit.</span> : null}
              </div>
            </Nav>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
