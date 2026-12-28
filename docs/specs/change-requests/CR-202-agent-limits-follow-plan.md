# CR-202 — Company-wide agent limits follow the plan

27 December 2026, owner instruction: every agent a plan includes can run.

| Limit per company | Before (default, maximum) | Now |
|---|---|---|
| Agents running at once | 2, 5 | the plan's agent number (Business 5, Scale 25) |
| Runs a day | 20, 100 | 5 for each agent |
| Records a day | 300, 2000 | 60 for each agent up to 5 agents, 80 above |

Per-agent limits are unchanged. A company baseline can hold the company lower. Where the plan's number is
not known, the old defaults apply. A baseline saved before this change keeps its saved numbers.

This replaces the section 06 pilot values of ZID-AG-WF-002 for these three limits. 25 concurrent runs for one
company has not been load tested.
