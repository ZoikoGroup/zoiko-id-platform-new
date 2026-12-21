"use client";

import { Check, ChevronDown, ChevronRight, Copy, Download, Search } from "lucide-react";
import { useMemo, useState } from "react";

type SchemaObj = {
  type?: string;
  format?: string;
  title?: string;
  description?: string;
  default?: unknown;
  $ref?: string;
  anyOf?: SchemaObj[];
  items?: SchemaObj;
  properties?: Record<string, SchemaObj>;
  required?: string[];
  enum?: unknown[];
};

type ParamObj = {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: SchemaObj;
};

type OperationObj = {
  summary?: string;
  description?: string;
  operationId?: string;
  tags?: string[];
  parameters?: ParamObj[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: SchemaObj }>;
  };
  responses?: Record<
    string,
    {
      description?: string;
      content?: Record<string, { schema?: SchemaObj }>;
    }
  >;
};

export type OpenApiDoc = {
  openapi?: string;
  info?: { title?: string; version?: string; description?: string };
  paths?: Record<string, Record<string, OperationObj>>;
  components?: { schemas?: Record<string, SchemaObj> };
};

function resolveRef(doc: OpenApiDoc, schema: SchemaObj | undefined): SchemaObj | undefined {
  if (!schema) return undefined;
  if (schema.$ref && schema.$ref.startsWith("#/components/schemas/")) {
    const name = schema.$ref.slice("#/components/schemas/".length);
    return doc.components?.schemas?.[name] ?? schema;
  }
  return schema;
}

function formatType(doc: OpenApiDoc, schema: SchemaObj | undefined): string {
  const s = resolveRef(doc, schema);
  if (!s) return "any";
  if (s.anyOf) {
    const nonNull = s.anyOf.filter((x) => x.type !== "null");
    if (nonNull.length === 1) return `${formatType(doc, nonNull[0])} | null`;
    return s.anyOf.map((x) => formatType(doc, x)).join(" | ");
  }
  if (s.type === "array") return `array<${formatType(doc, s.items)}>`;
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  return s.format ? `${s.type ?? "string"} (${s.format})` : (s.type ?? s.title ?? "object");
}

function MethodBadge({ method }: { method: string }) {
  const m = method.toUpperCase();
  const tone =
    m === "GET"
      ? "bg-sky-50 text-sky-700 border-sky-200"
      : m === "POST"
        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
        : m === "DELETE"
          ? "bg-rose-50 text-rose-700 border-rose-200"
          : "bg-amber-50 text-amber-700 border-amber-200";
  return (
    <span className={`inline-flex w-16 shrink-0 items-center justify-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold ${tone}`}>
      {m}
    </span>
  );
}

