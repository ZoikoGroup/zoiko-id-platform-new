"""One operator runs the operator plane: the "a different person" rules yield, and only those (ZID_OPERATOR_MODE=direct)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime

import pytest
from zid_platform import single_operator
from zid_platform.modules.commercial.domain import finance as fin
from zid_platform.modules.commercial.domain import payment_ops as ops
from zid_platform.modules.commercial.domain.finance import FinanceError
from zid_platform.modules.screening.domain import coverage
from zid_platform.modules.screening.domain import disposition as disp


@pytest.fixture(autouse=True)
def _reset() -> Iterator[None]:
    single_operator.configure(False)
    yield
    single_operator.configure(False)


def _decide(**kw: object) -> None:
    args: dict[str, object] = {
        "required": ("CFO", "CONTROLLER"),
        "role": "CFO",
        "approver": "op-1",
        "requester": "op-1",
        "decided": {},
        "presented_hash": "h",
        "request_hash": "h",
    }
    args.update(kw)
    fin.check_decision(**args)  # type: ignore[arg-type]


def test_a_finance_request_is_not_signed_by_the_person_who_asked_unless_one_operator_runs_it() -> (
    None
):
    with pytest.raises(FinanceError) as e:
        _decide()
    assert e.value.code == "SELF_APPROVAL"
    single_operator.configure(True)
    _decide()  # the same person signs, and signs a second role too
    _decide(role="CONTROLLER", decided={"CFO": "op-1"})


def test_a_finance_request_still_needs_the_exact_snapshot_with_one_operator() -> None:
    single_operator.configure(True)
    with pytest.raises(FinanceError) as e:
        _decide(presented_hash="other")
    assert e.value.code == "SNAPSHOT_CHANGED"


def test_whoever_runs_a_finance_request_may_be_the_one_who_signed_it_with_one_operator() -> None:
    kw = {
        "state": fin.State.APPROVED,
        "approval_expires_at": datetime(2999, 1, 1, tzinfo=UTC),
        "now": datetime(2026, 1, 1, tzinfo=UTC),
        "executor": "op-1",
        "requester": "op-1",
        "approvers": ("op-1",),
    }
    with pytest.raises(FinanceError) as e:
        fin.check_execution(**kw)  # type: ignore[arg-type]
    assert e.value.code == "EXECUTOR_NOT_INDEPENDENT"
    single_operator.configure(True)
    fin.check_execution(**kw)  # type: ignore[arg-type]


def test_a_close_is_signed_by_one_person_in_both_places_only_with_one_operator() -> None:
    def sign() -> None:
        ops.check_close_signature(
            role="CFO",
            signer="op-1",
            already={"CONTROLLER": "op-1"},
            allowed=("CFO", "CONTROLLER"),
            presented="h",
            current="h",
            maker_roles=(),
        )

    with pytest.raises(ops.OpsError):
        sign()
    single_operator.configure(True)
    sign()


def test_the_counterparty_is_the_direct_approver_only_with_one_operator() -> None:
    assert single_operator.counterparty("op-1") == "op-1"
    single_operator.configure(True)
    assert single_operator.counterparty("op-1") == single_operator.DIRECT_APPROVER


def _proposal() -> disp.Proposal:
    return disp.Proposal(
        case_id="c-1",
        expected_revision=0,
        disposition=coverage.Disposition.PROHIBITED,
        action=disp.Action.REJECT,
        maker="op-1",
        maker_role=disp.Role.LEGAL,
        rationale="A listed party, confirmed against the source.",
        reason_codes=("LISTED",),
        evidence_refs=("ev-1",),
        policy_version="p1",
        legal_citation="Regulation 1",
        review_by=datetime(2999, 1, 1, tzinfo=UTC),
    )


def test_a_screening_decision_is_finalised_by_the_maker_only_with_one_operator() -> None:
    at = datetime(2026, 1, 1, tzinfo=UTC)
    with pytest.raises(disp.DispositionError) as e:
        disp.append([], _proposal(), checker="op-1", checker_role=disp.Role.LEGAL, at=at)
    assert e.value.code == "CHECKER_IS_THE_MAKER"
    out = disp.append(
        [], _proposal(), checker="op-1", checker_role=disp.Role.LEGAL, at=at, single_reviewer=True
    )
    assert out[-1].maker == out[-1].checker == "op-1"  # still named, still on the record


def test_a_screening_decision_still_names_a_checker_with_one_operator() -> None:
    with pytest.raises(disp.DispositionError) as e:
        disp.append(
            [],
            _proposal(),
            checker=None,
            checker_role=None,
            at=datetime(2026, 1, 1, tzinfo=UTC),
            single_reviewer=True,
        )
    assert e.value.code == "CHECKER_REQUIRED"
