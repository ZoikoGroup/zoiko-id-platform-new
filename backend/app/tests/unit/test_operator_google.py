"""Operator Console "Continue with Google": the settings, the browser-bound state cookie and the id-token checks."""

from __future__ import annotations

import pytest
from zid_errors import ZidError
from zid_platform.modules.authentication.api import operator_google as g

CFG = g.GoogleSettings(
    "client-123.apps.googleusercontent.com", "s3cret", "http://localhost:3100/cb"
)


def claims(**over: object) -> dict[str, object]:
    base: dict[str, object] = {
        "iss": "https://accounts.google.com",
        "aud": CFG.client_id,
        "exp": 2000.0,
        "nonce": "n-1",
        "email": " Operator@Zoikoid.COM ",
        "email_verified": True,
    }
    return base | over


def test_without_a_client_id_or_secret_google_is_off() -> None:
    assert g.google_settings(None, "x", None, "http://127.0.0.1:3100") is None
    assert g.google_settings("id", "", None, "http://127.0.0.1:3100") is None


def test_the_redirect_defaults_to_the_console_origin_with_localhost_for_a_loopback_ip() -> None:
    cfg = g.google_settings("id", "secret", None, "http://127.0.0.1:3100")
    assert cfg is not None
    assert cfg.redirect_uri == "http://localhost:3100/operator/authn/operator/google/callback"
    deployed = g.google_settings("id", "secret", None, "https://id.example.com/")
    assert deployed is not None
    assert deployed.redirect_uri == "https://id.example.com/operator/authn/operator/google/callback"


def test_a_plain_http_redirect_is_refused_unless_it_is_localhost() -> None:
    with pytest.raises(RuntimeError):
        g.google_settings("id", "secret", "http://id.example.com/cb", None)
    with pytest.raises(RuntimeError):
        g.google_settings("id", "secret", None, None)


def test_the_state_cookie_round_trips_and_expires() -> None:
    value = g.seal(CFG, {"s": "state", "e": 100.0})
    assert g.unseal(CFG, value, 50.0) == {"s": "state", "e": 100.0}
    assert g.unseal(CFG, value, 100.0) is None  # expired


def test_an_altered_or_foreign_state_cookie_is_refused() -> None:
    value = g.seal(CFG, {"s": "state", "e": 100.0})
    body, mac = value.split(".")
    assert g.unseal(CFG, f"{body}x.{mac}", 50.0) is None
    assert (
        g.unseal(CFG, f"{g.seal(CFG, {'s': 'evil', 'e': 100.0}).split('.')[0]}.{mac}", 50.0) is None
    )
    other = g.GoogleSettings(CFG.client_id, "another-secret", CFG.redirect_uri)
    assert g.unseal(other, value, 50.0) is None  # signed with a different secret
    for junk in (None, "", "nodot", "a.b.c"):
        assert g.unseal(CFG, junk, 50.0) is None


@pytest.mark.parametrize(
    ("given", "kept"),
    [
        ("/commercial", "/commercial"),
        (None, "/"),
        ("//evil.example", "/"),
        ("https://evil.example", "/"),
        ("/a\\b", "/"),
    ],
)
def test_return_to_stays_inside_the_console(given: str | None, kept: str) -> None:
    assert g.safe_return(given) == kept


def test_a_good_id_token_gives_the_lowercased_verified_email() -> None:
    assert g.check_claims(claims(), CFG, "n-1", 1000.0) == "operator@zoikoid.com"
    assert g.check_claims(
        claims(iss="accounts.google.com", aud=["x", CFG.client_id]), CFG, "n-1", 1000.0
    )


@pytest.mark.parametrize(
    "bad",
    [
        {"iss": "https://evil.example"},
        {"aud": "someone-elses-client"},
        {"exp": 999.0},
        {"nonce": "other"},
        {"email_verified": False},
        {"email": None},
    ],
)
def test_a_token_that_is_not_ours_or_not_verified_is_refused(bad: dict[str, object]) -> None:
    with pytest.raises(ZidError):
        g.check_claims(claims(**bad), CFG, "n-1", 1000.0)


def test_a_token_without_a_nonce_is_refused() -> None:
    token = claims()
    del token["nonce"]
    with pytest.raises(ZidError):
        g.check_claims(token, CFG, "n-1", 1000.0)
