import { claimsPdf, looksLikePdf, pdfProblem, renderScale } from "./pdf-logic";

/** Draws the first page of a PDF as a JPEG. Only the first page is read; a password-protected, damaged or script-bearing file is refused with a plain sentence. The page is drawn by the
 * browser's PDF reader with scripts and external fetches switched off, and what leaves this function is a picture, not the PDF. */
export async function pdfFirstPageToJpeg(file: File): Promise<File> {
  const why = pdfProblem(file);
  if (why) throw new Error(why);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!looksLikePdf(bytes.subarray(0, 8))) throw new Error("That file is not a PDF.");
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false, disableAutoFetch: true, disableStream: true, stopAtErrors: true });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: renderScale(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) throw new Error("This browser cannot draw the PDF. Use a photograph instead.");
    canvasContext.fillStyle = "#ffffff";
    canvasContext.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("The PDF could not be turned into a picture. Use a photograph instead.");
    return new File([blob], "document.jpg", { type: "image/jpeg" });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "PasswordException") throw new Error("That PDF is password-protected. Remove the password or use a photograph.");
    if (e instanceof Error && /Use a photograph|not a PDF|larger than/.test(e.message)) throw e;
    throw new Error("That PDF could not be read. Use a different PDF or a photograph.");
  } finally {
    void task.destroy();
  }
}

export { claimsPdf };
