"""CR-214 step A5 (part 1): an app ends a person's Zoiko iD sign-in with the ID token it was given."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

from conftest import ctx, engine
from fastapi.testclient import TestClient
from sqlalchemy import text
from test_oauth_pg import AUD, CB, ISS, client, uid
from zid_crypto import KeyRing, LocalSigner
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import create_principal
from zid_platform.modules.session.domain.client_registration import ClientRegistrationError
from zid_platform.modules.session.domain.session import Session, SessionStatus
from zid_platform.modules.session.infrastructure import oauth_store
from zid_platform.modules.session.infrastructure.oauth_store import create_client
from zid_platform.modules.session.infrastructure.session_store import create_session
from zid_platform.modules.session.ports import OAuthClientGateway
from zid_platform.settings import Settings

START = "https://app.zoiko.test/sso/start"
BACK = "http://127.0.0.1:4000/signed-out"


def test_app_started_sign_out(rt_url: str) -> None:
    tenant, alice = uid(), uid()
    app_id, other_id = f"third-{uid()}", f"third-{uid()}"
    keyring = KeyRing(LocalSigner("issuer-1"))

    async def seed() -> tuple[str, str, str]:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await create_principal(
                c, Principal(alice, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
            )
            await create_client(c, client(app_id, tenant, first_party=False))
            await create_client(c, client(other_id, tenant, first_party=False))
            await oauth_store.set_post_logout_redirect_uris(c, app_id, [BACK])
            made = []
            for _ in range(3):
                session_id = uid()
                await create_session(
                    c,
                    Session(
                        session_id,
                        tenant,
                        alice,
                        datetime.now(UTC),
                        "native:webauthn",
                        2,
                        0,
                        1,
                        SessionStatus.ACTIVE,
                        datetime.now(UTC) + timedelta(hours=8),
                    ),
                )
                sid = await oauth_store.client_sid(
                    c,
                    tenant_id=tenant,
                    session_id=session_id,
                    client_id=app_id,
                    expires_at=datetime.now(UTC) + timedelta(hours=8),
                )
                made.append((session_id, sid))
            # the third session: as a `public` app sees it, with no per-app `sid`
            return made[0][0], made[0][1], made[1][1], made[2][0]

    session_one, sid_one, sid_two, session_three = asyncio.run(seed())

    def token(sid: str, *, aud: str = app_id, iss: str = ISS, age: timedelta = timedelta()) -> str:
        now = datetime.now(UTC) - age
        return keyring.sign(
            {
                "iss": iss,
                "sub": "pairwise",
                "aud": aud,
                "azp": aud,
                "sid": sid,
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=5)).timestamp()),
            },
            typ="JWT",
        )

    def status(session_id: str) -> str:
        async def read() -> str:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                return str(
                    (
                        await c.execute(
                            text("SELECT status FROM authn.session WHERE session_id = :s"),
                            {"s": session_id},
                        )
                    ).scalar_one()
                )

        return asyncio.run(read())

    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            webauthn_rp_id="id.zoiko.test",
            webauthn_origins=[ISS],
            sso_external_enabled=True,
            sso_login_url=START,
        ),
        keyring=keyring,
    )
    with TestClient(app, base_url=ISS, follow_redirects=False) as http:
        home = "https://app.zoiko.test/sso/signed-out"
        unconfirmed = home + "?result=unconfirmed"

        # nothing proven: nothing ended, our own page
        for q in (
            {},
            {"id_token_hint": "garbage"},
            {"id_token_hint": token(sid_one, iss="https://evil.test")},
            {"id_token_hint": token(sid_one, aud=other_id)},  # a token for another app
            {"id_token_hint": token("not-a-uuid")},
            {"id_token_hint": token(sid_one), "client_id": other_id},
        ):
            r = http.get("/connect/endsession", params=q)
            assert r.status_code == 303 and r.headers["location"] == unconfirmed, (q, r.headers)
        assert status(session_one) == "ACTIVE"

        # an address the app never registered is never redirected to
        r = http.get(
            "/connect/endsession",
            params={
                "id_token_hint": token(sid_one),
                "post_logout_redirect_uri": "https://evil.test/",
                "state": "x",
            },
        )
        assert r.headers["location"] == home
        assert status(session_one) == "REVOKED"  # the proof was good: the sign-in did end

        # an expired token still names the session; the registered address gets the state back
        r = http.get(
            "/connect/endsession",
            params={
                "id_token_hint": token(sid_two, age=timedelta(days=2)),
                "post_logout_redirect_uri": BACK,
                "state": "s-9",
            },
        )
        location = r.headers["location"]
        assert location.startswith(BACK + "?"), location
        assert parse_qs(urlsplit(location).query) == {"state": ["s-9"]}

        # again with the same token: still a clean answer
        r = http.get("/connect/endsession", params={"id_token_hint": token(sid_one)})
        assert r.status_code == 303 and r.headers["location"] == home

        # an app registered before per-app ids: its `sid` is the session's own id, and that sign-in ends too
        r = http.get("/connect/endsession", params={"id_token_hint": token(session_three)})
        assert r.headers["location"] == home, r.headers
        assert status(session_three) == "REVOKED"
        # a well-formed `sid` that names no session proves nothing ended
        r = http.get("/connect/endsession", params={"id_token_hint": token(uid())})
        assert r.headers["location"] == unconfirmed, r.headers

        meta = http.get("/.well-known/openid-configuration").json()
        assert meta["end_session_endpoint"].endswith("/connect/endsession")


def test_registration_keeps_after_sign_out_addresses_and_consent_list_names_the_app(
    rt_url: str,
) -> None:
    tenant, alice = uid(), uid()

    async def run() -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await create_principal(
                c, Principal(alice, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
            )
            made = await OAuthClientGateway().register(
                c,
                tenant_id=tenant,
                name="ACME Payroll",
                client_type="PUBLIC",
                redirect_uris=[CB],
                jwks=None,
                scopes=["openid", "email"],
                audience=AUD,
                post_logout_redirect_uris=[BACK],
            )
            cid = str(made["client_id"])
            assert made["post_logout_redirect_uris"] == [BACK]
            assert await oauth_store.post_logout_redirect_uris(c, cid) == (BACK,)
            await oauth_store.grant_consent(
                c,
                tenant_id=tenant,
                principal_id=alice,
                client_id=cid,
                scopes=frozenset({"openid"}),
                now=datetime.now(UTC),
            )
            items = await oauth_store.list_consents(c, alice)
            assert [(i["client_id"], i["app_name"]) for i in items] == [(cid, "ACME Payroll")]
            try:
                await OAuthClientGateway().register(
                    c,
                    tenant_id=tenant,
                    name="Bad",
                    client_type="PUBLIC",
                    redirect_uris=[CB],
                    jwks=None,
                    scopes=["openid"],
                    audience=AUD,
                    post_logout_redirect_uris=["http://evil.test/*"],
                )
            except ClientRegistrationError as e:
                assert e.code == "REDIRECT_URI_INVALID"
            else:
                raise AssertionError("an unsafe after-sign-out address was accepted")

    asyncio.run(run())
