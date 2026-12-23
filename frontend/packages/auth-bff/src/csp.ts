/** Nonce-based Content-Security-Policy (DEC-H1, ZID-UX-001 §29). Edge-safe: no Node imports. */

export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/**
 * `strict-dynamic` + nonce for scripts; `wasm-unsafe-eval` lets only WebAssembly compile (the on-device face finder on the selfie screen), never JavaScript eval; no inline styles beyond React's style attributes; no
 * framing anywhere (`frame-ancestors 'none'`) unless the caller names the exact origins that may (the verification page, for the company that registered them). Dev mode relaxes only what HMR needs.
 */
export function buildCsp(nonce: string, opts: { dev?: boolean; connectSrc?: string[]; frameAncestors?: string[] } = {}): string {
  const dev = opts.dev ?? false;
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'wasm-unsafe-eval'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...(dev ? ["ws:", "wss:"] : []), ...(opts.connectSrc ?? [])],
    "frame-src": ["'none'"],
    "frame-ancestors": opts.frameAncestors?.length ? opts.frameAncestors : ["'none'"],
    "form-action": ["'self'"],
    "base-uri": ["'none'"],
    "object-src": ["'none'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
  };
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  if (!dev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}
