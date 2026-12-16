import type { ScreeningFreshness, ScreeningRelease, ScreeningReleaseState, ScreeningSource, ScreeningSourceId } from "@zoiko/api-client";

export type Tone = "neutral" | "ok" | "warn" | "danger" | "info";

export const FRESHNESS: Record<ScreeningFreshness, { tone: Tone; text: string }> = {
  FRESH: { tone: "ok", text: "Fresh" },
  STALE: { tone: "danger", text: "Stale: screening cannot clear anyone against it" },
  NEVER_RELEASED: { tone: "warn", text: "No release yet: screening is unavailable for this source" },
};

export const STATE: Record<ScreeningReleaseState, { tone: Tone; text: string }> = {
  VALIDATED: { tone: "info", text: "Awaiting approval" },
  QUARANTINED: { tone: "danger", text: "Quarantined" },
  ACTIVE: { tone: "ok", text: "In use" },
  SUPERSEDED: { tone: "neutral", text: "Superseded" },
};

const CODES: Record<string, string> = {
  SOURCE_NOT_REGISTERED: "This source is not in the register of official sources.",
  LEGACY_SOURCE_REJECTED: "This is a legacy list that has been closed. The current list replaced it.",
  URL_NOT_HTTPS: "The file was not fetched over https.",
  HOST_NOT_THE_PUBLISHERS: "The address is not one the publisher is recorded as using.",
  URL_HAS_CREDENTIALS: "The address carries a user name or password.",
  SCHEMA_INVALID: "The file did not parse as this list's format (it may be truncated).",
  CHECKSUM_MISMATCH: "The file's digest differs from the one the publisher advertised.",
  PUBLISHED_BEFORE_CURRENT_LIST: "The file was published before the current list began: it is a stale legacy file.",
  ZERO_ROWS: "The file holds no entries.",
  COUNT_DRIFT_ABOVE_LIMIT: "The number of entries moved by more than the approved share since the release in use.",
  PUBLISHER_DIGEST_NOT_AVAILABLE: "The publisher gives no digest to compare.",
  IDENTICAL_TO_ACTIVE: "Identical to the release in use: approving only refreshes it.",
  TWO_APPROVERS_REQUIRED: "Two people other than the one who staged it must approve.",
};

/** A validation, flag or refusal code in words an operator can act on. An unknown code shows as itself. */
export function codeText(code: string): string {
  const flag = /^FLAG_NOT_ACKNOWLEDGED:(.+)$/.exec(code);
  if (flag) return `Not yet acknowledged by every approver: ${codeText(flag[1]!)}`;
  const state = /^STATE_(.+)$/.exec(code);
  if (state) return `This release is ${state[1]!.toLowerCase()}, so it cannot be published.`;
  return CODES[code] ?? code;
}

/** How many distinct people have approved publishing, and how many approved a rollback. They are counted separately: one is not the other. */
export function approvalCounts(r: Pick<ScreeningRelease, "approvals">): { publish: number; rollback: number } {
  const count = (kind: "PUBLISH" | "ROLLBACK") => new Set(r.approvals.filter((a) => a.kind === kind).map((a) => a.approver)).size;
  return { publish: count("PUBLISH"), rollback: count("ROLLBACK") };
}

/** The flags every approver must acknowledge by name: the ones the validation raised. */
export function flagsToAcknowledge(r: Pick<ScreeningRelease, "flags">): string[] {
  return [...r.flags];
}

export function shortDigest(sha: string): string {
  return sha.length > 16 ? `${sha.slice(0, 12)}…` : sha;
}

/** What can be done with a release now, from its state alone. The platform decides again on the server. */
export function actionsFor(r: Pick<ScreeningRelease, "state" | "publishable">): { approve: boolean; publish: boolean; rollback: boolean } {
  return {
    approve: r.state === "VALIDATED",
    publish: r.state === "VALIDATED" && r.publishable.length === 0,
    rollback: r.state === "SUPERSEDED",
  };
}

export type SourceStatus = { tone: Tone; label: string; reason: string };

/** What a source is doing now and why, from the platform's own answers only: the freshness it computed, the newest attempt and the address on record. Nothing here assumes a good state. */
export function sourceStatus(s: Pick<ScreeningSource, "freshness" | "address_on_record" | "unavailable_reason" | "latest_release" | "awaiting_approval" | "max_age_hours">): SourceStatus {
  const latest = s.latest_release;
  if (latest?.state === "QUARANTINED") {
    const why = latest.blocked.map(codeText).join(" ") || "The file failed its checks.";
    return { tone: "danger", label: s.freshness === "FRESH" ? "Newest file quarantined" : "Quarantined", reason: `${why} It can never be released; fetch again.` };
  }
  if (s.freshness === "STALE") {
    return { tone: "danger", label: "Stale", reason: `The release in use is older than ${s.max_age_hours} hours, so screening cannot clear anyone against this source. Fetch and release a newer file.` };
  }
  if (s.freshness === "FRESH") {
    return s.awaiting_approval
      ? { tone: "info", label: "Fresh, newer file waiting", reason: "A newer file is staged and inactive until it is approved and published." }
      : { tone: "ok", label: "Fresh", reason: `Released within the last ${s.max_age_hours} hours.` };
  }
  if (!s.address_on_record) return { tone: "warn", label: "Cannot be fetched", reason: s.unavailable_reason ?? "No download address is on record." };
  if (s.awaiting_approval) return { tone: "info", label: "Staged, awaiting approval", reason: "A file is staged and inactive. Screening stays unavailable for this source until it is approved and published." };
  return { tone: "warn", label: "Not yet released", reason: "A download address is on record, but no file has been fetched and released. Open the source and fetch it." };
}

/** Distinct people who must approve a release before it is published: one when a single operator runs the plane (every step still recorded), otherwise two. */
export function approvalsRequired(single: boolean): number {
  return single ? 1 : 2;
}

/** The totals the summary strip shows, counted from the sources as the platform reported them. */
export function summarize(items: readonly Pick<ScreeningSource, "freshness" | "address_on_record" | "awaiting_approval" | "quarantined" | "active_release">[]) {
  return {
    total: items.length,
    inUse: items.filter((s) => s.active_release !== null).length,
    fresh: items.filter((s) => s.freshness === "FRESH").length,
    stale: items.filter((s) => s.freshness === "STALE").length,
    notReleased: items.filter((s) => s.freshness === "NEVER_RELEASED").length,
    noAddress: items.filter((s) => !s.address_on_record).length,
    awaiting: items.reduce((n, s) => n + s.awaiting_approval, 0),
    quarantined: items.reduce((n, s) => n + s.quarantined, 0),
  };
}

export const SOURCE_NAMES: Record<ScreeningSourceId, string> = {
  OFAC_SDN: "OFAC Specially Designated Nationals",
  OFAC_NON_SDN: "OFAC Consolidated (non-SDN)",
  UK_SANCTIONS: "UK Sanctions List",
  EU_CONSOLIDATED: "EU Consolidated Financial Sanctions",
  UN_SC: "UN Security Council Consolidated List",
};

/** Sources the console does not list. EU is hidden here by the operators' choice; screening still requires it, which is decided by the screening policy and not by this page. */
export const HIDDEN_SOURCES: readonly ScreeningSourceId[] = ["EU_CONSOLIDATED"];

export function visibleSources<T extends Pick<ScreeningSource, "source_id">>(items: readonly T[]): T[] {
  return items.filter((s) => !HIDDEN_SOURCES.includes(s.source_id));
}
