import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Identity verification" };

/** There is one identity check, the guided one: every link to this address goes straight to its first step, keeping a `next` address if one was given. */
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  redirect(`/account/identity-proofing${typeof next === "string" && next ? `?next=${encodeURIComponent(next)}` : ""}`);
}
