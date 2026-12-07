"use client";

import { PageHeader } from "@zoiko/ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The page header: the shared banner (icon tile, serif title, description and the page's main actions). Pages put their tabs in `children`. */
export function PageHero({
  icon,
  title,
  description,
  actions,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <PageHeader icon={icon} title={title} description={description} actions={actions}>
      {children}
    </PageHeader>
  );
}
