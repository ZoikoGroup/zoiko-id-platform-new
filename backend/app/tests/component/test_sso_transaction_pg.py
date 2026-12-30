"""CR-214 step A1: a third-party app's signed-out user is parked, signs in, and comes back to get a code."""

from __future__ import annotations

import asyncio
import base64
import json
import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from conftest import ctx, engine
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import text
from test_oauth_pg import AUD, CB, COOKIE, FORM, ISS, client, uid
from zid_crypto import KeyRing, LocalSigner, sign_jws
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.communication.ports import set_principal_contact
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import create_principal
from zid_platform.modules.session.application import oauth_server
from zid_platform.modules.session.domain.oauth import pkce_challenge
from zid_platform.modules.session.domain.session import Session, SessionStatus
from zid_platform.modules.session.domain.tokens import access_token_hash
from zid_platform.modules.session.infrastructure import oauth_store
from zid_platform.modules.session.infrastructure.oauth_store import create_client
from zid_platform.modules.session.infrastructure.session_store import create_session, issue_handle
from zid_platform.modules.session.ports import OAuthClientGateway
from zid_platform.modules.tenant.infrastructure.tenant_store import insert_workspace
from zid_platform.settings import Settings

CONSENT_UI = "https://app.zoiko.test/consent"
START = "https://app.zoiko.test/sso/start"
ERROR = "https://app.zoiko.test/sso/error"


def query(location: str) -> dict[str, str]:
    return {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}


