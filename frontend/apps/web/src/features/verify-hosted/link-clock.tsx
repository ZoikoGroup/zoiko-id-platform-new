"use client";

import { Banner } from "@zoiko/ui";
import { useEffect, useState } from "react";

import { linkWarning } from "./logic";

/** CR-192: tells the person when their link is about to end. `secondsLeft` is what the server said at `receivedAt` on this device's own clock, so a wrong clock does not matter. */
export function LinkClock({ secondsLeft, receivedAt, requestedBy }: { secondsLeft: number; receivedAt: number; requestedBy: string }) {
  const [now, setNow] = useState(receivedAt);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, [receivedAt]);
  const warning = linkWarning(secondsLeft - Math.max(0, now - receivedAt) / 1000, requestedBy);
  if (!warning) return null;
  return (
    <div role="status">
      <Banner tone="warn" title={warning.title}>
        {warning.text}
      </Banner>
    </div>
  );
}
