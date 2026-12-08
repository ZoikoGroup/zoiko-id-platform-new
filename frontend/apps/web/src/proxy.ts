import { buildCsp, createNonce } from "@zoiko/auth-bff/csp";
import { NextResponse, type NextRequest } from "next/server";

import { embedParent, SESSION_PAGE } from "@/features/verify-hosted/embed";

/** Per-request nonce-based Content-Security-Policy. No authorization logic lives here: the cell
 * authorizes every call; pages only decide what to render. */
export async function proxy(request: NextRequest) {
  const nonce = createNonce();
  // A company's verification page may be shown inside the page of the company that registered that page's address, and nowhere else (CR-186).
  const parent = SESSION_PAGE.test(request.nextUrl.pathname) ? await embedParent(request.nextUrl, process.env.ZID_CELL_API_URL ?? "") : null;
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV !== "production", ...(parent ? { frameAncestors: [parent] } : {}) });
  const headers = new Headers(request.headers);
  headers.delete("x-zid-embed-origin"); // never trust one sent by the caller
  if (parent) headers.set("x-zid-embed-origin", parent);
  headers.set("x-nonce", nonce);
  headers.set("x-zid-path", request.nextUrl.pathname + request.nextUrl.search);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api/|authn/|oauth2/|federation/|auth/|\\.well-known/|_next/static|_next/image|favicon.ico).*)",
      missing: [{ type: "header", key: "next-router-prefetch" }],
    },
  ],
};
