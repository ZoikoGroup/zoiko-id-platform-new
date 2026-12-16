import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Developers",
  description: "Add identity verification to your own product: where to start, the guides, and what you need.",
};

const GUIDES: { href: string; title: string; text: string }[] = [
  { href: "/docs/verify-api", title: "Verify API guide", text: "Check your customers from your server. Quickstart, the sandbox, decisions, showing the check inside your page, errors and going live." },
  { href: "/docs/webhooks", title: "Webhooks guide", text: "Receive results on your server and check each message is really from Zoiko iD: the address rules, the signature check, repeats and retries." },
  { href: "/docs/sign-in", title: "Sign in with Zoiko iD", text: "Let people sign in to your product with their Zoiko iD account: OpenID Connect, authorization code with PKCE, no password handling on your side." },
  { href: "/docs/tool-servers", title: "Tool servers for AI agents", text: "Host a tool an AI agent calls. Accept the platform's one-use action grant: verify it, redeem it once, then act." },
  { href: "/docs/verify-api/openapi.json", title: "OpenAPI description", text: "The machine-readable contract for every Verify API call, to import into your own tools." },
  { href: "/docs/verify-api/trust", title: "Trust statements", text: "What we say about the checks, their limits and how your customers' data is handled." },
  { href: "/pricing", title: "Pricing", text: "Plans and the price of each check, before you ask for production." },
];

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
    <article className="space-y-10">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Build with Zoiko iD</h1>
        <p className="text-ink-muted">
          Add identity verification to your own product. Your server asks for a check, your customer completes it on a page we host or inside your own, and you read a small result. You never receive a photograph, a document image or a score.
        </p>
        <p className="flex flex-wrap gap-3 pt-1 text-sm">
          <a className="rounded-control bg-brand-600 px-4 py-2 font-medium text-white" href="/docs/verify-api#quickstart">
            Start the quickstart
          </a>
          <a className="rounded-control border border-border px-4 py-2 font-medium text-ink" href="/sign-in">
            Open the console
          </a>
        </p>
      </header>

      <section aria-labelledby="steps-h" className="space-y-3">
        <h2 id="steps-h" className="text-xl font-bold tracking-tight text-ink">
          From nothing to live, in five steps
        </h2>
        <ol className="space-y-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">
                {i + 1}
              </span>
              <div className="text-sm">
                <p className="font-semibold text-ink">{s.title}</p>
                <p className="text-ink-muted">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="guides-h" className="space-y-3">
        <h2 id="guides-h" className="text-xl font-bold tracking-tight text-ink">
          Guides and references
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {GUIDES.map((g) => (
            <li key={g.href} className="rounded-lg border border-border p-4">
              <a className="font-semibold text-brand-600 underline-offset-2 hover:underline" href={g.href}>
                {g.title}
              </a>
              <p className="mt-1 text-sm text-ink-muted">{g.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="need-h" className="space-y-2">
        <h2 id="need-h" className="text-xl font-bold tracking-tight text-ink">
          What you need
        </h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink">
          <li>A server that can make HTTPS calls and receive a POST on a public HTTPS address. Nothing is installed on our side.</li>
          <li>Somewhere safe on that server to keep your client secret, such as your secrets manager. Never put it in a web page or a mobile app.</li>
          <li>A way to keep the ids of events you have handled, because a delivery can arrive more than once.</li>
        </ul>
      </section>
    </article>
  );
}
