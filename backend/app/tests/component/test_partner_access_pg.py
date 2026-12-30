"""CR-216: a partner app's token for a signed-in person reaches userinfo and its own scope's listed routes, nothing else."""

from __future__ import annotations

import asyncio
import secrets
import time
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
from zid_platform.modules.session.domain.tokens import access_token_hash
from zid_platform.modules.session.infrastructure.oauth_store import create_client
from zid_platform.modules.session.infrastructure.session_store import create_session, issue_handle
from zid_platform.settings import Settings

CONSENT_UI = "https://id.zoiko.test/consent"


def test_partner_token_reaches_only_the_listed_routes(rt_url: str) -> None:
    tenant, alice = uid(), uid()
    third, first = f"third-{uid()}", f"spa-{uid()}"

    async def new_session() -> str:
        sid = uid()
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await create_session(
                c,
                Session(
                    sid,
                    tenant,
                    alice,
                    datetime.now(UTC) - timedelta(minutes=1),
                    "native:webauthn",
                    2,
                    0,
                    1,
                    SessionStatus.ACTIVE,
                    datetime.now(UTC) + timedelta(hours=8),
                ),
            )
            return await issue_handle(c, sid)

    async def seed() -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await create_principal(
                c, Principal(alice, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
            )
            await create_client(
                c,
                client(
                    third,
                    tenant,
                    first_party=False,
                    scopes=frozenset({"openid", "verification:read"}),
                ),
            )
            await create_client(c, client(first, tenant))

    asyncio.run(seed())
    handle = asyncio.run(new_session())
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
        ),
        keyring=KeyRing(LocalSigner("issuer-1")),
    )
    key = LocalSigner("client-key")

    def proof(url: str, method: str = "POST", tok: str | None = None) -> str:
        body: dict[str, object] = {"htm": method, "htu": url, "jti": uid(), "iat": int(time.time())}
        if tok:
            body["ath"] = access_token_hash(tok)
        return sign_jws(key, body, typ="dpop+jwt", extra_header={"jwk": key.public_jwk()})

    with TestClient(app, base_url=ISS, follow_redirects=False) as http:

        def authorize(cid: str, verifier: str, cookie: str = handle, **params: str) -> Response:
            q = {
                "client_id": cid,
                "redirect_uri": CB,
                "response_type": "code",
                "state": "s-1",
                "scope": "openid grants:read",
                "nonce": "n-1",
                "code_challenge": pkce_challenge(verifier),
                "code_challenge_method": "S256",
                **params,
            }
            return http.get("/oauth2/authorize", params=q, headers={"Cookie": f"{COOKIE}={cookie}"})

        def query(location: str) -> dict[str, str]:
            return {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}

        def to_consent(r: Response) -> str:
            assert r.status_code == 303, r.text
            loc = r.headers["location"]
            assert loc.startswith(CONSENT_UI + "?"), loc
            return query(loc)["consent_request"]

        def show(ref: str, cookie: str | None = handle) -> Response:
            headers = {"Cookie": f"{COOKIE}={cookie}"} if cookie else {}
            return http.get(f"/oauth2/consent/{ref}", headers=headers)

        def decide(ref: str, decision: str, cookie: str = handle, origin: str = ISS) -> Response:
            return http.post(
                f"/oauth2/consent/{ref}",
                json={"decision": decision},
                headers={"Cookie": f"{COOKIE}={cookie}", "Origin": origin},
            )

        def token_for(cid: str, scope: str) -> str:
            verifier = secrets.token_urlsafe(48)
            r = authorize(cid, verifier, scope=scope)
            location = r.headers["location"]
            if location.startswith(CONSENT_UI):
                location = decide(query(location)["consent_request"], "approve").json()[
                    "redirect_to"
                ]
            r = http.post(
                "/oauth2/token",
                data={
                    "grant_type": "authorization_code",
                    "client_id": cid,
                    "code": query(location)["code"],
                    "redirect_uri": CB,
                    "code_verifier": verifier,
                },
                headers={**FORM, "DPoP": proof(ISS + "/oauth2/token")},
            )
            assert r.status_code == 200, r.text
            return str(r.json()["access_token"])

        def api(acc: str, method: str, path: str) -> Response:
            return http.request(
                method,
                path,
                headers={"Authorization": f"DPoP {acc}", "DPoP": proof(AUD + path, method, acc)},
            )

        partner = token_for(third, "openid")
        assert api(partner, "GET", "/oauth2/userinfo").status_code == 200
        for method, path in [
            ("GET", "/sessions"),
            ("POST", "/sessions:revoke-all"),
            ("GET", "/oauth2/consents"),
            ("POST", f"/admin/principals/{alice}/sessions:revoke"),
        ]:
            r = api(partner, method, path)
            assert r.status_code == 403 and "SCOPE_INSUFFICIENT" in r.text, (
                method,
                path,
                r.status_code,
                r.text,
            )
        reader = token_for(third, "openid verification:read")
        r = api(reader, "GET", f"/verifications/{uid()}")  # listed, with an id in the address
        assert "SCOPE_INSUFFICIENT" not in r.text, r.text
        r = api(reader, "GET", f"/v1/idv/cases/{uid()}/photos")
        assert r.status_code == 403 and "SCOPE_INSUFFICIENT" in r.text, r.text

        # nothing was signed out, and the person's own console still works
        mine = api(token_for(first, "openid"), "GET", "/sessions")
        assert mine.status_code == 200, mine.text
        assert {s["status"] for s in mine.json()["items"]} == {"ACTIVE"}
