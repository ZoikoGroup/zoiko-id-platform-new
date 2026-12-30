"""CR-214 step A1: a third-party app's signed-out user is parked, signs in, and comes back to get a code."""

from __future__ import annotations

import asyncio
import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

from conftest import ctx, engine
from fastapi.testclient import TestClient
from httpx import Response
from test_oauth_pg import AUD, CB, COOKIE, FORM, ISS, client, uid
from zid_crypto import KeyRing, LocalSigner, sign_jws
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import create_principal
from zid_platform.modules.session.domain.oauth import pkce_challenge
from zid_platform.modules.session.domain.session import Session, SessionStatus
from zid_platform.modules.session.infrastructure.oauth_store import create_client
from zid_platform.modules.session.infrastructure.session_store import create_session, issue_handle
from zid_platform.settings import Settings

CONSENT_UI = "https://app.zoiko.test/consent"
START = "https://app.zoiko.test/sso/start"
ERROR = "https://app.zoiko.test/sso/error"


def query(location: str) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}


def test_signed_out_user_signs_in_and_returns(rt_url: str) -> None:
    tenant, alice = uid(), uid()
    third, first = f"third-{uid()}", f"spa-{uid()}"
    other_app = f"third-{uid()}"

    def new_session(age: timedelta = timedelta(minutes=1)) -> str:
        async def make() -> str:
            sid = uid()
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                await create_session(
                    c,
                    Session(
                        sid,
                        tenant,
                        alice,
                        datetime.now(UTC) - age,
                        "native:webauthn",
                        2,
                        0,
                        1,
                        SessionStatus.ACTIVE,
                        datetime.now(UTC) + timedelta(hours=8),
                    ),
                )
                return await issue_handle(c, sid)

        return asyncio.run(make())

    async def seed() -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await create_principal(
                c, Principal(alice, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
            )
            await create_client(c, client(third, tenant, first_party=False))
            await create_client(c, client(first, tenant))
            await create_client(c, client(other_app, tenant, first_party=False))

    asyncio.run(seed())

    def app_for(**extra: object) -> TestClient:
        app = create_app(
            Settings(
                database_url=rt_url,
                token_issuer=ISS,
                token_audience=AUD,
                public_base_url=AUD,
                environment="test",
                consent_url=CONSENT_UI,
                webauthn_rp_id="id.zoiko.test",
                webauthn_origins=[ISS],
                **extra,
            ),
            keyring=KeyRing(LocalSigner("issuer-1")),
        )
        return TestClient(app, base_url=ISS, follow_redirects=False)

    def params(cid: str, verifier: str, **more: str) -> dict[str, str]:
        return {
            "client_id": cid,
            "redirect_uri": CB,
            "response_type": "code",
            "state": "s-1",
            "scope": "openid",
            "nonce": "n-1",
            "code_challenge": pkce_challenge(verifier),
            "code_challenge_method": "S256",
            **more,
        }

    def get(http: TestClient, url: str, q: dict[str, str] | None, cookie: str | None) -> Response:
        headers = {"Cookie": f"{COOKIE}={cookie}"} if cookie else {}
        return http.get(url, params=q, headers=headers)

    # switch off: exactly as before
    with app_for() as http:
        r = get(http, "/oauth2/authorize", params(third, "v" * 50), None)
        assert r.headers["location"].startswith(CB) and "login_required" in r.headers["location"]
        assert http.get(f"/oauth2/sso/{tenant}.anything").status_code == 404
        r = get(http, "/oauth2/authorize", params("nobody", "v" * 50), None)
        assert r.status_code == 400 and r.json()["error"] == "invalid_client"

    with app_for(sso_external_enabled=True, sso_login_url=START) as http:

        def park(cookie: str | None = None, **more: str) -> tuple[str, str]:
            verifier = secrets.token_urlsafe(48)
            r = get(http, "/oauth2/authorize", params(third, verifier, **more), cookie)
            assert r.status_code == 303 and r.headers["location"].startswith(START + "?"), r.text
            return query(r.headers["location"])["request"], verifier

        def resume(ref: str, cookie: str | None, cid: str = third) -> str:
            r = get(http, "/oauth2/authorize", {"client_id": cid, "sso_txn": ref}, cookie)
            assert r.status_code == 303, r.text
            return r.headers["location"]

        def refused(location: str, code: str = "login_required") -> None:
            assert location.startswith(ERROR + "?") and query(location)["code"] == code, location

        ref, verifier = park()
        for _ in range(2):  # reading does not consume
            r = http.get(f"/oauth2/sso/{ref}")
            assert r.status_code == 200, r.text
            body = r.json()
            assert body["client_id"] == third and body["app_name"] == third
            assert body["resume_path"].startswith("/oauth2/authorize?client_id=")
        refused(resume(ref, None))  # still not signed in: our page, not the sign-in page again

        handle = new_session()
        location = resume(ref, handle)
        assert location.startswith(CONSENT_UI + "?"), location  # the failed try consumed nothing
        r = http.post(
            f"/oauth2/consent/{query(location)['consent_request']}",
            json={"decision": "approve"},
            headers={"Cookie": f"{COOKIE}={handle}", "Origin": ISS},
        )
        back = r.json()["redirect_to"]
        assert back.startswith(CB) and query(back)["state"] == "s-1", back
        key = LocalSigner("client-key")
        dpop = sign_jws(
            key,
            {
                "htm": "POST",
                "htu": ISS + "/oauth2/token",
                "jti": uid(),
                "iat": int(datetime.now(UTC).timestamp()),
            },
            typ="dpop+jwt",
            extra_header={"jwk": key.public_jwk()},
        )
        r = http.post(
            "/oauth2/token",
            data={
                "grant_type": "authorization_code",
                "client_id": third,
                "code": query(back)["code"],
                "redirect_uri": CB,
                "code_verifier": verifier,
            },
            headers={**FORM, "DPoP": dpop},
        )
        assert r.status_code == 200 and r.json()["id_token"], r.text

        refused(resume(ref, handle))  # used once
        assert http.get(f"/oauth2/sso/{ref}").status_code == 404
        assert http.get("/oauth2/sso/not-a-reference").status_code == 404

        # prompt=login: a sign-in from before the request does not count, one after it does
        ref, _ = park(handle, prompt="login")
        refused(resume(ref, handle))
        fresh = new_session(age=timedelta(seconds=-1))
        assert resume(ref, fresh).startswith(CB)  # consent is remembered now

        # a reference of one app cannot be resumed as another
        ref, _ = park()
        refused(resume(ref, handle, cid=other_app))

        # prompt=none never parks; a first-party app is unchanged
        r = get(http, "/oauth2/authorize", params(third, "v" * 50, prompt="none"), None)
        assert r.headers["location"].startswith(CB) and "login_required" in r.headers["location"]
        r = get(http, "/oauth2/authorize", params(first, "v" * 50), None)
        assert r.headers["location"].startswith(CB) and "login_required" in r.headers["location"]

        # untrusted requests: our error page for partners, raw JSON as before for our own consoles
        bad = {"redirect_uri": "https://evil.example/cb"}
        refused(
            get(http, "/oauth2/authorize", params(third, "v" * 50, **bad), None).headers[
                "location"
            ],
            "invalid_redirect",
        )
        refused(
            get(http, "/oauth2/authorize", params("nobody", "v" * 50), None).headers["location"],
            "invalid_client",
        )
        r = get(http, "/oauth2/authorize", params(first, "v" * 50, **bad), None)
        assert r.status_code == 400 and r.json()["error"] == "invalid_request", r.text
