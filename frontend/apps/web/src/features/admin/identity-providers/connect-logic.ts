/** The "Connect your project" guide: for the tool a developer uses, what kind of app to register and what to do next.
 * Zoiko's own sign-in kits are Node (sdks/sign-in-node) and Python (sdks/sign-in-python). For other tools the guide lists the settings a standard
 * OpenID Connect library needs, and says so. */

export type ToolId = "react" | "nextjs" | "node" | "python" | "other";
export type Kind = "PUBLIC" | "CONFIDENTIAL";

export type Tool = { id: ToolId; label: string; kind: Kind; where: string; tested: boolean };

export const TOOLS: Tool[] = [
  { id: "react", label: "React (browser app)", kind: "PUBLIC", where: "Runs in the browser, so it cannot keep a private key.", tested: false },
  { id: "nextjs", label: "Next.js", kind: "CONFIDENTIAL", where: "Sign-in runs in your server routes, which can keep a private key.", tested: true },
  { id: "node", label: "Node.js server", kind: "CONFIDENTIAL", where: "Runs on your server, which can keep a private key.", tested: true },
  { id: "python", label: "Python", kind: "CONFIDENTIAL", where: "Runs on your server, which can keep a private key.", tested: true },
  { id: "other", label: "Another tool", kind: "CONFIDENTIAL", where: "Any tool with an OpenID Connect library.", tested: false },
];

export type GuideInput = { clientId: string; issuer: string; redirectUri: string; kind: Kind };
export type Guide = {
  steps: string[];
  code: { name: string; text: string } | null;
  settings: [string, string][];
  note: string | null;
};

const base = (s: string) => s.replace(/\/$/, "");

/** The settings every OpenID Connect library needs. Nothing here is secret. */
export function settingsFor(i: GuideInput): [string, string][] {
  return [
    ["Discovery address", `${base(i.issuer)}/.well-known/openid-configuration`],
    ["Client ID", i.clientId],
    ["Return address", i.redirectUri],
    ["Flow", "Authorization code with PKCE (S256)"],
    ["Proves itself with", i.kind === "PUBLIC" ? "PKCE only (no key, no secret)" : "A signed proof with your private key (private_key_jwt, ES256)"],
    ["Scopes", "openid, and email if you registered it"],
  ];
}

export function guideFor(tool: ToolId, i: GuideInput): Guide {
  const settings = settingsFor(i);
  const steps = ["Register the application here (New application), as the kind shown below.", "Download the connection file" + (i.kind === "CONFIDENTIAL" ? " and the private key." : ".")];
  if (tool === "node" || tool === "nextjs") {
    const where = tool === "nextjs" ? "route handlers (for example app/login/route.ts and app/callback/route.ts)" : "your server";
    return {
      steps: [...steps, `Add the sign-in kit (@zoiko/sign-in) to your project.`, `Call startSignIn and finishSignIn from ${where}. Keep the session value on your server.`],
      code: {
        name: "sign-in.js",
        text: [
          'import { ZoikoSignIn } from "@zoiko/sign-in";',
          "",
          'const zoiko = await ZoikoSignIn.fromFiles({ configFile: "zoiko-id-connection.json", privateKeyFile: "private-key.pem" });',
          "",
          "// 1. send the person to sign in",
          'const { url, session } = await zoiko.startSignIn({ scope: "openid email" });',
          "// keep `session` on your server, then redirect the browser to `url`",
          "",
          "// 2. when they come back to your return address",
          "const { claims, userinfo } = await zoiko.finishSignIn(callbackUrl, session);",
        ].join("\n"),
      },
      settings,
      note: "The sign-in kit is Zoiko's own and is in its first version. Its signed-key path has been tested against a stand-in server, not yet a live one.",
    };
  }
  if (tool === "python") {
    return {
      steps: [...steps, "Install the sign-in kit (zoiko-sign-in) in your project.", "Call start_sign_in and finish_sign_in from your login and callback routes. Keep the session value on your server."],
      code: {
        name: "sign_in.py",
        text: [
          "from zoiko_sign_in import ZoikoSignIn",
          "",
          'zoiko = ZoikoSignIn.from_files("zoiko-id-connection.json", "private-key.pem")',
          "",
          "# 1. send the person to sign in",
          'url, session = zoiko.start_sign_in(scope="openid email")',
          "# keep `session` on your server, then redirect the browser to `url`",
          "",
          "# 2. when they come back to your return address",
          "result = zoiko.finish_sign_in(callback_url, session)  # claims, userinfo, tokens",
        ].join("\n"),
      },
      settings,
      note: "The sign-in kit is Zoiko's own and is in its first version. Its signed-key path has been tested against a stand-in server, not yet a live one.",
    };
  }
  if (tool === "react") {
    return {
      steps: [...steps, "Install oidc-client-ts, a standard OpenID Connect library for browser apps.", "Create the manager with the settings below, call signinRedirect to start, and signinCallback on your return page."],
      code: {
        name: "auth.ts",
        text: [
          'import { UserManager } from "oidc-client-ts";',
          "",
          "export const auth = new UserManager({",
          `  authority: "${base(i.issuer)}",`,
          `  client_id: "${i.clientId}",`,
          `  redirect_uri: "${i.redirectUri}",`,
          '  response_type: "code",',
          '  scope: "openid email",',
          "});",
          "",
          "// start:   await auth.signinRedirect();",
          "// return:  const user = await auth.signinCallback();",
        ].join("\n"),
      },
      settings,
      note: "A standard library, not a Zoiko kit. We have not run this snippet against a live Zoiko iD yet, so check it with the test page before you rely on it.",
    };
  }
  return {
    steps: [...steps, "Choose an OpenID Connect library for your tool.", "Give it the settings below. Use the discovery address and let the library find the other addresses."],
    code: null,
    settings,
    note: "No Zoiko kit exists for this tool yet. Any standard OpenID Connect library should work with these settings; we have not tested one.",
  };
}
