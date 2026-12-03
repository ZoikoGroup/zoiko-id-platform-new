"use client";

import type { LucideIcon } from "lucide-react";
import { createContext, useContext } from "react";

export type NavEntry = { href: string; label: string; icon?: LucideIcon };

/** The console's navigation, shared with the page headers: a page that is a sidebar entry takes its title from that entry, so the sidebar and the
 * page never disagree, and a header with no icon of its own takes the icon of the entry it sits under. */
export const NavContext = createContext<{ currentPath: string; entries: NavEntry[] } | null>(null);

export function useNavMatch(): { exact: NavEntry | null; nearest: NavEntry | null } {
  const ctx = useContext(NavContext);
  if (!ctx) return { exact: null, nearest: null };
  const path = (ctx.currentPath.split("?")[0] ?? "").replace(/\/+$/, "") || "/";
  let exact: NavEntry | null = null;
  let nearest: NavEntry | null = null;
  for (const e of ctx.entries) {
    if (e.href === path) exact = e;
    if (e.href !== "/" && (path === e.href || path.startsWith(`${e.href}/`)) && (!nearest || e.href.length > nearest.href.length)) nearest = e;
  }
  return { exact, nearest };
}
