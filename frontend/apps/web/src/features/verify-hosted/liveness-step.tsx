"use client";

import { Button } from "@zoiko/ui";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, CircleDot } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { FRAME_INTERVAL_MS, framesFor, instructionAt, totalMs, type Instruction, type Turn } from "./liveness-logic";

export type Recording = { frames: { t_ms: number; image_base64: string }[]; selfie: File };

const FRAME_WIDTH = 480; // the recording is small: the server reads where the face and its landmarks are, nothing else

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("unreadable"));
    r.readAsDataURL(blob);
  });
}

function blobOf(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** The head-turn recording: the person presses Start, follows the instructions one after another while the camera records small frames, and the last straight picture is kept as the photograph to compare.
 * The camera runs only while this screen is open and is released on every exit. Nothing is stored here: the frames live in memory until they are sent. The preview is mirrored like a mirror, the frames are not. */
export function LivenessStep({ asked, onBack, onDone }: { asked: Turn[]; onBack: () => void; onDone: (r: Recording) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [state, setState] = useState<"starting" | "ready" | "recording" | "unavailable" | "working">("starting");
  const [now, setNow] = useState<Instruction | null>(null);

  const stop = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        if (live) setState("unavailable");
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "user" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (!live) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
        setState("ready");
      } catch {
        if (live) setState("unavailable");
      }
    })();
    return () => {
      live = false;
      stop();
    };
  }, [stop]);

  function start() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const total = framesFor(asked);
    const frames: Recording["frames"] = [];
    const small = document.createElement("canvas");
    small.width = FRAME_WIDTH;
    small.height = Math.round((FRAME_WIDTH * v.videoHeight) / v.videoWidth);
    const began = performance.now();
    setState("recording");
    setNow(instructionAt(asked, 0));
    const jobs: Promise<void>[] = [];
    const grab = () => {
      const ms = Math.round(performance.now() - began);
      setNow(instructionAt(asked, ms));
      small.getContext("2d")?.drawImage(v, 0, 0, small.width, small.height);
      const at = ms;
      jobs.push(
        blobOf(small, 0.7).then(async (b) => {
          if (b) frames.push({ t_ms: at, image_base64: await toBase64(b) });
        }),
      );
    };
    grab();
    timer.current = setInterval(() => {
      if (jobs.length >= total || performance.now() - began >= totalMs(asked)) {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        setState("working");
        // the straight picture at the end, as the camera saw it (never flipped), is the one compared with the document
        const full = document.createElement("canvas");
        full.width = v.videoWidth;
        full.height = v.videoHeight;
        full.getContext("2d")?.drawImage(v, 0, 0);
        void Promise.all(jobs).then(async () => {
          const shot = await blobOf(full, 0.92);
          stop();
          if (!shot) {
            setState("unavailable");
            return;
          }
          onDone({ frames: frames.sort((a, b) => a.t_ms - b.t_ms), selfie: new File([shot], "live-photo.jpg", { type: "image/jpeg" }) });
        });
        return;
      }
      grab();
    }, FRAME_INTERVAL_MS);
  }

  const turn = now?.turn;
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-ink">Show that you are there</h3>
        <p className="mt-0.5 text-sm text-ink-muted">Keep your face inside the oval. When you press Start, follow the instructions on the screen. Move your head slowly, then look straight at the camera each time.</p>
      </div>
      <div className="relative mx-auto w-full max-w-xl overflow-hidden rounded-2xl bg-black shadow-sm">
        <video ref={video} playsInline muted aria-label="Camera view of your face" className={state === "unavailable" ? "hidden" : "block w-full -scale-x-100"} />
        {state === "unavailable" ? (
          <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-white/90">
            <Camera aria-hidden className="size-8" />
            <p role="status">We could not open your camera. Allow camera access for this site, or use a device with a camera, then try again.</p>
          </div>
        ) : (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="aspect-[3/4] h-[78%] rounded-[50%] border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.38)]" />
          </div>
        )}
      </div>
      <div role="status" aria-live="assertive" className="mx-auto flex min-h-14 max-w-xl items-center justify-center gap-3 rounded-xl bg-brand-50 px-4 py-3 text-center text-lg font-semibold text-ink">
        {state === "recording" && now ? (
          <>
            {turn === "left" ? <ArrowLeft aria-hidden className="size-6 shrink-0" /> : turn === "right" ? <ArrowRight aria-hidden className="size-6 shrink-0" /> : turn === "up" ? <ArrowUp aria-hidden className="size-6 shrink-0" /> : turn === "down" ? <ArrowDown aria-hidden className="size-6 shrink-0" /> : <CircleDot aria-hidden className="size-6 shrink-0" />}
            <span>{now.text}</span>
          </>
        ) : state === "working" ? (
          <span>Thank you. Checking…</span>
        ) : state === "ready" ? (
          <span>Ready when you are.</span>
        ) : state === "starting" ? (
          <span>Starting the camera…</span>
        ) : null}
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between [&>*]:w-full sm:[&>*]:w-auto">
        <Button
          variant="secondary"
          isDisabled={state === "recording" || state === "working"}
          icon={<ArrowLeft aria-hidden className="size-4" />}
          onPress={() => {
            stop();
            onBack();
          }}
        >
          Back
        </Button>
        <Button isDisabled={state !== "ready"} onPress={start}>
          Start
        </Button>
      </div>
    </div>
  );
}
