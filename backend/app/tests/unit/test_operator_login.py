"""Operator Console login: which credential wins, and the rules for a new email and password."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from zid_errors import ZidError
from zid_platform.modules.authentication.application import operator_login as login
from zid_platform.modules.authentication.domain.operator_password import hash_password
from zid_platform.modules.authentication.infrastructure import operator_login_store as store

TENANT = str(uuid.uuid4())
PRINCIPAL = str(uuid.uuid4())
OTHER = str(uuid.uuid4())
pytestmark = pytest.mark.anyio

NOW = datetime(2026, 12, 14, tzinfo=UTC)
DEPLOYED = {
    "op@zoiko.test": {
        "principal_id": PRINCIPAL,
        "password_hash": hash_password("deployed-password-1"),
    },
    "other@zoiko.test": {
        "principal_id": OTHER,
        "password_hash": hash_password("other-password-123"),
    },
}


class FakeDb:
    """authn.operator_login in memory."""

    def __init__(self, rows: list[store.OperatorLogin] | None = None) -> None:
        self.rows = {r.principal_id: r for r in rows or []}
        self.saved: list[tuple[str, str]] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        async def by_email(_c: Any, _t: str, email: str) -> store.OperatorLogin | None:
            return next((r for r in self.rows.values() if r.email == email), None)

        async def by_principal(
            _c: Any, _t: str, p: str, *, lock: bool = False
        ) -> store.OperatorLogin | None:
            return self.rows.get(p)

        async def save(_c: Any, _t: str, p: str, email: str, hashed: str, now: datetime) -> None:
            self.rows[p] = store.OperatorLogin(p, email, hashed, now)
            self.saved.append((p, email))

        async def emit(*_a: Any, **_k: Any) -> None:
            return None

        monkeypatch.setattr(store, "by_email", by_email)
        monkeypatch.setattr(store, "by_principal", by_principal)
        monkeypatch.setattr(store, "save", save)
        monkeypatch.setattr(login, "emit", emit)


def own(email: str, password: str) -> store.OperatorLogin:
    return store.OperatorLogin(PRINCIPAL, email, hash_password(password), NOW)


async def test_the_configured_login_works_until_the_operator_sets_their_own(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    FakeDb().install(monkeypatch)
    found = await login.by_email(None, TENANT, " OP@zoiko.test ", DEPLOYED)  # type: ignore[arg-type]
    assert found is not None and found.source == "deployment" and found.changed_at is None


async def test_a_login_the_operator_set_replaces_the_configured_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    FakeDb([own("new@zoiko.test", "brand-new-password")]).install(monkeypatch)
    assert await login.by_email(None, TENANT, "op@zoiko.test", DEPLOYED) is None  # type: ignore[arg-type]
    found = await login.by_email(None, TENANT, "new@zoiko.test", DEPLOYED)  # type: ignore[arg-type]
    assert found is not None and found.source == "console" and found.principal_id == PRINCIPAL
    mine = await login.for_principal(None, TENANT, PRINCIPAL, DEPLOYED)  # type: ignore[arg-type]
    assert mine is not None and mine.email == "new@zoiko.test"


async def test_changing_the_password_keeps_the_email_and_drops_the_configured_login(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    db.install(monkeypatch)
    current = await login.for_principal(None, TENANT, PRINCIPAL, DEPLOYED)  # type: ignore[arg-type]
    assert current is not None
    assert await login.check_current(current, "deployed-password-1")
    await login.change_password(None, TENANT, current, "a-much-better-password", now=NOW)  # type: ignore[arg-type]
    after = await login.by_email(None, TENANT, "op@zoiko.test", DEPLOYED)  # type: ignore[arg-type]
    assert after is not None and after.source == "console"
    assert await login.check_current(after, "a-much-better-password")
    assert not await login.check_current(after, "deployed-password-1")


async def test_changing_the_email_moves_the_login(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    db.install(monkeypatch)
    current = await login.for_principal(None, TENANT, PRINCIPAL, DEPLOYED)  # type: ignore[arg-type]
    assert current is not None
    email = await login.change_email(
        None, TENANT, current, " New.Name@Zoiko.test ", DEPLOYED, now=NOW
    )  # type: ignore[arg-type]
    assert email == "new.name@zoiko.test"
    assert await login.by_email(None, TENANT, "op@zoiko.test", DEPLOYED) is None  # type: ignore[arg-type]
    moved = await login.by_email(None, TENANT, "new.name@zoiko.test", DEPLOYED)  # type: ignore[arg-type]
    assert moved is not None and await login.check_current(moved, "deployed-password-1")


@pytest.mark.parametrize("address", ["other@zoiko.test", "OTHER@zoiko.test"])
async def test_an_email_another_operator_uses_is_refused(
    monkeypatch: pytest.MonkeyPatch, address: str
) -> None:
    FakeDb().install(monkeypatch)
    current = await login.for_principal(None, TENANT, PRINCIPAL, DEPLOYED)  # type: ignore[arg-type]
    assert current is not None
    with pytest.raises(ZidError) as e:
        await login.change_email(None, TENANT, current, address, DEPLOYED, now=NOW)  # type: ignore[arg-type]
    assert e.value.code == "OPERATOR_EMAIL_TAKEN"


async def test_the_same_email_is_not_a_change(monkeypatch: pytest.MonkeyPatch) -> None:
    FakeDb().install(monkeypatch)
    current = await login.for_principal(None, TENANT, PRINCIPAL, DEPLOYED)  # type: ignore[arg-type]
    assert current is not None
    with pytest.raises(ZidError) as e:
        await login.change_email(None, TENANT, current, "OP@zoiko.test", DEPLOYED, now=NOW)  # type: ignore[arg-type]
    assert e.value.code == "OPERATOR_EMAIL_UNCHANGED"


@pytest.mark.parametrize("bad", ["", "nobody", "a@b", "a b@c.com", "<x>@c.com", "a@@c.com"])
def test_a_malformed_email_is_refused(bad: str) -> None:
    with pytest.raises(ZidError) as e:
        login.clean_email(bad)
    assert e.value.code == "OPERATOR_EMAIL_INVALID"


def test_the_new_password_rules() -> None:
    login.check_new_password("a-long-enough-password", "something-else-entirely")
    for bad, why in (
        ("short", "OPERATOR_PASSWORD_WEAK"),
        ("x" * 129, "OPERATOR_PASSWORD_WEAK"),
        ("same-password-123", "OPERATOR_PASSWORD_UNCHANGED"),
    ):
        with pytest.raises(ZidError) as e:
            login.check_new_password(bad, "same-password-123")
        assert e.value.code == why


def test_the_ports_hand_out_everything_the_profile_and_sign_in_routes_call() -> None:
    from zid_platform.modules.authentication import ports

    api = ports.operator_login()
    for name in (
        "Lockout",
        "by_email",
        "for_principal",
        "check_current",
        "spend_decoy",
        "check_new_password",
        "change_password",
        "change_email",
    ):
        assert getattr(api, name) is not None
    assert api.Lockout().locked_for("x@y.z", 0.0) == 0
