import type { Metadata } from "next";

import { AppReviewsPage } from "@/features/app-reviews";

export const metadata: Metadata = { title: "App reviews" };

export default function Page() {
  return <AppReviewsPage />;
}