def test_signed_out_user_signs_in_and_returns(rt_url: str, monkeypatch: pytest.MonkeyPatch) -> None:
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

        # a pushed request keeps its DPoP key through sign-in; max_age needs a sign-in that is recent enough
        def proof(path: str, signer: LocalSigner) -> str:
            return sign_jws(
                signer,
                {
                    "htm": "POST",
                    "htu": ISS + path,
                    "jti": uid(),
                    "iat": int(datetime.now(UTC).timestamp()),
                },
                typ="dpop+jwt",
                extra_header={"jwk": signer.public_jwk()},
            )

        def exchange(code: str, verifier: str, signer: LocalSigner) -> Response:
            return http.post(
                "/oauth2/token",
                data={
                    "grant_type": "authorization_code",
                    "client_id": third,
                    "code": code,
                    "redirect_uri": CB,
                    "code_verifier": verifier,
                },
                headers={**FORM, "DPoP": proof("/oauth2/token", signer)},
            )

        for signer, status in ((LocalSigner("other-key"), 400), (key, 200)):
            verifier = secrets.token_urlsafe(48)
            r = http.post(
                "/oauth2/par",
                data=params(third, verifier, max_age="30"),
                headers={**FORM, "DPoP": proof("/oauth2/par", key)},
            )
            assert r.status_code == 201, r.text
            old = new_session(age=timedelta(hours=1))
            q = {"client_id": third, "request_uri": r.json()["request_uri"]}
            r = get(http, "/oauth2/authorize", q, old)
            ref = query(r.headers["location"])["request"]
            refused(resume(ref, old))  # signed in longer ago than max_age
            code = query(resume(ref, new_session(age=timedelta(seconds=5))))["code"]
            assert exchange(code, verifier, signer).status_code == status

        # an expired reference
        ref, _ = park()

        async def expire() -> None:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                await c.execute(
                    text(
                        "UPDATE authn.sso_transaction SET created_at = now() - interval '2 hours', "
                        "expires_at = now() - interval '2 hours'"
                    )
                )

        asyncio.run(expire())
        assert http.get(f"/oauth2/sso/{ref}").status_code == 404
        refused(resume(ref, handle))

        # an app registered through the platform shows its own name and the company's
        async def register() -> str:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                await insert_workspace(
                    c,
                    workspace=f"ws-{tenant[:8]}",
                    tenant_id=tenant,
                    client_id=first,
                    name="Acme Ltd",
                )
                made = await OAuthClientGateway().register(
                    c,
                    tenant_id=tenant,
                    name="ACME Payroll",
                    client_type="PUBLIC",
                    redirect_uris=[CB],
                    jwks=None,
                    scopes=["openid"],
                    audience=AUD,
                )
            return str(made["client_id"])

        registered = asyncio.run(register())
        r = get(http, "/oauth2/authorize", params(registered, "v" * 50), None)
        body = http.get(f"/oauth2/sso/{query(r.headers['location'])['request']}").json()
        assert (body["app_name"], body["publisher"]) == ("ACME Payroll", "Acme Ltd"), body
        assert body["workspace"] == f"ws-{tenant[:8]}"

        # A3: a newly registered app gets its own ids for a person; userinfo agrees with the ID token
        async def register_second() -> str:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                made = await OAuthClientGateway().register(
                    c,
                    tenant_id=tenant,
                    name="ACME Expenses",
                    client_type="PUBLIC",
                    redirect_uris=[CB],
                    jwks=None,
                    scopes=["openid"],
                    audience=AUD,
                )
            return str(made["client_id"])

        def claims_of(jwt: str) -> dict[str, str]:
            part = jwt.split(".")[1]
            return dict(json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))))

        def ids(cid: str, cookie: str) -> tuple[str, str]:
            verifier = secrets.token_urlsafe(48)
            location = get(http, "/oauth2/authorize", params(cid, verifier), cookie).headers[
                "location"
            ]
            if location.startswith(CONSENT_UI):
                location = http.post(
                    f"/oauth2/consent/{query(location)['consent_request']}",
                    json={"decision": "approve"},
                    headers={"Cookie": f"{COOKIE}={cookie}", "Origin": ISS},
                ).json()["redirect_to"]
            r = http.post(
                "/oauth2/token",
                data={
                    "grant_type": "authorization_code",
                    "client_id": cid,
                    "code": query(location)["code"],
                    "redirect_uri": CB,
                    "code_verifier": verifier,
                },
                headers={**FORM, "DPoP": proof("/oauth2/token", key)},
            )
            assert r.status_code == 200, r.text
            id_token = claims_of(r.json()["id_token"])
            acc = r.json()["access_token"]
            info = http.get(
                "/oauth2/userinfo",
                headers={
                    "Authorization": f"DPoP {acc}",
                    "DPoP": sign_jws(
                        key,
                        {
                            "htm": "GET",
                            "htu": AUD + "/oauth2/userinfo",
                            "jti": uid(),
                            "iat": int(datetime.now(UTC).timestamp()),
                            "ath": access_token_hash(acc),
                        },
                        typ="dpop+jwt",
                        extra_header={"jwk": key.public_jwk()},
                    ),
                },
            )
            assert info.status_code == 200, info.text
            if cid != third:
                assert info.json() == {"sub": id_token["sub"]}, info.json()
                assert alice not in (id_token["sub"], id_token["sid"])
                assert tenant not in id_token.values()
            return id_token["sub"], id_token["sid"]

        expenses = asyncio.run(register_second())
        session_one, session_two = new_session(), new_session()
        payroll_ids, expenses_ids = ids(registered, session_one), ids(expenses, session_one)
        assert payroll_ids[0] != expenses_ids[0] and payroll_ids[1] != expenses_ids[1]
        again = ids(registered, session_two)
        assert again[0] == payroll_ids[0] and again[1] != payroll_ids[1]
        assert ids(third, session_one)[0] == alice  # an app registered before stays as it was

        # A4: email is released by userinfo only, while the person's live consent includes it
        async def register_with_email() -> str:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                made = await OAuthClientGateway().register(
                    c,
                    tenant_id=tenant,
                    name="ACME Mail",
                    client_type="PUBLIC",
                    redirect_uris=[CB],
                    jwks=None,
                    scopes=["openid", "email"],
                    audience=AUD,
                    claim_purposes={"email": "Send payslips"},
                )
            return str(made["client_id"])

        mail = asyncio.run(register_with_email())

        def userinfo(acc: str) -> dict[str, str]:
            proof_jwt = sign_jws(
                key,
                {
                    "htm": "GET",
                    "htu": AUD + "/oauth2/userinfo",
                    "jti": uid(),
                    "iat": int(datetime.now(UTC).timestamp()),
                    "ath": access_token_hash(acc),
                },
                typ="dpop+jwt",
                extra_header={"jwk": key.public_jwk()},
            )
            r = http.get(
                "/oauth2/userinfo",
                headers={"Authorization": f"DPoP {acc}", "DPoP": proof_jwt},
            )
            assert r.status_code == 200, r.text
            return dict(r.json())

        def sign_in(claims: list[str] | None, *, asked: bool, **more: str) -> str:
            """The access token; `asked` says whether the consent page is expected."""
            verifier = secrets.token_urlsafe(48)
            q = params(mail, verifier, scope="openid email", **more)
            location = get(http, "/oauth2/authorize", q, session_one).headers["location"]
            assert location.startswith(CONSENT_UI) is asked, location
            if asked:
                ref = query(location)["consent_request"]
                shown = http.get(
                    f"/oauth2/consent/{ref}", headers={"Cookie": f"{COOKIE}={session_one}"}
                ).json()
                assert (shown["app_name"], shown["publisher"]) == ("ACME Mail", "Acme Ltd"), shown
                assert shown["claims"] == [
                    {"name": "email", "required": False, "purpose": "Send payslips"}
                ]
                decision: dict[str, object] = {"decision": "approve"}
                if claims is not None:
                    decision["claims"] = claims
                location = http.post(
                    f"/oauth2/consent/{ref}",
                    json=decision,
                    headers={"Cookie": f"{COOKIE}={session_one}", "Origin": ISS},
                ).json()["redirect_to"]
            r = http.post(
                "/oauth2/token",
                data={
                    "grant_type": "authorization_code",
                    "client_id": mail,
                    "code": query(location)["code"],
                    "redirect_uri": CB,
                    "code_verifier": verifier,
                },
                headers={**FORM, "DPoP": proof("/oauth2/token", key)},
            )
            assert r.status_code == 200, r.text
            assert "email" not in claims_of(r.json()["id_token"])
            assert "email" not in claims_of(r.json()["access_token"])
            return str(r.json()["access_token"])

        allowed = sign_in(None, asked=True)
        assert "email" not in userinfo(allowed)  # no address is stored yet

        async def add_address() -> None:
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                await set_principal_contact(c, tenant, alice, "alice@acme.example", actor=None)

        asyncio.run(add_address())
        info = userinfo(allowed)
        assert (info["email"], info["email_verified"]) == ("alice@acme.example", False), info

        without = sign_in([], asked=True, prompt="consent")
        assert "email" not in userinfo(without)
        assert "email" not in userinfo(allowed)  # the older token loses it too
        assert "email" not in userinfo(sign_in(None, asked=False))  # declined: not asked again

        # an app not registered for email cannot ask for it
        r = get(http, "/oauth2/authorize", params(third, "v" * 50, scope="openid email"), None)
        assert "invalid_scope" in r.headers["location"], r.headers["location"]

        # a database clock behind the app's must not refuse a consent request
        async def consent_from_a_fast_clock() -> None:
            ahead = datetime.now(UTC) + timedelta(seconds=30)
            async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
                await oauth_store.open_consent_request(
                    c,
                    tenant_id=tenant,
                    principal_id=alice,
                    session_id=uid(),
                    client_id=third,
                    scopes=frozenset({"openid"}),
                    params={},
                    pushed=False,
                    now=ahead,
                    expires_at=ahead + oauth_server.CONSENT_TTL,
                )

        asyncio.run(consent_from_a_fast_clock())

        # each app may only have so many sign-ins waiting
        monkeypatch.setattr(oauth_server, "SSO_PENDING_LIMIT", 1)
        r = get(http, "/oauth2/authorize", params(registered, "v" * 50), None)
        refused(r.headers["location"], "temporarily_unavailable")
        park()  # another app is not held back by it
        monkeypatch.undo()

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
