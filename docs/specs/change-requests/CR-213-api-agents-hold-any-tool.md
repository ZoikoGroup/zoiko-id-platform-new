# CR-213: An API-bound agent may hold any tool by default

Date: 29 December 2026. Status: built, not independently reviewed. Requested by the product owner: agents are used for analysis and limited approvals, and people approve larger amounts.

## Change

- The default of `ZID_API_AGENT_TOOL_CEILING` is now `all` (it was `low`, CR-181). No server setting is needed; `low` still brings the old cap back.
- The console no longer says a tool "may be refused" when creating an agent.

## What this reverses

CR-094 kept the cap at risk class 1 until the Security owner answered section C of the API-agent decision pack (`docs/signoff/entitlements-owner-pack.md` item 25). That answer has not been recorded.

**Risk accepted:** an API client proves it holds a key, never what code runs behind it. With the cap gone, a stolen key can ask for any tool the agent holds, payment tools included.

## Unchanged

A tool with a side effect still needs a mandate; one that cannot be undone still needs a person's approval for the exact call; agent governance, policy, plan limits and the purchase and bill limits still apply.
An API agent calling a risk 2 or 3 tool **itself** is still refused for assurance level; the platform's own tools run from the console are not affected.
