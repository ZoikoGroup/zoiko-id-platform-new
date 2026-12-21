import type { ReactNode } from "react";

import { DocsShell } from "@/features/docs/docs-shell";
import { LIGHT } from "@/features/sign-in/light-theme";

/** Public developer documentation in a clean, Veriff DevDocs-inspired layout: sticky header, searchable catalog,
 * left category sidebar on article pages, and sticky right-hand table of contents. Always light theme, no session. */
export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div style={LIGHT}>
      <DocsShell>{children}</DocsShell>
    </div>
  );
}
