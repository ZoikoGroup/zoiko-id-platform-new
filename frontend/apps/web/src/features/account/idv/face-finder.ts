import type { Box } from "./capture-logic";

/** Finds faces in a live video picture, in the browser. The picture never leaves the device. */
export type FaceFinder = { find: (video: HTMLVideoElement) => Promise<Box[]>; close: () => void };

type NativeFaceDetector = { detect: (source: CanvasImageSource) => Promise<{ boundingBox: Box }[]> };

/** The files are served from this site (public/mediapipe), never from another one: the page's security policy allows only our own origin. The model is MediaPipe BlazeFace (short range), Apache-2.0. */
const WASM_DIR = "/mediapipe/wasm";
const MODEL = "/mediapipe/blaze_face_short_range.tflite";

function nativeFinder(): FaceFinder | null {
  const ctor = (globalThis as { FaceDetector?: new (o?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetector }).FaceDetector;
  if (!ctor) return null;
  try {
    const d = new ctor({ fastMode: true, maxDetectedFaces: 2 });
    return { find: async (v) => (await d.detect(v)).map((f) => f.boundingBox), close: () => undefined };
  } catch {
    return null;
  }
}

async function libraryFinder(): Promise<FaceFinder | null> {
  try {
    const { FaceDetector, FilesetResolver } = await import("@mediapipe/tasks-vision");
    const files = await FilesetResolver.forVisionTasks(WASM_DIR);
    const d = await FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
      runningMode: "VIDEO",
      minDetectionConfidence: 0.6,
    });
    let lastStamp = 0;
    return {
      find: async (v) => {
        const stamp = Math.max(performance.now(), lastStamp + 1); // the library needs time to go up on every call
        lastStamp = stamp;
        return d
          .detectForVideo(v, stamp)
          .detections.flatMap((x) => (x.boundingBox ? [{ x: x.boundingBox.originX, y: x.boundingBox.originY, width: x.boundingBox.width, height: x.boundingBox.height }] : []));
      },
      close: () => d.close(),
    };
  } catch {
    return null;
  }
}

/** The browser's own finder where it has one, otherwise the library that ships with this site. Null when neither can start (the person then uses the device camera or the phone). */
export async function openFaceFinder(): Promise<FaceFinder | null> {
  return nativeFinder() ?? (await libraryFinder());
}
