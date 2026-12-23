"use client";

import { type IdvCase } from "@zoiko/api-client";
import { Banner } from "@zoiko/ui";

import { applicantText, DOC_LABEL, docKindOf, FACE_ATTEMPTS, isFace, simpleState } from "./logic";

/** The answer, always one of: verified, rejected, waiting for the two reviewers, or a photograph that has to be taken again. */
export function Answer({ c }: { c: IdvCase }) {
  const state = simpleState(c);
  // the exact error the platform recorded: the reason code itself, with its plain explanation after it where one exists
  const reasons = [...new Set(c.reasons.map((code) => (applicantText(code, false) ? `${code}: ${applicantText(code, false)}` : code)))];
  if (state === "RETAKE" && isFace(c.route) && (c.attempts?.CAPTURE ?? 0) >= FACE_ATTEMPTS) {
    return (
      <Banner tone="danger" title="All attempts used">
        <div className="space-y-2">
          <p>{c.reasons.some((r) => r.startsWith("OPTICAL_")) ? `The photograph of the document did not pass the image checks in ${FACE_ATTEMPTS} attempts, so this check has ended. The exact checks that failed are listed below.` : `The faces did not match closely enough in ${FACE_ATTEMPTS} attempts, so this check has ended.`} This is not a finding about who you are. Try again later with a clearer, face-on photograph in good light, or contact support.</p>
          {reasons.length ? <ul className="list-disc pl-5">{reasons.map((t) => <li key={t}>{t}</li>)}</ul> : null}
        </div>
      </Banner>
    );
  }
  const what = isFace(c.route) ? "identity check" : DOC_LABEL[docKindOf(c)].toLowerCase();
  if (state === "VERIFIED") return <Banner tone="ok" title="Verified">Your {what} has passed.</Banner>;
  if (state === "REJECTED") {
    return (
      <Banner tone="danger" title="Rejected">
        <div className="space-y-2">
          <p>Your {what} did not pass.</p>
          {reasons.length ? <ul className="list-disc pl-5">{reasons.map((t) => <li key={t}>{t}</li>)}</ul> : null}
        </div>
      </Banner>
    );
  }
  if (state === "RESTART") {
    return (
      <Banner tone="warn" title="Please start a new check">
        <div className="space-y-2">
          <p>This check was stopped and cannot continue, so photographs sent to it now will not change the answer. This is not a finding against you. Choose "Choose a different document" below and start again.</p>
          {reasons.length ? (
            <>
              <p className="font-medium">Why it was stopped:</p>
              <ul className="list-disc pl-5">{reasons.map((t) => <li key={t}>{t}</li>)}</ul>
            </>
          ) : null}
        </div>
      </Banner>
    );
  }
  if (state === "WAITING" && isFace(c.route)) return <Banner tone="info" title="Sent for review">A person is looking at your last two photographs. This page updates by itself when they have decided. This is not a finding against you.</Banner>;
  if (state === "WAITING") return <Banner tone="info" title="Sent for review">Your photograph is with two reviewers who work independently of each other. This page updates by itself when they have decided.</Banner>;
  if (state === "RETAKE") {
    return (
      <Banner tone="warn" title="We could not verify this photograph">
        <div className="space-y-2">
          <p>{isFace(c.route) ? "This is not a finding against you: a face could not be found clearly, or it did not match the photograph on the document. Take both photographs again below." : "This is not a finding against you: the photograph or the details could not be read reliably. Take it again below."}</p>
          {reasons.length ? <ul className="list-disc pl-5">{reasons.map((t) => <li key={t}>{t}</li>)}</ul> : null}
        </div>
      </Banner>
    );
  }
  return null;
}
