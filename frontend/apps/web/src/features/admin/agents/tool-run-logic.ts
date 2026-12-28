/** What a person fills in to start an agent on one of the platform's own tools, and the request it becomes. The cell checks every rule again. */

export const RUNNABLE_TOOLS = [
  { id: "evidence.lookup", label: "Read evidence and audit", description: "Reads the audit trail of one object. Changes nothing." },
  {
    id: "invoices.approve",
    label: "Approve a supplier bill",
    description: "Looks at one new bill. Approves it only when every check passes, it is inside the company's agent limit and the mandate holds its amount; otherwise sends it to people. Nothing is paid.",
  },
] as const;

/** Tools a run always gives a mandate (the cell refuses them without one). */
export const NEEDS_MANDATE: readonly RunnableTool[] = ["invoices.approve"];

export type RunnableTool = (typeof RUNNABLE_TOOLS)[number]["id"];

export type RunForm = {
  tool: RunnableTool;
  targetType: string;
  targetRef: string;
  billId: string;
  mandateId: string;
  representedId: string;
};

export const emptyRun = (tool: RunnableTool = "evidence.lookup"): RunForm => ({
  tool,
  targetType: "agent",
  targetRef: "",
  billId: "",
  mandateId: "",
  representedId: "",
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What is wrong with the form, as plain sentences. Empty when it can be sent. */
export function runProblems(f: RunForm): string[] {
  const out: string[] = [];
  if (f.tool === "evidence.lookup") {
    if (!f.targetType.trim()) out.push("Enter what kind of object to look up, such as agent.");
    if (!f.targetRef.trim()) out.push("Enter the object's id.");
  } else if (!f.billId) out.push("Choose the bill to approve.");
  if (NEEDS_MANDATE.includes(f.tool)) {
    if (!UUID.test(f.mandateId.trim())) out.push("Choose the mandate the agent executes.");
    if (!UUID.test(f.representedId.trim())) out.push("Enter the person the agent acts for.");
  }
  return out;
}

/** The body of the start request. Only the fields the chosen tool uses are sent. */
export function runBody(f: RunForm): { tool_id: string; arguments: Record<string, unknown>; mandate_id?: string; represented_principal_id?: string } {
  if (f.tool === "evidence.lookup") return { tool_id: f.tool, arguments: { target_type: f.targetType.trim(), target_ref: f.targetRef.trim() } };
  const mandate = f.mandateId.trim() ? { mandate_id: f.mandateId.trim(), represented_principal_id: f.representedId.trim() } : {};
  return { tool_id: f.tool, arguments: { bill_id: f.billId }, ...mandate };
}

/** Agents that may be asked to run this tool: active, with the tool on their list. */
export function agentsFor<A extends { status: string; allowed_tools: string[] }>(agents: A[], tool: string): A[] {
  return agents.filter((a) => a.status === "ACTIVE" && a.allowed_tools.includes(tool));
}

/** Mandates this agent may spend on this tool right now: active, the agent is their executor, the tool is on them. The cell checks the rest. */
export function mandatesFor<M extends { status: string; executor_principal_id: string; tools: string[]; valid_to: string }>(
  mandates: M[],
  agentId: string,
  tool: string,
  now: Date = new Date(),
): M[] {
  return mandates.filter((m) => m.status === "ACTIVE" && m.executor_principal_id === agentId && m.tools.includes(tool) && new Date(m.valid_to) > now);
}
