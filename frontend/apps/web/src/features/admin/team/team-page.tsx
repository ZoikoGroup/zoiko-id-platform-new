"use client";

import type { Invitation, InvitableRole, MemberProgress, TenantMember, TenantStatus } from "@zoiko/api-client";
import { Banner, Button, Checkbox, CopyId, Dialog, EmptyState, RadioCards, RelativeTime, StatusBadge, TextField, cn } from "@zoiko/ui";
import { Check, Columns3, Mail, Plus, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button as AriaButton, Dialog as AriaDialog, DialogTrigger, Popover, Tab, TabList, TabPanel, Tabs } from "react-aria-components";

import { PageHero } from "@/components/page-hero";
import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";
import { can } from "@/lib/nav-access";
import { UserText } from "@/lib/user-text";

import { DelegationsTab } from "./delegations-tab";
import { OrgStructureTab } from "./org-structure-tab";
import { emailNotice, emailProblem } from "./invitation-email";
import { roleCopy } from "./roles-logic";
import { RolesTab } from "./roles-tab";

const MEMBERS_KEY = ["tenant", "members"];
const TENANT_KEY = ["tenant", "me"];

const TEAM_TABS = [
  { id: "people", label: "People" },
  { id: "roles", label: "Roles and permissions" },
  { id: "structure", label: "Structure" },
  { id: "delegations", label: "Delegations" },
];

/** Columns a person may hide from the People table (Person, Role and Action always show). */
type OptionalColumn = "progress" | "seen";
const OPTIONAL_COLUMNS: { id: OptionalColumn; label: string }[] = [
  { id: "progress", label: "Progress" },
  { id: "seen", label: "Last sign-in" },
];

/** The four steps an invited person goes through, in order (OVERLAY-001 §4). */
const STEPS: { id: MemberProgress; label: string }[] = [
  { id: "INVITED", label: "Invited" },
  { id: "SIGNED_IN", label: "Signed in" },
  { id: "ACTIVE", label: "Joined" },
];

function stepIndex(p: MemberProgress): number {
  if (p === "PENDING_VERIFICATION" || p === "PASSKEY_CREATED") return 0;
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
      <span className={cn("whitespace-nowrap text-sm font-medium", done ? "text-ok-fg" : "text-ink-muted")}>{current}</span>
    </div>
  );
}

function Big({ children }: { children: ReactNode }) {
  return <span className="tabular font-display text-xl font-bold text-ink sm:text-2xl">{children}</span>;
}

