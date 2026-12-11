"use client";

import type { EmailContact, EmailContactMessage, EmailContactPurpose } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DataTable, Dialog, EmptyState, PageHeader, Select, TextField, type Column } from "@zoiko/ui";
import { Mail } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ApiErrorView, QueryView, useCellMutation, useCellQuery } from "@/lib/cell";

const KEY = ["contacts"];

const PURPOSES: { id: EmailContactPurpose; label: string; help: string }[] = [
  { id: "BILLING", label: "Billing", help: "Invoices, payments, plan changes and usage warnings." },
  { id: "SECURITY", label: "Security", help: "Risk alerts, incidents and privileged-access notices." },
  { id: "OWNER", label: "Owner", help: "Workspace, agent and ownership notices." },
  { id: "TECHNICAL", label: "Technical", help: "Maintenance, outages, webhook and integration problems." },
  { id: "PRIVACY", label: "Privacy", help: "Privacy notices, such as data requests and consent changes. Without one, these go to the usual contact." },
  { id: "INCIDENT", label: "Incident", help: "Incident and critical-event notices. Without one, these go to the usual contact." },
];

const looksLikeEmail = (v: string) => /^[^@\s<>,;:"\\]{1,64}@[^@\s<>,;:"\\]+\.[A-Za-z]{2,}$/.test(v.trim());

export function ContactsPage() {
  return (
    <>
      <PageHeader
        icon={Mail}
        title="Email Contacts"
        description="Where Zoiko iD sends notices for your organization. Addresses are stored encrypted and shown masked. Security, billing, privacy and incident notices always go to the contact for their purpose; optional product updates need a separate opt-in."
      />
      <div className="space-y-4">
        <Organization />
        <Mine />
      </div>
    </>
  );
}

const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("en-GB") : "-");

/** How the newest message to an address went, in words. */
function deliveryState(c: EmailContact): { text: string; tone: "ok" | "warn" | "danger" | "neutral" } {
  if (c.confirmed === false) return { text: "Waiting for the owner to confirm", tone: "warn" };
  if (c.suppressed) return { text: "Held back: the address bounced", tone: "danger" };
  if (!c.last_status) return { text: "Nothing sent yet", tone: "neutral" };
  if (c.last_status === "SENT") return { text: "Delivered", tone: "ok" };
  if (c.last_status === "FAILED" || c.last_status === "RENDER_FAILED") return { text: "Last email failed", tone: "danger" };
  if (c.last_status === "SUPPRESSED") return { text: "Held back", tone: "warn" };
  if (c.last_status === "THROTTLED") return { text: "Slowed down", tone: "warn" };
  return { text: c.last_status.charAt(0) + c.last_status.slice(1).toLowerCase(), tone: "neutral" };
}

