import Link from "next/link";
import type { ReactNode } from "react";

import { LIGHT } from "@/features/sign-in/light-theme";

const NAV = [
  ["/docs", "Home"],
  ["/docs/verify-api", "Verify API"],
  ["/docs/webhooks", "Webhooks"],
  ["/docs/sign-in", "Sign in"],
  ["/docs/tool-servers", "Agents"],
  ["/pricing", "Pricing"],
] as const;

/** Public developer documentation, in the same look as sign-in and registration: the photograph fills the page, the logo and guides sit on top, and the reading goes in a white card.
 * Always the light theme, because the card sits on a photograph. No session, nothing about any company. */
export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-dvh w-full max-w-full overflow-x-clip bg-[#0d2658]" style={LIGHT}>
      <img src="/auth/background.jpg" alt="" aria-hidden="true" className="fixed inset-0 size-full object-cover object-left" />
      <div aria-hidden="true" className="fixed inset-0 bg-gradient-to-b from-white/70 via-white/25 to-transparent" />

      <div className="relative flex min-h-dvh flex-col text-ink">
        <a href="#main" className="sr-only focus:not-sr-only focus:p-3">
          Skip to the content
        </a>
        <header className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 pb-2 pt-6 sm:px-8">
          <Link href="/docs" aria-label="Zoiko iD developers" className="flex items-end gap-3">
            <img src="/auth/logo.png" alt="ZOIKOiD" width={1415} height={256} className="h-auto w-40 sm:w-48" />
            <span className="pb-1 text-sm font-semibold text-[#050b1f]">Developers</span>
          </Link>
          <nav aria-label="Developer guides" className="rounded-full bg-white/90 px-2 py-1 text-sm shadow-pop backdrop-blur">
            <ul className="flex flex-wrap items-center">
              {NAV.map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="inline-block rounded-full px-3 py-1.5 font-medium text-ink hover:text-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500">
                    {label}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/sign-in" className="ms-1 inline-block rounded-full bg-brand-700 px-4 py-1.5 font-medium text-white hover:bg-brand-600">
                  Open console
                </Link>
              </li>
            </ul>
          </nav>
        </header>

        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-3 pb-6 pt-4 sm:px-8">
          <div className="rounded-[1.6rem] bg-white p-5 shadow-pop sm:p-10">
            <div className="mx-auto max-w-3xl">{children}</div>
          </div>
        </main>

        <footer className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-6 pb-6 text-xs font-medium text-white sm:px-10">
          <span className="flex flex-wrap gap-x-4">
            <Link className="hover:underline" href="/legal/privacy">
              Privacy
            </Link>
            <Link className="hover:underline" href="/legal/terms">
              Terms
            </Link>
            <Link className="hover:underline" href="/trust/security">
              Security
            </Link>
          </span>
          <span>© {new Date().getFullYear()} Zoiko iD. All rights reserved.</span>
        </footer>
      </div>
    </div>
  );
}
