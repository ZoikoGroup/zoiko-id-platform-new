"use client";

import type { IdvCase, PassEnrollment } from "@zoiko/api-client";
import { Banner, Button, Card, Checkbox } from "@zoiko/ui";
import { useState } from "react";

import { useCellMutation, useCellQuery } from "@/lib/cell";

import { canAccept, ineligibleText, pickSchema } from "./pass-logic";

/** An optional Zoiko iD Pass, offered after an approved check. Enrolling is its own choice, apart from the verification and from any consent to the face comparison; declining changes nothing. The notice is
 * shown from the cell, and the answer carries the digest of the exact notice that was read. Shown only where an approved claim schema exists for the person's market. */
export function PassEnrollmentCard({ c }: { c: IdvCase }) {
  const schemas = useCellQuery(["pass", "schemas", c.market], (api) => api.pass.schemas(c.market));
  const schema = pickSchema(schemas.data?.items, c.market);
  const notice = useCellQuery(["pass", "notice", c.case_id, schema?.schema_id ?? ""], (api) => api.pass.notice(c.case_id, schema!.schema_id), { enabled: schema !== null });
  const [ticked, setTicked] = useState(false);
  const [done, setDone] = useState<PassEnrollment | null>(null);
  const decide = useCellMutation((api, d: "ACCEPT" | "DECLINE") => api.pass.decide(c.case_id, schema!.schema_id, d, notice.data!.notice_digest!), { onSuccess: (e: PassEnrollment) => setDone(e) });
  const withdraw = useCellMutation((api) => api.pass.withdraw(done!.enrollment_id), { onSuccess: (e: PassEnrollment) => setDone(e), success: "Withdrawn" });
  if (!schema || !notice.data) return null;
  const n = notice.data;
  const unavailable = ineligibleText(n);
  if (unavailable) return null;
  const note = n.notice!;
  if (done) {
    return (
      <Card title="Zoiko iD Pass">
        <p className="text-sm">
          {done.decision === "DECLINE" || done.decision === "DECLINED"
            ? "You chose not to have a Pass. Your verification is unchanged."
            : done.withdrawn_at
              ? "You withdrew your enrollment. Your verification is unchanged."
              : "You chose to have a Pass. It is kept on your device."}
        </p>
        {(done.decision === "ACCEPT" || done.decision === "ACCEPTED") && !done.withdrawn_at ? (
          <div className="mt-2"><Button variant="secondary" pending={withdraw.isPending} onPress={() => withdraw.mutate(undefined as never)}>Withdraw</Button></div>
        ) : null}
        {withdraw.error ? <Banner tone="danger" title="Not withdrawn">{String((withdraw.error as Error).message)}</Banner> : null}
      </Card>
    );
  }
  return (
    <Card title="Zoiko iD Pass (optional)" description={note.optional}>
      <dl className="space-y-2 text-sm">
        <div><dt className="font-medium">What it holds</dt><dd>{note.claims.map((x) => x.replaceAll("_", " ")).join(", ")}</dd></div>
        <div><dt className="font-medium">Why</dt><dd>{note.purpose}</dd></div>
        <div><dt className="font-medium">Where it is kept</dt><dd>{note.custody}</dd></div>
        <div><dt className="font-medium">How long we keep the record</dt><dd>{note.retention}</dd></div>
        <div><dt className="font-medium">Who receives what</dt><dd>{note.transfer}</dd></div>
      </dl>
      <div className="mt-3">
        <Checkbox isSelected={ticked} onChange={setTicked}>I want a Zoiko iD Pass on my device. This is separate from my verification and from any other consent.</Checkbox>
      </div>
      <div className="mt-3 flex gap-2">
        <Button isDisabled={!canAccept({ ticked, digest: n.notice_digest })} pending={decide.isPending} onPress={() => decide.mutate("ACCEPT")}>Get a Pass</Button>
        <Button variant="secondary" pending={decide.isPending} onPress={() => decide.mutate("DECLINE")}>No thanks</Button>
      </div>
      {decide.error ? <Banner tone="danger" title="Not recorded">{String((decide.error as Error).message)}</Banner> : null}
    </Card>
  );
}
