"""The operator's work list for corrected results (CR-211). Runs in the caller's operator-scoped transaction.

Verify API corrections and missed confirmation deadlines are found by the platform. Corrections of anything else are entered by hand. Closing an item records what the operator did; it
changes no result, grants or removes no access, and is not the customer's own confirmation.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_db import in_tenant

from zid_platform.modules.verify_api.application import unlimited_service
from zid_platform.modules.verify_api.domain import application_receipts as rules
from zid_platform.modules.verify_api.domain.model import PartnerError
from zid_platform.modules.verify_api.infrastructure import correction_store as db

MANUAL_KINDS = ("IDENTITY_CASE", "PASS", "CREDENTIAL", "OTHER")


def _item(company: str, tenant_id: str, row: dict[str, Any], now: datetime) -> dict[str, Any]:
    due = rules.due_at(row["completed_at"], row["confirm_within_hours"], row["required_since"])
    return {
        "tenant_id": tenant_id,
        "company": company,
        "kind": "VERIFY_API",
        "reference": row["session_id"],
        "revision": row["revision"],
        "application": row["application_name"],
        "environment": row["environment"],
        "outcome": row["outcome"],
        "previous_outcome": row["previous_outcome"],
        "what": None,
        "changed_at": row["completed_at"].isoformat(),
        "customer_confirmed": row["confirmed"],
        "due_at": due.isoformat() if due else None,
        "overdue": bool(due and now > due and not row["confirmed"]),
        "approval_withdrawn": row["approval_withdrawn"],
    }


def _manual(company: str, tenant_id: str, row: dict[str, Any]) -> dict[str, Any]:
    return {
        "tenant_id": tenant_id,
        "company": company,
        "kind": row["kind"],
        "reference": row["reference"],
        "revision": row["revision"],
        "application": None,
        "environment": None,
        "outcome": None,
        "previous_outcome": None,
        "what": row["what"],
        "changed_at": row["opened_at"].isoformat(),
        "customer_confirmed": False,
        "due_at": None,
        "overdue": False,
        "approval_withdrawn": False,
    }


async def work_list(
    conn: AsyncConnection, *, sandbox: bool = False, now: datetime | None = None
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    items: list[dict[str, Any]] = []
    applications: list[dict[str, Any]] = []
    companies = await unlimited_service.companies(conn)
    for tenant_id, name in companies:
        async with in_tenant(conn, tenant_id):
            items += [
                _item(name, tenant_id, r, now)
                for r in await db.open_sessions(conn, tenant_id, now, sandbox=sandbox)
            ]
            items += [_manual(name, tenant_id, r) for r in await db.manual_open(conn, tenant_id)]
            applications += [
                {
                    **a,
                    "application_id": str(a["application_id"]),
                    "tenant_id": tenant_id,
                    "company": name,
                }
                for a in await db.applications(conn, tenant_id)
            ]
    # withdrawn approvals first, then missed deadlines
    items.sort(key=lambda i: (not i["approval_withdrawn"], not i["overdue"]))
    return {
        "items": items,
        "applications": applications,
        "companies": [{"tenant_id": t, "company": n} for t, n in companies],
    }


async def add(
    conn: AsyncConnection, *, tenant_id: str, kind: str, reference: str, what: str, operator: str
) -> dict[str, Any]:
    if kind not in MANUAL_KINDS:
        raise PartnerError("VALIDATION_FAILED", "Choose the kind of record that was corrected.")
    if tenant_id not in {t for t, _ in await unlimited_service.companies(conn)}:
        raise PartnerError("NOT_FOUND", "There is no such company.")
    async with in_tenant(conn, tenant_id):
        revision = await db.add_manual(
            conn,
            tenant_id=tenant_id,
            kind=kind,
            reference=reference.strip(),
            what=what.strip(),
            operator=operator,
            now=datetime.now(UTC),
        )
    return {
        "tenant_id": tenant_id,
        "kind": kind,
        "reference": reference.strip(),
        "revision": revision,
    }


async def close(
    conn: AsyncConnection,
    *,
    tenant_id: str,
    kind: str,
    reference: str,
    revision: int,
    resolution: str,
    operator: str,
) -> dict[str, Any]:
    note = resolution.strip()
    if len(note) < 10:
        raise PartnerError("VALIDATION_FAILED", "Say what was done, in at least 10 characters.")
    key: dict[str, Any] = {
        "tenant_id": tenant_id,
        "reference": reference,
        "revision": revision,
        "operator": operator,
        "resolution": note,
        "now": datetime.now(UTC),
    }
    async with in_tenant(conn, tenant_id):
        if kind == "VERIFY_API":
            latest = await db.latest_revision(conn, tenant_id, reference)
            if latest is None:
                raise PartnerError("NOT_FOUND", "There is no such result.")
            # a screen opened before a newer correction must not close it
            closed = latest == revision and await db.close_detected(conn, **key)
        else:
            closed = await db.close_manual(conn, kind=kind, **key)
    if not closed:
        raise PartnerError(
            "VALIDATION_FAILED", "This item changed or was already closed. Reload the list."
        )
    return {"tenant_id": tenant_id, "kind": kind, "reference": reference, "revision": revision}
