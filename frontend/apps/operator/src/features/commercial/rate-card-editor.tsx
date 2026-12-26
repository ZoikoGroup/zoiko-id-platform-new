"use client";

import type { RateCardDetail, RateCardLine } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, Dialog, StatusBadge, TextField } from "@zoiko/ui";
import { CheckCircle2, Copy, Download, Pencil } from "lucide-react";
import { useMemo, useState } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/op";

import { COMMERCIAL_KEY } from "./keys";
import { useSingleApprover } from "./mode";
import { describeCharge, editableField, groupByFamily, lineBody, marketsOf, money, pickCard, tierChanges, validAmount } from "./rate-card-logic";

const CARDS_KEY = [...COMMERCIAL_KEY, "rate-cards"];

/** Prices by region and SKU: the directive's prices in one table per market, edited in place on a draft and published when ready. */
export function RateCardEditor() {
  const cards = useCellQuery([...CARDS_KEY, "list"], (api) => api.commercial.rateCards());
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <QueryView query={cards}>
      {(r) => {
        const items = r.items ?? [];
        const id = chosen ?? pickCard(items.map((c) => ({ ...c, card_id: c.card_id })))?.card_id ?? null;
        return (
          <div className="space-y-4">
            <Starter items={items} onOpen={setChosen} />
            {items.length > 1 ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Rate card versions">
                {[...items].sort((a, b) => b.version - a.version).map((c) => (
                  <Button key={c.card_id} size="sm" variant={c.card_id === id ? "primary" : "secondary"} onPress={() => setChosen(c.card_id)}>
                    {`v${c.version} ${c.status.toLowerCase()}`}
                  </Button>
                ))}
              </div>
            ) : null}
            {id ? <CardView id={id} onOpen={setChosen} /> : <Banner tone="info" title="No rate card yet">Load the directive prices to start a draft you can edit.</Banner>}
          </div>
        );
      }}
    </QueryView>
  );
}

function Starter({ items, onOpen }: { items: { card_id: string }[]; onOpen: (id: string) => void }) {
  const load = useCellMutation(
    (api) => api.commercial.call("POST", "/v1/commercial/family-rate-cards:load-directive", {}),
    { invalidate: [COMMERCIAL_KEY], success: "Directive prices loaded as a draft", onSuccess: (r) => { const id = (r as { card_id?: string }).card_id; if (id) onOpen(id); } },
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="secondary" size="sm" icon={<Download aria-hidden className="size-4" />} pending={load.isPending} onPress={() => load.mutate(undefined as never)}>
        {items.length ? "Load directive prices as a new draft" : "Load directive prices"}
      </Button>
      <span className="text-xs text-ink-muted">Fills a draft with every SKU in all ten markets from the price directive. Nothing is public until you make it live.</span>
      {load.error ? <ApiErrorView error={load.error} title="The prices were not loaded" /> : null}
    </div>
  );
}

