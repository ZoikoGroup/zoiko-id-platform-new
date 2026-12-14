"use client";

import { Banner, Button } from "@zoiko/ui";
import { useState } from "react";

import { useCellQuery } from "@/lib/cell";

import { billAgentPermission } from "./payables-logic";
import { KEYS } from "./shared";

/** Above the tabs, where people work: the bill agent's permission is about to end or has ended. Silent otherwise, and for a person who may not read governance. */
export function BillAgentExpiry({ onRenew }: { onRenew: () => void }) {
  const policy = useCellQuery(KEYS.policy, (a) => a.payables.policy());
  const agentId = policy.data?.auto_run?.agent_id ?? "";
  const versions = useCellQuery(["agents", "governance", "policy", agentId], (a) => a.agentGovernance.policyVersions(agentId), { enabled: Boolean(agentId) });
  const [now] = useState(() => Date.now());
  const p = agentId && versions.data ? billAgentPermission(versions.data.items, now) : null;
  if (!p?.soon) return null;
  return (
    <Banner tone="warn" title={p.ended ? `The bill agent's permission ended on ${p.until}` : `The bill agent's permission ends on ${p.until}`}>
      {p.ended ? "Renew it so the agent can approve bills again." : "Renew it now so the agent keeps approving bills. Two signers need to approve."}
      <div className="mt-2">
        <Button size="sm" variant="secondary" onPress={onRenew}>Open the bill agent settings</Button>
      </div>
    </Banner>
  );
}
