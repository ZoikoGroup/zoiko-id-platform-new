"""With passkeys optional, any sign-in meets a requirement for a strong one; otherwise the real level stands."""

from __future__ import annotations

import pytest
from zid_platform.passkey_policy import assurance_level


def test_optional_passkeys_raise_a_signed_in_caller_only(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ZID_STEP_UP_ENFORCEMENT", "off")
    assert [assurance_level(n) for n in (0, 1, 2, 3)] == [0, 2, 2, 3]


@pytest.mark.parametrize("mode", ["shadow", "enforce", ""])
def test_otherwise_the_level_is_unchanged(monkeypatch: pytest.MonkeyPatch, mode: str) -> None:
    monkeypatch.setenv("ZID_STEP_UP_ENFORCEMENT", mode)
    assert [assurance_level(n) for n in (0, 1, 2, 3)] == [0, 1, 2, 3]
