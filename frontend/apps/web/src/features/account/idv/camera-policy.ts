/** The browser fixes a page's Permissions-Policy when the page is first loaded from the server. Moving here from another screen without a full load (a link inside the app) keeps the earlier page's policy,
 * and on every other page the camera is blocked, so the camera is refused even though the person allowed it in the browser. Only a full load picks up this page's own policy. */
type PolicyDoc = Document & { permissionsPolicy?: { allowsFeature(name: string): boolean }; featurePolicy?: { allowsFeature(name: string): boolean } };

/** True only when the browser says this document may not use the camera. A browser that cannot say gives false: nothing is reloaded for a guess. */
export function cameraBlockedByPolicy(doc: Document = document): boolean {
  const d = doc as PolicyDoc;
  const policy = d.permissionsPolicy ?? d.featurePolicy;
  if (!policy) return false;
  try {
    return !policy.allowsFeature("camera");
  } catch {
    return false;
  }
}

const MARK = "_cp";

/** Reloads this page once, from the server, when the camera is blocked by a policy left over from the page the person came from. Returns true when it started the reload.
 * The "only once" memory is a mark in the address (browser storage is not used for this): the reload goes to the same page with the mark, and a page that carries the mark is never reloaded again. */
export function reloadForCameraPolicy(doc: Document = document, win: Window = window): boolean {
  const url = new URL(win.location.href);
  const marked = url.searchParams.has(MARK);
  if (!cameraBlockedByPolicy(doc)) {
    if (marked) {
      url.searchParams.delete(MARK);
      win.history.replaceState(win.history.state, "", `${url.pathname}${url.search}${url.hash}`); // the camera works now: tidy the address
    }
    return false;
  }
  if (marked) return false; // already tried once: do not loop
  url.searchParams.set(MARK, "1");
  win.location.replace(url.toString()); // a full load from the server, so this page's own policy applies
  return true;
}
