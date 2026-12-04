"use client";

import type { PassSchema } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DataTable, Select, TextField } from "@zoiko/ui";
import { useState } from "react";

import { PASS_FORMATS, PASS_GRADES, schemaBody } from "../../account/idv/pass-logic";
import { QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

const KEY = ["admin", "credentials", "pass-schemas"];
const err = (e: unknown) => String((e as Error)?.message ?? e);

/** The claims a Zoiko iD Pass may carry in a market, each citing the proofing assertions it needs. A different person approves a proposal; nothing here issues anything. */
export function PassSchemasSection() {
  const approved = useCellQuery([...KEY, "approved"], (api) => api.pass.schemas(undefined, "APPROVED"));
  const waiting = useCellQuery([...KEY, "proposed"], (api) => api.pass.schemas(undefined, "PROPOSED"));
  const approve = useCellMutation((api, s: PassSchema) => api.pass.approveSchema(s.schema_id, s.version), { invalidate: [KEY as never], success: "Approved" });
  const [f, setF] = useState({ id: "", market: "", claims: "", assertions: "", grade: PASS_GRADES[0] as string, formats: ["SD_JWT_VC"], ageDays: "365" });
  const built = schemaBody(f);
  const propose = useCellMutation<void, unknown>((api) => api.pass.proposeSchema(built.body!), { invalidate: [KEY as never], success: "Proposed: a different person must approve it" });
  const cols = (action: boolean) => [
    { key: "id", header: "Schema", render: (s: PassSchema) => <span className="font-medium">{s.schema_id}</span> },
    { key: "v", header: "Version", render: (s: PassSchema) => s.version },
    { key: "m", header: "Market", render: (s: PassSchema) => s.market },
    { key: "c", header: "Claims", render: (s: PassSchema) => s.claims.map((c) => c.claim).join(", ") },
    { key: "g", header: "Lowest grade", render: (s: PassSchema) => s.min_grade.toLowerCase().replaceAll("_", " ") },
    { key: "st", header: "State", render: (s: PassSchema) => <Badge tone={s.status === "APPROVED" ? "ok" : "warn"}>{s.status.toLowerCase()}</Badge> },
    ...(action ? [{ key: "a", header: "", render: (s: PassSchema) => <Button size="sm" pending={approve.isPending} onPress={() => approve.mutate(s)}>Approve</Button> }] : []),
  ];
  return (
    <div className="space-y-4">
      <Banner tone="info" title="Claim names only">A schema lists the facts a Pass may carry and the proofing results each needs. It holds no personal data. The person who proposes a schema cannot approve it.</Banner>
      <QueryView query={approved}>{(d) => <DataTable caption="Approved schemas" columns={cols(false)} rows={d.items} rowKey={(s) => `${s.schema_id}-${s.version}`} empty="None approved yet. Without one, no one is offered a Pass." />}</QueryView>
      <QueryView query={waiting}>{(d) => (d.items.length ? <DataTable caption="Waiting for a second person" columns={cols(true)} rows={d.items} rowKey={(s) => `${s.schema_id}-${s.version}`} empty="" /> : <p className="text-sm text-ink-muted">Nothing is waiting for approval.</p>)}</QueryView>
      {approve.error ? <Banner tone="danger" title="Not approved">{err(approve.error)}</Banner> : null}
      <Card title="Propose a schema" description="One claim per line as `claim: assertion, assertion`.">
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Schema name (gb.pass)" value={f.id} onChange={(v) => setF((o) => ({ ...o, id: v }))} />
          <TextField label="Market (two letters)" value={f.market} onChange={(v) => setF((o) => ({ ...o, market: v }))} />
          <TextField label="Source may be at most (days old)" value={f.ageDays} onChange={(v) => setF((o) => ({ ...o, ageDays: v }))} />
          <Select label="Lowest grade accepted" options={PASS_GRADES.map((g) => ({ id: g, label: g.toLowerCase().replaceAll("_", " ") }))} value={f.grade} onChange={(v) => setF((o) => ({ ...o, grade: v }))} />
          <fieldset className="text-sm"><legend className="font-medium">Formats</legend>
            {PASS_FORMATS.map((x) => (
              <label key={x} className="mr-3 inline-flex items-center gap-1"><input type="checkbox" checked={f.formats.includes(x)} onChange={() => setF((o) => ({ ...o, formats: o.formats.includes(x) ? o.formats.filter((y) => y !== x) : [...o.formats, x] }))} />{x}</label>
            ))}
          </fieldset>
        </div>
        <div className="mt-3"><TextField label="Claims" multiline rows={4} value={f.claims} onChange={(v) => setF((o) => ({ ...o, claims: v }))} /></div>
        {f.id || f.claims ? (built.problem ? <p role="alert" className="mt-2 text-xs text-danger-fg">{built.problem}</p> : null) : null}
        <div className="mt-3"><Button isDisabled={built.body === null} pending={propose.isPending} onPress={() => propose.mutate()}>Propose</Button></div>
        {propose.error ? <Banner tone="danger" title="Not proposed">{err(propose.error)}</Banner> : null}
      </Card>
    </div>
  );
}
