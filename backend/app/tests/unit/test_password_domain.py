"""The password fallback's pure rules (ZID-AUTH-001 §15, §28): length, the hash, and the persisted lockout."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from zid_platform.modules.authentication.domain import password as pw
from zid_platform.modules.authentication.domain.authenticator import AuthnError

NOW = datetime(2026, 12, 3, 9, 0, tzinfo=UTC)


def test_a_new_password_is_twelve_to_one_hundred_twenty_eight_characters_and_not_blank() -> None:
    pw.check_new_password("a" * 12)
    pw.check_new_password("a" * 128)
    for bad, code in (
        ("a" * 11, "PASSWORD_TOO_SHORT"),
        ("a" * 129, "PASSWORD_TOO_LONG"),
        (" " * 20, "PASSWORD_TOO_SHORT"),
    ):
        with pytest.raises(AuthnError) as e:
            pw.check_new_password(bad)
        assert e.value.code == code


def test_the_hash_is_salted_scrypt_and_checks_only_the_right_password() -> None:
    one, two = (
        pw.hash_new_password("correct horse battery"),
        pw.hash_new_password("correct horse battery"),
    )
    assert one != two and one.startswith("scrypt$") and pw.valid_hash(one)
    assert "correct horse" not in one
    assert pw.verify_password("correct horse battery", one)
    assert not pw.verify_password("correct horse batterz", one)
    assert not pw.verify_password("correct horse battery", pw.DECOY_HASH)


def test_only_a_plausible_typed_password_is_worth_hashing() -> None:
    assert pw.shaped_for_check("x") and pw.shaped_for_check("x" * 128)
    assert not pw.shaped_for_check("") and not pw.shaped_for_check("x" * 129)


def test_five_misses_in_a_row_lock_for_fifteen_minutes_and_an_expired_lock_starts_over() -> None:
    failed, until = 0, None
    for expected in (1, 2, 3, 4):
        failed, until = pw.after_failure(failed, until, NOW)
        assert (failed, until) == (expected, None)
    failed, until = pw.after_failure(failed, until, NOW)
    assert failed == 5 and until == NOW + timedelta(minutes=15)
    assert pw.is_locked(until, NOW) and pw.is_locked(until, NOW + timedelta(minutes=14))
    assert not pw.is_locked(until, NOW + timedelta(minutes=15)) and not pw.is_locked(None, NOW)
    # the next miss after the lock lapsed is the first of a new run, not the sixth
    later = NOW + timedelta(minutes=16)
    assert pw.after_failure(5, until, later) == (1, None)


def test_a_password_session_is_low_assurance() -> None:
    assert pw.PASSWORD_AAL == 1 and pw.PASSWORD_AMR == ("pwd",)
    assert pw.AUTHENTICATION_CONTEXT == "native:password"
