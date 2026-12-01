"""A signed, single-use grant for every read (access_readiness_0006), against PostgreSQL."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from access_readiness_fixture import World, runtime
from fastapi.testclient import TestClient
from test_access_readiness_lifecycle_pg import AGENTS, release, set_expiry
from test_access_readiness_pg import execute, make_run
from zid_crypto import KeyRing, LocalSigner
from zid_platform.modules.access_readiness.application import read_grants as rg
from zid_platform.modules.access_readiness.infrastructure import store

READ = "read_mandate_metadata"


def ring() -> KeyRing:
    return KeyRing(LocalSigner("read-grant-kid"))


def rt_with(authority: rg.ReadGrantAuthority | None) -> Any:
    return runtime(read_grants=authority)


def a_run(w: World, key: str) -> dict[str, Any]:
    queued = make_run(w, key, {"kind": "mandates"})

    async def go(c: Any) -> dict[str, Any]:
        return await store.load_run(c, queued["run_id"])  # type: ignore[return-value]

    return w.db(go)  # type: ignore[no-any-return]


def issue_redeem(
    w: World,
    authority: rg.ReadGrantAuthority,
    run: dict[str, Any],
    *,
    redeem_for: dict[str, Any] | None = None,
    page: int = 0,
    redeem_page: int | None = None,
    later: timedelta = timedelta(0),
    twice: bool = False,
) -> list[str | None]:
    async def go(c: Any) -> list[str | None]:
        now = datetime.now(UTC)
        token = await rg.issue(
            c, authority, run, tool=READ, resource="mandates:page", page=page, now=now
        )
        target = redeem_for or run
        out = [
            await rg.redeem(
                c,
                authority,
                target,
                token,
                tool=READ,
                resource="mandates:page",
                page=page if redeem_page is None else redeem_page,
                now=now + later,
            )
        ]
        if twice:
            out.append(
                await rg.redeem(
                    c,
                    authority,
                    target,
                    token,
                    tool=READ,
                    resource="mandates:page",
                    page=page,
                    now=now + later,
                )
            )
        return out

    return w.db(go)  # type: ignore[no-any-return]


def test_every_read_of_a_run_has_a_redeemed_grant_and_a_receipt_with_a_result_digest(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
        set_expiry(w, "now() - interval '2 days'")
    authority = rg.authority_from_ring(ring())
    done = execute(w, make_run(w, "idem-grant-1", AGENTS)["run_id"], rt=rt_with(authority))
    assert done["state"] in {"NEEDS_REVIEW", "COMPLETED"}
    rows = w.owner(
        "SELECT redeemed_at, result_sha256 FROM agent.access_review_read_grant WHERE run_id = :r",
        r=done["run_id"] and __import__("uuid").UUID(done["run_id"]),
    )
    assert rows and all(r[0] is not None and r[1] is not None for r in rows)
    allowed = w.owner(
        "SELECT count(*) FROM agent.access_review_policy_decision WHERE tenant_id = :t AND run_id = :r AND reason_code = 'READ_PERMITTED'",
        r=__import__("uuid").UUID(done["run_id"]),
    )[0][0]
    assert allowed == len(rows)  # the receipt and the ledger agree
    evidence = w.owner(
        "SELECT event_type FROM agent.access_review_evidence WHERE tenant_id = :t AND run_id = :r",
        r=__import__("uuid").UUID(done["run_id"]),
    )
    assert ("read_grants",) in [tuple(e) for e in evidence]


def test_a_run_without_a_grant_authority_behaves_as_before(rt_url: str, owner_url: str) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
    done = execute(w, make_run(w, "idem-grant-0", AGENTS)["run_id"], rt=rt_with(None))
    assert done["state"] in {"NEEDS_REVIEW", "COMPLETED"}
    assert (
        w.owner("SELECT count(*) FROM agent.access_review_read_grant WHERE tenant_id = :t")[0][0]
        == 0
    )


def test_a_grant_is_refused_for_another_page_run_or_arguments_and_when_expired_or_used_twice(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
    authority = rg.authority_from_ring(ring())
    run, other = a_run(w, "idem-grant-a"), a_run(w, "idem-grant-b")
    assert issue_redeem(w, authority, run) == [None]  # the read it was issued for
    assert issue_redeem(w, authority, run, twice=True) == [None, rg.GRANT_REPLAYED]  # single use
    assert issue_redeem(w, authority, run, page=0, redeem_page=1) == [
        rg.GRANT_ARGUMENTS
    ]  # a grant for page 0 cannot fetch page 1
    assert issue_redeem(w, authority, run, redeem_for=other) == [rg.GRANT_TENANT] or issue_redeem(
        w, authority, run, redeem_for=other
    ) == [rg.GRANT_RUN]  # a grant for run A is refused for run B
    assert issue_redeem(w, authority, run, later=timedelta(minutes=5)) == [rg.GRANT_EXPIRED]


def test_a_missing_forged_or_foreign_key_grant_is_refused_and_rotation_keeps_it_valid(
    rt_url: str, owner_url: str
) -> None:
    w = World(rt_url, owner_url).start()
    with TestClient(w.on(), base_url="https://id.zoiko.test") as http:
        release(http, w)
    first = ring()
    authority = rg.authority_from_ring(first)
    run = a_run(w, "idem-grant-c")

    async def go(c: Any) -> list[str | None]:
        now = datetime.now(UTC)
        token = await rg.issue(
            c, authority, run, tool=READ, resource="mandates:page", page=0, now=now
        )
        first.rotate(
            LocalSigner("read-grant-kid-2")
        )  # the signing key rotates; the old one is still accepted inside its window
        out = [
            await rg.redeem(
                c, authority, run, None, tool=READ, resource="mandates:page", page=0, now=now
            ),
            await rg.redeem(
                c,
                authority,
                run,
                "not.a.token",
                tool=READ,
                resource="mandates:page",
                page=0,
                now=now,
            ),
            await rg.redeem(
                c,
                rg.authority_from_ring(KeyRing(LocalSigner("someone-else"))),
                run,
                token,
                tool=READ,
                resource="mandates:page",
                page=0,
                now=now,
            ),
            await rg.redeem(
                c, authority, run, token, tool=READ, resource="mandates:page", page=0, now=now
            ),
        ]
        return out

    assert w.db(go) == [rg.GRANT_MISSING, rg.GRANT_INVALID, rg.GRANT_INVALID, None]
