"use client";

import { cn } from "@zoiko/ui";
import { Fingerprint, Globe, ShieldCheck, UsersRound } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

const TABS = [
  { id: "login", label: "Login", href: "/sign-in" },
  { id: "register", label: "Register", href: "/sign-up" },
  { id: "reset", label: "Reset Password", href: "/recover" },
] as const;

const POINTS = [
  { icon: ShieldCheck, line1: "Secure", line2: "Access" },
  { icon: Fingerprint, line1: "Single", line2: "Sign-On" },
  { icon: UsersRound, line1: "Your Data", line2: "Your Control" },
  { icon: Globe, line1: "Global", line2: "Access" },
];

/** The card is always the light theme, whatever the visitor's system theme is: it sits on a photograph, so it must not turn dark with the operating system. */
const LIGHT: CSSProperties = {
  colorScheme: "light",
  ["--color-brand-50" as string]: "#eff4ff",
  ["--color-brand-100" as string]: "#dbe6fe",
  ["--color-brand-200" as string]: "#bfd3fe",
  ["--color-brand-500" as string]: "#3b72f6",
  ["--color-brand-600" as string]: "#2563eb",
  ["--color-brand-700" as string]: "#1d4ed8",
  ["--color-surface" as string]: "#ffffff",
  ["--color-raised" as string]: "#ffffff",
  ["--color-canvas" as string]: "#f4f6fb",
  ["--color-sunken" as string]: "#eef0f3",
  ["--color-hover" as string]: "#f2f4f7",
  ["--color-border" as string]: "#e1e4e9",
  ["--color-border-strong" as string]: "#c3c9d1",
  ["--color-ink" as string]: "#101828",
  ["--color-ink-muted" as string]: "#475467",
  ["--color-ink-subtle" as string]: "#667085",
  ["--color-ok-bg" as string]: "#ecfdf3",
  ["--color-ok-fg" as string]: "#05603a",
  ["--color-warn-bg" as string]: "#fffaeb",
  ["--color-warn-fg" as string]: "#93370d",
  ["--color-danger-bg" as string]: "#fef3f2",
  ["--color-danger-fg" as string]: "#b42318",
  ["--color-info-bg" as string]: "#eff8ff",
  ["--color-info-fg" as string]: "#175cd3",
  ["--color-neutral-bg" as string]: "#f2f4f7",
  ["--color-neutral-fg" as string]: "#344054",
};

/** The sign-in, registration and reset screen. A photograph fills the page; the product (logo, promise, four points) is on the left on large screens and
 * the form sits in a white card with Login, Register and Reset Password tabs on the right. On large screens the page never scrolls: it is exactly one screen high and
 * only the card's own content scrolls when a form is longer than the screen. On a phone the product sits above the card and the page scrolls. Nothing here decides anything about access. */
export function AuthFrame({ tab, children, style }: { tab: (typeof TABS)[number]["id"]; children: ReactNode; style?: CSSProperties }) {
  return (
    <div className="relative min-h-dvh w-full max-w-full overflow-x-clip bg-[#0d2658] lg:h-dvh lg:overflow-hidden" style={style}>
      <img src="/auth/background.jpg" alt="" aria-hidden="true" className="fixed inset-0 size-full object-cover object-left lg:absolute" />
      <div aria-hidden="true" className="fixed inset-0 bg-gradient-to-b from-white/70 via-white/25 to-transparent lg:hidden" />

      <div className="relative grid min-h-dvh grid-cols-[minmax(0,1fr)] lg:h-full lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,29rem)] lg:gap-6 lg:pe-8 xl:pe-[7vw]">
        <section aria-label="Zoiko iD" className="flex min-h-0 min-w-0 flex-col justify-between px-5 pb-2 pt-6 sm:px-8 lg:p-10 xl:ps-14 xl:py-12">
          <div className="space-y-4 lg:space-y-5">
            <img src="/auth/logo.png" alt="ZOIKOiD" width={1415} height={256} className="h-auto w-44 sm:w-56 lg:w-[clamp(13rem,20vw,19rem)]" />
            <h2 className="text-[1.9rem] font-extrabold leading-[1.05] tracking-tight text-[#050b1f] sm:text-4xl lg:text-[clamp(1.9rem,3vw,2.8rem)]">
              Your Identity.
              <br />
              More <span className="bg-gradient-to-r from-[#1d6fe0] to-[#14b8e6] bg-clip-text text-transparent">Possibilities.</span>
            </h2>
            <p className="max-w-lg text-sm leading-snug text-[#33415c] sm:text-base lg:text-[clamp(0.9rem,1.1vw,1.05rem)]">
              Secure access. Seamless experiences.
              <br />
              One identity across the Zoiko suite.
            </p>
            <ul className="flex max-w-xl items-stretch pt-1 lg:pt-2">
              {POINTS.map((p, i) => (
                <li key={p.line1} className={cn("flex flex-col items-center gap-1.5 px-2.5 text-center text-[0.7rem] font-medium leading-tight text-[#0b1a36] sm:px-4 sm:text-xs", i > 0 && "border-s border-[#0b1a36]/20", i === 0 && "ps-0")}>
                  <p.icon aria-hidden className="size-6 text-[#1d6fe0] sm:size-7" strokeWidth={1.5} />
                  <span>
                    {p.line1}
                    <br />
                    {p.line2}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="hidden border-s-[3px] border-cyan-400 ps-4 text-xs font-semibold uppercase tracking-[0.25em] text-white lg:block">
            Identity infrastructure
            <br />
            for a more open world.
          </p>
        </section>

        <main id="main" className="flex min-h-0 min-w-0 flex-col items-center justify-start p-3 pb-6 sm:p-5 lg:h-dvh lg:justify-center lg:p-0 lg:py-4">
          <div style={LIGHT} className="flex w-full min-w-0 max-w-[30rem] flex-col overflow-hidden rounded-[1.6rem] bg-white text-ink shadow-pop max-lg:max-w-[28rem] lg:max-h-full lg:min-h-0">
            <nav aria-label="Account" className="flex shrink-0 px-2 pt-2 text-xs min-[380px]:px-3 min-[380px]:text-sm">
              {TABS.map((t) => (
                <Link
                  key={t.id}
                  href={t.href}
                  aria-current={t.id === tab ? "page" : undefined}
                  className="group min-w-0 flex-1 whitespace-nowrap px-0.5 text-center outline-none"
                >
                  <span
                    className={cn(
                      "inline-block border-b-2 px-1.5 pb-2.5 pt-2 font-medium min-[380px]:px-3 transition-colors group-focus-visible:ring-2 group-focus-visible:ring-brand-500",
                      t.id === tab ? "border-brand-700 text-brand-700" : "border-transparent text-ink hover:text-brand-700",
                    )}
                  >
                    {t.label}
                  </span>
                </Link>
              ))}
            </nav>
            <div className="px-3 sm:px-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
              <div className="rounded-2xl border border-border/70 px-4 pb-4 pt-4 sm:px-6">{children}</div>
            </div>
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2.5 text-xs text-ink-muted">
              <span className="flex flex-wrap gap-x-3">
                <Link className="hover:text-ink hover:underline" href="/legal/privacy">
                  Privacy
                </Link>
                <Link className="hover:text-ink hover:underline" href="/legal/terms">
                  Terms
                </Link>
                <Link className="hover:text-ink hover:underline" href="/trust/security">
                  Security
                </Link>
              </span>
              <span>© {new Date().getFullYear()} Zoiko iD. All rights reserved.</span>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}
