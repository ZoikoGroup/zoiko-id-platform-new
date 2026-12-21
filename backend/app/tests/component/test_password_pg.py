"""The password fallback sign-in through the real app and Postgres (ZID-AUTH-001 §15, §28).

A person who lost their passkey signs in with their confirmed security email and a password. The session is AAL-Z1 (amr pwd), setting or removing a
password needs a fresh step-up, every failure answers alike, five wrong passwords lock the sign-in, and the rows are tenant-isolated.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from conftest import ctx, engine
from fastapi.testclient import TestClient
from sqlalchemy import text
from zid_crypto import KeyRing, LocalSigner
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.communication.application import contacts
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import create_principal
from zid_platform.modules.principal.ports import load_principal
from zid_platform.modules.session.domain.oauth import OAuthClient
from zid_platform.modules.session.infrastructure.oauth_store import create_client
from zid_platform.modules.session.ports import (
    Session,
    SessionStatus,
    create_session,
    issue_access_token,
)
from zid_platform.settings import Settings

ISS, AUD = "https://id.zoiko.test", "https://api.zoiko.test"
RP, ORIGIN = "id.zoiko.test", "https://id.zoiko.test"
COOKIE = "__Host-zid_session"
GOOD = "correct horse battery staple"


def uid() -> str:
    return str(uuid.uuid4())


async def _seed(
    rt_url: str, tenant: str, client_id: str, people: dict[str, str | None]
) -> dict[str, str]:
    """Active principals, each with a confirmed security email (or none), a session for the bearer token, and the OAuth client the login names."""
    sessions: dict[str, str] = {}
    async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
        now = datetime.now(UTC)
        for p, address in people.items():
            await create_principal(
                c, Principal(p, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
            )
            if address:
                await contacts.set_principal_contact(c, tenant, p, address, actor=p)
            principal, _ = await load_principal(c, p)
            sid = uid()
            sessions[p] = sid
            await create_session(
                c,
                Session(
                    sid,
                    tenant,
                    p,
                    now - timedelta(seconds=5),
                    "native:webauthn",
                    2,
                    principal.security_revision,
                    1,
                    SessionStatus.ACTIVE,
                    now + timedelta(hours=1),
                    now,
                ),
            )
        await create_client(
            c,
            OAuthClient(
                client_id=client_id,
                tenant_id=tenant,
                client_type="PUBLIC",
                profile="STANDARD",
                redirect_uris=("https://app.example/cb",),
                grant_types=frozenset({"authorization_code"}),
                scopes=frozenset({"openid"}),
                audiences=(AUD,),
                token_auth_method="none",
                dpop_bound=False,
                status="ACTIVE",
                first_party=True,
            ),
        )
    return sessions


async def _row(owner_url: str, tenant: str, principal: str) -> dict[str, Any] | None:
    async with engine(owner_url) as eng, eng.connect() as c:
        r = (
            (
                await c.execute(
                    text(
                        "SELECT password_hash, failed_attempts, locked_until FROM authn.password_credential "
                        "WHERE tenant_id = :t AND principal_id = :p"
                    ),
                    {"t": uuid.UUID(tenant), "p": uuid.UUID(principal)},
                )
            )
            .mappings()
            .first()
        )
        return None if r is None else dict(r)


def test_password_sign_in_is_a_low_assurance_fallback_that_fails_alike_and_locks(
    rt_url: str, owner_url: str
) -> None:
    tenant, alice, bob, carol, dave = uid(), uid(), uid(), uid(), uid()
    client_id = f"web-{uid()}"
    shared = f"shared.{uid()[:6]}@example.com"
    sessions = asyncio.run(
        _seed(
            rt_url,
            tenant,
            client_id,
            {alice: "Alice@Example.com", bob: None, carol: shared, dave: shared},
        )
    )
    ring = KeyRing(LocalSigner("issuer-pw"))
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            webauthn_rp_id=RP,
            webauthn_origins=(ORIGIN,),
        ),
        keyring=ring,
    )

    def bearer(p: str) -> dict[str, str]:
        now = datetime.now(UTC)
        tok = issue_access_token(
            ring,
            issuer=ISS,
            audience=AUD,
            subject=p,
            tenant_id=tenant,
            client_id=client_id,
            now=now,
            session_id=sessions[p],
            auth_time=now - timedelta(seconds=5),
            scope=frozenset(),
        )
        return {"Authorization": f"Bearer {tok}"}

    with TestClient(app, base_url=ISS, follow_redirects=False) as http:

        def login(email: str, password: str, **hdr: str) -> Any:
            http.cookies.clear()
            return http.post(
                "/authn/password/login",
                json={"client_id": client_id, "email": email, "password": password},
                headers={"Origin": ORIGIN, **hdr},
            )

        def failure_of(r: Any) -> tuple[int, str, str]:
            e = r.json()["error"]
            return r.status_code, e["code"], e["message"]

        # nothing is set yet: the confirmed email alone signs nobody in
        before = login("alice@example.com", GOOD)
        assert before.status_code == 401

        state = http.get("/authn/password", headers=bearer(alice)).json()
        assert state == {
            "has_password": False,
            "email": "alice@example.com",
            "email_masked": "a***@example.com",
            "email_verified": True,
            "pending_email_masked": None,
        }
        assert http.get("/authn/password", headers=bearer(bob)).json()["email_verified"] is False
        assert http.get("/authn/password").status_code == 401

        # setting or removing a password needs a fresh step-up; a missing proof is refused when it is enforced
        app.state.step_up_enforcement = "enforce"
        assert (
            http.put("/authn/password", json={"password": GOOD}, headers=bearer(alice)).status_code
            == 403
        )
        assert http.delete("/authn/password", headers=bearer(alice)).status_code == 403
        app.state.step_up_enforcement = "off"

        # no confirmed email, no password; a short one is refused; a long one too
        r = http.put("/authn/password", json={"password": GOOD}, headers=bearer(bob))
        assert r.status_code == 409 and r.json()["error"]["code"] == "EMAIL_NOT_VERIFIED"
        r = http.put("/authn/password", json={"password": "short"}, headers=bearer(alice))
        assert r.status_code == 422 and r.json()["error"]["code"] == "PASSWORD_TOO_SHORT"
        r = http.put("/authn/password", json={"password": "x" * 129}, headers=bearer(alice))
        assert r.status_code == 422 and r.json()["error"]["code"] == "PASSWORD_TOO_LONG"
        assert asyncio.run(_row(owner_url, tenant, alice)) is None

        assert (
            http.put("/authn/password", json={"password": GOOD}, headers=bearer(alice)).status_code
            == 204
        )
        row = asyncio.run(_row(owner_url, tenant, alice))
        assert (
            row and row["password_hash"].startswith("scrypt$") and GOOD not in row["password_hash"]
        )
        assert http.get("/authn/password", headers=bearer(alice)).json()["has_password"] is True

        # sign in: AAL-Z1, amr pwd, a session cookie, and the email is matched whatever its case
        ok = login(" ALICE@example.COM ".strip(), GOOD)
        assert ok.status_code == 200, ok.text
        body = ok.json()
        assert body["principal_id"] == alice and body["aal"] == 1 and body["amr"] == ["pwd"]
        set_cookie = ok.headers["set-cookie"]
        assert ok.cookies.get(COOKIE) and "HttpOnly" in set_cookie and "Secure" in set_cookie
        again = login("alice@example.com", GOOD)
        assert again.json()["session_id"] != body["session_id"]  # every sign-in is a new session

        # every failure answers alike: a wrong password, an unknown email, an email nobody confirmed, a shared one
        wrong = failure_of(login("alice@example.com", "not the password at all"))
        assert wrong[0] == 401 and wrong[1] == "AUTHENTICATION_FAILED"
        assert failure_of(login("nobody@example.com", GOOD)) == wrong
        assert failure_of(login("not an email", GOOD)) == wrong
        assert (
            failure_of(login("alice@example.com", "x" * 200)) == wrong
        )  # too long to be hashed, and it counts as a miss
        assert failure_of(login(shared, GOOD)) == wrong  # two people hold it, so it signs nobody in
        # a request from another origin, or for an unknown client, is refused before anything is checked
        assert login("alice@example.com", GOOD, Origin="https://evil.example").status_code == 403
        http.cookies.clear()
        unknown = http.post(
            "/authn/password/login",
            json={"client_id": "nobody", "email": "alice@example.com", "password": GOOD},
            headers={"Origin": ORIGIN},
        )
        assert unknown.status_code == 400

        # five wrong passwords in a row lock this sign-in, even for the right password
        after_one = asyncio.run(_row(owner_url, tenant, alice))
        assert (
            after_one and after_one["failed_attempts"] == 2
        )  # the wrong and the over-long password counted; the other misses were not hers
        for _ in range(3):
            login("alice@example.com", "wrong wrong wrong wrong")
        locked = asyncio.run(_row(owner_url, tenant, alice))
        assert (
            locked and locked["failed_attempts"] == 5 and locked["locked_until"] > datetime.now(UTC)
        )
        assert failure_of(login("alice@example.com", GOOD)) == wrong
        still = asyncio.run(_row(owner_url, tenant, alice))
        assert (
            still
            and still["failed_attempts"] == 5
            and still["locked_until"] == locked["locked_until"]
        )

        # the lock lapses; the right password then works and the count starts again
        async def lapse() -> None:
            async with engine(owner_url) as eng, eng.begin() as c:
                await c.execute(
                    text(
                        "UPDATE authn.password_credential SET locked_until = now() - interval '1 minute' "
                        "WHERE tenant_id = :t AND principal_id = :p"
                    ),
                    {"t": uuid.UUID(tenant), "p": uuid.UUID(alice)},
                )

        asyncio.run(lapse())
        assert login("alice@example.com", GOOD).status_code == 200
        reset = asyncio.run(_row(owner_url, tenant, alice))
        assert reset and reset["failed_attempts"] == 0 and reset["locked_until"] is None

        # removing the password keeps nothing of the hash and ends the way in
        assert http.delete("/authn/password", headers=bearer(alice)).status_code == 204
        gone = asyncio.run(_row(owner_url, tenant, alice))
        assert gone and gone["password_hash"] is None
        assert login("alice@example.com", GOOD).status_code == 401
        assert http.delete("/authn/password", headers=bearer(alice)).status_code == 404
        assert http.get("/authn/password", headers=bearer(alice)).json()["has_password"] is False

    # the credentials are tenant-isolated: another tenant sees none of them
    async def counts() -> tuple[int, int]:
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(tenant)) as c:
                mine = (
                    await c.execute(text("SELECT count(*) FROM authn.password_credential"))
                ).scalar_one()
            async with tenant_transaction(eng, ctx(uid())) as c:
                theirs = (
                    await c.execute(text("SELECT count(*) FROM authn.password_credential"))
                ).scalar_one()
        return int(mine), int(theirs)

    assert asyncio.run(counts()) == (1, 0)
