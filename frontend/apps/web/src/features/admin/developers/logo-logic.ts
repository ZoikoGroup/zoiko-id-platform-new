import type { VerifyApiLogo } from "@zoiko/api-client";

/** The company's logo for the verification page (CR-166). The cell scans and re-encodes whatever is uploaded; these are the checks made before anything is sent. */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const LOGO_TYPES = ["image/jpeg", "image/png"] as const;

/** Why this file cannot be sent as a logo, or null. */
export function logoFileProblem(file: { type: string; size: number } | null): string | null {
  if (!file) return "Choose an image first.";
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return "The logo must be a JPEG or PNG picture.";
  if (file.size <= 0) return "That file is empty.";
  if (file.size > MAX_LOGO_BYTES) return "The logo is larger than 2 MB. Use a smaller picture.";
  return null;
}

/** What the company is told about the logo, in plain words. */
export function logoStatusText(logo: VerifyApiLogo | undefined, environment: "SANDBOX" | "PRODUCTION"): { tone: "neutral" | "ok" | "warn" | "bad"; text: string } {
  if (!logo || logo.status === "NONE") return { tone: "neutral", text: "No logo. Customers see your company name as text." };
  if (logo.status === "APPROVED") return { tone: "ok", text: "Approved. Customers see this logo on the verification page." };
  if (logo.status === "REJECTED") return { tone: "bad", text: logo.note ? `Not approved: ${logo.note}` : "Not approved. Upload a different picture." };
  return {
    tone: "warn",
    text:
      environment === "SANDBOX"
        ? "Waiting for a Zoiko operator. Your sandbox test page already shows it; real customers will not until it is approved."
        : "Waiting for a Zoiko operator. Until it is approved, customers see your company name as text.",
  };
}

/** The base64 part of a data URL, which is what the cell takes. */
export function base64Of(dataUrl: string): string {
  const i = dataUrl.indexOf(",");
  return i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
}