function Organization() {
  const contacts = useCellQuery(KEY, (api) => api.contacts.list());
  const history = useCellQuery([...KEY, "history"], (api) => api.contacts.history());
  const [purpose, setPurpose] = useState<string>("BILLING");
  const [address, setAddress] = useState("");
  const [removing, setRemoving] = useState<EmailContact | null>(null);
  const [editing, setEditing] = useState<EmailContact | null>(null);
  const [replacement, setReplacement] = useState("");
  const [note, setNote] = useState<{ tone: "ok" | "warn" | "info"; title: string; text: string } | null>(null);
  const add = useCellMutation((api, v: { purpose: EmailContactPurpose; address: string }) => api.contacts.add(v), {
    invalidate: [KEY],
    onSuccess: (r) => {
      setAddress("");
      setNote(
        r.confirmed
          ? { tone: "info", title: "Contact added", text: "This address was already confirmed." }
          : { tone: r.confirmation_sent ? "ok" : "warn", title: "Contact added: waiting for confirmation", text: r.confirmation_sent ? "We sent a confirmation link to that address. No notices go to it until its owner confirms." : "The confirmation email could not be sent. Use Send confirmation again on the row once email is set up." },
      );
    },
  });
  const resend = useCellMutation((api, id: string) => api.contacts.resendConfirmation(id), {
    invalidate: [KEY],
    onSuccess: (r) => setNote(r.confirmation_sent ? { tone: "ok", title: "Confirmation sent", text: "The link is valid for 7 days." } : { tone: "info", title: "Nothing to send", text: r.confirmed ? "This address is already confirmed." : "The confirmation could not be sent." }),
  });
  const test = useCellMutation((api, id: string) => api.contacts.test(id), {
    invalidate: [[...KEY, "history"], KEY],
    onSuccess: (r) => setNote(r.outcome === "SENT" ? { tone: "ok", title: "Test message sent", text: "Check that inbox. It should arrive within a minute." } : { tone: "warn", title: "The test message was not sent", text: `Result: ${r.outcome.toLowerCase().replaceAll("_", " ")}${r.reason ? ` (${r.reason})` : ""}.` }),
  });
  const remove = useCellMutation((api, id: string) => api.contacts.remove(id), { invalidate: [KEY], success: "Contact removed", onSuccess: () => setRemoving(null) });
  // Changing an address: the new one is added first and the old one retired only once that has worked, so the purpose is never left uncovered.
  const change = useCellMutation(
    async (api, v: { old: EmailContact; address: string }) => {
      await api.contacts.add({ purpose: v.old.purpose, address: v.address });
      await api.contacts.remove(v.old.contact_id);
    },
    { invalidate: [KEY], success: "Contact changed", onSuccess: () => (setEditing(null), setReplacement("")) },
  );
  const valid = looksLikeEmail(address);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) add.mutate({ purpose: purpose as EmailContactPurpose, address: address.trim() });
  };
  const help = PURPOSES.find((p) => p.id === purpose)?.help;
  const items = contacts.data?.items ?? [];
  const countFor = (p: string) => items.filter((c) => c.purpose === p).length;
  const lastOfPurpose = removing ? countFor(removing.purpose) === 1 : false;

  const columns: Column<EmailContact>[] = [
    { key: "purpose", header: "Purpose", pinned: true, render: (c) => PURPOSES.find((p) => p.id === c.purpose)?.label ?? c.purpose, sortValue: (c) => c.purpose },
    { key: "address", header: "Address", render: (c) => <span className="font-mono text-xs">{c.address}</span> },
    { key: "state", header: "Last email", render: (c) => (<span className="flex flex-wrap items-center gap-2"><Badge tone={deliveryState(c).tone} size="xs">{deliveryState(c).text}</Badge><span className="text-xs text-ink-muted">{when(c.last_sent_at)}</span></span>) },
    {
      key: "remove",
      header: "Actions",
      render: (c) => (
        <span className="flex flex-wrap gap-2">
          {c.confirmed === false ? (
            <Button size="xs" variant="secondary" isDisabled={resend.isPending} onPress={() => resend.mutate(c.contact_id)} aria-label={`Send the confirmation again to ${c.address}`}>
              Send confirmation again
            </Button>
          ) : (
            <Button size="xs" variant="secondary" isDisabled={test.isPending} onPress={() => test.mutate(c.contact_id)} aria-label={`Send a test email to ${c.address}`}>
              Send test email
            </Button>
          )}
          <Button size="xs" variant="secondary" onPress={() => (setEditing(c), setReplacement(""))} aria-label={`Change the ${c.purpose.toLowerCase()} contact ${c.address}`}>
            Change
          </Button>
          <Button size="xs" variant="secondary" onPress={() => setRemoving(c)} isDisabled={remove.isPending} aria-label={`Remove the ${c.purpose.toLowerCase()} contact ${c.address}`}>
            Remove
          </Button>
        </span>
      ),
    },
  ];
  const messageColumns: Column<EmailContactMessage>[] = [
    { key: "at", header: "When", pinned: true, render: (m) => when(m.at) },
    { key: "purpose", header: "Purpose", render: (m) => PURPOSES.find((p) => p.id === m.purpose)?.label ?? m.purpose },
    { key: "address", header: "Sent to", render: (m) => <span className="font-mono text-xs">{m.address}</span> },
    { key: "notice", header: "Notice", render: (m) => <span className="text-xs">{m.event_type.replaceAll(".", " ").replaceAll("_", " ")}</span> },
    { key: "status", header: "Result", render: (m) => <Badge tone={m.status === "SENT" ? "ok" : m.status === "PENDING" ? "neutral" : "warn"} size="xs">{m.status.charAt(0) + m.status.slice(1).toLowerCase()}</Badge> },
  ];

  return (
    <>
      {note ? (
        <Banner tone={note.tone} title={note.title}>
          <span role="status">{note.text}</span>
        </Banner>
      ) : null}
      {test.isError ? <ApiErrorView error={test.error} title="The test message was not sent" onRetry={() => test.reset()} /> : null}
      {resend.isError ? <ApiErrorView error={resend.error} title="The confirmation was not sent" onRetry={() => resend.reset()} /> : null}
      <QueryView query={contacts}>
        {() => (
          <section aria-label="Who is covered" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {PURPOSES.map((p) => {
              const n = countFor(p.id);
              const waiting = items.filter((c) => c.purpose === p.id && c.confirmed === false).length;
              return (
                <div key={p.id} className={`rounded-xl border border-border border-t-4 bg-surface p-4 shadow-sm ${n ? "border-t-ok-solid" : "border-t-warn-fg"}`}>
                  <p className="text-sm font-medium text-ink-muted">{p.label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular text-ink">{n}{waiting ? <span className="ml-2 text-xs font-normal text-warn-fg">{waiting} waiting to confirm</span> : null}</p>
                  <p className="mt-1 text-xs text-ink-muted">{n ? `${n === 1 ? "contact" : "contacts"} receive these notices` : "No contact: these notices stay in the console, or go to the Owner where that is allowed."}</p>
                </div>
              );
            })}
          </section>
        )}
      </QueryView>
      <Card className="rounded-2xl shadow-sm" title="Add a contact" description={help}>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3" aria-label="Add an email contact">
          <Select label="Purpose" options={PURPOSES.map((p) => ({ id: p.id, label: p.label }))} value={purpose} onChange={setPurpose} className="min-w-0 flex-1 basis-40" />
          <TextField
            label="Email address"
            type="email"
            value={address}
            onChange={setAddress}
            errorMessage={address && !valid ? "Enter a plain email address, such as billing@yourcompany.com." : undefined}
            className="min-w-0 flex-1 basis-64"
          />
          <Button type="submit" isDisabled={!valid || add.isPending}>
            Add contact
          </Button>
        </form>
        {add.isError ? <ApiErrorView error={add.error} title="The contact was not added" onRetry={() => add.reset()} /> : null}
      </Card>
      <QueryView query={contacts}>
        {(d) => (
          <Card className="rounded-2xl shadow-sm" title="Organization contacts" padded={false}>
            <DataTable<EmailContact>
              caption="Organization email contacts"
              columns={columns}
              rows={d.items}
              rowKey={(c) => c.contact_id}
              empty={
                <EmptyState title="No contacts yet" icon={Mail}>
                  Without a billing contact, invoices and payment notices cannot be emailed. They stay in the console.
                </EmptyState>
              }
            />
          </Card>
        )}
      </QueryView>
      <QueryView query={history}>
        {(d) => (
          <Card className="rounded-2xl shadow-sm" title="Recent notices" description="The newest emails sent to these contacts. Addresses are masked." padded={false}>
            <DataTable<EmailContactMessage>
              caption="Recent notices sent to organization contacts"
              columns={messageColumns}
              rows={d.items}
              rowKey={(m) => `${m.at}-${m.template_id}-${m.address}`}
              empty={
                <EmptyState title="Nothing sent yet" icon={Mail} compact>
                  Notices appear here once an invoice, alert or other message is emailed to a contact.
                </EmptyState>
              }
            />
          </Card>
        )}
      </QueryView>
      {removing ? (
        <Dialog
          isOpen
          onOpenChange={(o) => !o && !remove.isPending && setRemoving(null)}
          title="Remove this contact?"
          description={`${removing.address} will stop receiving ${(PURPOSES.find((p) => p.id === removing.purpose)?.label ?? removing.purpose).toLowerCase()} notices.`}
          footer={
            <>
              <Button variant="secondary" isDisabled={remove.isPending} onPress={() => setRemoving(null)}>
                Cancel
              </Button>
              <Button pending={remove.isPending} onPress={() => remove.mutate(removing.contact_id)}>
                Remove contact
              </Button>
            </>
          }
        >
          {lastOfPurpose ? (
            <Banner tone="warn" title="This is the only contact for this purpose">
              After you remove it, these notices cannot be emailed. They stay in the console.
            </Banner>
          ) : null}
          {remove.isError ? <ApiErrorView error={remove.error} title="The contact was not removed" onRetry={() => remove.reset()} /> : null}
        </Dialog>
      ) : null}
      {editing ? (
        <Dialog
          isOpen
          onOpenChange={(o) => !o && !change.isPending && setEditing(null)}
          title="Change this contact"
          description={`The new address replaces ${editing.address} for ${(PURPOSES.find((p) => p.id === editing.purpose)?.label ?? editing.purpose).toLowerCase()} notices. The old one is removed only after the new one is saved.`}
          footer={
            <>
              <Button variant="secondary" isDisabled={change.isPending} onPress={() => setEditing(null)}>
                Cancel
              </Button>
              <Button pending={change.isPending} isDisabled={!looksLikeEmail(replacement)} onPress={() => change.mutate({ old: editing, address: replacement.trim() })}>
                Save change
              </Button>
            </>
          }
        >
          <TextField label="New email address" type="email" value={replacement} onChange={setReplacement} errorMessage={replacement && !looksLikeEmail(replacement) ? "Enter a plain email address." : undefined} />
          {change.isError ? <ApiErrorView error={change.error} title="The contact was not changed" onRetry={() => change.reset()} /> : null}
        </Dialog>
      ) : null}
    </>
  );
}

