import { validToken } from "./logic";

/** The verification page's path: /verify/session/<link>. Only this page can be shown inside a company's page. */
export const SESSION_PAGE = /^\/verify\/session\/([^/]+)$/;

/** The one address a page asks to be shown inside, in the form the browser reports it: scheme and host (and port), nothing else. Null for anything that is not that. */
export function cleanParent(value: string | null): string | null {
  if (!value || value.length > 200) return null;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
  if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) return null;
  return u.origin;
}

/** Whether the page may be shown inside `parent`: only when the company registered exactly that address on its application. The cell answers with the registered addresses for a valid link and with the
 * single "cannot be used" answer for any other, so a wrong link, a slow cell or an address that was not registered all end the same way: the page cannot be framed. */
export async function embedParent(url: URL, cellApiUrl: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  if (url.searchParams.get("embed") !== "1") return null;
  const parent = cleanParent(url.searchParams.get("parent"));
  const token = SESSION_PAGE.exec(url.pathname)?.[1] ?? "";
  if (!parent || !cellApiUrl || !validToken(token)) return null;
  try {
    const res = await fetcher(`${cellApiUrl.replace(/\/$/, "")}/v1/verify-api/hosted/${token}/frame-origins`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { origins?: unknown }; origins?: unknown };
    const origins = body.data?.origins ?? body.origins;
    return Array.isArray(origins) && origins.includes(parent) ? parent : null;
  } catch {
    return null;
  }
}
