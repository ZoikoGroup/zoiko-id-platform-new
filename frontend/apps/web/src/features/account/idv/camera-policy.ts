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

const FLAG = "zid:camera-policy-reload";

/** Reloads this page once, from the server, when the camera is blocked by a policy left over from the page the person came from. Returns true when it started the reload. */
export function reloadForCameraPolicy(doc: Document = document, win: Window = window): boolean {
  if (!cameraBlockedByPolicy(doc)) {
    win.sessionStorage.removeItem(FLAG);
    return false;
  }
  if (win.sessionStorage.getItem(FLAG)) return false; // already tried once: do not loop
  win.sessionStorage.setItem(FLAG, "1");
  win.location.reload();
  return true;
}
