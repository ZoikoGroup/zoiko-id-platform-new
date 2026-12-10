"use client";

import { useQuery } from "@tanstack/react-query";
import { AppShell, Banner, StatusBarItems, StatusBadge, type AlertItem, type Command, type EnvironmentKind, type NavGroup } from "@zoiko/ui";
import {
  Banknote,
  BellRing,
  Bot,
  Building2,
  Cable,
  CircleUserRound,
  ClipboardCheck,
  Code,
  Download,
  FileText,
  Fingerprint,
  Gauge,
  Gavel,
  Globe,
  LayoutDashboard,
  Layers,
  LifeBuoy,
  Link2,
  ListChecks,
  Mail,
  MapPin,
  MonitorSmartphone,
  Receipt,
  Rocket,
  // Route,
  // Scale,
  ScanFace,
  Settings,
  ShieldCheck,
  ShieldOff,
  TriangleAlert,
  // UserLock,
  Users,
  Wallet,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { PrivacySignal } from "@/components/privacy-signal";
import { ConsoleGuide } from "@/components/console-guide";
import { ageOf } from "@/features/alerts/shared";
import { RegionText } from "@/features/admin/residency/region-text";
import { standing, useTenant } from "@/features/onboarding/shared";
import { useCellQuery } from "@/lib/cell";
import { holdsPayables, visibleNav } from "@/lib/nav-access";
import { useRuntime, type Subject } from "@/lib/runtime";

/** Navigation mirrors the cell's real API surface. What a person is shown follows their role (`visibleNav`: a Member
 * sees no administration, UX-02); the cell still decides every call by authority grants, assurance and approvals,
 * so a hidden page is a courtesy and never the protection (UX-03). */
const NAV: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { id: "overview", label: "Overview", href: "/overview", icon: LayoutDashboard },
      { id: "alerts", label: "Alerts & Tasks", href: "/alerts", icon: BellRing },
      { id: "onboarding", label: "Onboarding", href: "/admin/onboarding", icon: Rocket },
      { id: "approvals", label: "Approvals", href: "/organizations/current/approvals", icon: ClipboardCheck },
      { id: "setup", label: "Organization Setup", href: "/organizations/current/setup", icon: ListChecks },
    ],
  },
  {
    // ZID-CPS-WF-02 section 06: one Verify API destination; the Command Center links to the existing case, spend and developer pages rather than copying them
    label: "Verify",
    items: [
      { id: "idv-home", label: "Verify Dashboard", href: "/verify-api", icon: ScanFace },
      { id: "command-center", label: "Command Center", href: "/verify-api/command-center", icon: Gauge },
      { id: "idv-cases", label: "Verification Cases", href: "/admin/idv-cases", icon: FileText },
      { id: "organization", label: "Company Verification", href: "/admin/organization", icon: Building2 },
      //{ id: "verification", label: "Profiles & Providers", href: "/admin/verification", icon: BadgeCheck },
      //{ id: "checks", label: "Verification Checks", href: "/admin/checks", icon: ListChecks },
      { id: "company-verification", label: "Company Grade & Mandates", href: "/admin/company-verification", icon: ClipboardCheck },
     // { id: "kyb-plus", label: "Company Authority (KYB+)", href: "/admin/kyb-plus", icon: Scale },
      // Hidden: identity checks run on in-house engines under one global policy, so there is no provider to route between yet. The page and API stay; restore this line when an external provider is contracted.
      // { id: "routing", label: "Coverage & Routing", href: "/admin/routing", icon: Route },
      { id: "verification-spend", label: "Verification Spend", href: "/admin/verification-spend", icon: Receipt },
    ],
  },
  {
    label: "Identity & Authority",
    items: [
      { id: "team", label: "Team & Invitations", href: "/admin/team", icon: Users },
      { id: "applications", label: "Applications & OAuth", href: "/admin/applications", icon: Layers },
      { id: "domains", label: "Domains", href: "/admin/domains", icon: Globe },
      { id: "policies", label: "Access Policies", href: "/admin/policies", icon: ShieldCheck },
      { id: "authority", label: "Authority & Approvals", href: "/admin/authority", icon: Gavel },
      { id: "agents", label: "Agents & Mandates", href: "/admin/agents", icon: Bot },
      { id: "credentials", label: "Credentials & Evidence", href: "/admin/credentials", icon: Wallet },
    ],
  },
  {
    label: "Operations",
    items: [
      { id: "developers", label: "Developers", href: "/admin/developers", icon: Code },
      { id: "integrations", label: "Integrations & Webhooks", href: "/admin/integrations", icon: Cable },
      { id: "provisioning", label: "Provisioning (SCIM)", href: "/admin/provisioning", icon: Download },
      { id: "evidence", label: "Security & Audit", href: "/admin/evidence", icon: ShieldCheck },
      { id: "payables", label: "Bills & Payments", href: "/admin/payables", icon: Banknote },
      { id: "billing", label: "Billing & Plans", href: "/admin/billing", icon: Receipt },
      { id: "contacts", label: "Email Contacts", href: "/admin/contacts", icon: Mail },
    ],
  },
  {
    label: "Administration",
    items: [
      { id: "settings", label: "Company Setting", href: "/admin/settings", icon: Settings },
      { id: "idp", label: "Identity Providers (OIDC/SAML)", href: "/admin/identity-providers", icon: CircleUserRound },
      { id: "residency", label: "Regions & Residency", href: "/admin/residency", icon: MapPin },
      // { id: "operator-access", label: "Operator Access", href: "/admin/operator-access", icon: UserLock },
    ],
  },
  {
    label: "My Account",
    items: [
      { id: "account", label: "Profile", href: "/account", icon: LayoutDashboard },
      { id: "sessions", label: "Sessions", href: "/account/sessions", icon: MonitorSmartphone },
      { id: "passkeys", label: "Passkeys", href: "/account/passkeys", icon: Fingerprint },
      { id: "my-limits", label: "Limits & Permissions", href: "/account/limits", icon: Gauge },
      { id: "connected-apps", label: "Connected Apps", href: "/account/connected-apps", icon: Link2 },
      { id: "my-verification", label: "Identity Verification", href: "/account/verification", icon: ScanFace },
      { id: "recovery-codes", label: "Recovery Codes", href: "/account/recovery", icon: LifeBuoy },
      { id: "my-idv", label: "Passport Identity Check", href: "/account/identity-proofing", icon: ScanFace },
      { id: "my-privacy", label: "Privacy", href: "/account/privacy", icon: ShieldOff },
    ],
  },
];

