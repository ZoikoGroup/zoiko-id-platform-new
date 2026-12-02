import type { Metadata } from "next";

import { OnboardingPage } from "@/features/onboarding/onboarding-page";
import { server } from "@/server/bff";

export const metadata: Metadata = { title: "Onboarding" };

export default function Page() {
  // The same environment the console shell shows, so the page names where this workspace runs.
  const { env } = server();
  const environment = env.environment === "local" ? "development" : env.environment;
  return <OnboardingPage environment={environment} />;
}
