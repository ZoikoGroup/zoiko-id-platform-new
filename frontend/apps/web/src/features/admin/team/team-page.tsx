"use client";

import type { Invitation, InvitableRole, MemberProgress, TenantMember, TenantStatus } from "@zoiko/api-client";
import { Banner, Button, ButtonLink, Checkbox, CopyId, Dialog, EmptyState, RadioCards, RelativeTime, StatusBadge, TextField, cn } from "@zoiko/ui";
import { AlertTriangle, Check, Columns3, Copy, Mail, Plus, RefreshCw, Users } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button as AriaButton, Dialog as AriaDialog, DialogTrigger, Popover, Tab, TabList, TabPanel, Tabs } from "react-aria-components";

import { PageHero } from "@/components/page-hero";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { can } from "@/lib/nav-access";
import { UserText } from "@/lib/user-text";

import { DelegationsTab } from "./delegations-tab";
import { OrgStructureTab } from "./org-structure-tab";
import { CustomRolesTab } from "./custom-roles-tab";
import { emailNotice, emailProblem } from "./invitation-email";
import { RolesTab } from "./roles-tab";

const MEMBERS_KEY = ["tenant", "members"];
const TENANT_KEY = ["tenant", "me"];

const TEAM_TABS = [
  { id: "people", label: "People" },
  { id: "roles", label: "Roles and permissions" },
  { id: "structure", label: "Structure" },
  { id: "custom-roles", label: "Custom roles" },
  { id: "delegations", label: "Delegations" },
];

/** Columns a person may hide from the People table (Person, Role and Action always show). */
type OptionalColumn = "progress" | "passkey" | "seen";
const OPTIONAL_COLUMNS: { id: OptionalColumn; label: string }[] = [
  { id: "progress", label: "Progress" },
  { id: "passkey", label: "Passkey" },
  { id: "seen", label: "Last sign-in" },
];

/** The four steps an invited person goes through, in order (OVERLAY-001 §4). */
const STEPS: { id: MemberProgress; label: string }[] = [
  { id: "INVITED", label: "Link shared" },
  { id: "PASSKEY_CREATED", label: "Passkey created" },
  { id: "SIGNED_IN", label: "Signed in" },
  { id: "ACTIVE", label: "Joined" },
];

function stepIndex(p: MemberProgress): number {
  if (p === "PENDING_VERIFICATION") return 0;
  const i = STEPS.findIndex((s) => s.id === p);
  return i < 0 ? -1 : i;
}

/** The design's progress track: a check per step reached, joined by a line, and the current step in words. */
function Progress({ member }: { member: TenantMember }) {
  if (member.progress === "REVOKED") return <StatusBadge state="REVOKED" kind="Invitation" size="xs" />;
  const at = stepIndex(member.progress);
  const current = STEPS[Math.max(at, 0)]?.label ?? member.progress;
  const done = at === STEPS.length - 1;
  return (
    <div className="flex items-center gap-3" aria-label={`Progress: ${current}`} role="group">
      <ol className="flex items-center">
        {STEPS.map((s, i) => {
          const reached = i <= at;
          return (
            <li key={s.id} className="flex items-center">
              <span
                title={s.label}
                className={cn(
                  "flex size-5 items-center justify-center rounded-full border",
                  reached ? "border-ok-solid/40 bg-ok-bg text-ok-fg" : "border-border bg-surface text-transparent",
                )}
              >
                <Check aria-hidden className="size-3" strokeWidth={3} />
                <span className="sr-only">{`${s.label}: ${reached ? "done" : "not yet"}`}</span>
              </span>
              {i < STEPS.length - 1 ? <span aria-hidden className={cn("h-px w-3.5", i < at ? "bg-ok-solid" : "bg-border")} /> : null}
            </li>
          );
        })}
      </ol>
      <span className={cn("whitespace-nowrap text-[0.95rem] font-medium", done ? "text-ok-fg" : "text-ink-muted")}>{current}</span>
    </div>
  );
}

function Big({ children }: { children: ReactNode }) {
  return <span className="tabular font-display text-2xl font-bold text-ink sm:text-[1.75rem]">{children}</span>;
}

