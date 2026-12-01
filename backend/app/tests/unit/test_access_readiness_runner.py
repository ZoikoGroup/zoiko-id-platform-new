"""The separate runner without a database: its facts encoding, its claim lease, and the promise that it holds no database code (design item 4; CR-179)."""

from __future__ import annotations

import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from zid_platform.modules.access_readiness.application.facts_codec import (
    decode_agents,
    decode_mandates,
    encode_all,
)
from zid_platform.modules.access_readiness.domain.rules import (
    AgentFacts,
    MandateFacts,
    agent_facts_digest,
    evaluate_run,
    facts_digest,
)

NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)


def mandate(**kw: object) -> MandateFacts:
    base: dict[str, object] = {
        "mandate_id": "m1",
        "status": "ACTIVE",
        "valid_to": NOW - timedelta(days=2),
        "assigned_actions": frozenset({"a.read", "b.write"}),
        "assigned_tools": frozenset({"t1"}),
        "grant_found": True,
        "approved_actions": frozenset({"a.read"}),
        "evidence_ref": "ev1",
        "sponsor_required": True,
        "sponsor_ref": "s1",
        "sponsor_active": True,
        "executor_ref": "e1",
        "executor_kind": "AGENT",
        "executor_active": True,
        "executor_allowed_actions": frozenset({"a.read"}),
    }
    return MandateFacts(**{**base, **kw})  # type: ignore[arg-type]


def test_the_facts_round_trip_exactly_so_the_runner_and_the_cell_judge_the_same_thing() -> None:
    mandates = [mandate(), mandate(mandate_id="m2", valid_to=None, assigned_actions=None)]
    agents = [
        AgentFacts("ag1", "ACTIVE", True, NOW + timedelta(days=1), True, 1, True, False),
        AgentFacts("ag2", "SUSPENDED"),
    ]
    again_m = decode_mandates(encode_all(mandates), more=True)
    again_a = decode_agents(encode_all(agents), more=False)
    assert list(again_m) == mandates and list(again_a) == agents
    assert again_m.more is True and again_a.more is False  # an incomplete read stays incomplete
    assert facts_digest(again_m) == facts_digest(mandates)
    assert agent_facts_digest(again_a) == agent_facts_digest(agents)
    window = timedelta(days=14)
    here = evaluate_run(
        mandates, NOW, window, rule_set_version="daara-rules/3", reviewer_ref="r", agents=agents
    )
    there = evaluate_run(
        list(again_m),
        NOW,
        window,
        rule_set_version="daara-rules/3",
        reviewer_ref="r",
        agents=list(again_a),
    )
    assert here.result_digest == there.result_digest  # what makes the cell's recomputation possible


def test_a_field_this_version_does_not_know_is_ignored_never_trusted() -> None:
    raw = encode_all([mandate()])
    raw[0]["something_new"] = "ignored"
    assert list(decode_mandates(raw)) == [mandate()]


def test_the_runner_process_holds_no_database_code_and_reads_no_database_setting() -> None:
    probe = (
        "import sys; import zid_platform.entrypoints.access_readiness_runner; "
        "print(sorted(m for m in ('sqlalchemy', 'asyncpg', 'zid_db', 'psycopg', 'psycopg2') if m in sys.modules))"
    )
    done = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, check=True)
    assert done.stdout.strip() == "[]", (
        done.stdout
    )  # nothing that could open a database connection is even loaded
    here = Path(__file__).resolve().parents[2] / "src" / "zid_platform"
    for source in (
        here / "entrypoints" / "access_readiness_runner.py",
        *sorted((here / "access_readiness_runner").glob("*.py")),
    ):
        text = source.read_text(encoding="utf-8")
        assert "DATABASE" not in text.upper().replace("NO DATABASE", "").replace(
            "NO DATABASE CODE", ""
        ), source.name
