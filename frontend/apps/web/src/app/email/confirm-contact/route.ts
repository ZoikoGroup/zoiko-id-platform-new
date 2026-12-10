import { server } from "@/server/bff";

export const dynamic = "force-dynamic";

/** The page behind the link in the "Confirm this address" email (ZID-EM-167). The person who owns the address may have no Zoiko iD account, so this is public: it relays only to the cell's
 * `/email/confirm-contact`, which checks the signed, expiring token itself. A GET shows the page and changes nothing; only the button (POST) confirms. */
const TOKEN = /^[A-Za-z0-9_-]{16,512}$/;

const shell = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>` +
  `<body style="font-family:Arial,sans-serif;max-width:480px;margin:48px auto;padding:0 16px"><h1>${title}</h1>${body}</body></html>`;

const html = (status: number, title: string, body: string): Response =>
  new Response(shell(title, body), { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

const invalid = (): Response => html(400, "This link is not valid", "<p>The link has expired or was already replaced. Ask the administrator to send a new confirmation email.</p>");

function token(req: Request): string | null {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  return TOKEN.test(t) ? t : null;
}

async function relay(method: "GET" | "POST", t: string): Promise<Response> {
  return fetch(`${server().env.cellApiUrl}/email/confirm-contact?t=${encodeURIComponent(t)}`, { method, cache: "no-store" });
}

export async function GET(req: Request): Promise<Response> {
  const t = token(req);
  if (!t) return invalid();
  const r = await relay("GET", t);
  if (!r.ok) return invalid();
  return html(
    200,
    "Confirm this address",
    `<p>An administrator added this address to receive Zoiko iD notices for their organization. Confirm it only if you expect these notices.</p>` +
      `<form method="post" action="/email/confirm-contact?t=${encodeURIComponent(t)}"><button type="submit" style="padding:10px 18px">Confirm this address</button></form>`,
  );
}

export async function POST(req: Request): Promise<Response> {
  const t = token(req);
  if (!t) return invalid();
  const r = await relay("POST", t);
  if (!r.ok) return invalid();
  return html(200, "Address confirmed", "<p>Thank you. This address will now receive the notices it was added for. You can close this page.</p>");
}
