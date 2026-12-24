"use client";

import { Button } from "@zoiko/ui";
import { AlertCircle, ArrowLeft, ArrowRight, Camera, CheckCircle2, RefreshCw, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { advanceHold, analyseFrame, cropToFrame, documentFaceProblem, documentHint, DWELL_MS, faceHint, FRAME_ASPECT, MAX_AUTO_FAILS, outlineEdges, stillProblem, type HoldState } from "./capture-logic";
import { imageProblem } from "./logic";
import { openFaceFinder, type FaceFinder } from "./face-finder";
import { claimsPdf, pdfFirstPageToJpeg } from "./pdf-page";
import { useObjectUrl } from "./use-object-url";

const PREVIEW_WIDTH = 320;
/** How often the live picture is read: five times a second. */
const SAMPLE_MS = 200;
/** How long an automatic photograph stays on screen, being looked at, before the page goes on by itself. */
const CHECK_MS = 3000;
/** White while looking, amber while something needs fixing, green while every check passes and the hold runs. The status line says it in words and an icon too, so colour is never the only signal. Green means the picture is well placed and clear enough: never that the document is genuine or the person is verified. */
function borderFor(ok: boolean, progress: number): string {
  if (ok && progress > 0) return "border-ok-solid";
  if (ok) return "border-white/80";
  return "border-warn-solid";
}

/** One capture screen, the same for the document and the selfie. The camera opens by itself with a guide: a card-shaped frame for the document, an oval for the face.
 * Taking a photograph shows it with Retake and Use this photograph. If the browser cannot open a camera, the person is told and can use their device's camera app, and for
 * the document upload a clear picture. The live hints (light, glare, sharpness) help only; the platform judges the photograph it receives, and nothing here can verify anyone.
 * The camera runs only while this screen is open and is released on every exit. */
export function CameraStep({
  title,
  hint,
  facing,
  frame,
  allowUpload = false,
  acceptPdf = false,
  uploadLabel,
  deviceLabel,
  busy = false,
  skipReviewWhenAuto = false,
  onBack,
  onUse,
}: {
  title: string;
  hint: string;
  facing: "environment" | "user";
  frame: "document" | "face";
  /** The document may be uploaded as a picture; a selfie is taken live (or with the device's camera app). */
  allowUpload?: boolean;
  /** The upload also takes a PDF; its first page is drawn as a picture in the browser. Only the document screen sets this. */
  acceptPdf?: boolean;
  /** Accessible names of the two file inputs. */
  uploadLabel?: string;
  deviceLabel: string;
  busy?: boolean;
  /** A photograph the camera took by itself, after every check passed, is shown for a few seconds and then goes on without the Retake / Use this photo step. One taken with the button, or chosen from the device, still shows it. */
  skipReviewWhenAuto?: boolean;
  onBack: () => void;
  onUse: (file: File) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [state, setState] = useState<"starting" | "live" | "unavailable">("starting");
  const [shot, setShot] = useState<File | null>(null);
  const [live, setLive] = useState<{ ok: boolean; text: string }>({ ok: false, text: "Getting the camera ready…" });
  const [problem, setProblem] = useState<string | null>(null);
  // the size of the picture the camera really gives, so the on-screen frame is exactly the part that is read and sent
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 16, h: 9 });
  const frameBox = { ...cropToFrame(dims.w, dims.h), vw: dims.w, vh: dims.h };
  const finder = useRef<FaceFinder | null>(null);
  const shotUrl = useObjectUrl(shot);
  const [progress, setProgress] = useState(0);
  const hold = useRef<HoldState>({ since: null, lastAt: null });
  const taking = useRef(false);
  const byItself = useRef(false);
  const fails = useRef(0);
  const takeRef = useRef<() => void>(() => undefined);
  // an automatic photograph is shown for a moment, then goes on by itself
  const [checking, setChecking] = useState(false);
  const onUseRef = useRef(onUse);
  useEffect(() => {
    onUseRef.current = onUse;
  });

  const stop = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    finder.current?.close();
    finder.current = null;
    hold.current = { since: null, lastAt: null };
    taking.current = false;
    setProgress(0);
  }, []);

  const start = useCallback(async () => {
    stop();
    setState("starting");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setState("unavailable");
      return;
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      stream.current = s;
      const v = video.current;
      if (v) {
        v.srcObject = s;
        await v.play().catch(() => undefined);
      }
      if (v?.videoWidth) setDims({ w: v.videoWidth, h: v.videoHeight });
      setState("live");
      if (frame === "face") setLive({ ok: false, text: "Getting the face check ready…" });
      const opened = await openFaceFinder();
      if (stream.current !== s) {
        opened?.close(); // the screen was left or restarted while it loaded
        return;
      }
      finder.current = opened;
      if (v) {
        // the live picture is read five times a second at a small size and never leaves the browser; every check must keep passing for the dwell time, then the photograph is taken once
        const small = document.createElement("canvas");
        let reading = false;
        timer.current = setInterval(() => {
          if (!v.videoWidth || reading || taking.current) return;
          setDims((d) => (d.w === v.videoWidth && d.h === v.videoHeight ? d : { w: v.videoWidth, h: v.videoHeight }));
          reading = true;
          void (async () => {
            try {
              let verdict: { ok: boolean; text: string };
              if (frame === "document") {
                const c = cropToFrame(v.videoWidth, v.videoHeight);
                small.width = PREVIEW_WIDTH;
                small.height = Math.round(PREVIEW_WIDTH / FRAME_ASPECT);
                const g = small.getContext("2d", { willReadFrequently: true });
                if (!g) return;
                g.drawImage(v, c.sx, c.sy, c.sw, c.sh, 0, 0, small.width, small.height);
                const px = g.getImageData(0, 0, small.width, small.height).data;
                verdict = documentHint(analyseFrame(px, small.width, small.height), v.videoWidth, v.videoHeight, outlineEdges(px, small.width, small.height));
                const seen = finder.current ? await finder.current.find(v) : [];
                const faceInDocument = documentFaceProblem(seen, v.videoHeight);
                if (faceInDocument) verdict = { ok: false, text: faceInDocument }; // a face is never accepted as the document
              } else if (finder.current) {
                verdict = faceHint(await finder.current.find(v), v.videoWidth, v.videoHeight);
              } else {
                setLive({ ok: false, text: "The face check could not start here. Use Use device camera below, or continue on your phone." }); // no face finder here
                return;
              }
              if (fails.current >= MAX_AUTO_FAILS) {
                // too many photographs were not good enough: the camera stops taking them by itself
                setLive(verdict.ok ? { ok: true, text: "Looks clear. Automatic capture is off now: use Use device camera or Upload a picture." } : verdict);
                return;
              }
              setLive(verdict);
              const step = advanceHold(hold.current, verdict.ok, performance.now(), DWELL_MS[frame]);
              hold.current = step.state;
              setProgress(step.progress);
              if (step.progress > 0.3) setProblem(null);
              if (step.fire && !taking.current) {
                taking.current = true; // locked once: nothing else can take a second photograph for this attempt
                byItself.current = true;
                takeRef.current();
              }
            } catch {
              hold.current = { since: null, lastAt: null };
              setProgress(0);
            } finally {
              reading = false;
            }
          })();
        }, SAMPLE_MS);
      }
    } catch {
      setState("unavailable");
    }
  }, [facing, frame, stop]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starting the camera is a sync with an outside device; the state it sets reports that device
    void start();
    return stop;
  }, [start, stop]);

  function take() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    // both the document and the face are sent whole, as the camera saw them (never flipped)
    const c = { sx: 0, sy: 0, sw: v.videoWidth, sh: v.videoHeight }; // the whole picture the camera gave, never cut down (ZID-CAP-001); the frame on screen only guides
    const canvas = document.createElement("canvas");
    canvas.width = c.sw;
    canvas.height = c.sh;
    canvas.getContext("2d")?.drawImage(v, c.sx, c.sy, c.sw, c.sh, 0, 0, c.sw, c.sh);
    // the photograph that was really taken is checked again, not the preview: light, glare, sharpness and (for a document) size
    const check = document.createElement("canvas");
    check.width = PREVIEW_WIDTH;
    check.height = Math.max(1, Math.round((PREVIEW_WIDTH * c.sh) / c.sw));
    const cg = check.getContext("2d", { willReadFrequently: true });
    cg?.drawImage(canvas, 0, 0, check.width, check.height);
    const why = cg ? stillProblem(analyseFrame(cg.getImageData(0, 0, check.width, check.height).data, check.width, check.height), c.sw, c.sh, frame) : null;
    if (why) {
      // not good enough: say so, keep the camera running, and start the hold again; after the limit the camera stops taking photographs by itself
      hold.current = { since: null, lastAt: null };
      taking.current = false;
      byItself.current = false;
      setProgress(0);
      fails.current += 1;
      setProblem(fails.current >= MAX_AUTO_FAILS ? `${why} Automatic capture is off now: use Use device camera, Upload a picture, or continue on your phone.` : why);
      return;
    }
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          taking.current = false;
          byItself.current = false;
          return;
        }
        const auto = byItself.current;
        stop();
        byItself.current = false;
        setProblem(null);
        setShot(new File([blob], frame === "document" ? "document.jpg" : "live-photo.jpg", { type: "image/jpeg" }));
        if (auto && skipReviewWhenAuto) setChecking(true); // shown for a few seconds, then on to the next step
      },
      "image/jpeg",
      0.92,
    );
  }
  useEffect(() => {
    takeRef.current = take;
  });
  useEffect(() => {
    if (!checking || !shot) return;
    const t = setTimeout(() => onUseRef.current(shot), CHECK_MS);
    return () => clearTimeout(t);
  }, [checking, shot]);

  async function chosen(picked: File | undefined) {
    if (!picked) return;
    let file = picked;
    if (acceptPdf && claimsPdf(picked)) {
      try {
        setProblem(null);
        file = await pdfFirstPageToJpeg(picked);
      } catch (e) {
        setProblem(e instanceof Error ? e.message : "That PDF could not be read.");
        return;
      }
    }
    const why = imageProblem(file);
    if (why) {
      setProblem(why);
      return;
    }
    stop();
    setProblem(null);
    setChecking(false);
    setShot(file);
  }

  function retake() {
    setChecking(false);
    setShot(null);
    setProblem(null);
    void start();
  }

  const mirrored = facing === "user";
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-surface-sunken/40 p-4">
        <h3 className="text-lg font-semibold tracking-tight text-ink sm:text-xl">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-muted">{hint}</p>
      </div>

      <div className="relative mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-slate-950 shadow-2xl ring-1 ring-white/10 sm:rounded-3xl">
        {shot && shotUrl ? (
          // the person checks the photograph with their own eyes: this is the file itself
          <img src={shotUrl} alt={frame === "document" ? "Your document photograph" : "Your selfie"} className="block max-h-[60vh] w-full object-contain" />
        ) : (
          <>
            <video ref={video} playsInline muted aria-label={frame === "document" ? "Camera view of your document" : "Camera view of your face"} className={state === "live" ? `block max-h-[60vh] w-full object-cover ${mirrored ? "scale-x-[-1]" : ""}` : "hidden"} />
            {state === "live" ? (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
                {frame === "face" ? (
                  <div className={`relative aspect-[3/4] h-[78%] rounded-[50%] border-4 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)] transition-colors duration-200 ${borderFor(live.ok, progress)}`}>
                    <div className="absolute -inset-2 rounded-[50%] border border-dashed border-white/35" />
                  </div>
                ) : (
                  <div
                    className={`relative rounded-xl border-4 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)] transition-colors duration-200 ${borderFor(live.ok, progress)}`}
                    style={{ width: `${(frameBox.sw / frameBox.vw) * 100}%`, height: `${(frameBox.sh / frameBox.vh) * 100}%` }}
                  >
                    <span className="absolute -left-1 -top-1 size-6 rounded-tl-xl border-l-4 border-t-4 border-white/90" />
                    <span className="absolute -right-1 -top-1 size-6 rounded-tr-xl border-r-4 border-t-4 border-white/90" />
                    <span className="absolute -bottom-1 -left-1 size-6 rounded-bl-xl border-b-4 border-l-4 border-white/90" />
                    <span className="absolute -bottom-1 -right-1 size-6 rounded-br-xl border-b-4 border-r-4 border-white/90" />
                  </div>
                )}
              </div>
            ) : (
              <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-white/90 sm:aspect-[16/10]">
                <span aria-hidden className="grid size-14 place-items-center rounded-2xl bg-white/10 ring-1 ring-white/15">
                  <Camera className="size-7 text-white/80" />
                </span>
                {state === "starting" ? (
                  <p role="status" className="font-medium">Starting the camera…</p>
                ) : (
                  <p role="status" className="max-w-sm leading-relaxed text-white/80">We could not open your camera here. Allow camera access for this site, or use your device&apos;s camera below.</p>
                )}
              </div>
            )}
          </>
        )}
        {/* Thin bottom capture-lock progress bar during automatic capture */}
        {state === "live" && !shot && progress > 0 ? (
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20">
            <div className="h-full bg-ok-solid transition-all duration-150" style={{ width: `${Math.min(100, Math.round(progress * 100))}%` }} />
          </div>
        ) : null}
      </div>

      {state === "live" && !shot ? (
        <p role="status" aria-live="polite" className={`mx-auto flex w-fit max-w-xl items-center gap-2 rounded-full px-4 py-2 text-center text-xs font-medium shadow-sm ring-1 ring-black/5 sm:text-sm ${live.ok ? "bg-ok-bg text-ok-fg" : "bg-warn-bg text-warn-fg"}`}>
          {live.ok ? <CheckCircle2 aria-hidden className="size-4 shrink-0" /> : <AlertCircle aria-hidden className="size-4 shrink-0" />}
          {live.text}
        </p>
      ) : null}
      {checking && shot ? (
        <p role="status" aria-live="polite" className="mx-auto flex w-fit max-w-xl items-center gap-2 rounded-full bg-ok-bg px-4 py-2 text-center text-xs font-medium text-ok-fg shadow-sm ring-1 ring-black/5 sm:text-sm">
          <CheckCircle2 aria-hidden className="size-4 shrink-0" />
          Photo captured. Checking it… we will go on in a moment. Press Retake to take it again.
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="mx-auto flex max-w-xl items-start gap-2 rounded-xl border border-danger-fg/20 bg-danger-bg px-4 py-2.5 text-sm font-medium text-danger-fg">
          <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem}
        </p>
      ) : null}

      <div className="flex flex-col-reverse gap-2.5 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between [&>*]:w-full sm:[&>*]:w-auto">
        <Button
          variant="secondary"
          isDisabled={busy}
          icon={<ArrowLeft aria-hidden className="size-4" />}
          onPress={() => {
            stop();
            onBack();
          }}
        >
          Back
        </Button>
        <div className="flex flex-col gap-2 sm:flex-row">
          {shot ? (
            <>
              <Button variant="secondary" isDisabled={busy} icon={<RefreshCw aria-hidden className="size-4" />} onPress={retake}>
                Retake
              </Button>
              <Button isDisabled={busy} icon={<ArrowRight aria-hidden className="size-4" />} onPress={() => onUse(shot)}>
                Use this photo
              </Button>
            </>
          ) : (
            <>
              {allowUpload ? (
                <FileButton ariaLabel={uploadLabel ?? "Upload a picture"} accept={acceptPdf ? "image/jpeg,image/png,application/pdf" : undefined} onFile={(f) => void chosen(f)} icon={<Upload aria-hidden className="size-4" />}>
                  Upload a picture
                </FileButton>
              ) : null}
              <FileButton ariaLabel={deviceLabel} capture={facing} onFile={(f) => void chosen(f)} icon={<Camera aria-hidden className="size-4" />}>
                Use device camera
              </FileButton>
              {state === "unavailable" ? (
                <Button variant="secondary" icon={<RefreshCw aria-hidden className="size-4" />} onPress={() => void start()}>
                  Try camera again
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** A button that opens the device's file picker. The real input stays in the page, spread over the button, so a keyboard or screen reader reaches it by its label. */
function FileButton({ ariaLabel, capture, accept = "image/jpeg,image/png", onFile, icon, children }: { ariaLabel: string; accept?: string; capture?: "user" | "environment"; onFile: (f: File | undefined) => void; icon: ReactNode; children: ReactNode }) {
  return (
    <label className="relative inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink shadow-sm transition-all duration-150 hover:border-brand-600/60 hover:bg-surface-sunken focus-within:outline focus-within:outline-2 focus-within:outline-brand-600">
      {icon}
      {children}
      <input
        type="file"
        accept={accept}
        capture={capture}
        aria-label={ariaLabel}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = ""; // choosing the same file again must still register
        }}
      />
    </label>
  );
}
