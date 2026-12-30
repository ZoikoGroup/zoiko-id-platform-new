"""CR-216: the routes a partner app may call with a person's token."""

from __future__ import annotations

from zid_platform.main import create_app
from zid_platform.partner_access import PARTNER_ROUTES, partner_may_call
from zid_platform.settings import Settings


def test_every_listed_route_exists() -> None:
    """A renamed route would silently stop working for partners; this names it instead."""
    # the database is never contacted: naming one is what mounts the API routes
    app = create_app(Settings(database_url="postgresql+asyncpg://unused:unused@127.0.0.1:1/unused"))
    mounted = {
        (method.upper(), path) for path, item in app.openapi()["paths"].items() for method in item
    }
    assert set(PARTNER_ROUTES) <= mounted, set(PARTNER_ROUTES) - mounted


def test_deny_by_default() -> None:
    openid = frozenset({"openid"})
    assert partner_may_call("GET", "/oauth2/userinfo", openid)
    assert not partner_may_call("POST", "/sessions:revoke-all", openid)
    assert not partner_may_call(
        "GET", "/v1/idv/cases/{case_id}/photos", frozenset({"verification:read"})
    )
    assert not partner_may_call(
        "GET", "/verifications/{verification_id}", openid
    )  # listed, scope not held
    assert not partner_may_call("GET", None, openid)  # no matched route