function CardView({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const card = useCellQuery([...CARDS_KEY, id], (api) => api.commercial.rateCard(id));
  const catalogue = useCellQuery([...CARDS_KEY, "catalogue"], (api) => api.commercial.rateCatalogue());
  return <QueryView query={card}>{(c) => <Body c={c} catalogue={catalogue.data} onOpen={onOpen} />}</QueryView>;
}

function Body({ c, catalogue, onOpen }: { c: RateCardDetail; catalogue: Parameters<typeof marketsOf>[1]; onOpen: (id: string) => void }) {
  const draft = c.status === "DRAFT";
  const single = useSingleApprover();
  const markets = useMemo(() => marketsOf(c.lines, catalogue), [c.lines, catalogue]);
  const [picked, setPicked] = useState<string | null>(null);
  const market = picked && markets.some((m) => m.market === picked) ? picked : (markets[0]?.market ?? "");
  const groups = useMemo(() => groupByFamily(c.lines, market, catalogue), [c.lines, market, catalogue]);
  const [editing, setEditing] = useState<RateCardLine | null>(null);
  const copy = useCellMutation(
    (api) => api.commercial.call("POST", "/v1/commercial/family-rate-cards", { copy_of: c.card_id, note: null }),
    { invalidate: [COMMERCIAL_KEY], success: "Editable copy created", onSuccess: (r) => { const id = (r as { card_id?: string }).card_id; if (id) onOpen(id); } },
  );
  const live = useCellMutation(
    (api) => api.commercial.call("POST", `/v1/commercial/family-rate-cards/${encodeURIComponent(c.card_id)}:go-live`, {}),
    { invalidate: [COMMERCIAL_KEY], success: `Rate card v${c.version} is live` },
  );
  return (
    <Card
      title={`Prices by region, v${c.version}`}
      description={draft ? "A draft. Click a price to change it. Nothing here is public until it is made live." : "Frozen once live. To change a price, create an editable copy."}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge state={c.status} kind="Rate card" />
          <Button variant="secondary" size="sm" icon={<Copy aria-hidden className="size-4" />} pending={copy.isPending} onPress={() => copy.mutate(undefined as never)}>
            Create editable copy
          </Button>
          {draft && single ? (
            <Button size="sm" icon={<CheckCircle2 aria-hidden className="size-4" />} pending={live.isPending} onPress={() => live.mutate(undefined as never)}>
              Make these prices live
            </Button>
          ) : null}
        </div>
      }
      padded={false}
    >
      <div className="space-y-3 p-4">
        {draft && !single ? <Banner tone="info">Going live needs the CFO, CCO and Founder to sign as three different people. Use the advanced rate card actions to sign and activate.</Banner> : null}
        {live.error ? <ApiErrorView error={live.error} title="The rate card did not go live" /> : null}
        {copy.error ? <ApiErrorView error={copy.error} title="The copy was not created" /> : null}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Market">
          {markets.map((m) => (
            <Button key={m.market} size="sm" variant={m.market === market ? "primary" : "secondary"} onPress={() => setPicked(m.market)}>
              {`${m.market} ${m.currency}`}
            </Button>
          ))}
        </div>
      </div>
      {groups.length === 0 ? <p className="border-t border-border px-4 py-6 text-sm text-ink-muted">This card has no SKU prices yet. Load the directive prices to fill a draft.</p> : null}
      {groups.map((g) => (
        <section key={g.family} className="border-t border-border">
          <h3 className="px-4 py-2 text-xs font-semibold uppercase text-ink-subtle">{g.name} <Badge size="xs">{g.family}</Badge></h3>
          <table className="w-full text-sm">
            <caption className="sr-only">{g.name} prices in {market}</caption>
            <tbody>
              {g.rows.map(({ line, label, covers }) => (
                <tr key={`${line.sku}|${line.period}`} className="border-t border-border">
                  <th scope="row" className="px-4 py-2 text-left font-normal">
                    <span>{label}</span> <span className="font-mono text-xs text-ink-muted">{line.sku}</span>
                    {covers ? <span className="block text-xs text-ink-muted">{covers}</span> : null}
                  </th>
                  <td className="px-4 py-2 text-right">
                    {draft ? (
                      <button type="button" aria-label={`Change ${line.sku} in ${market}`} onClick={() => setEditing(line)} className="group inline-flex items-center gap-2 rounded px-2 py-1 hover:bg-hover focus-visible:outline focus-visible:outline-2">
                        <span className="tabular">{describeCharge(line)}</span>
                        <Pencil aria-hidden className="size-3 text-ink-subtle opacity-0 group-hover:opacity-100" />
                      </button>
                    ) : (
                      <span className="tabular">{describeCharge(line)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <p className="border-t border-border px-4 py-3 text-xs text-ink-muted">
        {c.effective_from ? `Effective from ${new Date(c.effective_from).toLocaleString("en-GB")}.` : "Not yet effective."} <Badge size="xs">{c.lines.filter((l) => l.sku).length} SKU prices</Badge>
      </p>
      <IdentityTiers c={c} market={market} />
      {c.status === "ACTIVE" ? <PlatformPlans /> : null}
      {editing ? <EditPrice card={c} line={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

/** The identity verification tiers beside the live rate card: when they differ, one button gives the tiers the card's prices. Each change is a new row in the tier history, so nothing is lost. */
function IdentityTiers({ c, market }: { c: RateCardDetail; market: string }) {
  const tiers = useCellQuery([...COMMERCIAL_KEY, "verify-tiers"], (api) => api.commercial.verifyTiers());
  const changes = tierChanges(c.lines, market, tiers.data?.tiers ?? []);
  const todo = changes.filter((x) => !x.same);
  const apply = useCellMutation(
    async (api) => {
      for (const x of todo) await api.commercial.verifyTierSet(x.tier, { charge: x.charge, minimum_monthly: x.minimum, note: `Rate card v${c.version} (ZID-COM-PRC-001)` });
      return null;
    },
    { invalidate: [COMMERCIAL_KEY], success: "Identity verification prices updated" },
  );
  if (c.status !== "ACTIVE" || changes.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-border p-4">
      <h3 className="text-sm font-semibold">Identity verification prices</h3>
      {todo.length === 0 ? (
        <p className="text-sm text-ink-muted">The identity verification tiers already match this rate card.</p>
      ) : (
        <>
          <ul className="text-sm text-ink-muted">
            {todo.map((x) => (
              <li key={x.tier}>{x.name}: {money(x.charge, "USD")} per check, {money(x.minimum, "USD")} minimum a month</li>
            ))}
          </ul>
          <Button size="sm" pending={apply.isPending} onPress={() => apply.mutate(undefined as never)}>Use these for identity verification</Button>
        </>
      )}
      {apply.error ? <ApiErrorView error={apply.error} title="The identity prices were not updated" /> : null}
    </div>
  );
}

/** The two platform plans at the directive's prices: one new price book, approved at once when one operator runs the plane and otherwise waiting for a second operator. */
function PlatformPlans() {
  const apply = useCellMutation(
    (api) => api.commercial.call("POST", "/v1/commercial/plan-prices:apply-directive", {}),
    {
      invalidate: [COMMERCIAL_KEY],
      success: (r) => ((r as { awaiting_approval?: boolean }).awaiting_approval ? "A new price book is ready and waits for a second approver" : "Platform plan prices are live"),
    },
  );
  return (
    <div className="space-y-2 border-t border-border p-4">
      <h3 className="text-sm font-semibold">Platform plan prices</h3>
      <p className="text-sm text-ink-muted">Infrastructure Starter $299 a month and Professional $999 a month, with decisions above those included at $0.03 and $0.01 each. Enterprise SSO and directory sync (SCIM) become $49 a month per connection on both plans. Above the included amounts, a monthly active person is $0.20, a credential issued $0.25 and a credential check $0.10. A company already on a plan keeps the price it signed.</p>
      <Button size="sm" variant="secondary" pending={apply.isPending} onPress={() => apply.mutate(undefined as never)}>Use the directive prices for the platform plans</Button>
      {apply.error ? <ApiErrorView error={apply.error} title="The platform prices were not changed" /> : null}
    </div>
  );
}

function EditPrice({ card, line, onClose }: { card: RateCardDetail; line: RateCardLine; onClose: () => void }) {
  const field = editableField(line);
  const [amount, setAmount] = useState(String(Number(line[field] ?? "0")));
  const fee = line.minimum_model === "PLATFORM_FEE";
  const [overage, setOverage] = useState(String(Number(line.unit_amount)));
  const bad = !validAmount(amount) || (fee && !validAmount(overage));
  const save = useCellMutation(
    (api, v: { amount: string; overage: string }) =>
      api.commercial.call("PUT", `/v1/commercial/family-rate-cards/${encodeURIComponent(card.card_id)}/lines`, lineBody(line, { amount: v.amount, overage: v.overage })),
    { invalidate: [COMMERCIAL_KEY], success: `${line.sku} in ${line.country} saved`, onSuccess: onClose },
  );
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={`${line.sku} in ${line.country}`}
      description={`Now ${describeCharge(line)}.`}
      footer={
        <>
          <Button variant="secondary" isDisabled={save.isPending} onPress={onClose}>Cancel</Button>
          <Button pending={save.isPending} isDisabled={bad} onPress={() => save.mutate({ amount, overage })}>Save price</Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label={`${field === "minimum_amount" ? "Monthly amount" : "Price per " + line.charge_unit} (${line.currency})`} value={amount} onChange={setAmount} inputMode="decimal" errorMessage={amount && !validAmount(amount) ? "Enter a number such as 49 or 0.015." : undefined} />
        {fee ? <TextField label={`Price for each unit above ${line.included_units.toLocaleString("en-GB")} included (${line.currency})`} value={overage} onChange={setOverage} inputMode="decimal" errorMessage={overage && !validAmount(overage) ? "Enter a number such as 0.03." : undefined} /> : null}
        <p className="text-xs text-ink-muted">Current value {money(String(line[field] ?? "0"), line.currency)}. The change applies to this draft only.</p>
        {save.error ? <ApiErrorView error={save.error} title="The price was not saved" /> : null}
      </div>
    </Dialog>
  );
}