function Mine() {
  const [address, setAddress] = useState("");
  const save = useCellMutation((api, a: string) => api.contacts.setMine(a), {
    success: "Check the new inbox: the change takes effect when you open the link we sent there",
    onSuccess: () => setAddress(""),
  });
  const valid = looksLikeEmail(address);
  return (
    <Card title="My security notices" description="Where notices about your own sign-in methods and sessions go. A new address takes effect only after you confirm it from that inbox; the old address is told.">
      <Banner tone="info" className="mb-3">
        Email is not a sign-in factor here and never approves anything: every link opens the console, where the action is confirmed.
      </Banner>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate(address.trim());
        }}
        className="flex flex-wrap items-end gap-3"
        aria-label="Set my security email"
      >
        <TextField label="My email address" type="email" value={address} onChange={setAddress} errorMessage={address && !valid ? "Enter a plain email address." : undefined} className="min-w-0 flex-1 basis-64" />
        <Button type="submit" isDisabled={!valid || save.isPending}>
          Save
        </Button>
      </form>
      {save.isError ? <ApiErrorView error={save.error} title="Your address was not saved" onRetry={() => save.reset()} /> : null}
      {save.isSuccess ? <p className="mt-2 text-sm text-ink-muted">Saved as {save.data.address}.</p> : null}
    </Card>
  );
}
