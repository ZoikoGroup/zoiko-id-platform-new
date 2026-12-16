"use client";

import { useQuery } from "@tanstack/react-query";
import { Banner, Button } from "@zoiko/ui";
import { useState } from "react";

type Notice = { id: string; message: string; solved: boolean; at: string };

/** Problems the platform team chose to tell users about: a warning while one is open, and "solved" for a day afterwards, which the person can dismiss for this visit (nothing is written to browser storage). */
export function ServiceNotices() {
  const [dismissed, setDismissed] = useState<string[]>([]);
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
  return (
    <>
      {(q.data ?? []).map((n) =>
        !n.solved ? (
          <Banner key={n.id} tone="warn" title="We are looking into an issue" live="polite">
            {n.message}
          </Banner>
        ) : dismissed.includes(n.id) ? null : (
          <Banner key={n.id} tone="ok" title="Issue solved" live="polite">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span>{n.message}</span>
              <Button size="xs" variant="secondary" onPress={() => setDismissed((d) => [...d, n.id])}>
                Dismiss
              </Button>
            </span>
          </Banner>
        ),
      )}
    </>
  );
}
