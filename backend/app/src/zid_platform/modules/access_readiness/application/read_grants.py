"""A signed, single-use grant for every read (design: docs/specs/daara-remaining-design.md item 5).

Each read of the agent (one page of mandates, one agent identity, a page of agents) is authorised by a short-lived grant the cell signs for exactly that read: this tenant, this run,
this tool, this resource, this page, and the digest of those arguments. The read is then served only if the grant redeems: the signature verifies (a retired key still verifies
inside its window), the audience is the read server, the tenant, run, tool and arguments digest are the ones actually being read, it has not expired, and its id has never been
redeemed before (a database row set once). A grant for another run, page or company, or used twice, is refused before anything is read.

The same code runs in the cell, in the worker and, behind the runner's read call, for a separate runner: the grant is issued and redeemed with the same checks whether or not a network
is between them. Each redeemed grant is a row; after the read the row also holds the digest of what the read returned, so the evidence of a run lists, per read, the grant, the
arguments digest and the result digest.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

READ_GRANT_TYP = "zid-access-review-read-grant+jwt"
READ_SERVER = "zid:access-readiness:read-server"
GRANT_LIFETIME = timedelta(seconds=120)

GRANT_AUDIENCE = "READ_GRANT_AUDIENCE"
GRANT_TENANT = "READ_GRANT_TENANT"
GRANT_RUN = "READ_GRANT_RUN"
GRANT_TOOL = "READ_GRANT_TOOL"
GRANT_ARGUMENTS = "READ_GRANT_ARGUMENTS"
GRANT_EXPIRED = "READ_GRANT_EXPIRED"
GRANT_REPLAYED = "READ_GRANT_REPLAYED"
GRANT_INVALID = "READ_GRANT_INVALID"
GRANT_MISSING = "READ_GRANT_MISSING"


@dataclass(frozen=True, slots=True)
class ReadGrantAuthority:
    """What the cell signs and verifies grants with: its own signing ring (`sign(claims)`, `verify(token) -> claims`). A verify that raises is a refusal."""

    sign: Callable[[Mapping[str, Any]], str]
    verify: Callable[[str], Mapping[str, Any]]


def authority_from_ring(ring: Any) -> ReadGrantAuthority:
    """The authority over a `zid_crypto.KeyRing`: signed with its active key, verified against it and its retiring keys."""
    return ReadGrantAuthority(
        sign=lambda claims: str(ring.sign(dict(claims), typ=READ_GRANT_TYP)),
        verify=lambda token: dict(ring.verify(token, typ=READ_GRANT_TYP)[1]),
    )


def args_digest(arguments: Mapping[str, Any]) -> str:
    """The digest a read is bound to: canonical JSON (sorted keys, no spaces), SHA-256."""
    canonical = json.dumps(arguments, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def read_arguments(run: Mapping[str, Any], tool: str, resource: str, page: int) -> dict[str, Any]:
    return {"run_id": str(run["run_id"]), "tool": tool, "resource": resource, "page": page}


def grant_problems(
    claims: Mapping[str, Any],
    *,
    tenant_id: str,
    run_id: str,
    tool: str,
    arguments_digest: str,
    now: datetime,
) -> list[str]:
    """What is wrong with a verified grant for the read about to be served. Pure."""
    problems = []
    if claims.get("aud") != READ_SERVER:
        problems.append(GRANT_AUDIENCE)
    if claims.get("tenant_id") != tenant_id:
        problems.append(GRANT_TENANT)
    if claims.get("run_id") != run_id:
        problems.append(GRANT_RUN)
    if claims.get("tool") != tool:
        problems.append(GRANT_TOOL)
    if claims.get("args_sha256") != arguments_digest:
        problems.append(GRANT_ARGUMENTS)
    exp = claims.get("exp")
    if not isinstance(exp, int) or exp <= int(now.timestamp()):
        problems.append(GRANT_EXPIRED)
    if not claims.get("jti"):
        problems.append(GRANT_INVALID)
    return problems


async def issue(
    conn: AsyncConnection,
    authority: ReadGrantAuthority,
    run: Mapping[str, Any],
    *,
    tool: str,
    resource: str,
    page: int,
    now: datetime,
) -> str:
    """Record and sign one grant for exactly this read. The token is returned to the caller and is never stored."""
    jti = uuid.uuid4()
    arguments = read_arguments(run, tool, resource, page)
    digest = args_digest(arguments)
    expires = now + GRANT_LIFETIME
    await conn.execute(
        text(
            "INSERT INTO agent.access_review_read_grant (jti, tenant_id, run_id, tool, resource, page, args_sha256, issued_at, expires_at) "
            "VALUES (:j, :t, :r, :tool, :res, :p, :d, :now, :exp)"
        ),
        {
            "j": jti,
            "t": uuid.UUID(str(run["tenant_id"])),
            "r": uuid.UUID(str(run["run_id"])),
            "tool": tool,
            "res": resource,
            "p": page,
            "d": digest,
            "now": now,
            "exp": expires,
        },
    )
    return authority.sign(
        {
            "iss": "zid-cell",
            "aud": READ_SERVER,
            "sub": str(run["agent_principal_id"]),
            "tenant_id": str(run["tenant_id"]),
            "run_id": str(run["run_id"]),
            "jti": str(jti),
            "tool": tool,
            "resource": resource,
            "page": page,
            "args_sha256": digest,
            "iat": int(now.timestamp()),
            "nbf": int(now.timestamp()),
            "exp": int(expires.timestamp()),
        }
    )


async def redeem(
    conn: AsyncConnection,
    authority: ReadGrantAuthority,
    run: Mapping[str, Any],
    token: str | None,
    *,
    tool: str,
    resource: str,
    page: int,
    now: datetime,
) -> str | None:
    """None when the read may be served; otherwise the reason it may not. The arguments digest is of the read actually about to run, not of what the grant claims."""
    if not token:
        return GRANT_MISSING
    try:
        claims = authority.verify(token)
    except Exception:  # noqa: BLE001 - a grant that does not verify is a refusal, whatever the reason
        return GRANT_INVALID
    arguments = read_arguments(run, tool, resource, page)
    problems = grant_problems(
        claims,
        tenant_id=str(run["tenant_id"]),
        run_id=str(run["run_id"]),
        tool=tool,
        arguments_digest=args_digest(arguments),
        now=now,
    )
    if problems:
        return problems[0]
    try:
        jti = uuid.UUID(str(claims["jti"]))
    except ValueError:
        return GRANT_INVALID
    row = (
        await conn.execute(
            text(
                "UPDATE agent.access_review_read_grant SET redeemed_at = :now WHERE jti = :j AND redeemed_at IS NULL AND tenant_id = :t AND run_id = :r "
                "RETURNING jti"
            ),
            {
                "now": now,
                "j": jti,
                "t": uuid.UUID(str(run["tenant_id"])),
                "r": uuid.UUID(str(run["run_id"])),
            },
        )
    ).first()
    return (
        None if row is not None else GRANT_REPLAYED
    )  # unknown id or already redeemed: the same refusal


async def record_result(
    conn: AsyncConnection, run_id: str, tool: str, resource_prefix: str, result_sha256: str
) -> int:
    """After the read: the digest of what it returned, on every redeemed grant of this run and tool that has none yet (set once)."""
    res = await conn.execute(
        text(
            "UPDATE agent.access_review_read_grant SET result_sha256 = :d WHERE run_id = :r AND tool = :tool AND resource LIKE :p "
            "AND redeemed_at IS NOT NULL AND result_sha256 IS NULL"
        ),
        {"d": result_sha256, "r": uuid.UUID(run_id), "tool": tool, "p": resource_prefix + "%"},
    )
    return int(res.rowcount or 0)


async def run_receipts(conn: AsyncConnection, run_id: str) -> list[dict[str, Any]]:
    """Per read of a run: the grant, the arguments digest and the result digest (never a token)."""
    rows = (
        await conn.execute(
            text(
                "SELECT jti, tool, resource, page, args_sha256, redeemed_at, result_sha256 FROM agent.access_review_read_grant WHERE run_id = :r ORDER BY issued_at, jti"
            ),
            {"r": uuid.UUID(run_id)},
        )
    ).all()
    return [
        {
            "grant_id": str(r.jti),
            "tool": r.tool,
            "resource": r.resource,
            "page": r.page,
            "args_sha256": r.args_sha256,
            "redeemed": r.redeemed_at is not None,
            "result_sha256": r.result_sha256,
        }
        for r in rows
    ]


async def mismatch(conn: AsyncConnection, run_id: str) -> list[str]:
    """Reads the ledger allowed that have no redeemed grant, and redeemed grants with no allowed read: the receipt and the ledger must agree."""
    row = (
        await conn.execute(
            text(
                "SELECT (SELECT count(*) FROM agent.access_review_policy_decision WHERE run_id = :r AND outcome = 'ALLOW' AND reason_code = 'READ_PERMITTED') AS allowed, "
                "(SELECT count(*) FROM agent.access_review_read_grant WHERE run_id = :r AND redeemed_at IS NOT NULL AND resource NOT LIKE 'runner:%') AS redeemed"
            ),
            {"r": uuid.UUID(run_id)},
        )
    ).first()
    assert row is not None
    return (
        []
        if int(row.allowed) == int(row.redeemed)
        else [f"READ_GRANTS_{int(row.redeemed)}_OF_{int(row.allowed)}_READS"]
    )