/** The person as the cell labels them ("M-0001", or "Priya Nair (M-0007)") in bold, with the account id shortened and one click away. */
function PersonCell({ member }: { member: TenantMember }) {
  const p = member.person;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
      <span className="text-[0.95rem] font-semibold text-ink">{p ? <UserText>{p.label}</UserText> : "Unknown"}</span>
      <CopyId value={p?.principal_id ?? member.principal_id} label="principal ID" />
    </span>
  );
}

function humanStatus(s: TenantStatus): string {
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The People card's one-line summary, from the real list. */
function peopleSummary(rows: TenantMember[]): string {
  const live = rows.filter((m) => m.status !== "REVOKED");
  if (!live.length) return "Nobody has been invited yet.";
  const joined = live.filter((m) => m.status === "ACTIVE").length;
  const waiting = live.filter((m) => m.status === "INVITED").length;
  const parts = [`${joined} joined tenant member${joined === 1 ? "" : "s"}`];
  if (waiting) parts.push(`${waiting} waiting on their invitation`);
  return parts.join(" · ");
}

/** The link names the workspace too: an invitee's browser has no workspace cookie yet, and without it the ticket is
 * looked up in the wrong company and refused. */
function enrollLink(ticket: string, workspace?: string): string {
  const w = workspace ? `&workspace=${encodeURIComponent(workspace)}` : "";
  return `${window.location.origin}/enroll?ticket=${encodeURIComponent(ticket)}${w}`;
}

/** The single-use passkey setup link: shown once, copied or handed over by email. */
export function ShareLink({
  invitation,
  workspace,
  defaultEmail = "",
  onUpdated,
  onDone,
}: {
  invitation: Invitation;
  workspace?: string;
  defaultEmail?: string;
  onUpdated?: (next: Invitation) => void;
  onDone: () => void;
}) {
  const link = useMemo(() => enrollLink(invitation.enrollment_ticket, workspace), [invitation.enrollment_ticket, workspace]);
  const [copied, setCopied] = useState(false);
  const [ack, setAck] = useState(false);
  const [address, setAddress] = useState(defaultEmail);
  const [typed, setTyped] = useState(false);
  const notice = emailNotice(invitation.email);
  const emailed = invitation.email?.status === "SENT";
  const problem = typed ? emailProblem(address) : null;
  // a new single-use link replaces the one on screen, so the copy and the email always match
  const send = useCellMutation((api, to: string) => api.tenant.emailInvitation(invitation.assignment_id, to.trim()), { onSuccess: (next) => onUpdated?.(next) });
  const expires = new Date(invitation.enrollment_ticket_expires_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const mail = `mailto:?subject=${encodeURIComponent("Set up your Zoiko iD passkey")}&body=${encodeURIComponent(
    `You have been invited. Open this link on the device you want to sign in with and create your passkey:\n\n${link}\n\nThe link works once and expires ${expires}.`,
  )}`;
  return (
    <div className="space-y-4">
      <Banner tone="warn" icon={AlertTriangle} title="Shown once" live="polite">
        Anyone with this link can create the passkey for this account. Send it only to the person you invited, over a channel you trust. It works once
        and expires {expires}.
      </Banner>
      <div>
        <div className="mb-1.5 text-sm font-medium text-ink">Passkey setup link</div>
        <div className="flex items-stretch gap-2">
          <code aria-label="Passkey setup link" className="min-w-0 flex-1 overflow-x-auto rounded-control border border-border-strong bg-canvas px-3 py-2 font-mono text-xs text-ink">
            {link}
          </code>
          <Button
            variant="secondary"
            onPress={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true))}
            icon={copied ? <Check aria-hidden className="size-4 text-ok-fg" /> : <Copy aria-hidden className="size-4" />}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
      {notice ? (
        <Banner tone={notice.tone} title={notice.title} live="polite">
          {notice.body}
        </Banner>
      ) : null}
      <div className="space-y-2 rounded-card border border-border p-3">
        <p className="text-sm font-medium text-ink">Send it by email</p>
        <p className="text-xs text-ink-muted">
          We email the person a fixed invitation with a fresh link. Sending again makes a new link, and the one above stops working, so the email and this page always match.
        </p>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              label="Email address"
              type="email"
              value={address}
              onChange={(v) => {
                setAddress(v);
                setTyped(true);
              }}
              placeholder="name@company.com"
              errorMessage={problem ?? undefined}
              autoComplete="off"
            />
          </div>
          <Button
            icon={<Mail aria-hidden className="size-4" />}
            pending={send.isPending}
            isDisabled={emailProblem(address) !== null}
            onPress={() => send.mutate(address)}
          >
            {emailed ? "Send again" : "Send by email"}
          </Button>
        </div>
        {send.error ? <ApiErrorView error={send.error} /> : null}
      </div>
      <a href={mail} className="inline-flex items-center gap-2 text-sm font-medium text-brand-700 hover:underline">
        <Mail aria-hidden className="size-4" /> Or open your own email program with the link
      </a>
      <p className="text-xs text-ink-muted">
        Watch the person&apos;s progress in the team list: it updates by itself when they create their passkey, sign in and join.
      </p>
      <Checkbox isSelected={ack || emailed} isDisabled={emailed} onChange={setAck}>
        {emailed ? "The invitation was emailed" : "I have shared the link with the person I invited"}
      </Checkbox>
      <div className="flex justify-end">
        <Button isDisabled={!(ack || emailed)} onPress={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

export function TeamPage() {
  const tenant = useCellQuery(TENANT_KEY, (api) => api.tenant.me());
  const members = useCellQuery(MEMBERS_KEY, (api) => api.tenant.members(), { refetchInterval: 5_000 });
  const permissions = useCellQuery(["tenant", "permissions", "team"], (api) => api.tenant.myPermissions());
  // Only people whose role may manage members see the controls; the cell refuses everyone else anyway.
  const canManage = can(permissions.data?.rights, "a.invite-operator-or-viewer", "X");
  const [inviting, setInviting] = useState(false);
  const [role, setRole] = useState<InvitableRole>("MEMBER");
  const [displayName, setDisplayName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [emailNow, setEmailNow] = useState(true);
  const [renaming, setRenaming] = useState<TenantMember | null>(null);
  const [newName, setNewName] = useState("");
  const [issued, setIssued] = useState<Invitation | null>(null);
  const [revoking, setRevoking] = useState<TenantMember | null>(null);
  const [tab, setTab] = useState("people");
  const [hidden, setHidden] = useState<Set<OptionalColumn>>(new Set());

  const invite = useCellMutation((api, v: { role: InvitableRole; name: string; email: string; send: boolean }) => api.tenant.invite(v.role, v.name.trim() || undefined, v.email.trim() || undefined, v.send), {
    invalidate: [MEMBERS_KEY],
    onSuccess: (inv) => setIssued(inv),
  });
  const rename = useCellMutation((api, v: { id: string; name: string }) => api.tenant.rename(v.id, v.name.trim() || null), {
    invalidate: [MEMBERS_KEY],
    success: "Name saved",
    onSuccess: () => setRenaming(null),
  });
  const reissue = useCellMutation((api, id: string) => api.tenant.reissue(id), {
    invalidate: [MEMBERS_KEY],
    onSuccess: (inv) => {
      setIssued(inv);
      setInviting(true);
    },
  });
  const revoke = useCellMutation((api, id: string) => api.tenant.revoke(id), {
    invalidate: [MEMBERS_KEY],
    success: "Access removed",
    onSuccess: () => setRevoking(null),
  });

  const closeInvite = () => {
    if (invite.isPending) return;
    setInviting(false);
    setIssued(null);
    setDisplayName("");
    setInviteEmail("");
    setEmailNow(true);
    invite.reset();
    reissue.reset();
  };

  const rows = members.data?.items ?? [];
  const pending = rows.filter((m) => m.status === "INVITED").length;
  const joined = rows.filter((m) => m.status === "ACTIVE").length;
  const withPasskey = rows.filter((m) => m.passkeys > 0 && m.status !== "REVOKED").length;

  const shown = (c: OptionalColumn) => !hidden.has(c);
  const memberActions = (m: TenantMember) => (
    <div className="flex flex-wrap justify-end gap-2">
      {canManage && m.status === "INVITED" && m.passkeys === 0 ? (
        <Button
          size="sm"
          variant="secondary"
          icon={<RefreshCw aria-hidden className="size-3.5" />}
          pending={reissue.isPending && reissue.variables === m.assignment_id}
          onPress={() => reissue.mutate(m.assignment_id)}
        >
          New link
        </Button>
      ) : null}
      {canManage && m.status !== "REVOKED" ? (
        <Button
          size="sm"
          variant="secondary"
          onPress={() => {
            setRenaming(m);
            setNewName(m.person?.name ?? "");
          }}
        >
          Name
        </Button>
      ) : null}
      {canManage && m.role !== "OWNER" && m.status !== "REVOKED" ? (
        <Button size="sm" variant="danger-outline" onPress={() => setRevoking(m)}>
          Remove
        </Button>
      ) : null}
    </div>
  );
  const passkeyText = (m: TenantMember) =>
    m.passkeys > 0 ? (
      <>
        {m.passkeys} · <RelativeTime value={m.passkey_registered_at} />
      </>
    ) : (
      <span className="text-ink-subtle">Not yet</span>
    );
  const seenText = (m: TenantMember) => (m.last_sign_in_at ? <RelativeTime value={m.last_sign_in_at} /> : <span className="text-ink-subtle">Never</span>);

  const th = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold uppercase tracking-wider text-ink-muted first:ps-6 last:pe-6";
  const td = "px-4 py-4 align-middle text-[0.95rem] text-ink first:ps-6 last:pe-6";

  const people = (
    <div className="space-y-5">
      {tenant.data ? (
        <section aria-label="Team summary" className="rounded-xl border border-border bg-surface shadow-card">
          <dl className="grid grid-cols-2 divide-border sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
            {[
              { label: "Tenant", value: <span className="break-words text-xl font-bold uppercase text-ink sm:text-2xl">{tenant.data.display_name}</span>, wide: true },
              { label: "Status", value: <span className="text-xl font-bold text-brand-600 sm:text-2xl">{humanStatus(tenant.data.status)}</span> },
              { label: "Joined", value: <Big>{joined}</Big> },
              { label: "Waiting on invite", value: <Big>{pending}</Big> },
              { label: "With a passkey", value: <Big>{withPasskey}</Big> },
            ].map((s) => (
              <div key={s.label} className={cn("px-5 py-4 sm:px-6 sm:py-5", s.wide && "col-span-2 sm:col-span-1")}>
                <dt className="text-sm text-ink-muted">{s.label}</dt>
                <dd className="mt-1.5">{s.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {reissue.error ? <ApiErrorView error={reissue.error} /> : null}

      <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
        <header className="flex flex-wrap items-start justify-between gap-3 px-6 pb-4 pt-5">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-ink">People</h2>
            <p className="mt-1 text-sm text-ink-muted">{peopleSummary(rows)}</p>
          </div>
          <DialogTrigger>
            <AriaButton className="hidden h-10 items-center gap-2 rounded-control border border-border-strong bg-surface px-3.5 text-sm font-medium text-ink outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand-500 md:inline-flex">
              <Columns3 aria-hidden className="size-4" /> Columns
            </AriaButton>
            <Popover placement="bottom end" className="w-56 rounded-lg border border-border bg-raised p-3 shadow-pop">
              <AriaDialog aria-label="Columns to show" className="space-y-2 outline-none">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Show columns</p>
                {OPTIONAL_COLUMNS.map((c) => (
                  <Checkbox
                    key={c.id}
                    isSelected={shown(c.id)}
                    onChange={() =>
                      setHidden((s) => {
                        const n = new Set(s);
                        if (n.has(c.id)) n.delete(c.id);
                        else n.add(c.id);
                        return n;
                      })
                    }
                  >
                    {c.label}
                  </Checkbox>
                ))}
              </AriaDialog>
            </Popover>
          </DialogTrigger>
        </header>
        <QueryView query={members}>
          {(data) =>
            data.items.length ? (
              <>
                {/* Phones: one card per person. */}
                <ul className="divide-y divide-border border-t border-border md:hidden">
                  {data.items.map((m) => (
                    <li key={m.assignment_id} className="space-y-3 px-5 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <PersonCell member={m} />
                        <span className="text-sm font-semibold text-ink">{m.role}</span>
                      </div>
                      <Progress member={m} />
                      <dl className="grid grid-cols-2 gap-2 text-sm">
                        <div>
                          <dt className="text-xs text-ink-muted">Passkey</dt>
                          <dd>{passkeyText(m)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-ink-muted">Last sign-in</dt>
                          <dd>{seenText(m)}</dd>
                        </div>
                      </dl>
                      {memberActions(m)}
                    </li>
                  ))}
                </ul>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[48rem]">
                    <caption className="sr-only">Team members and invitations</caption>
                    <thead className="bg-brand-50/70">
                      <tr>
                        <th scope="col" className={th}>Person</th>
                        <th scope="col" className={th}>Role</th>
                        {shown("progress") ? <th scope="col" className={th}>Progress</th> : null}
                        {shown("passkey") ? <th scope="col" className={th}>Passkey</th> : null}
                        {shown("seen") ? <th scope="col" className={th}>Last sign-in</th> : null}
                        <th scope="col" className={cn(th, "text-end")}>Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.items.map((m) => (
                        <tr key={m.assignment_id}>
                          <td className={td}>
                            <PersonCell member={m} />
                          </td>
                          <td className={cn(td, "font-semibold")}>{m.role}</td>
                          {shown("progress") ? (
                            <td className={td}>
                              <Progress member={m} />
                            </td>
                          ) : null}
                          {shown("passkey") ? <td className={cn(td, "whitespace-nowrap")}>{passkeyText(m)}</td> : null}
                          {shown("seen") ? <td className={cn(td, "whitespace-nowrap")}>{seenText(m)}</td> : null}
                          <td className={td}>{memberActions(m)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <EmptyState
                icon={Users}
                title="Nobody invited yet"
                action={
                  canManage ? (
                    <Button size="sm" onPress={() => setInviting(true)}>
                      Invite person
                    </Button>
                  ) : undefined
                }
              >
                Invite a colleague: they receive a link to create their own passkey. Nobody ever shares a passkey.
              </EmptyState>
            )
          }
        </QueryView>
      </section>

      <section className="rounded-xl border border-border bg-surface px-6 py-5 shadow-card">
        <h2 className="text-xl font-bold text-ink">How invitations work</h2>
        <p className="mt-2 border-b border-border pb-4 text-sm text-ink-muted">Passkeys are never shared or copied between people.</p>
        <ol className="mt-4 space-y-3.5">
          {[
            "Invite a person: the platform creates their account and a single-use passkey setup link.",
            "Send the link: it works once and expires after 24 hours; issue a new one if unused.",
            "They open it on their device and create their own passkey.",
            "They sign in and join the tenant; progress appears on this page.",
          ].map((step, i) => (
            <li key={step} className="flex items-start gap-3 text-[0.95rem] text-ink">
              <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
                {i + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );

  return (
    <>
      <PageHero
        icon={Users}
        title="Team & Invitations"
        description="Invite people into this tenant. Each person creates their own passkey and joins using a single-use link."
        actions={
          canManage ? (
            <Button className="h-11 w-full px-5 text-[0.95rem] sm:w-auto" icon={<Plus aria-hidden className="size-4" />} onPress={() => setInviting(true)}>
              Invite person
            </Button>
          ) : undefined
        }
      />
      <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="mt-5">
        <TabList aria-label="Team" className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
          {TEAM_TABS.map((t) => (
            <Tab
              key={t.id}
              id={t.id}
              className="-mb-px cursor-default whitespace-nowrap border-b-2 border-transparent px-4 pb-3 pt-1 text-[1.05rem] font-medium text-ink-muted outline-none hover:text-ink selected:border-brand-600 selected:font-semibold selected:text-brand-600 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
            >
              {t.label}
            </Tab>
          ))}
        </TabList>
        <TabPanel id="people" className="outline-none">
          {people}
        </TabPanel>
        <TabPanel id="roles" className="outline-none">
          <RolesTab />
        </TabPanel>
        <TabPanel id="structure" className="outline-none">
          <OrgStructureTab />
        </TabPanel>
        <TabPanel id="custom-roles" className="outline-none">
          <CustomRolesTab />
        </TabPanel>
        <TabPanel id="delegations" className="outline-none">
          <DelegationsTab />
        </TabPanel>
      </Tabs>

      <Dialog
        isOpen={inviting}
        onOpenChange={(o) => !o && closeInvite()}
        title={issued ? "Share the passkey setup link" : "Invite a person"}
        size="md"
        footer={
          issued ? undefined : (
            <>
              <Button variant="secondary" isDisabled={invite.isPending} onPress={closeInvite}>
                Cancel
              </Button>
              <Button
                pending={invite.isPending}
                isDisabled={inviteEmail.trim() !== "" && emailNow && emailProblem(inviteEmail) !== null}
                onPress={() => invite.mutate({ role, name: displayName, email: inviteEmail, send: emailNow && inviteEmail.trim() !== "" })}
              >
                Create invitation
              </Button>
            </>
          )
        }
      >
        {issued ? (
          <ShareLink invitation={issued} workspace={tenant.data?.tenant_slug} defaultEmail={inviteEmail} onUpdated={setIssued} onDone={closeInvite} />
        ) : (
          <div className="space-y-4">
            <TextField label="Name (optional)" value={displayName} onChange={setDisplayName} placeholder="Priya Nair" />
            <div className="space-y-2">
              <TextField
                label="Email address (optional)"
                type="email"
                value={inviteEmail}
                onChange={setInviteEmail}
                placeholder="name@company.com"
                description="We can email them the invitation. Leave it empty to share the link yourself."
                errorMessage={inviteEmail.trim() !== "" && emailNow ? (emailProblem(inviteEmail) ?? undefined) : undefined}
                autoComplete="off"
              />
              <Checkbox isSelected={emailNow && inviteEmail.trim() !== ""} isDisabled={inviteEmail.trim() === ""} onChange={setEmailNow}>
                Email the invitation to this address now
              </Checkbox>
            </div>
            <RadioCards
              label="Role"
              value={role}
              onChange={(v) => setRole(v as InvitableRole)}
              options={[
                { id: "MEMBER", label: "Member", description: "Signs in and uses applications. The default." },
                { id: "OPERATOR", label: "Operator", description: "Runs the verification and credential work assigned to them. No policy or role administration." },
                { id: "VIEWER", label: "Viewer", description: "Reads redacted views only. Cannot change anything." },
                { id: "ADMIN", label: "Administrator", description: "Can also see tenant administration. Authority still comes from grants." },
              ]}
            />
            <p className="text-xs text-ink-muted">An invitation never makes someone an OWNER; owners change only through a second administrator&apos;s approval.</p>
            <div className="space-y-2 rounded-card border border-border bg-sunken/40 p-3">
              <p className="text-sm font-medium text-ink">Need an Approver?</p>
              <p className="text-xs text-ink-muted">
                An Approver votes on requests and approves amounts up to a limit you give them. Because it is a privileged role, it is granted by a request that one independent person approves, and the invitation link
                comes once it is applied. The same goes for an Administrator when the owners require approval.
              </p>
              <ButtonLink href="/organizations/current/approvals?new=privileged-role-grant-or-elevation" size="sm" variant="secondary">
                Request Approver or Administrator rights
              </ButtonLink>
            </div>
            {invite.error ? <ApiErrorView error={invite.error} /> : null}
          </div>
        )}
      </Dialog>

      <Dialog
        isOpen={renaming !== null}
        onOpenChange={(o) => !o && !rename.isPending && setRenaming(null)}
        title={renaming ? `Name for ${renaming.person?.member_code ?? "this person"}` : "Name"}
        size="md"
        footer={
          <>
            <Button variant="secondary" isDisabled={rename.isPending} onPress={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button pending={rename.isPending} onPress={() => renaming && rename.mutate({ id: renaming.principal_id, name: newName })}>
              Save name
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <TextField label="Name" value={newName} onChange={setNewName} placeholder="Priya Nair" />
          <p className="text-xs text-ink-muted">The member number never changes. Leave the name empty to show the number alone.</p>
          {rename.error ? <ApiErrorView error={rename.error} /> : null}
        </div>
      </Dialog>

      <Dialog
        isOpen={revoking !== null}
        onOpenChange={(o) => !o && !revoke.isPending && setRevoking(null)}
        title="Remove this person from the tenant?"
        size="sm"
        role="alertdialog"
        footer={
          <>
            <Button variant="secondary" isDisabled={revoke.isPending} onPress={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button variant="danger" pending={revoke.isPending} onPress={() => revoking && revoke.mutate(revoking.assignment_id)}>
              Remove
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-ink-muted">
          <p>
            Their {revoking?.role.toLowerCase()} role ends now
            {revoking?.status === "INVITED" ? " and the invitation link stops working for this tenant" : ""}.
          </p>
          {revoke.error ? <ApiErrorView error={revoke.error} /> : null}
        </div>
      </Dialog>
    </>
  );
}
