"use client";

import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Home,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { DOCS_NAV_ITEMS, DOCS_SEARCH_ENTRIES } from "./docs-catalog";

const TOP_NAV = [
  { href: "/docs", label: "Documentation" },
  { href: "/docs/verify-api", label: "Verify API" },
  { href: "/docs/webhooks", label: "Webhooks" },
  { href: "/docs/sign-in", label: "Sign in" },
  { href: "/docs/tool-servers", label: "AI Agents" },
  { href: "/pricing", label: "Pricing" },
] as const;

const SIDEBAR_GROUPS = [
  {
    title: "Getting Started",
    items: [{ href: "/docs", label: "Overview" }],
  },
  {
    title: "API & Reference",
    items: DOCS_NAV_ITEMS.filter((i) => i.category === "API & Reference"),
  },
  {
    title: "Technical Guides",
    items: DOCS_NAV_ITEMS.filter((i) => i.category === "Guides"),
  },
  {
    title: "Resources",
    items: DOCS_NAV_ITEMS.filter((i) => i.category === "Resources"),
  },
] as const;

export function DocsSearchTrigger({ variant = "header" }: { variant?: "header" | "hero" | "sidebar" }) {
  function openSearch() {
    window.dispatchEvent(new CustomEvent("zid-docs-search"));
  }

  if (variant === "hero") {
    return (
      <button
        type="button"
        onClick={openSearch}
        aria-label="Search documentation"
        className="flex w-full max-w-xl items-center justify-between gap-3 rounded-lg border border-border-strong bg-white px-4 py-3 text-left text-sm text-ink-muted shadow-sm transition-colors hover:border-brand-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <span className="flex items-center gap-2.5">
          <Search aria-hidden="true" className="size-4 text-brand-700" />
          <span>Search guides, endpoints, or webhook events…</span>
        </span>
        <kbd className="hidden rounded border border-border bg-sunken px-2 py-0.5 font-mono text-[11px] font-medium text-ink-subtle sm:inline-block">
          Ctrl + K
        </kbd>
      </button>
    );
  }

  if (variant === "sidebar") {
    return (
      <button
        type="button"
        onClick={openSearch}
        aria-label="Search documentation"
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-sunken/70 px-3 py-2 text-xs text-ink-muted transition-colors hover:border-border-strong hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <span className="flex items-center gap-2 truncate">
          <Search aria-hidden="true" className="size-3.5 shrink-0 text-ink-subtle" />
          <span className="truncate">Search docs…</span>
        </span>
        <kbd className="shrink-0 rounded border border-border bg-white px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle">
          Ctrl+K
        </kbd>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={openSearch}
      aria-label="Search documentation"
      className="inline-flex items-center gap-2 rounded-lg border border-border bg-sunken/60 px-3 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:border-border-strong hover:bg-white hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <Search aria-hidden="true" className="size-3.5" />
      <span className="hidden sm:inline">Search</span>
      <kbd className="hidden rounded border border-border bg-white px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle md:inline-block">
        Ctrl+K
      </kbd>
    </button>
  );
}

function SearchModal() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  useEffect(() => {
    const onOpen = () => {
      setOpen(true);
      setQuery("");
      setActive(0);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => {
          if (!v) {
            setQuery("");
            setActive(0);
          }
          return !v;
        });
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("zid-docs-search", onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("zid-docs-search", onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DOCS_SEARCH_ENTRIES.slice(0, 10);
    return DOCS_SEARCH_ENTRIES.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.subtitle.toLowerCase().includes(q) ||
        e.group.toLowerCase().includes(q),
    ).slice(0, 12);
  }, [query]);

  if (!open) return null;

  function go(href: string) {
    setOpen(false);
    router.push(href);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search documentation"
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/45 px-4 pt-16 backdrop-blur-[1px] sm:pt-24"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-border bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search aria-hidden="true" className="size-4 shrink-0 text-brand-700" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter" && matches[active]) {
                e.preventDefault();
                go(matches[active]!.href);
              }
            }}
            placeholder="Search documentation, API endpoints, webhooks…"
            className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-subtle"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close search"
            className="rounded p-1 text-ink-subtle hover:bg-sunken hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="max-h-96 overflow-y-auto p-2">
          {matches.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-ink-muted">No matching documentation found.</p>
          ) : (
            <ul role="listbox" aria-label="Search results" className="space-y-0.5">
              {matches.map((m, idx) => (
                <li key={m.href}>
                  <button
                    type="button"
                    onClick={() => go(m.href)}
                    onMouseEnter={() => setActive(idx)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                      idx === active ? "bg-brand-50 text-brand-700" : "text-ink hover:bg-sunken"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{m.title}</p>
                      <p className="truncate text-xs text-ink-muted">{m.subtitle}</p>
                    </div>
                    <span className="shrink-0 rounded bg-sunken px-2 py-0.5 text-[11px] font-medium text-ink-subtle">
                      {m.group}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function SidebarContent({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    "/docs/verify-api": pathname.startsWith("/docs/verify-api"),
    "/docs/webhooks": pathname.startsWith("/docs/webhooks"),
    "/docs/sign-in": pathname.startsWith("/docs/sign-in"),
    "/docs/tool-servers": pathname.startsWith("/docs/tool-servers"),
  });

  return (
    <div className="flex h-full flex-col gap-4">
      <DocsSearchTrigger variant="sidebar" />
      <nav aria-label="Documentation sections" className="space-y-5 text-sm">
        {SIDEBAR_GROUPS.map((group) => (
          <div key={group.title}>
            <p className="mb-1.5 px-2 text-[11px] font-bold uppercase tracking-wider text-ink-subtle">
              {group.title}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = pathname === item.href;
                const sections = "sections" in item ? item.sections : undefined;
                const isOpen = expanded[item.href] ?? false;
                const isExternalAsset = item.href.endsWith(".json");

                return (
                  <li key={item.href}>
                    <div className="flex items-center justify-between gap-1">
                      <Link
                        href={item.href}
                        prefetch={isExternalAsset ? false : undefined}
                        onClick={onNavigate}
                        className={`flex flex-1 items-center gap-2 rounded-md px-2 py-1.5 font-medium transition-colors ${
                          isActive
                            ? "bg-brand-50 text-brand-700"
                            : "text-ink-muted hover:bg-sunken hover:text-ink"
                        }`}
                      >
                        {item.href === "/docs/verify-api/openapi" ? (
                          <FileCode2 aria-hidden="true" className="size-3.5 shrink-0" />
                        ) : item.href === "/docs/verify-api/trust" ? (
                          <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" />
                        ) : (
                          <BookOpen aria-hidden="true" className="size-3.5 shrink-0" />
                        )}
                        <span className="truncate">{item.label}</span>
                      </Link>
                      {sections && sections.length > 0 ? (
                        <button
                          type="button"
                          aria-label={`${isOpen ? "Collapse" : "Expand"} ${item.label} sections`}
                          aria-expanded={isOpen}
                          onClick={() => setExpanded((prev) => ({ ...prev, [item.href]: !isOpen }))}
                          className="rounded p-1 text-ink-subtle hover:bg-sunken hover:text-ink"
                        >
                          {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                        </button>
                      ) : null}
                    </div>
                    {sections && sections.length > 0 && isOpen ? (
                      <ul className="ms-4 mt-0.5 space-y-0.5 border-s border-border ps-2.5">
                        {sections.map((sec) => (
                          <li key={sec.id}>
                            <Link
                              href={`${item.href}#${sec.id}`}
                              onClick={onNavigate}
                              className="block truncate rounded py-1 text-xs text-ink-muted transition-colors hover:text-brand-700"
                            >
                              {sec.title}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

export function DocsShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/docs";
  const isHome = pathname === "/docs";
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const activeDoc = DOCS_NAV_ITEMS.find((i) => pathname === i.href);

  return (
    <div className="flex min-h-dvh flex-col bg-white text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:p-3">
        Skip to main content
      </a>

      {/* Primary Top Bar (Veriff DevDocs style) */}
      <header className="sticky top-0 z-40 border-b border-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            {!isHome ? (
              <button
                type="button"
                onClick={() => setMobileNavOpen((v) => !v)}
                aria-label="Toggle documentation menu"
                className="inline-flex rounded-md p-1.5 text-ink-muted hover:bg-sunken hover:text-ink lg:hidden"
              >
                {mobileNavOpen ? <X className="size-5" /> : <Menu className="size-5" />}
              </button>
            ) : null}

            <Link href="/docs" aria-label="Zoiko iD Developers" className="flex items-center gap-2.5">
              <img src="/auth/logo.png" alt="Zoiko iD" width={1600} height={286} className="h-6 w-auto" />
              <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">
                Developers
              </span>
            </Link>

            <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
              {TOP_NAV.map((item) => {
                const current =
                  item.href === "/docs"
                    ? pathname === "/docs"
                    : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                      current
                        ? "text-brand-700 bg-brand-50/70"
                        : "text-ink-muted hover:bg-sunken hover:text-ink"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <DocsSearchTrigger variant="header" />
            <Link
              href="/sign-in"
              className="inline-flex items-center rounded-lg bg-brand-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-brand-600 sm:text-sm"
            >
              Open Console
            </Link>
          </div>
        </div>

        {/* Secondary Breadcrumb Bar on article pages */}
        {!isHome ? (
          <div className="border-t border-border bg-sunken/50">
            <div className="mx-auto flex h-10 max-w-[1440px] items-center justify-between px-4 text-xs text-ink-muted sm:px-6">
              <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 truncate">
                <Link href="/docs" className="inline-flex items-center gap-1 hover:text-brand-700">
                  <Home aria-hidden="true" className="size-3.5" />
                  <span>Docs</span>
                </Link>
                {activeDoc ? (
                  <>
                    <ChevronRight aria-hidden="true" className="size-3.5 text-ink-subtle" />
                    <span className="truncate font-medium text-ink">{activeDoc.label}</span>
                  </>
                ) : null}
              </nav>
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className="hidden items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-ink-muted hover:bg-white hover:text-ink lg:inline-flex"
              >
                {sidebarOpen ? (
                  <>
                    <PanelLeftClose aria-hidden="true" className="size-3.5" />
                    <span>Hide sidebar</span>
                  </>
                ) : (
                  <>
                    <PanelLeftOpen aria-hidden="true" className="size-3.5" />
                    <span>Show sidebar</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : null}
      </header>

      {/* Mobile Navigation Drawer on article pages */}
      {!isHome && mobileNavOpen ? (
        <div className="border-b border-border bg-white p-4 lg:hidden">
          <SidebarContent pathname={pathname} onNavigate={() => setMobileNavOpen(false)} />
        </div>
      ) : null}

      {/* Main Content Area */}
      {isHome ? (
        <main id="main" className="flex-1">
          {children}
        </main>
      ) : (
        <div className="mx-auto flex w-full max-w-[1440px] flex-1">
          {sidebarOpen ? (
            <aside
              aria-label="Article navigation"
              className="hidden w-64 shrink-0 border-e border-border bg-white px-4 py-6 lg:block"
            >
              <div className="sticky top-28 max-h-[calc(100dvh-8rem)] overflow-y-auto pr-1">
                <SidebarContent pathname={pathname} />
              </div>
            </aside>
          ) : null}
          <main id="main" className="min-w-0 flex-1 px-4 py-8 sm:px-8 lg:px-12">
            {children}
          </main>
        </div>
      )}

      {/* Footer */}
      <footer className="border-t border-border bg-sunken/40">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-ink-muted sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <span>© {new Date().getFullYear()} Zoiko iD. All rights reserved.</span>
            <Link className="hover:text-brand-700 hover:underline" href="/legal/privacy">
              Privacy
            </Link>
            <Link className="hover:text-brand-700 hover:underline" href="/legal/terms">
              Terms
            </Link>
            <Link className="hover:text-brand-700 hover:underline" href="/trust/security">
              Security
            </Link>
          </div>
          <div className="flex items-center gap-4">
            <Link className="hover:text-brand-700 hover:underline" href="/docs/verify-api/openapi">
              OpenAPI Spec
            </Link>
            <Link className="hover:text-brand-700 hover:underline" href="/docs/verify-api/trust">
              Trust Statements
            </Link>
          </div>
        </div>
      </footer>

      <SearchModal />
    </div>
  );
}
