"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { VerifyApiApplication } from "@zoiko/api-client";
import { Badge, Button } from "@zoiko/ui";
import { useRef, useState } from "react";

import { ApiErrorView, useCellMutation, useCellQuery } from "@/lib/cell";

import { base64Of, logoFileProblem, logoStatusText } from "./logo-logic";

const KEY = (id: string) => ["verify-api", "logo", id];

const readAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** The logo customers see on the verification page. A Zoiko operator approves it before real customers see it; a sandbox page shows it while it waits. */
export function LogoCard({ app }: { app: VerifyApiApplication }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const retired = app.status === "RETIRED";
  const logo = useCellQuery(KEY(app.application_id), (api) => api.verifyApi.logo(app.application_id));
  const done = () => {
    setFile(null);
    setPreview(null);
    if (input.current) input.current.value = "";
    void qc.invalidateQueries({ queryKey: KEY(app.application_id) });
  };
  const upload = useCellMutation(async (api, f: File) => api.verifyApi.uploadLogo(app.application_id, base64Of(await readAsDataUrl(f))), { success: "Logo sent for approval", onSuccess: done });
  const remove = useCellMutation((api) => api.verifyApi.removeLogo(app.application_id), { success: "Logo removed", onSuccess: done });
  const status = logoStatusText(logo.data, app.environment);

  function choose(f: File | null) {
    setProblem(f ? logoFileProblem(f) : null);
    setFile(f);
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return f && !logoFileProblem(f) ? URL.createObjectURL(f) : null;
    });
  }

  return (
    <section aria-label="Logo" className="space-y-3">
      <h3 className="text-sm font-semibold text-ink">Logo on the verification page</h3>
      <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
        <Badge tone={status.tone === "bad" ? "danger" : status.tone}>{logo.data?.status ?? "NONE"}</Badge>
        <span>{status.text}</span>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm text-ink">
          <span className="sr-only">Choose a logo picture (JPEG or PNG, up to 2 MB)</span>
          <input ref={input} type="file" accept="image/jpeg,image/png" disabled={retired} onChange={(e) => choose(e.target.files?.[0] ?? null)} />
        </label>
        {preview ? (
          <img src={preview} alt="The logo you chose" className="h-10 w-auto max-w-[180px] object-contain" />
        ) : null}
      </div>
      {problem ? (
        <p role="alert" className="text-xs text-danger-fg">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" isDisabled={retired || !file || problem !== null || upload.isPending} pending={upload.isPending} onPress={() => file && upload.mutate(file)}>
          Send for approval
        </Button>
        {logo.data && logo.data.status !== "NONE" ? (
          <Button size="sm" variant="secondary" isDisabled={retired || remove.isPending} pending={remove.isPending} onPress={() => remove.mutate(undefined)}>
            Remove logo
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-ink-muted">The picture is scanned and re-encoded, and shown at about 40 pixels high. Use your own logo only.</p>
      {upload.error ? <ApiErrorView error={upload.error} title="The logo was not sent" onRetry={() => upload.reset()} /> : null}
      {remove.error ? <ApiErrorView error={remove.error} title="The logo was not removed" onRetry={() => remove.reset()} /> : null}
    </section>
  );
}
