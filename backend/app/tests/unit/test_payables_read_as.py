"""CR-195: a member given approval rights reads what they approve, and only that.

`_read_as` picks the action the policy decision point is asked about: `payables.read` when the person holds it, else the approval right they hold that lets them see this.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

import pytest
from zid_platform.modules.machine.api import payables as api


def _ask(
    monkeypatch: pytest.MonkeyPatch, held: frozenset[str] | None, also: tuple[str, ...]
) -> str:
    async def covered(conn: Any, person: str) -> frozenset[str] | None:
        return held

    monkeypatch.setattr(api, "covered_actions", covered)
    caller = SimpleNamespace(ctx=SimpleNamespace(principal_id="p"))
    return asyncio.run(api._read_as(None, caller, "payables.read", also))  # type: ignore[arg-type]


def test_someone_who_can_read_payables_is_asked_about_reading(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert (
        _ask(monkeypatch, frozenset({"payables.read", "invoice.approve"}), api.BILL_READERS)
        == "payables.read"
    )
    assert (
        _ask(monkeypatch, None, api.BILL_READERS) == "payables.read"
    )  # a grant that covers every action


def test_a_member_with_an_approval_right_is_asked_about_that_right(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert _ask(monkeypatch, frozenset({"invoice.approve"}), api.BILL_READERS) == "invoice.approve"
    assert _ask(monkeypatch, frozenset({"payment.release"}), api.BILL_READERS) == "payment.release"
    assert (
        _ask(monkeypatch, frozenset({"purchase.approve"}), api.ORDER_READERS) == "purchase.approve"
    )


def test_a_right_for_something_else_gives_no_view_of_this(monkeypatch: pytest.MonkeyPatch) -> None:
    # approving purchases does not let anyone read bills: the original read is asked about, and refused
    assert _ask(monkeypatch, frozenset({"purchase.approve"}), api.BILL_READERS) == "payables.read"
    assert _ask(monkeypatch, frozenset(), api.BATCH_READERS) == "payables.read"


def test_a_route_with_no_alternatives_is_not_changed(monkeypatch: pytest.MonkeyPatch) -> None:
    assert (
        _ask(monkeypatch, frozenset({"invoice.approve"}), ()) == "payables.read"
    )  # suppliers, settings, bank changes
