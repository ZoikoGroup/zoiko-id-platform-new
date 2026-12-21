"use client";

import { Button, TextField } from "@zoiko/ui";
import { Building2 } from "lucide-react";
import { useState, type FormEvent } from "react";

/** Reload the sign-in page without the old error in its address (for example ?error=workspace_unknown), so a message about the previous workspace does not stay on screen
 * after another one has been chosen. Everything else in the address (returnTo) is kept. */
function reloadClean() {
  const url = new URL(window.location.href);
  url.searchParams.delete("error");
  window.location.assign(url.toString());
}

/** Which company you are signing in to. Switching reloads the page so the sign-in uses that
 * company's console client; it chooses where you authenticate, it grants nothing. */
export function WorkspacePicker({ current, startOpen, needHelp }: { current: string | null; startOpen?: boolean; needHelp?: boolean }) {
  // With no workspace chosen yet the form is open: most people arrive from a new browser and only know their email address.
  const [editing, setEditing] = useState(startOpen ?? current === null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      // An address finds the workspace by itself; anything else is taken as the workspace name.
      body: JSON.stringify(name.includes("@") ? { email: name.trim() } : { workspace: name.trim().toLowerCase() }),
    }).catch(() => null);
    if (res?.ok) {
      reloadClean();
      return;
    }
    const body = (await res?.json().catch(() => ({}))) as { error?: { message?: string } } | undefined;
    setError(body?.error?.message ?? "That workspace could not be found.");
    setPending(false);
  }

  async function reset() {
    await fetch("/api/workspace", { method: "DELETE", credentials: "same-origin" }).catch(() => null);
    reloadClean();
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 items-center justify-between gap-3 rounded-card border border-border bg-surface px-3 py-1.5 text-sm">
        <span className="flex min-w-0 items-center gap-2 text-ink">
          <Building2 aria-hidden className="size-4 shrink-0 text-ink-subtle" />
          <span className="truncate">
            {current ? (
              <>
                Signing in to <strong>{current}</strong>
              </>
            ) : (
              "Signing in to the default workspace"
            )}
          </span>
        </span>
        <span className="flex shrink-0 gap-1">
          {current ? (
            <Button size="xs" variant="ghost" onPress={() => void reset()}>
              Default
            </Button>
          ) : null}
          <Button size="xs" variant="secondary" onPress={() => setEditing(true)}>
            Change
          </Button>
        </span>
      </div>
    );
  }
  return (
    <form className="space-y-3 rounded-card border border-border bg-surface p-4" onSubmit={(e) => void choose(e)}>
      <TextField
        label="Your email address or workspace name"
        isRequired
        value={name}
        onChange={setName}
        errorMessage={error ?? undefined}
        description={
          needHelp
            ? "Not signing in? Enter your email address or your company's workspace name. We will show that company's sign-in, and then you can use your passkey there."
            : "We find your workspace from the email address you signed up with. You can also type the workspace name an administrator gave you."
        }
      />
      <div className="flex justify-end gap-2">
        {current !== null ? (
          <Button variant="secondary" size="sm" onPress={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" size="sm" pending={pending} isDisabled={!name.trim()}>
          Continue
        </Button>
      </div>
    </form>
  );
}
