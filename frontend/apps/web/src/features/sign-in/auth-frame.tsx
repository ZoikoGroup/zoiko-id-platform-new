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
  { icon: Fingerprint, line1: "Passkey", line2: "Sign-In" },
  { icon: UsersRound, line1: "Your Data", line2: "Your Control" },
  { icon: Globe, line1: "Global", line2: "Access" },
];

/** Window lights for the skyline, fixed so the server and the browser draw the same picture. */
const SKYLINE: [x: number, w: number, h: number][] = [
  [20, 34, 120], [60, 26, 170], [92, 40, 105], [138, 30, 210], [174, 44, 140], [224, 28, 95], [258, 36, 185], [300, 46, 125],
  [352, 30, 235], [388, 38, 150], [432, 28, 110], [466, 44, 195], [516, 32, 130], [554, 38, 165], [598, 30, 100], [634, 42, 145],
];

/** The glass-office backdrop of the product side: sky, city, a floor that mirrors it, and a translucent keyhole with rings, drawn as vector art so it
 * needs no image file and stays sharp at any size. */
function Backdrop() {
  return (
    <svg aria-hidden="true" viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
      <defs>
        <linearGradient id="auth-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#dbeafe" />
          <stop offset="0.7" stopColor="#7fb2f5" />
          <stop offset="1" stopColor="#12306b" />
        </linearGradient>
        <linearGradient id="auth-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fb8ee" stopOpacity="0.55" />
          <stop offset="1" stopColor="#0b1a36" />
        </linearGradient>
        <linearGradient id="auth-glass" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#1e3a8a" stopOpacity="0" />
          <stop offset="1" stopColor="#1e3a8a" stopOpacity="0.5" />
        </linearGradient>
      </defs>
      <rect width="800" height="900" fill="url(#auth-sky)" />
      <rect x="470" width="330" height="900" fill="url(#auth-glass)" />
      <g transform="translate(60 520)">
        {SKYLINE.map(([x, w, h]) => (
          <g key={x}>
            <rect x={x} y={-h} width={w} height={h} fill="#3b82f6" opacity="0.28" />
            {Array.from({ length: Math.floor(h / 22) }, (_, i) => (
              <rect key={i} x={x + 6} y={-h + 8 + i * 22} width={w - 12} height="3" fill="#ffffff" opacity="0.35" />
            ))}
          </g>
        ))}
      </g>
      <rect y="520" width="800" height="380" fill="url(#auth-floor)" />
      <g opacity="0.16" transform="translate(60 520) scale(1 -0.6)">
        {SKYLINE.map(([x, w, h]) => (
          <rect key={x} x={x} y={-h} width={w} height={h} fill="#0b1a36" />
        ))}
      </g>
      <g fill="none" stroke="#ffffff" strokeOpacity="0.22">
        <circle cx="640" cy="430" r="210" strokeWidth="46" />
        <circle cx="640" cy="430" r="300" strokeWidth="2" />
      </g>
      <g fill="#ffffff" fillOpacity="0.4">
        <circle cx="560" cy="430" r="26" />
        <path d="M545 450 L575 450 L588 520 L532 520 Z" />
      </g>
      <rect x="500" width="14" height="700" fill="#0b1a36" opacity="0.16" />
      <rect x="760" width="14" height="700" fill="#0b1a36" opacity="0.2" />
    </svg>
  );
}

/** The ZOIKOiD wordmark, large, for the product side of the page. */
function BigWordmark() {
  return (
    <p className="font-black italic leading-none tracking-tight text-nav-bg" style={{ fontSize: "clamp(2.5rem, 4.6vw, 4rem)" }} aria-label="ZOIKOiD">
      ZOIKO<span className="text-brand-600">iD</span>
      <sup className="ms-1 align-top text-[0.8rem] font-semibold not-italic tracking-normal text-nav-bg/70">TM</sup>
    </p>
  );
}

/** The sign-in, registration and reset screen: the product on the left (large screens) and the form in a card with Login, Register and Reset Password
 * tabs on the right. The page itself never scrolls: it is exactly one screen high, the left side stays put, and only the card's own content scrolls when
 * a form is longer than the screen. Nothing here decides anything about access. */
export function AuthFrame({ tab, children, style }: { tab: (typeof TABS)[number]["id"]; children: ReactNode; style?: CSSProperties }) {
  return (
    <div className="h-dvh overflow-hidden bg-gradient-to-br from-sky-50 via-brand-100 to-brand-900 lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" style={style}>
      <section aria-label="Zoiko iD" className="relative hidden h-dvh overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <Backdrop />
        <div className="relative space-y-6">
          <BigWordmark />
          <h2 className="font-display text-[clamp(1.9rem,3.2vw,3rem)] font-bold leading-[1.08] tracking-tight text-nav-bg">
            Your Identity.
            <br />
            More <span className="bg-gradient-to-r from-brand-600 to-cyan-500 bg-clip-text text-transparent">Possibilities.</span>
          </h2>
          <p className="max-w-md text-base text-nav-bg/70 xl:text-lg">
            Secure access. Seamless experiences.
            <br />
            One identity across the Zoiko suite.
          </p>
          <ul className="flex max-w-xl flex-wrap gap-x-8 gap-y-3 pt-1">
            {POINTS.map((p) => (
              <li key={p.line1} className="flex flex-col items-center gap-1.5 text-center text-sm font-medium leading-tight text-nav-bg">
                <p.icon aria-hidden className="size-8 text-brand-600" strokeWidth={1.5} />
                <span>
                  {p.line1}
                  <br />
                  {p.line2}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative border-s-2 border-cyan-400 ps-4 text-xs font-medium uppercase tracking-[0.2em] text-white/85">
          Identity infrastructure
          <br />
          for a more open world.
        </p>
      </section>

      <main id="main" className="flex h-dvh min-h-0 items-center justify-center p-3 sm:p-5">
        <div className="flex max-h-full min-h-0 w-full max-w-[34rem] flex-col overflow-hidden rounded-2xl bg-surface shadow-pop">
          <nav aria-label="Account" className="flex shrink-0 border-b border-border bg-sunken/60 text-sm">
            {TABS.map((t) => (
              <Link
                key={t.id}
                href={t.href}
                aria-current={t.id === tab ? "page" : undefined}
                className={cn(
                  "flex-1 whitespace-nowrap px-3 py-3 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500",
                  t.id === tab ? "border-b-2 border-brand-600 bg-surface font-semibold text-brand-700" : "text-ink-muted hover:text-ink",
                )}
              >
                {t.label}
              </Link>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 pt-5 sm:px-8">{children}</div>
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border px-5 py-2.5 text-xs text-ink-subtle sm:px-8">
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
  );
}
