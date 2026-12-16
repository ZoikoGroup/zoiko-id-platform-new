"use client";

import { Banner, Button, Checkbox, Dialog, Select, TextField } from "@zoiko/ui";
import { FileCheck2, Paperclip } from "lucide-react";
import { useRef, useState } from "react";

import { useCellMutation } from "@/lib/op";

import { useSingleApprover } from "../commercial/mode";
import { RegError } from "../regulatory/common";

import { addClaim, fingerprint, missing, PROOF_KINDS, type ProofKind, type SimpleForm } from "./simple-claim-logic";

const KEY = ["trust", "claims"];

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

/** Add a public claim in two steps: say it and attach the proof, then look at it as a customer will and publish. */
export function AddClaim({ onClose }: { onClose: () => void }) {
  const single = useSingleApprover();
  const input = useRef<HTMLInputElement>(null);
  const [f, setF] = useState<SimpleForm>({ text: "", kind: "own", until: "", proofName: "", company: "Zoiko iD", issuer: "Zoiko iD", service: "zoiko-id", countries: "GB, US" });
  const [file, setFile] = useState<{ name: string; digest: string } | null>(null);
  const [step, setStep] = useState<"write" | "check">("write");
  const [more, setMore] = useState(false);
  const [checked, setChecked] = useState(false);
  const today = todayIso();
  const problem = missing(f, file?.digest ?? "", today);
  const save = useCellMutation((api) => addClaim(api.trustCenter, f, file?.digest ?? "", today, single), {
    invalidate: [KEY as never],
    success: single ? "Published on your Trust Center" : "Sent for review",
    onSuccess: onClose,
  });

  async function pick(picked: File | undefined) {
    if (!picked) return;
    const digest = await fingerprint(picked);
    setFile({ name: picked.name, digest });
    setF((v) => (v.proofName ? v : { ...v, proofName: picked.name.replace(/\.[^.]+$/, "").slice(0, 80) }));
  }

  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !save.isPending && onClose()}
      title={step === "write" ? "Add a public claim" : "This is what customers will see"}
      size="lg"
      footer={
        step === "write" ? (
          <>
            <Button variant="secondary" onPress={onClose}>
              Cancel
            </Button>
            <Button isDisabled={problem !== null} onPress={() => setStep("check")}>
              Continue
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" isDisabled={save.isPending} onPress={() => setStep("write")}>
              Back
            </Button>
            <Button pending={save.isPending} isDisabled={single && !checked} onPress={() => save.mutate(undefined)}>
              {single ? "Publish" : "Send for review"}
            </Button>
          </>
        )
      }
    >
      {step === "write" ? (
        <div className="space-y-4">
          <TextField label="What do you want to tell customers?" isRequired multiline rows={3} value={f.text} onChange={(text) => setF({ ...f, text })} placeholder="Your customers' photographs are never shared with the company that asked for the check." />
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-ink">Proof</p>
            <input ref={input} type="file" className="hidden" aria-label="Proof file" onChange={(e) => void pick(e.target.files?.[0])} />
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" icon={<Paperclip aria-hidden className="size-4" />} onPress={() => input.current?.click()}>
                {file ? "Choose another file" : "Choose file"}
              </Button>
              {file ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-ink">
                  <FileCheck2 aria-hidden className="size-4" /> {file.name}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-ink-muted">The file is not uploaded. Only its fingerprint is saved, so keep the file somewhere safe.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="What kind of proof is it?" value={f.kind} onChange={(kind) => setF({ ...f, kind: kind as ProofKind })} options={PROOF_KINDS} />
            <TextField label="Proof is valid until" type="date" isRequired value={f.until} onChange={(until) => setF({ ...f, until })} description="The claim comes down by itself after this date." />
          </div>
          <Button variant="secondary" size="sm" onPress={() => setMore((v) => !v)}>
            {more ? "Hide options" : "More options"}
          </Button>
          {more ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Name of the proof" value={f.proofName} onChange={(proofName) => setF({ ...f, proofName })} description="For example ISO 27001. Customers see this name." />
              <TextField label="Issued by" value={f.issuer} onChange={(issuer) => setF({ ...f, issuer })} description="The auditor or certifier. Customers see this." />
              <TextField label="Company" value={f.company} onChange={(company) => setF({ ...f, company })} />
              <TextField label="Product" value={f.service} onChange={(service) => setF({ ...f, service })} />
              <TextField label="Countries" value={f.countries} onChange={(countries) => setF({ ...f, countries })} description="Two-letter codes." />
            </div>
          ) : null}
          {problem ? <p className="text-xs text-ink-muted">{problem}</p> : null}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-border p-4">
            <p className="text-base font-medium text-ink">{f.text.trim()}</p>
            <p className="mt-2 text-xs text-ink-muted">
              Proof: {f.proofName.trim()}, issued by {f.issuer.trim()}. Valid until {f.until}. Applies in {f.countries.toUpperCase()}.
            </p>
          </div>
          {single ? (
            <Checkbox isSelected={checked} onChange={setChecked}>
              I checked that this is true, that the proof is genuine, and I approve publishing it.
            </Checkbox>
          ) : (
            <Banner tone="info" title="A colleague checks it first">
              It goes live after the reviewers approve it and someone publishes it. You will find it in the list as waiting.
            </Banner>
          )}
          {save.error ? <RegError error={save.error} /> : null}
        </div>
      )}
    </Dialog>
  );
}

/** Take a live claim off the public page at once. A reason is recorded. */
export function TakeDown({ claimId, revision, text, onClose }: { claimId: string; revision: number; text: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const down = useCellMutation((api) => api.trustCenter.withdraw(claimId, reason.trim(), revision), { invalidate: [KEY as never], success: "Taken down", onSuccess: onClose });
  return (
    <Dialog
      isOpen
      onOpenChange={(o) => !o && !down.isPending && onClose()}
      title="Take this claim down"
      description={text}
      footer={
        <>
          <Button variant="secondary" onPress={onClose}>
            Cancel
          </Button>
          <Button variant="danger" pending={down.isPending} isDisabled={reason.trim().length < 3} onPress={() => down.mutate(undefined)}>
            Take down
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <TextField label="Why?" isRequired value={reason} onChange={setReason} placeholder="It is no longer true." description="It leaves the public page at once. To show it again, add it as a new claim." />
        {down.error ? <RegError error={down.error} /> : null}
      </div>
    </Dialog>
  );
}
