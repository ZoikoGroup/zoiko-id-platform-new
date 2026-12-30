"""CR-214 step A2: the advertised authorization endpoint can move to the console; the issuer does not."""

from __future__ import annotations

from zid_platform.modules.session.application.oauth_server import metadata

ISSUER = "https://api.example.test"


def test_only_the_authorization_endpoint_moves() -> None:
    plain = metadata(ISSUER, oidc=True)
    assert plain["authorization_endpoint"] == ISSUER + "/oauth2/authorize"
    moved = metadata(
        ISSUER, oidc=True, authorization_endpoint="https://app.example.test/oauth2/authorize"
    )
    assert moved == {**plain, "authorization_endpoint": "https://app.example.test/oauth2/authorize"}
