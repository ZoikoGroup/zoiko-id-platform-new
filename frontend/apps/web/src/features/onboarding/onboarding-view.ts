/** What the Onboarding page shows about the steps, worked out only from what the cell returned. Pure, so the counts and labels are tested without a page. */
import type { Connector } from "@zoiko/api-client";

export type StepState = "done" | "current" | "todo" | "optional";
export type ChipTone = "ok" | "info" | "warn" | "danger" | "neutral";
export type StepChip = { label: string; tone: ChipTone };

/** The status chip of one step. A step the person has to act on (a blocking gate, or an unfinished company check) reads "Action required". */
export function statusChip(state: StepState, needsAction: boolean): StepChip {
  if (state === "done") return { label: "Completed", tone: "ok" };
  if (needsAction) return { label: "Action required", tone: "danger" };
  if (state === "current") return { label: "In progress", tone: "info" };
  if (state === "optional") return { label: "Optional", tone: "neutral" };
  return { label: "Not started", tone: "neutral" };
}

export type Progress = {
  /** Steps that count: every step except an optional one that has not been done. */
  total: number;
  done: number;
  inProgress: number;
  percent: number;
  /** The step to put the person's attention on: the first one in progress, else the first not started, else the last. */
  focus: number;
};

export function summarize(states: StepState[]): Progress {
  const counted = states.filter((s) => s !== "optional");
  const done = counted.filter((s) => s === "done").length;
  const inProgress = states.filter((s) => s === "current").length;
  const firstCurrent = states.indexOf("current");
  const firstTodo = states.indexOf("todo");
  return {
    total: counted.length,
    done,
    inProgress,
    percent: counted.length ? Math.round((done / counted.length) * 100) : 0,
    focus: firstCurrent >= 0 ? firstCurrent : firstTodo >= 0 ? firstTodo : Math.max(0, states.length - 1),
  };
}

/** How many identity providers and directory or HR sources the company has connected. A quarantined connector is not in use, so it does not count. */
export function connectorCounts(connectors: readonly Pick<Connector, "connector_type" | "health">[] | undefined): { idps: number; sources: number } {
  const live = (connectors ?? []).filter((c) => c.health !== "QUARANTINED");
  return {
    idps: live.filter((c) => c.connector_type === "OIDC_IDP" || c.connector_type === "SAML_IDP").length,
    sources: live.filter((c) => c.connector_type === "SCIM" || c.connector_type === "HRIS" || c.connector_type === "DIRECTORY").length,
  };
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
