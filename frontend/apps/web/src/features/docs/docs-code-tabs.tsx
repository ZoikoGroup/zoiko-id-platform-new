"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

import type { Example } from "./verify-api-docs";

const LANG_LABEL: Record<Example["lang"], string> = {
  curl: "curl",
  node: "Node.js",
  python: "Python",
};

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard may be unavailable in non-HTTPS contexts */
    }
  }

  return (
    <button
      type="button"
      onClick={() => void onCopy()}
      aria-label={copied ? "Copied" : "Copy code"}
      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:bg-slate-700/70 hover:text-white"
    >
      {copied ? <Check aria-hidden="true" className="size-3.5 text-emerald-400" /> : <Copy aria-hidden="true" className="size-3.5" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

export function SingleCodeBlock({ code, label = "JSON" }: { code: string; label?: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a] text-slate-100 shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-3.5 py-2">
        <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-slate-400">{label}</span>
        <CopyButton text={code} />
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function CodeTabs({ examples }: { examples: Example[] }) {
  const [active, setActive] = useState<Example["lang"]>(examples[0]?.lang ?? "curl");
  const current = examples.find((e) => e.lang === active) ?? examples[0];
  if (!current) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a] text-slate-100 shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-2.5 py-1.5">
        <div role="tablist" aria-label="Code language" className="flex items-center gap-1">
          {examples.map((ex) => {
            const selected = ex.lang === current.lang;
            return (
              <button
                key={ex.lang}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActive(ex.lang)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  selected
                    ? "bg-slate-800 text-white shadow-sm"
                    : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
                }`}
              >
                {LANG_LABEL[ex.lang]}
              </button>
            );
          })}
        </div>
        <CopyButton text={current.code} />
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed">
        <code>{current.code}</code>
      </pre>
    </div>
  );
}
