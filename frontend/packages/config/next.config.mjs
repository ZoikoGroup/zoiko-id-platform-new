// Shared Next.js settings for every Zoiko iD app (DEC-H1, ZID-UX-001 §29).
// The nonce-based Content-Security-Policy is set per request in each app's `src/proxy.ts`;
// the static headers below never vary.

/** Headers that apply to every response, including static assets. */
export const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
];

/** The camera stays blocked everywhere (`camera=()` above). A page that photographs a document or a face names itself in `cameraPaths`, and only that page may ask for
 * the camera, and only for its own origin: never an embedded frame. The browser still asks the person, every time it is not already allowed. */
export const cameraHeader = { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" };

/** Where a company's own page may show the verification inside its page (CR-186). The page itself is framed only by the origins that company registered: the proxy sets `frame-ancestors` per request from the
 * application's registered origins, and `none` for anyone else, so the blanket `X-Frame-Options: DENY` is left off these two paths only (it would block the registered page too). */
const FRAMEABLE = "verify/session/";
const SCRIPT = "embed/";
const withoutFrameDeny = securityHeaders.filter((h) => h.key !== "X-Frame-Options");
/** The small script a company's page loads: it must be loadable from another origin, and nothing else about it is relaxed. */
const scriptHeaders = withoutFrameDeny.map((h) => (h.key === "Cross-Origin-Resource-Policy" ? { key: h.key, value: "cross-origin" } : h));

/**
 * @param {{ extra?: import("next").NextConfig, cameraPaths?: string[], embedPaths?: boolean }} [opts]
 * @returns {import("next").NextConfig}
 */
export function zoikoNextConfig(opts = {}) {
  return {
    reactStrictMode: true,
    poweredByHeader: false,
    output: "standalone",
    transpilePackages: ["@zoiko/ui", "@zoiko/api-client", "@zoiko/auth-bff"],
    async headers() {
      // Next applies the rules in order and the last value of a header wins, so the camera rules come after the general one.
      return [
        ...(opts.embedPaths
          ? [
              { source: `/((?!${FRAMEABLE}|${SCRIPT}).*)`, headers: securityHeaders },
              { source: `/${FRAMEABLE}:token*`, headers: withoutFrameDeny },
              { source: `/${SCRIPT}:file*`, headers: scriptHeaders },
            ]
          : [{ source: "/:path*", headers: securityHeaders }]),
        ...(opts.cameraPaths ?? []).map((source) => ({ source, headers: [cameraHeader] })),
      ];
    },
    ...opts.extra,
  };
}
