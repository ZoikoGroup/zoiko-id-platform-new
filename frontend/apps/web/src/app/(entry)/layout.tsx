import type { ReactNode } from "react";

/** Sign-in and sign-up own the whole page (a split screen with the product on one side), so this group adds no header, column or footer. */
export default function EntryLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