function SchemaProperties({ doc, schema }: { doc: OpenApiDoc; schema: SchemaObj | undefined }) {
  const resolved = resolveRef(doc, schema);
  if (!resolved?.properties) {
    if (!resolved) return null;
    return <p className="font-mono text-xs text-ink-muted">Type: {formatType(doc, resolved)}</p>;
  }
  const reqSet = new Set(resolved.required ?? []);
  const entries = Object.entries(resolved.properties);
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="bg-sunken/70">
          <tr>
            <th className="border-b border-border px-3 py-2 font-semibold text-ink-muted">Field</th>
            <th className="border-b border-border px-3 py-2 font-semibold text-ink-muted">Type</th>
            <th className="border-b border-border px-3 py-2 font-semibold text-ink-muted">Required</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border bg-white">
          {entries.map(([name, prop]) => (
            <tr key={name}>
              <td className="px-3 py-2 font-mono font-medium text-ink">{name}</td>
              <td className="px-3 py-2 font-mono text-ink-muted">{formatType(doc, prop)}</td>
              <td className="px-3 py-2 text-ink-muted">{reqSet.has(name) ? "Yes" : "Optional"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OpenApiViewer({ doc, rawJson }: { doc: OpenApiDoc; rawJson: string }) {
  const [filter, setFilter] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);

  const operations = useMemo(() => {
    const out: { key: string; method: string; path: string; op: OperationObj }[] = [];
    for (const [path, methods] of Object.entries(doc.paths ?? {})) {
      for (const [method, op] of Object.entries(methods)) {
        if (["get", "post", "put", "patch", "delete"].includes(method.toLowerCase())) {
          out.push({ key: `${method.toUpperCase()} ${path}`, method, path, op });
        }
      }
    }
    const q = filter.trim().toLowerCase();
    if (!q) return out;
    return out.filter(
      (item) =>
        item.path.toLowerCase().includes(q) ||
        item.method.toLowerCase().includes(q) ||
        (item.op.summary ?? "").toLowerCase().includes(q) ||
        (item.op.description ?? "").toLowerCase().includes(q),
    );
  }, [doc, filter]);

  async function copySpec() {
    try {
      await navigator.clipboard.writeText(rawJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="space-y-3 border-b border-border pb-6">
        <p className="text-xs font-bold uppercase tracking-widest text-brand-700">API Reference</p>
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight text-ink">
            {doc.info?.title ?? "Zoiko iD Verify API"}
          </h1>
          {doc.info?.version ? (
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-brand-700">
              v{doc.info.version}
            </span>
          ) : null}
          {doc.openapi ? (
            <span className="rounded-full border border-border bg-sunken px-2.5 py-0.5 font-mono text-xs text-ink-muted">
              OpenAPI {doc.openapi}
            </span>
          ) : null}
        </div>
        {doc.info?.description ? (
          <p className="text-base leading-relaxed text-ink-muted">{doc.info.description}</p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <a
            href="/docs/verify-api/openapi.json"
            download="zoiko-verify-api.openapi.json"
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-brand-600"
          >
            <Download aria-hidden="true" className="size-3.5" />
            <span>Download openapi.json</span>
          </a>
          <button
            type="button"
            onClick={() => void copySpec()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-white px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-sunken"
          >
            {copied ? <Check aria-hidden="true" className="size-3.5 text-emerald-600" /> : <Copy aria-hidden="true" className="size-3.5" />}
            <span>{copied ? "Copied JSON" : "Copy JSON"}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-sunken/60 px-3.5 py-2 text-xs font-medium text-ink-muted transition-colors hover:bg-sunken hover:text-ink"
          >
            {showRaw ? "Show endpoint reference" : "View formatted JSON"}
          </button>
        </div>
      </div>

      {showRaw ? (
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a] text-slate-100 shadow-sm">
          <pre className="max-h-[70vh] overflow-auto p-4 font-mono text-xs leading-relaxed">
            <code>{rawJson}</code>
          </pre>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg border border-border-strong bg-white px-3.5 py-2 shadow-sm">
            <Search aria-hidden="true" className="size-4 text-ink-subtle" />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter endpoints by path or summary (e.g. sessions, sandbox, oauth2)…"
              aria-label="Filter endpoints"
              className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-subtle"
            />
            <span className="shrink-0 font-mono text-xs text-ink-subtle">
              {operations.length} endpoints
            </span>
          </div>

          <div className="space-y-2.5">
            {operations.map(({ key, method, path, op }) => {
              const isOpen = openKey === key;
              const reqSchema = op.requestBody?.content?.["application/json"]?.schema;
              const responses = Object.entries(op.responses ?? {});
              return (
                <div key={key} className="overflow-hidden rounded-xl border border-border bg-white transition-colors hover:border-border-strong">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenKey(isOpen ? null : key)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-sunken/30"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <MethodBadge method={method} />
                      <code className="truncate font-mono text-xs font-semibold text-ink sm:text-sm">{path}</code>
                      {op.summary ? (
                        <span className="hidden truncate text-xs text-ink-muted md:inline">— {op.summary}</span>
                      ) : null}
                    </div>
                    {isOpen ? (
                      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-ink-subtle" />
                    ) : (
                      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-ink-subtle" />
                    )}
                  </button>

                  {isOpen ? (
                    <div className="space-y-4 border-t border-border bg-sunken/20 p-4 text-sm">
                      {op.summary ? <p className="font-semibold text-ink">{op.summary}</p> : null}
                      {op.description ? <p className="leading-relaxed text-ink-muted">{op.description}</p> : null}

                      {op.parameters && op.parameters.length > 0 ? (
                        <div className="space-y-1.5">
                          <p className="text-xs font-bold uppercase tracking-wider text-ink-subtle">Parameters</p>
                          <div className="overflow-x-auto rounded-lg border border-border">
                            <table className="w-full border-collapse text-left text-xs">
                              <thead className="bg-sunken/70">
                                <tr>
                                  <th className="border-b border-border px-3 py-2 font-semibold text-ink-muted">Name</th>
                                  <th className="border-b border-border px-3 py-2 font-semibold text-ink-muted">In</th>
                                  <th className="border-b border-border px-3 py-2 font-semibold text-ink-muted">Type</th>
                                  <th className="border-b border-border px-3 py-2 font-semibold text-ink-muted">Required</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border bg-white">
                                {op.parameters.map((p) => (
                                  <tr key={`${p.in}-${p.name}`}>
                                    <td className="px-3 py-2 font-mono font-medium text-ink">{p.name}</td>
                                    <td className="px-3 py-2 text-ink-muted">{p.in}</td>
                                    <td className="px-3 py-2 font-mono text-ink-muted">{formatType(doc, p.schema)}</td>
                                    <td className="px-3 py-2 text-ink-muted">{p.required ? "Yes" : "Optional"}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : null}

                      {reqSchema ? (
                        <div className="space-y-1.5">
                          <p className="text-xs font-bold uppercase tracking-wider text-ink-subtle">
                            Request body {op.requestBody?.required ? "(required)" : "(optional)"}
                          </p>
                          <SchemaProperties doc={doc} schema={reqSchema} />
                        </div>
                      ) : null}

                      {responses.length > 0 ? (
                        <div className="space-y-1.5">
                          <p className="text-xs font-bold uppercase tracking-wider text-ink-subtle">Responses</p>
                          <ul className="space-y-1.5 text-xs">
                            {responses.map(([status, resp]) => (
                              <li key={status} className="flex items-center gap-2.5 rounded-lg border border-border bg-white px-3 py-2">
                                <span className="rounded bg-sunken px-2 py-0.5 font-mono font-semibold text-ink">{status}</span>
                                <span className="text-ink-muted">{resp.description ?? "Response"}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
