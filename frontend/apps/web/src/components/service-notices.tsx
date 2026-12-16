"use client";

import { useQuery } from "@tanstack/react-query";
import { Badge, type AlertItem } from "@zoiko/ui";

import { ageOf } from "@/features/alerts/shared";

type Notice = { id: string; message: string; solved: boolean; at: string };

/** Problems the platform team chose to tell users about: open ones, and for a day afterwards the ones that were solved. */
function useServiceNotices(): Notice[] {
  const q = useQuery({
    queryKey: ["service-notices"],
    queryFn: async (): Promise<Notice[]> => {
      const res = await fetch("/api/service-notices", { cache: "no-store" });
      if (!res.ok) return [];
      return ((await res.json()) as { items?: Notice[] }).items ?? [];
    },
    refetchInterval: 60_000,
    retry: false,
  });
  return q.data ?? [];
}

/** The open ones as entries for the bell; each leads to Alerts & Tasks. */
export function useNoticeAlertItems(): AlertItem[] {
  return useServiceNotices()
    .filter((n) => !n.solved)
    .map((n) => ({ id: `notice:${n.id}`, title: n.message, href: "/alerts", severity: "HIGH", age: ageOf(n.at) }));
}

/** The section on Alerts & Tasks. Draws nothing when the platform team has nothing to say. */
export function ServiceNotices() {
  const notices = useServiceNotices();
  if (!notices.length) return null;
  return (
    <section className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5" aria-labelledby="service-notices-h">
      <h2 id="service-notices-h" className="font-display text-base font-semibold text-ink sm:text-lg">
        From the Zoiko iD team
      </h2>
      <ul className="mt-2 divide-y divide-border">
        {notices.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-3 py-3">
            <Badge tone={n.solved ? "ok" : "warn"}>{n.solved ? "Solved" : "Issue"}</Badge>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-ink">{n.solved ? "This issue is solved" : "We are looking into an issue"}</span>
              <span className="block break-words text-xs text-ink-muted sm:text-sm">{n.message}</span>
            </span>
            <span className="text-xs text-ink-subtle">{ageOf(n.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
