/** What a person fills in to start an agent on one of the platform's own tools, and the request it becomes. The cell checks every rule again. */

export const RUNNABLE_TOOLS = [
  { id: "evidence.lookup", label: "Read evidence and audit", description: "Reads the audit trail of one object. Changes nothing." },
  { id: "invoices.approve", label: "Approve a vendor bill", description: "Approves one waiting bill, once. Nothing is paid." },
  { id: "purchases.create", label: "Create a purchase request", description: "Records a request against the agent's mandate. Nothing is paid." },
] as const;

export type RunnableTool = (typeof RUNNABLE_TOOLS)[number]["id"];

export type RunForm = {
  tool: RunnableTool;
  targetType: string;
  targetRef: string;
  billId: string;
  vendor: string;
  description: string;
  amount: string;
  currency: string;
  mandateId: string;
  representedId: string;
};

export const emptyRun = (tool: RunnableTool = "evidence.lookup"): RunForm => ({
  tool,
  targetType: "agent",
  targetRef: "",
  billId: "",
  vendor: "",
  description: "",
  amount: "",
  currency: "GBP",
  mandateId: "",
  representedId: "",
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;

/** What is wrong with the form, as plain sentences. Empty when it can be sent. */
export function runProblems(f: RunForm): string[] {
  const out: string[] = [];
  if (f.tool === "evidence.lookup") {
    if (!f.targetType.trim()) out.push("Enter what kind of object to look up, such as agent.");
    if (!f.targetRef.trim()) out.push("Enter the object's id.");
  } else if (f.tool === "invoices.approve") {
    if (!f.billId) out.push("Choose the bill to approve.");
  } else {
    if (!f.vendor.trim()) out.push("Enter the vendor.");
    if (!f.description.trim()) out.push("Enter what is being bought.");
    if (!AMOUNT.test(f.amount.trim()) || Number(f.amount) <= 0) out.push("The amount is a number above zero with at most two decimals.");
    if (!/^[A-Z]{3}$/.test(f.currency.trim())) out.push("The currency is three capital letters, such as GBP.");
    if (!UUID.test(f.mandateId.trim())) out.push("Enter the mandate the agent executes.");
    if (!UUID.test(f.representedId.trim())) out.push("Enter the person the agent acts for.");
  }
  return out;
}

/** The body of the start request. Only the fields the chosen tool uses are sent. */
export function runBody(f: RunForm): { tool_id: string; arguments: Record<string, unknown>; mandate_id?: string; represented_principal_id?: string } {
  if (f.tool === "evidence.lookup") return { tool_id: f.tool, arguments: { target_type: f.targetType.trim(), target_ref: f.targetRef.trim() } };
  if (f.tool === "invoices.approve") return { tool_id: f.tool, arguments: { bill_id: f.billId } };
  return {
    tool_id: f.tool,
    arguments: { vendor: f.vendor.trim(), description: f.description.trim(), amount: f.amount.trim(), currency: f.currency.trim() },
    mandate_id: f.mandateId.trim(),
    represented_principal_id: f.representedId.trim(),
  };
}

/** Agents that may be asked to run this tool: active, with the tool on their list. */
export function agentsFor<A extends { status: string; allowed_tools: string[] }>(agents: A[], tool: string): A[] {
  return agents.filter((a) => a.status === "ACTIVE" && a.allowed_tools.includes(tool));
}
