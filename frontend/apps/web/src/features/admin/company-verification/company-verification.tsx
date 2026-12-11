"use client";

import { PageHeader } from "@zoiko/ui";

import { VerificationJourney } from "./verification-journey";

// The page shows only the company verification progress. The grade, history,
// mandate, appeal and signed-summary sections were taken off the page on
// 11 Dec 2026: company verification is the person's identity check, the
// business register lookup and the incorporation certificate, nothing more.
// The backend routes for those sections are unchanged.
export function CompanyVerificationPage() {
  return (
    <>
      <PageHeader
        title="Company verification"
        description="How far your company's verification has come: your identity check, your company with its certificate of incorporation, then onboarding."
        breadcrumbs={[{ label: "Company verification" }]}
      />
      <div className="space-y-4">
        <VerificationJourney />
      </div>
    </>
  );
}
