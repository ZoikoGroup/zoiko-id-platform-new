import { SIGN_IN_SECTIONS } from "./sign-in-docs";
import { TOOL_SERVER_SECTIONS } from "./tool-server-docs";
import { SECTIONS as VERIFY_API_SECTIONS } from "./verify-api-docs";
import { WEBHOOK_SECTIONS } from "./webhooks-docs";

export type DocsNavItem = {
  href: string;
  label: string;
  description: string;
  category: "Guides" | "API & Reference" | "Resources";
  sections?: { id: string; title: string }[];
};

export const DOCS_NAV_ITEMS: DocsNavItem[] = [
  {
    href: "/docs/verify-api",
    label: "Verify API",
    description: "Check your customers from your server: quickstart, sandbox, decisions, embedded checks, errors and going live.",
    category: "API & Reference",
    sections: VERIFY_API_SECTIONS.map((s) => ({ id: s.id, title: s.title })),
  },
  {
    href: "/docs/webhooks",
    label: "Webhooks",
    description: "Receive verification results on your server and verify HTTP message signatures, retries and event types.",
    category: "Guides",
    sections: WEBHOOK_SECTIONS.map((s) => ({ id: s.id, title: s.title })),
  },
  {
    href: "/docs/sign-in",
    label: "Sign in with Zoiko iD",
    description: "Let people sign in to your product with OpenID Connect and authorization code with PKCE.",
    category: "Guides",
    sections: SIGN_IN_SECTIONS.map((s) => ({ id: s.id, title: s.title })),
  },
  {
    href: "/docs/tool-servers",
    label: "Tool servers for AI agents",
    description: "Host a tool an AI agent calls and redeem one-use action grants safely.",
    category: "Guides",
    sections: TOOL_SERVER_SECTIONS.map((s) => ({ id: s.id, title: s.title })),
  },
  {
    href: "/docs/verify-api/trust",
    label: "Trust statements",
    description: "What Zoiko iD says publicly about checks, their evidence basis, and what is not claimed.",
    category: "Resources",
  },
  {
    href: "/docs/verify-api/openapi",
    label: "OpenAPI description",
    description: "Interactive API reference and downloadable OpenAPI contract for every Verify API endpoint.",
    category: "API & Reference",
  },
  {
    href: "/pricing",
    label: "Pricing",
    description: "Plans and per-check pricing before requesting production access.",
    category: "Resources",
  },
];

export type SearchEntry = {
  href: string;
  title: string;
  subtitle: string;
  group: string;
};

export const DOCS_SEARCH_ENTRIES: SearchEntry[] = [
  {
    href: "/docs",
    title: "Developer documentation home",
    subtitle: "Overview, five-step quickstart, guides and requirements.",
    group: "Home",
  },
  ...DOCS_NAV_ITEMS.flatMap((item) => [
    {
      href: item.href,
      title: item.label,
      subtitle: item.description,
      group: item.category,
    },
    ...(item.sections ?? []).map((sec) => ({
      href: `${item.href}#${sec.id}`,
      title: sec.title,
      subtitle: `${item.label} section`,
      group: item.label,
    })),
  ]),
];
