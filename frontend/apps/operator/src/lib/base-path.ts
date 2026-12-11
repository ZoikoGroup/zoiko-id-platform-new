/** The Operator Console is served under this path on the customer host (https://id.<domain>/operator/...), so it never needs its own hostname.
 * It must equal `basePath` in next.config.mjs. Next adds it to its own links, redirects and router calls; the plain `fetch`, `window.location`
 * and `<a href>` uses in this app go through `withBase`. Paths the app keeps (`returnTo`, the stored sign-in return) are base-less: `stripBase` removes it. */
export const BASE_PATH = "/operator";

/** `/x` becomes `/operator/x`. Only a root-relative path; anything already under the base is left as it is. */
export function withBase(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  return path === BASE_PATH || path.startsWith(`${BASE_PATH}/`) || path.startsWith(`${BASE_PATH}?`) ? path : `${BASE_PATH}${path}`;
}

/** `/operator/x` becomes `/x`; `/operator` becomes `/`. A path outside the base is returned unchanged. */
export function stripBase(path: string): string {
  if (path === BASE_PATH) return "/";
  if (path.startsWith(`${BASE_PATH}/`) || path.startsWith(`${BASE_PATH}?`)) return path.slice(BASE_PATH.length) || "/";
  return path;
}
