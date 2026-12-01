"""The per-plan limits on the access readiness agent (config/entitlements/agent-run-limits.yaml; CR-178)."""

from __future__ import annotations

import pytest
from zid_platform.modules.access_readiness.application.quota import Limits
from zid_platform.modules.commercial.domain.bands import BandError
from zid_platform.modules.commercial.domain.catalogue import PLAN_CODES
from zid_platform.modules.commercial.infrastructure import bands


def test_the_shipped_file_is_valid_unconfirmed_and_only_names_known_plans() -> None:
    limits = bands.agent_run_limits()
    assert set(limits) <= set(PLAN_CODES)
    assert (
        bands.agent_run_limits_status() == "ENGINEERING_DEFAULT"
    )  # nobody in Commercial or Finance has signed these numbers
    assert (
        limits["BUSINESS"]["runs_per_day"] == 4
        and limits["SCALE"]["runs_per_day"] > limits["BUSINESS"]["runs_per_day"]
    )
    assert (
        limits["LAUNCH"] == {} and limits["ENTERPRISE"] == {}
    )  # no agent identities on Launch; Enterprise is by contract


def test_a_bad_file_does_not_load(
    tmp_path: pytest.TempPathFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = tmp_path / "entitlements"  # type: ignore[operator]
    root.mkdir()
    for text in (
        "plans:\n  GOLD:\n    runs_per_day: 1\n",  # an unknown plan
        "plans:\n  BUSINESS:\n    runs_per_hour: 1\n",  # an unknown limit
        "plans:\n  BUSINESS:\n    runs_per_day: 0\n",  # not above zero
        "plans:\n  BUSINESS:\n    runs_per_day: true\n",  # not a number
    ):
        (root / "agent-run-limits.yaml").write_text(text, encoding="utf-8")
        monkeypatch.setattr(bands, "CONFIG", tmp_path)  # type: ignore[arg-type]
        bands.agent_run_limits.cache_clear()
        with pytest.raises(BandError):
            bands.agent_run_limits()
    bands.agent_run_limits.cache_clear()


def test_a_plan_limit_tightens_but_never_loosens() -> None:
    own = Limits(runs_per_day=10, runs_per_month=None, proposals_per_run=5, open_proposals=None)
    plan = {"runs_per_day": 4, "runs_per_month": 60, "proposals_per_run": 25, "open_proposals": 200}
    t = own.tightened(plan)
    assert (t.runs_per_day, t.runs_per_month, t.proposals_per_run, t.open_proposals) == (
        4,
        60,
        5,
        200,
    )
    assert Limits().tightened({}) == Limits()  # no plan limit and no company limit: none
    assert own.tightened({}).runs_per_day == 10
