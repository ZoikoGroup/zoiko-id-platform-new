import { server } from "@/server/bff";

export const dynamic = "force-dynamic";

/** Problems the platform team chose to tell users about, relayed from the cell's public GET /public/status/v1/notices. No session, no tenant data. */
export async function GET() {
  const { env } = server();
  try {
    const res = await fetch(`${env.cellApiUrl.replace(/\/$/, "")}/public/status/v1/notices`, { cache: "no-store", headers: { accept: "application/json" } });
    return new Response(await res.text(), { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return Response.json({ items: [] }, { status: 503 });
  }
}
