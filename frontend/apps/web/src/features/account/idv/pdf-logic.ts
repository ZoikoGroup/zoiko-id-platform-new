/** PDF identity documents (CR-188). The browser draws the first page of the PDF as a picture and sends that picture, so the platform only ever receives and checks an image, exactly as for a photograph. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_EDGE = 2000; // pixels on the longer side of the picture drawn from the page

/** True for a file that says it is a PDF. The real test is the header, in `looksLikePdf`. */
export function claimsPdf(file: { type: string; name?: string }): boolean {
  return file.type === "application/pdf" || (file.type === "" && /\.pdf$/i.test(file.name ?? ""));
}

/** A PDF starts with "%PDF-". A file that does not is refused whatever its name or type says. */
export function looksLikePdf(head: Uint8Array): boolean {
  return head.length >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d;
}

/** Why a PDF cannot be used, or null. */
export function pdfProblem(file: { size: number }): string | null {
  if (file.size <= 0) return "That file is empty.";
  if (file.size > MAX_PDF_BYTES) return "That PDF is larger than 10 MB. Use a smaller one, or a photograph.";
  return null;
}

/** The size the first page is drawn at: its longer side is at most MAX_PDF_EDGE, never enlarged much beyond the page's own size. */
export function renderScale(width: number, height: number): number {
  const longer = Math.max(width, height);
  if (!(longer > 0)) return 1;
  return Math.min(MAX_PDF_EDGE / longer, 4);
}
