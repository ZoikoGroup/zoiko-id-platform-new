"""What the runner does with one run: claim it, read each kind, apply the rules, say what it found.

The rules are the same pure engine the cell runs (`evaluate_run`), applied to exactly the records the cell served, at the clock the cell fixed when it claimed the run. The cell
recomputes the result from what it served and refuses a different one, so the runner cannot add, hide or change a finding.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

from zid_platform.access_readiness_runner.client import CellClient, RunnerHttpError
from zid_platform.modules.access_readiness.application.facts_codec import (
    decode_agents,
    decode_mandates,
)
from zid_platform.modules.access_readiness.domain.rules import (
    DEFAULT_WARNING_WINDOW_DAYS,
    RULE_SET_VERSION,
    evaluate_run,
)

log = logging.getLogger("zid.access_readiness_runner")


def run_once(client: CellClient, *, reviewer_ref: str) -> dict[str, Any]:
    """One pass: ask for a run; if there is one, do it. Returns what happened (a refusal the cell explains is an answer, not an error)."""
    claimed = client.claim()
    if not claimed.get("claimed"):
        return {"did": "nothing", "run": claimed.get("run")}
    run_id = str(claimed["run_id"])
    if claimed["rule_set_version"] != RULE_SET_VERSION:
        # this runner does not hold the rules the run was queued under: say so, and the cell fails the run instead of accepting a guess
        outcome = client.result(
            run_id, rule_set_version=RULE_SET_VERSION, result_digest="sha256:" + "0" * 64
        )
        return {"did": "refused_rule_set", "outcome": outcome}
    facts = decode_mandates([])
    agent_facts = decode_agents([])
    for kind in claimed["kinds"]:
        client.heartbeat(run_id)  # also renews the run's five minute credential
        permission = client.grant(
            run_id, kind
        )  # asked for, then presented: the cell refuses a read that arrives without it
        served = client.read(run_id, kind, permission.get("grant"))
        if served.get("ended"):
            return {"did": "run_ended", "run": served.get("run")}
        if kind == "mandates":
            facts = decode_mandates(served["records"], more=bool(served["more"]))
        else:
            agent_facts = decode_agents(served["records"], more=bool(served["more"]))
    kept = client.heartbeat(run_id)
    if not kept.get("continue", False):
        return {"did": "run_ended", "run": kept.get("run")}
    incomplete = tuple(
        reason
        for reason, more in (
            ("MORE_MANDATES_THAN_THE_LIMIT", getattr(facts, "more", False)),
            ("MORE_AGENTS_THAN_THE_LIMIT", getattr(agent_facts, "more", False)),
        )
        if more
    )
    found = evaluate_run(
        facts,
        datetime.fromisoformat(claimed["as_of"]),
        timedelta(days=int(claimed["warning_window_days"]) or DEFAULT_WARNING_WINDOW_DAYS),
        rule_set_version=claimed["rule_set_version"],
        reviewer_ref=reviewer_ref,
        agents=agent_facts,
        incomplete=incomplete,
    )
    outcome = client.result(
        run_id, rule_set_version=found.rule_set_version, result_digest=found.result_digest
    )
    return {"did": "ran", "run_id": run_id, "outcome": outcome}


__all__ = ["CellClient", "RunnerHttpError", "run_once"]
