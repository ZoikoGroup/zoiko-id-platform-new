import { ArrowRight, Bot, CreditCard, FileCode2, KeyRound, ShieldCheck, Webhook } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { DocsSearchTrigger } from "@/features/docs/docs-shell";

export const metadata: Metadata = {
  title: "Developers",
  description: "Add identity verification to your own product: where to start, the guides, and what you need.",
};

const HIGHLIGHTS = [
  {
    href: "/docs/verify-api",
    title: "Verify API Reference",
    text: "Create verification sessions, embed checks in your page, and read decisions from your server.",
  },
  {
    href: "/docs/webhooks",
    title: "Webhooks Guide",
    text: "Receive signed CloudEvents deliveries on your server and handle retries idempotently.",
  },
  {
    href: "/docs/sign-in",
    title: "Sign in with Zoiko iD",
    text: "Authenticate users with standard OpenID Connect and authorization code with PKCE.",
  },
  {
    href: "/docs/tool-servers",
    title: "AI Agent Tool Servers",
    text: "Verify and redeem single-use action grants presented by AI agents before acting.",
  },
] as const;

const CATEGORIES = [
  {
    href: "/docs/verify-api#quickstart",
    title: "Getting Started",
    text: "Create a sandbox application, generate a credential, run your first test verification, and request production.",
    icon: ShieldCheck,
  },
  {
    href: "/docs/verify-api",
    title: "Verify API Documentation",
    text: "Full endpoint reference, sandbox simulation, decision payloads, embedded capture, and error codes.",
    icon: FileCode2,
  },
  {
    href: "/docs/webhooks",
    title: "Webhooks & Security",
    text: "HTTPS endpoint rules, Ed25519 HTTP message signature verification, replay protection, and delivery retries.",
    icon: Webhook,
  },
  {
    href: "/docs/sign-in",
    title: "OpenID Connect Sign-In",
    text: "Let customers sign in to your product with their Zoiko iD account without handling passwords.",
    icon: KeyRound,
  },
  {
    href: "/docs/tool-servers",
    title: "Tool Servers for AI Agents",
    text: "Accept, verify, and redeem one-use platform action grants bound to exact tool arguments.",
    icon: Bot,
  },
  {
    href: "/docs/verify-api/trust",
    title: "Trust Statements & Pricing",
    text: "Live evidence-backed trust statements, data handling commitments, and transparent per-check pricing.",
    icon: CreditCard,
  },
] as const;

const STEPS: { title: string; text: string }[] = [
  { title: "Create a company account", text: "Sign up with your work email. Your company is checked once, and that account is where your keys and results live." },
  { title: "Make an application and a key", text: "In the console, Developers, create a sandbox application and a credential. The secret is shown once; keep it on your server only." },
  { title: "Run a test verification", text: "Create a verification, simulate a result and read the decision. Nothing real is checked in the sandbox." },
  { title: "Receive the result", text: "Register a webhook address and check the signature on each delivery." },
  { title: "Ask to go live", text: "When a passed test, a failed test and a working webhook are in place, ask for production. Our team reviews your company and the countries you want." },
];

/** The developer home: public, no sign-in, nothing about any company. */
export default function Page() {
  return (
    <div>
      {/* Hero Section (Veriff DevDocs style) */}
      <section className="border-b border-border bg-gradient-to-b from-[#f3f8fc] via-[#f8fbfe] to-white">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-xs font-bold uppercase tracking-widest text-brand-700">
            Developers Documentation
          </p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
            Build with Zoiko iD
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-ink-muted">
            Add identity verification to your own product. Your server asks for a check, your customer completes it on a page we host or inside your own, and you read a small result. You never receive a photograph, a document image or a score.
          </p>
          <div className="mt-6">
            <DocsSearchTrigger variant="hero" />
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-3 text-sm">
            <Link
              href="/docs/verify-api#quickstart"
              className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2.5 font-semibold text-white shadow-sm transition-colors hover:bg-brand-600"
            >
              <span>Start the quickstart</span>
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
            <Link
              href="/docs/verify-api/openapi"
              className="inline-flex items-center gap-2 rounded-lg border border-border-strong bg-white px-4 py-2.5 font-semibold text-ink transition-colors hover:bg-sunken"
            >
              OpenAPI Specification
            </Link>
            <Link
              href="/pricing"
              className="inline-flex items-center gap-1 px-2 py-2 font-medium text-brand-700 hover:underline"
            >
              View pricing
            </Link>
          </div>
        </div>
      </section>

      {/* Top 4 Quick-Access Items Strip */}
      <section aria-label="Featured documentation" className="border-b border-border bg-white">
        <div className="mx-auto grid max-w-6xl gap-4 px-4 py-8 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          {HIGHLIGHTS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group rounded-xl border border-border bg-white p-5 transition-all hover:border-brand-500 hover:shadow-md"
            >
              <h2 className="text-sm font-bold text-ink group-hover:text-brand-700">{item.title}</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{item.text}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Browse by Category Grid */}
      <section aria-labelledby="categories-h" className="bg-sunken/30">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <h2 id="categories-h" className="text-xs font-bold uppercase tracking-widest text-ink-subtle">
            Browse by category
          </h2>
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              return (
                <Link
                  key={cat.title}
                  href={cat.href}
                  className="group flex flex-col justify-between rounded-xl border border-border bg-white p-6 transition-all hover:border-brand-500 hover:shadow-md"
                >
                  <div>
                    <div className="inline-flex size-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                      <Icon aria-hidden="true" className="size-5" />
                    </div>
                    <h3 className="mt-4 text-base font-bold text-ink group-hover:text-brand-700">
                      {cat.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-ink-muted">{cat.text}</p>
                  </div>
                  <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700">
                    Read more
                    <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* Five-Step Quickstart & Requirements */}
      <section className="border-t border-border bg-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <h2 id="steps-h" className="text-xl font-bold tracking-tight text-ink">
              From nothing to live, in five steps
            </h2>
            <ol className="space-y-4">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-3.5 rounded-xl border border-border bg-sunken/20 p-4">
                  <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-700 text-xs font-bold text-white">
                    {i + 1}
                  </span>
                  <div className="text-sm">
                    <p className="font-semibold text-ink">{s.title}</p>
                    <p className="mt-0.5 leading-relaxed text-ink-muted">{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="space-y-4 lg:col-span-5">
            <h2 id="need-h" className="text-xl font-bold tracking-tight text-ink">
              What you need
            </h2>
            <div className="rounded-xl border border-border bg-sunken/30 p-6">
              <ul className="list-disc space-y-3 pl-5 text-sm leading-relaxed text-ink-muted">
                <li>A server that can make HTTPS calls and receive a POST on a public HTTPS address. Nothing is installed on our side.</li>
                <li>Somewhere safe on that server to keep your client secret, such as your secrets manager. Never put it in a web page or a mobile app.</li>
                <li>A way to keep the ids of events you have handled, because a delivery can arrive more than once.</li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
