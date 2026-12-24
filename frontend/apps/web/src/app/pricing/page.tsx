import type { PublicContext, PublicPricingPage } from "@zoiko/api-client";
import { ButtonLink } from "@zoiko/ui";
import type { Metadata } from "next";

import { PeopleCalculator, type PeoplePlan } from "@/features/pricing/people-calculator";
import { DISCLAIMER, FAQ, HERO, SUBHERO } from "@/features/pricing/copy";
import { PlanSummary, SKU_MARKETS, SkuPrices, type SkuPriceList } from "@/features/pricing/sku-prices";
import { PricingExplorer } from "@/features/pricing/explorer";
import { contextFromLink } from "@/features/pricing/logic";
import { server } from "@/server/bff";

export const metadata: Metadata = {
  title: "Plans & pricing",
  description: "Verify identity, validate credentials and prove authority, market by market, with prices shown only where an approved rate card is effective.",
  alternates: { canonical: "/pricing" },
};
export const dynamic = "force-dynamic";

async function load<T>(path: string): Promise<T | null> {
  const { env } = server();
  try {
    const res = await fetch(`${env.cellApiUrl.replace(/\/$/, "")}${path}`, { cache: "no-store", headers: { accept: "application/json" } });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export default async function Page({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  // A shared market link (?ctx=): the cell verifies the signature and expiry. A bad or expired link only means the market is chosen again; it never blocks the page.
  const raw = (await searchParams)?.ctx;
  const token = typeof raw === "string" && /^[A-Za-z0-9._-]{10,600}$/.test(raw) ? raw : null;
  const linked = token ? await load<PublicContext>(`/v1/public/pricing/context-link/${token}`) : null;
  const initialContext = linked ? contextFromLink(linked) : undefined;
  const linkProblem = token !== null && linked === null;
  const rawMarket = (await searchParams)?.market;
  const market = typeof rawMarket === "string" && (SKU_MARKETS as readonly string[]).includes(rawMarket) ? rawMarket : "US";
  const skuList = await load<SkuPriceList>(`/v1/public/pricing/sku-prices?market=${market}`);
  const [structure, people] = await Promise.all([load<PublicPricingPage>("/v1/public/pricing/page"), load<{ plans: PeoplePlan[]; currency: string; status: string }>("/v1/verify-api/pricing/people")]);

  return (
    <div className="space-y-14">
      <section className="space-y-4" aria-labelledby="hero-h">
        <h1 id="hero-h" className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">
          {HERO}
        </h1>
        <p className="max-w-3xl text-lg text-ink-muted">{SUBHERO}</p>
        <div className="flex flex-wrap gap-3">
          <ButtonLink variant="primary" href="#plans">
            See plans
          </ButtonLink>
          <ButtonLink variant="secondary" href="#solution">
            Build a solution
          </ButtonLink>
        </div>
      </section>

      {people ? <PeopleCalculator plans={people.plans} currency={people.currency} status={people.status} /> : null}

      {structure ? (
        <>
          <PricingExplorer page={structure} initialContext={initialContext} linkProblem={linkProblem} />
          <section aria-labelledby="disclosure-h" className="space-y-2 rounded-control border border-border p-4 text-sm">
            <h2 id="disclosure-h" className="text-base font-semibold">
              How pricing works here
            </h2>
            <ul className="list-disc space-y-1 pl-5 text-ink-muted">
              <li>{structure.disclosures.price_basis}</li>
              <li>{structure.disclosures.tax}</li>
              <li>{structure.disclosures.commitment}</li>
              <li>{structure.disclosures.no_surprise}</li>
              <li>{structure.disclosures.plan_change}</li>
              <li>{structure.disclosures.exit}</li>
            </ul>
          </section>
        </>
      ) : (
        <p role="status" className="rounded-control border border-border p-4 text-sm">
          The plan comparison could not be loaded right now. Please try again shortly or contact sales.
        </p>
      )}

      <PlanSummary list={skuList} />

      <SkuPrices list={skuList} market={market} />

      <section aria-labelledby="faq-h" className="space-y-3">
        <h2 id="faq-h" className="text-2xl font-semibold">
          Questions
        </h2>
        <div className="space-y-2">
          {FAQ.map((f) => (
            <details key={f.q} className="rounded-control border border-border p-3">
              <summary className="cursor-pointer font-medium">{f.q}</summary>
              <p className="mt-2 text-sm text-ink-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <p className="text-xs text-ink-muted">{DISCLAIMER}</p>
    </div>
  );
}
