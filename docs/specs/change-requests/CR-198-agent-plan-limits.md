# CR-198: Agent plan limits shown and enforced

Status: built. Owner instruction, 18 December 2026.

## Changes

- The public platform plan table states the agents each plan includes (Business 5, Scale 25, Enterprise by contract, none below Business) and whether agent governance is included (Scale and above).
- `GET /v1/catalog` returns `included_count` for each capability.
- The local production rehearsal and the VM deployment set `ZID_AGENT_PLAN_ENFORCEMENT=enforce` by default. A company below Business can no longer register an agent there.
- The three pricing sections say they are separate.

## Still open (Commercial and Finance)

- The agent numbers are the starting values of commercial_0047.
- The Developer plan includes 0 machine grants and has no price for more.
- Plan names are shared between the three price structures.
- The catalogue marks Developer agent identities as sandbox only, but the capability bands refuse them when enforced; the page follows the enforced rule.
