"""CR-214 steps A2, A5: the advertised sign-in and sign-out endpoints can move to the console (where the
sign-in cookie lives); the issuer does not."""

from __future__ import annotations

from zid_platform.modules.session.application.oauth_server import metadata

ISSUER = "https://api.example.test"
CONSOLE = "https://app.example.test"


def test_only_the_browser_endpoints_move() -> None:
    plain = metadata(ISSUER, oidc=True)
    assert plain["authorization_endpoint"] == ISSUER + "/oauth2/authorize"
    assert plain["end_session_endpoint"] == ISSUER + "/connect/endsession"
    moved = metadata(ISSUER, oidc=True, authorization_endpoint=CONSOLE + "/oauth2/authorize")
    assert moved == {
        **plain,
        "authorization_endpoint": CONSOLE + "/oauth2/authorize",
        "end_session_endpoint": CONSOLE + "/connect/endsession",
    }
