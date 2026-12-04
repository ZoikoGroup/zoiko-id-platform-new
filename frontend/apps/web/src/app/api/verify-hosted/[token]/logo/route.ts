import { validToken } from "@/features/verify-hosted/logic";
import { server } from "@/server/bff";

export const dynamic = "force-dynamic";

const MISSING = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

/** The company's approved logo for the person's page (CR-166). The person holds only the link; the cell answers one 404 for a wrong link, no logo and a logo not yet approved, and the page then shows
 * the company's name as text. Only a JPEG from the cell is passed on, never anything else, and never with a content type the cell did not set to an image. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!validToken(token)) return MISSING();
  const { env } = server();
  try {
    const res = await fetch(`${env.cellApiUrl.replace(/\/$/, "")}/v1/verify-api/hosted/${token}/logo`, { headers: { accept: "image/jpeg" }, cache: "no-store" });
    if (res.status !== 200 || !(res.headers.get("content-type") ?? "").startsWith("image/jpeg")) return MISSING();
    return new Response(await res.arrayBuffer(), {
      status: 200,
      headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" },
    });
  } catch {
    return MISSING();
  }
}