/** The command palette lists the same pages the person is shown, so it never offers a page the navigation hides. */
function commandsFor(groups: NavGroup[]): Command[] {
  return groups.flatMap((g) => g.items.map((i) => ({ id: i.id, label: i.label, group: g.label ?? "Pages", href: i.href, icon: i.icon })));
}

function shortId(id: string) {
  return id.length > 14 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

export function ConsoleShell({
  subject,
  environment,
  children,
}: {
  subject: Subject;
  environment: EnvironmentKind;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { signOut, api } = useRuntime();
  const company = useTenant();
  const tenant = company.data;
  const health = useQuery({
    queryKey: ["health"],
    queryFn: async () => (await (await fetch("/api/health", { cache: "no-store" })).json()) as { status: string },
    refetchInterval: 60_000,
  });
  // Open alerts feed the bell, the nav badge and the persistent banner for critical ones (UX §20). A
  // failed read leaves the shell without alerts rather than breaking it.
  const openAlerts = useCellQuery(["alerts", "shell"], (api) => api.alerts.list({}), { refetchInterval: 60_000 });
  const alertItems: AlertItem[] = (openAlerts.data?.items ?? []).slice(0, 8).map((a) => ({
    id: a.alert_id,
    title: a.title,
    href: a.href || "/alerts",
    severity: a.severity,
    age: ageOf(a.last_seen_at),
  }));
  const criticalOpen = (openAlerts.data?.items ?? []).filter((a) => a.severity === "CRITICAL" && a.state !== "RESOLVED");
  const openCount = openAlerts.data?.items.length ?? 0;
  const me = standing(tenant);
  // A person the Owner gave billing access (Billing Admin, Billing Viewer, Invoice reader) is not an administrator but needs the Billing page.
  const billing = useCellQuery(["billing", "access", "shell"], (api) => api.billing.access(), { enabled: Boolean(tenant) && !me.isAdmin });
  const billingAccess = !me.isAdmin && (billing.data?.permissions.length ?? 0) > 0;
  // A person the Owner gave an analytics bundle is not an administrator but needs the Command Center (WF-02 section 09).
  const analytics = useCellQuery(["verify-analytics", "access", "shell"], (api) => api.verifyAnalytics.access(), { enabled: Boolean(tenant) && !me.isAdmin });
  const analyticsAccess = !me.isAdmin && (analytics.data?.permissions.length ?? 0) > 0;
  // A person given a permission for bills, suppliers, purchases or payments (a grant, not a role) is not an administrator but needs Bills & Payments (CR-190).
  const myGrants = useCellQuery(["my-grants"], (api) => api.authority.myGrants(), { enabled: Boolean(tenant) && !me.isAdmin });
  const payablesAccess = !me.isAdmin && holdsPayables(myGrants.data?.items);
  // While the company loads the full navigation is drawn, so the sidebar does not reflow when the role arrives (a
  // layout shift, UX-30); a person who is not an administrator then loses the administration links, which only ever
  // led to pages the cell refuses them. Once it is known, the navigation follows the role (UX-02).
  // What the person's roles may do (the role matrix). Approvers, Operators and Viewers get the pages their role is for; a plain Member gets none.
  const permissions = useCellQuery(["tenant", "permissions", "shell"], (api) => api.tenant.myPermissions(), { enabled: Boolean(tenant) && !me.isAdmin });
  const roleKnown = !company.isLoading;
  const nav: NavGroup[] = (roleKnown ? visibleNav(NAV, { isAdmin: me.isAdmin, pendingOwner: me.pendingOwner && !me.personal, billingAccess, analyticsAccess, payablesAccess, rights: permissions.data?.rights, canVerifyIdentity: me.isOwner || me.pendingOwner || me.personal }) : NAV).map((g) => ({
    ...g,
    items: g.items.map((i) =>
      i.id === "alerts" && openCount > 0 ? { ...i, badge: openCount, badgeTone: criticalOpen.length ? ("danger" as const) : ("warn" as const) } : i,
    ),
  }));
  const status = health.data?.status;
  const healthState = status === "ready" || status === "ok" ? "HEALTHY" : status === "degraded" ? "DEGRADED" : status ? "OUTAGE" : "UNKNOWN";

  return (
    <AppShell
      surface="Identity & trust"
      homeHref="/overview"
      nav={nav}
      alerts={alertItems}
      alertsHref="/alerts"
      helpHref="/help"
      banners={
        criticalOpen.length ? (
          <Banner tone="danger" title={`${criticalOpen.length} critical alert${criticalOpen.length === 1 ? "" : "s"} need attention`} live="polite">
            {criticalOpen[0]?.title}. <a className="font-medium underline" href="/alerts">Open alerts &amp; tasks</a>
          </Banner>
        ) : null
      }
      currentPath={pathname}
      // The tenant must always be visible (UX §3.1). The ID token does not carry it, so prefer the company record.
      tenant={
        tenant
          ? { id: tenant.tenant_id, name: tenant.display_name }
          : subject.tenantId
            ? { id: subject.tenantId, name: shortId(subject.tenantId) }
            : undefined
      }
      environment={environment}
      // The company is not live until onboarding reaches ACTIVE; the chip says so and leads to the checklist.
      topBarExtra={
        tenant && tenant.status !== "ACTIVE" ? (
          <a
            href="/admin/onboarding"
            title={`Company stage: ${tenant.status.replace(/_/g, " ").toLowerCase()}`}
            className="hidden items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-danger-fg outline-none hover:bg-danger-bg focus-visible:ring-2 focus-visible:ring-brand-500 md:inline-flex"
          >
            <TriangleAlert aria-hidden className="size-3.5" />
            Not Live
          </a>
        ) : null
      }
      profileHref="/account/profile"
      user={{ name: `Principal ${shortId(subject.sub)}`, email: subject.sub, roles: me.roleLabel ? [me.roleLabel] : subject.acr ? [subject.acr] : undefined }}
      commands={commandsFor(nav)}
      search={async (query, signal) => {
        // Authorization-aware and tenant-scoped on the server (UX-01): whatever comes back is allowed.
        const found = await api.search.query(query, signal);
        return found.items.map((h) => ({ id: `${h.type}:${h.id}`, label: h.label, group: h.group, href: h.href, hint: h.hint }));
      }}
      onNavigate={(href) => router.push(href)}
      onSignOut={() => void signOut()}
      statusBar={
        <StatusBarItems
          items={[
            { label: "Cell", value: <StatusBadge state={healthState} kind="Cell API" size="xs" /> },
            { label: "Company", value: tenant ? <StatusBadge state={tenant.status} kind="Company stage" size="xs" /> : <span className="font-mono">{subject.tenantId ?? "—"}</span> },
            ...(tenant ? [{ label: "Region", value: <RegionText cellId={tenant.home_cell_id} /> }] : []),
            {
              label: "Signed in",
              value: subject.authTime ? new Date(subject.authTime * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "—",
            },
          ]}
        />
      }
    >
      {children}
      <ConsoleGuide />
      <PrivacySignal />
      <span className="sr-only" aria-live="polite">
        {healthState === "OUTAGE" ? "The cell API is unreachable." : ""}
      </span>
    </AppShell>
  );
}
