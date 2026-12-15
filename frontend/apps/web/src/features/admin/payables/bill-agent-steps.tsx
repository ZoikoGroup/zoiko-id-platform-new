import { Badge, Button } from "@zoiko/ui";
import Link from "next/link";

import type { BillAgentStep } from "./payables-logic";

/** The bill agent's setup as one numbered list: what is done, the one thing to do now, and where to do it. */
export function BillAgentSteps({ steps, shadow, asking, onAsk }: { steps: BillAgentStep[]; shadow: boolean; asking: boolean; onAsk: () => void }) {
  const left = steps.filter((s) => s.state !== "done" && s.id !== "bill").length;
  return (
    <section aria-label="Steps to get the bill agent working" className="mt-4 space-y-2">
      <h3 className="text-sm font-semibold">{left === 0 ? "The bill agent is ready" : `${left} ${left === 1 ? "step" : "steps"} to go`}</h3>
      {left > 0 && shadow ? <p className="text-xs text-ink-muted">Governance is in shadow mode, so the agent can run before these are finished; the gap is only recorded.</p> : null}
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.id} className="flex items-start gap-3 text-sm" aria-current={s.state === "next" ? "step" : undefined}>
            <Badge size="xs" tone={s.state === "done" ? "ok" : s.state === "next" ? "warn" : "neutral"}>{s.state === "done" ? "Done" : s.state === "next" ? "Next" : `Step ${i + 1}`}</Badge>
            <div className="space-y-1">
              <p className="font-medium">{s.title}</p>
              {s.state === "later" ? null : <p className="text-xs text-ink-muted">{s.text}</p>}
              {s.state !== "next" ? null : s.action === "ask" ? (
                <Button size="sm" pending={asking} onPress={onAsk}>{s.title === "Renew the permission" ? "Renew permission" : "Give this agent permission"}</Button>
              ) : s.action ? (
                <Link className="text-xs font-medium underline" href={s.action.href}>{s.action.label}</Link>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
