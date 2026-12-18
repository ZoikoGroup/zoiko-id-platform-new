import type { Metadata } from "next";

import { OpenApiViewer, type OpenApiDoc } from "@/features/docs/openapi-viewer";
import { server } from "@/server/bff";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "OpenAPI Specification · Verify API",
  description: "Interactive OpenAPI reference for the Zoiko iD Verify API.",
};

async function loadSpec(): Promise<{ doc: OpenApiDoc; rawJson: string } | null> {
  const { env } = server();
  try {
    const res = await fetch(`${env.cellApiUrl.replace(/\/$/, "")}/v1/verify-api/openapi.json`, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const doc = (await res.json()) as OpenApiDoc;
    return { doc, rawJson: JSON.stringify(doc, null, 2) };
  } catch {
    return null;
  }
}

export default async function Page() {
  const loaded = await loadSpec();
  if (!loaded) {
    return (
      <div className="max-w-3xl space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-brand-700">API Reference</p>
        <h1 className="text-3xl font-extrabold tracking-tight text-ink">OpenAPI Specification</h1>
        <p role="status" className="text-sm text-ink-muted">
          The OpenAPI specification could not be loaded right now. You can try again shortly or{" "}
          <a className="text-brand-700 underline" href="/docs/verify-api/openapi.json" download="zoiko-verify-api.openapi.json">
            download the raw JSON file
          </a>
          .
        </p>
      </div>
    );
  }
  return <OpenApiViewer doc={loaded.doc} rawJson={loaded.rawJson} />;
}
