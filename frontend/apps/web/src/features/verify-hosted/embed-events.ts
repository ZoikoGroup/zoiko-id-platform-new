/** What the verification page tells the company's page that is showing it (CR-186). Only where the person is, never what the answer is: the decision reaches the company by the signed webhook and the API,
 * because a message from a page in the person's browser can be forged by that person and so decides nothing. The message goes only to the one address the company registered, never to "*". */
export type EmbedEvent =
  | { type: "ready" }
  | { type: "step"; step: string }
  | { type: "finished"; outcome: "completed" | "declined" | "exhausted" }
  | { type: "error"; reason: "link_invalid" };

export const EMBED_SOURCE = "zoiko-verify";

/** A function that sends an event to the company's page, or does nothing when the page is not shown inside one. */
export function emitterFor(parentOrigin: string | null, target: { postMessage: (m: unknown, origin: string) => void } | null = typeof window !== "undefined" && window.parent !== window ? window.parent : null): (e: EmbedEvent) => void {
  if (!parentOrigin || !target) return () => undefined;
  return (e) => target.postMessage({ source: EMBED_SOURCE, version: 1, ...e }, parentOrigin);
}
