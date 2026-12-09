import { federationFailureKey, isBrowserReturn } from "@/lib/federation-failure";
import { server } from "@/server/bff";

type Ctx = { params: Promise<{ path: string[] }> };

/** Same-origin relay of the cell's browser-facing /federation flows (see server/bff.ts allowlist). When the person's return from their provider fails, the sign-in page
 * explains it, instead of the browser being left on a raw JSON error. */
async function handle(req: Request, ctx: Ctx) {
  const { path } = await ctx.params;
  const encoded = path.map((p) => encodeURIComponent(p).replace(/%3A/gi, ":")).join("/");
  const res = await server().bff.passthrough(req, `/federation/${encoded}`);
  if (res.status < 400 || !isBrowserReturn(path)) return res;
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { error?: { code?: string } };
  return new Response(null, {
    status: 303,
    headers: { location: `/sign-in?error=${federationFailureKey(body.error?.code)}`, "cache-control": "no-store" },
  });
}

export const dynamic = "force-dynamic";
export { handle as GET, handle as POST };
