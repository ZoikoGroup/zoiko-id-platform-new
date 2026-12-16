import type { Section } from "./verify-api-docs";

/** The tool server guide: how a service that hosts a tool an AI agent calls accepts the platform's one-use action grant.
 * Source: docs/sdk/tool-server-sdk.md and the redeem route (machine/api/tool_calls.py). */

const lines = (...l: string[]): string => l.join("\n");

export const TOOL_SERVER_SECTIONS: Section[] = [
  {
    id: "overview",
    title: "What a tool server is",
    blocks: [
      { kind: "p", text: "When an AI agent acts for a company, it does not call your tool directly with a standing key. The platform gives it a short-lived, single-use action grant for one call, and the agent sends that grant to your tool. Your tool server accepts the grant, checks it is for this call, and only then acts." },
      { kind: "list", items: [
        "A grant is approved for one exact set of arguments. If the arguments you would run differ by one character, the grant is refused.",
        "A grant lives about two minutes and works once.",
        "A grant is sent as Authorization: ActionGrant <token>. It is a signed token (ES256 or Ed25519) of type action-grant+jwt.",
      ] },
    ],
  },
  {
    id: "steps",
    title: "Three steps, in this order",
    blocks: [
      { kind: "list", items: [
        "1. Verify offline. Check the signature with the platform's published keys (pick the key by kid), the type, the audience (your own tool server id), the company, the expiry and that the arguments digest matches what you are about to run.",
        "2. Redeem once. POST the grant to /v1/machine/tool-grants:redeem with your own token. The platform marks it used and checks the delegation chain again. Verifying alone does not make a grant single-use; redeeming does.",
        "3. Act. Only after both steps succeeded.",
      ] },
      { kind: "code", caption: "The digest: canonical JSON (keys sorted, no spaces, UTF-8) of the same parsed arguments you then run, hashed with SHA-256 and written as sha256: followed by the hex digits.", examples: [
        { lang: "python", code: lines(
          "import hashlib, json",
          "",
          "def args_digest(arguments: dict) -> str:",
          "    canonical = json.dumps(arguments, sort_keys=True, separators=(',', ':'), ensure_ascii=False)",
          "    return 'sha256:' + hashlib.sha256(canonical.encode('utf-8')).hexdigest()",
        ) },
      ] },
      { kind: "note", tone: "warn", title: "Run what you checked", text: "Parse the request once, compute the digest from that parsed object, and run that same object. If you re-read the raw body for the action, the approved payload and the executed payload can differ." },
    ],
  },
  {
    id: "sdk",
    title: "The Python library",
    blocks: [
      { kind: "p", text: "zoiko-tool-server (sdks/python in the Zoiko iD repository) does steps 1 and 2 for you. ToolServer.accept(authorization_header, arguments) verifies and redeems, and raises GrantError with a code if anything is wrong. It is not on a package registry yet; ask your Zoiko iD contact for a build. A complete example server, invoice_tool_server.py, is in the library's examples folder." },
      { kind: "list", items: [
        "It does not rotate keys. Fetch the key list once, cache it, and fetch again on an unknown kid or on a schedule.",
        "It does not keep its own record of used grants: the platform's redeem is the only authority, so a local cache would be a second, weaker one.",
        "It does not retry redeem. After a timeout the grant is in an unknown state: ask the agent for a new grant.",
        "It does not decide policy. A valid grant says the platform allowed this one call; your own business rules still apply.",
        "It checks time only against the grant's own not-before and expiry, so keep your server clock in sync.",
      ] },
    ],
  },
  {
    id: "errors",
    title: "Refusal codes",
    blocks: [
      { kind: "table", head: ["Code", "Meaning"], rows: [
        ["TOOL_GRANT_MISSING", "No ActionGrant header."],
        ["TOOL_GRANT_INVALID", "Not a valid token: bad signature, wrong type, algorithm not allowed, unknown kid, or malformed."],
        ["TOOL_GRANT_AUDIENCE", "Issued for another tool server."],
        ["TOOL_GRANT_TENANT", "Issued for another company."],
        ["TOOL_GRANT_ARGUMENTS", "The arguments you would run differ from those approved."],
        ["TOOL_GRANT_EXPIRED", "Past its expiry (about two minutes)."],
        ["TOOL_GRANT_NOT_YET_VALID", "Before its not-before time."],
        ["TOOL_GRANT_MALFORMED", "Missing its id or its agent chain."],
        ["TOOL_GRANT_USED", "Already redeemed (HTTP 409): a replay."],
        ["TOOL_GRANT_REFUSED", "The platform refused to redeem it (HTTP 403 or another code)."],
        ["TOOL_GRANT_REDEEM_FAILED", "The platform could not be reached. Fail closed: do not act."],
      ] },
      { kind: "note", tone: "info", title: "When in doubt, do not act", text: "Every refusal, and any failure to reach the platform, means the tool must not run. Report the code back to the agent so it can ask for a new grant." },
    ],
  },
];