/** The person as the cell labels them ("M-0001", or "Priya Nair (M-0007)") in bold, with the account id shortened and one click away. */
function PersonCell({ member }: { member: TenantMember }) {
  const p = member.person;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
      <span className="text-sm font-semibold text-ink">{p ? <UserText>{p.label}</UserText> : "Unknown"}</span>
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
/** After an invitation is made, or to send it again: what happened to the email. The emailed link creates the person's password; no link is shown here. */
export function ShareLink({
  invitation,
  defaultEmail = "",
  onUpdated,
  onDone,
}: {
  invitation: Invitation;
  defaultEmail?: string;
  onUpdated?: (next: Invitation) => void;
  onDone: () => void;
}) {
  const [address, setAddress] = useState(defaultEmail);
  const [typed, setTyped] = useState(false);
  const notice = emailNotice(invitation.email);
  const emailed = invitation.email?.status === "SENT";
  const problem = typed ? emailProblem(address) : null;
  // every send makes a new single-use link, and the one sent before stops working
  const send = useCellMutation((api, to: string) => api.tenant.emailInvitation(invitation.assignment_id, to.trim()), { onSuccess: (next) => onUpdated?.(next) });
  return (
    <div className="space-y-4">
      {notice ? (
        <Banner tone={notice.tone} title={notice.title} live="polite">
          {notice.body}
        </Banner>
      ) : null}
      <div className="space-y-2 rounded-card border border-border p-3">
        <p className="text-sm font-medium text-ink">Send it by email</p>
        <p className="text-xs text-ink-muted">
          We email the person a link, and they create their password from it. Sending again makes a new link, and the older one stops working.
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
      <p className="text-xs text-ink-muted">
        Watch the person&apos;s progress in the team list: it updates by itself when they sign in and join.
      </p>
      <div className="flex justify-end">
        <Button variant={emailed ? "primary" : "secondary"} onPress={onDone}>
          {emailed ? "Done" : "Close"}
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
  const [renaming, setRenaming] = useState<TenantMember | null>(null);
  const [newName, setNewName] = useState("");
  const [issued, setIssued] = useState<Invitation | null>(null);
  const [revoking, setRevoking] = useState<TenantMember | null>(null);
  const [tab, setTab] = useState("people");
  const [hidden, setHidden] = useState<Set<OptionalColumn>>(new Set());

  const invite = useCellMutation((api, v: { role: InvitableRole; name: string; email: string }) => api.tenant.invite(v.role, v.name.trim() || undefined, v.email.trim(), true), {
    invalidate: [MEMBERS_KEY],
    onSuccess: (inv) => setIssued(inv),
  });
  const rename = useCellMutation((api, v: { id: string; name: string }) => api.tenant.rename(v.id, v.name.trim() || null), {
    invalidate: [MEMBERS_KEY],
    success: "Name saved",
    onSuccess: () => setRenaming(null),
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
    invite.reset();
  };

  const rows = members.data?.items ?? [];
  const pending = rows.filter((m) => m.status === "INVITED").length;
  const joined = rows.filter((m) => m.status === "ACTIVE").length;

  const shown = (c: OptionalColumn) => !hidden.has(c);
  const memberActions = (m: TenantMember) => (
    <div className="flex flex-wrap justify-end gap-2">
      {canManage && m.status === "INVITED" && m.passkeys === 0 ? (
        <Button
          size="sm"
          variant="secondary"
          icon={<Mail aria-hidden className="size-3.5" />}
          onPress={() => {
            setIssued({ assignment_id: m.assignment_id } as Invitation);
            setInviting(true);
          }}
        >
          Send invitation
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
  const seenText = (m: TenantMember) => (m.last_sign_in_at ? <RelativeTime value={m.last_sign_in_at} /> : <span className="text-ink-subtle">Never</span>);

  const th = "whitespace-nowrap px-4 py-3 text-start text-xs font-semibold uppercase tracking-wider text-ink-muted first:ps-6 last:pe-6";
  const td = "px-4 py-3 align-middle text-sm text-ink first:ps-6 last:pe-6";

  const people = (
    <div className="space-y-5">
      {tenant.data ? (
        <section aria-label="Team summary" className="rounded-xl border border-border bg-surface shadow-card">
          <dl className="grid grid-cols-2 divide-border sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
            {[
              { label: "Tenant", value: <span className="break-words text-lg font-bold uppercase text-ink sm:text-xl">{tenant.data.display_name}</span>, wide: true },
              { label: "Status", value: <span className="text-lg font-bold text-brand-600 sm:text-xl">{humanStatus(tenant.data.status)}</span> },
              { label: "Joined", value: <Big>{joined}</Big> },
              { label: "Waiting on invite", value: <Big>{pending}</Big> },
            ].map((s) => (
              <div key={s.label} className={cn("px-4 py-3 sm:px-5 sm:py-4", s.wide && "col-span-2 sm:col-span-1")}>
                <dt className="text-sm text-ink-muted">{s.label}</dt>
                <dd className="mt-1.5">{s.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
        <header className="flex flex-wrap items-start justify-between gap-3 px-6 pb-4 pt-5">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-ink">People</h2>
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
                        <span className="text-sm font-semibold text-ink">{roleCopy(m.role).label}</span>
                      </div>
                      <Progress member={m} />
                      <dl className="grid grid-cols-2 gap-2 text-sm">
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
                          <td className={cn(td, "font-semibold")}>{roleCopy(m.role).label}</td>
                          {shown("progress") ? (
                            <td className={td}>
                              <Progress member={m} />
                            </td>
                          ) : null}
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
                Invite a colleague: they receive an email and create their own password from it.
              </EmptyState>
            )
          }
        </QueryView>
      </section>

      <section className="rounded-xl border border-border bg-surface px-6 py-5 shadow-card">
        <h2 className="text-lg font-bold text-ink">How invitations work</h2>
        <p className="mt-2 border-b border-border pb-4 text-sm text-ink-muted">Passwords are never shared between people.</p>
        <ol className="mt-3 space-y-2.5">
          {[
            "Invite a person with their email address, as a Member or an Administrator.",
            "They receive an email with a link that works once and expires after 24 hours; send it again if unused.",
            "They open it and create their password.",
            "They sign in and join the tenant; progress appears on this page.",
          ].map((step, i) => (
            <li key={step} className="flex items-start gap-3 text-sm text-ink">
              <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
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
        description="Invite people into this tenant by email. Each person creates their own password from the emailed link."
        actions={
          canManage ? (
            <Button className="h-10 w-full px-4 text-sm sm:w-auto" icon={<Plus aria-hidden className="size-4" />} onPress={() => setInviting(true)}>
              Invite person
            </Button>
          ) : undefined
        }
      />
      <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="mt-4">
        <TabList aria-label="Team" className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
          {TEAM_TABS.map((t) => (
            <Tab
              key={t.id}
              id={t.id}
              className="-mb-px cursor-default whitespace-nowrap border-b-2 border-transparent px-3 pb-2.5 pt-1 text-sm font-medium text-ink-muted outline-none hover:text-ink selected:border-brand-600 selected:font-semibold selected:text-brand-600 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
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
        <TabPanel id="delegations" className="outline-none">
          <DelegationsTab />
        </TabPanel>
      </Tabs>

      <Dialog
        isOpen={inviting}
        onOpenChange={(o) => !o && closeInvite()}
        title={issued ? "Send the invitation" : "Invite a person"}
        size="md"
        footer={
          issued ? undefined : (
            <>
              <Button variant="secondary" isDisabled={invite.isPending} onPress={closeInvite}>
                Cancel
              </Button>
              <Button
                pending={invite.isPending}
                isDisabled={emailProblem(inviteEmail) !== null}
                onPress={() => invite.mutate({ role, name: displayName, email: inviteEmail })}
              >
                Send invitation
              </Button>
            </>
          )
        }
      >
        {issued ? (
          <ShareLink invitation={issued} defaultEmail={inviteEmail} onUpdated={setIssued} onDone={closeInvite} />
        ) : (
          <div className="space-y-4">
            <TextField label="Name (optional)" value={displayName} onChange={setDisplayName} placeholder="Priya Nair" />
            <TextField
              label="Email address"
              type="email"
              isRequired
              value={inviteEmail}
              onChange={setInviteEmail}
              placeholder="name@company.com"
              description="The invitation is emailed here. They create their password from it."
              errorMessage={inviteEmail.trim() !== "" ? (emailProblem(inviteEmail) ?? undefined) : undefined}
              autoComplete="off"
            />
            <RadioCards
              label="Role"
              value={role}
              onChange={(v) => setRole(v as InvitableRole)}
              options={[
                { id: "MEMBER", label: "Member", description: "Signs in and uses applications. The default." },
                { id: "ADMIN", label: "Administrator", description: "Can also see tenant administration. Authority still comes from grants." },
              ]}
            />
            <p className="text-xs text-ink-muted">An invitation never makes someone an OWNER; owners change only through a second administrator&apos;s approval.</p>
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
