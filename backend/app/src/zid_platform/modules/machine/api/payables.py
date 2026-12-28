"""Accounts payable for agents (CR-190). People's side of bills, suppliers, purchase orders and payment batches; the agent's side is the platform's
own tools (`invoices.approve`, `purchases.create`, `payments.prepare`) through the tool gateway.

    GET  /v1/machine/payables/policy                     payables.read            the company policy (defaults until saved)
    PUT  /v1/machine/payables/policy                     payables.policy.manage   bands, holds, tolerance, automatic agent run
    PUT  /v1/machine/payables/policy/payer               payables.policy.manage   the company's paying account (sealed, shown masked)
    GET  /v1/machine/payables/bills                      payables.read
    POST /v1/machine/payables/bills                      payables.bill.create     add a bill (never an agent)
    GET  /v1/machine/payables/bills/{id}                 payables.read            with its history and approvals
    PUT  /v1/machine/payables/bills/{id}                 payables.bill.create     correct a pending bill
    POST /v1/machine/payables/bills/{id}/approve         invoice.approve          a person's approval (two people above the band)
    POST /v1/machine/payables/bills/{id}/{action}        payables.bill.manage     hold, release, reject, void, reopen, recheck
    POST /v1/machine/payables/files                      payables.bill.create     upload a bill: scanned, sealed, read by OCR
    GET  /v1/machine/payables/files/{id}                 payables.read            the uploaded file
    GET  /v1/machine/payables/suppliers                  payables.read
    POST /v1/machine/payables/suppliers                  payables.supplier.manage
    GET  /v1/machine/payables/suppliers/{id}             payables.read            bank details masked
    PUT  /v1/machine/payables/suppliers/{id}             payables.supplier.manage
    POST /v1/machine/payables/suppliers/{id}/{action}    payables.supplier.manage block, unblock, verify, unverify
    POST /v1/machine/payables/suppliers/{id}/bank        payables.supplier.bank.change  ask for new bank details
    GET  /v1/machine/payables/bank-changes               payables.read
    POST /v1/machine/payables/bank-changes/{id}/{decision} payables.supplier.bank.change confirm, reject (a second person) or cancel
    GET  /v1/machine/payables/orders                     payables.read
    POST /v1/machine/payables/orders                     purchase.manage          a person asks for a purchase
    GET  /v1/machine/payables/orders/{id}                payables.read
    POST /v1/machine/payables/orders/{id}/{action}       purchase.approve | purchase.manage
    GET  /v1/machine/payables/batches                    payables.read
    POST /v1/machine/payables/batches                    payment.prepare
    GET  /v1/machine/payables/batches/{id}               payables.read
    POST /v1/machine/payables/batches/{id}/release       payment.release          a different person, who approved none of its bills
    POST /v1/machine/payables/batches/{id}/export        payment.release          the bank file (PAIN001 or CSV)
    POST /v1/machine/payables/batches/{id}/{action}      payment.release          paid, cancel

Nothing here moves money.
"""

from __future__ import annotations

import base64
import binascii
from collections.abc import Mapping
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from zid_db import tenant_transaction
from zid_errors import ZidError

from zid_platform.api_auth import Caller, authenticated_caller, request_engine
from zid_platform.modules.evidence.ports import (
    OcrError,
    ocr_read,
    ocr_url,
    open_blob,
    open_sealed,
    scan_content,
    seal,
    seal_blob,
)
from zid_platform.modules.machine.api.registers import (
    _plan,
    audit_agent_run,
    audit_if_approved,
    bill_agent_runs,
    purchase_agent_run,
)
from zid_platform.modules.machine.application import (
    payables,
    payables_documents,
    payables_orders,
    payables_payments,
)
from zid_platform.modules.machine.domain.agents import MachineError
from zid_platform.modules.machine.domain.payables import PayablesError
from zid_platform.modules.machine.infrastructure import payables_store as store
from zid_platform.modules.tenant.ports import approval_limit_check, covered_actions
from zid_platform.protected import protected_action

router = APIRouter(prefix="/v1/machine/payables", tags=["payables"])
CallerDep = Annotated[Caller, Depends(authenticated_caller)]
SEALED_FOR_EVER = 100 * 365 * 24 * 3600  # bank details live as long as the row that holds them

_FORBIDDEN = {
    "APPROVER_ADDED_BILL", "APPROVER_ALREADY_APPROVED", "APPROVER_REQUESTED_ORDER", "RELEASER_PREPARED_BATCH", "RELEASER_APPROVED_BILL",
    "BANK_CHANGE_SAME_PERSON", "BANK_CHANGE_NOT_YOURS", "AGENT_FORBIDDEN", "APPROVAL_LIMIT_EXCEEDED", "APPROVAL_LIMIT_CURRENCY",
}  # fmt: skip


def _error(e: PayablesError) -> ZidError:
    code = e.code
    if code.endswith("_NOT_FOUND"):
        status = 404
    elif code in _FORBIDDEN:
        status = 403
    elif code in (
        "ARGUMENT_INVALID",
        "POLICY_INVALID",
        "BANK_INVALID",
        "BILL_TOTALS_MISMATCH",
        "DOCUMENT_INVALID",
    ):
        status = 422
    elif code == "DOCUMENT_NOT_SCANNED":
        status = 503
    else:
        status = 409
    return ZidError(code, e.detail or code, http_status=status)


def _person(caller: Caller) -> str:
    """People only: an agent's workload credential never adds a bill, changes bank details, approves as a person or releases a payment."""
    if "workload" in caller.scope:
        raise ZidError(
            "AGENT_FORBIDDEN",
            "An agent acts on payables only through the platform's tools.",
            http_status=403,
        )
    return caller.ctx.principal_id or ""


def _limit(conn: Any, person: str, action: str) -> Any:
    """The person's own approval limit, if the Owner gave them one (CR-195): an Owner's grant carries none, so it never refuses."""

    async def check(amount: Decimal, currency: str) -> str | None:
        return await approval_limit_check(conn, person, action, amount, currency)

    return check


class Body(BaseModel):
    """The fields each route reads are checked by the payables rules; anything else is ignored by them."""

    model_config = ConfigDict(extra="allow")


async def _seal(
    tenant: str, purpose: str, binding: Mapping[str, str], payload: Mapping[str, object]
) -> str:
    return await seal(tenant, purpose, binding, payload, ttl_seconds=SEALED_FOR_EVER)


def _pepper(request: Request) -> bytes:
    return bytes(getattr(request.app.state, "screening_signal_pepper", b"") or b"")


# A member the Owner gave approval rights can read what they approve, and only that: no suppliers, no settings, no bank changes (CR-195).
BILL_READERS = ("invoice.approve", "payment.release")
ORDER_READERS = ("purchase.approve",)
BATCH_READERS = ("payment.release",)
ANY_APPROVER = ("invoice.approve", "purchase.approve", "payment.release")


async def _read_as(conn: Any, caller: Caller, action: str, also: tuple[str, ...]) -> str:
    """The action to ask the policy decision point about: `payables.read` when the person holds it, else the approval right they hold that lets them see this."""
    if not also:
        return action
    covered = await covered_actions(conn, caller.ctx.principal_id or "")
    if covered is None or action in covered:
        return action
    return next((a for a in also if a in covered), action)


async def _run(
    request: Request,
    caller: Caller,
    work: Any,
    *,
    action: str,
    resource: str,
    write: bool = True,
    also: tuple[str, ...] = (),
) -> dict[str, Any]:
    try:
        async with tenant_transaction(request_engine(request), caller.ctx) as conn:
            if write:
                await _plan(conn, request)
            action = await _read_as(conn, caller, action, also)
            decision = await protected_action(conn, caller, action=action, resource=resource)
            result: dict[str, Any] = await work(
                conn, caller.ctx.tenant_id or "", decision.decision_id
            )
            return result
    except PayablesError as e:
        raise _error(e) from e


# ---------------------------------------------------------------- policy


@router.get("/policy")
async def get_policy(request: Request, caller: CallerDep) -> dict[str, Any]:
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.get_policy(c),
        write=False,
        action="payables.read",
        resource="payables:policy",
        also=ANY_APPROVER,
    )


@router.put("/policy")
async def set_policy(body: Body, request: Request, caller: CallerDep) -> dict[str, Any]:
    by = _person(caller)
    raw = body.model_dump()
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.set_policy(c, t, raw, by=by),
        action="payables.policy.manage",
        resource="payables:policy",
    )


@router.put("/policy/payer")
async def set_payer(body: Body, request: Request, caller: CallerDep) -> dict[str, Any]:
    by = _person(caller)
    raw = body.model_dump()
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.set_payer(c, t, raw, by=by, seal=_seal),
        action="payables.policy.manage",
        resource="payables:payer",
    )


# ---------------------------------------------------------------- bills


@router.get("/bills")
async def list_bills(
    request: Request, caller: CallerDep, status: str | None = None, supplier_id: str | None = None
) -> dict[str, Any]:
    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return {
            "bills": await store.list_bills(
                c, status=status, supplier_id=_id(supplier_id) if supplier_id else None
            )
        }

    return await _run(
        request,
        caller,
        work,
        write=False,
        action="payables.read",
        resource="invoice:*",
        also=BILL_READERS,
    )


@router.post("/bills", status_code=201)
async def add_bill(body: Body, request: Request, caller: CallerDep) -> dict[str, Any]:
    by = _person(caller)
    raw = body.model_dump()
    doc = raw.get("document_id")

    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        bill = await payables.add_bill(
            c,
            t,
            raw,
            by=by,
            source="UPLOAD" if doc else "MANUAL",
            document_id=str(doc) if doc else None,
        )
        return await _agent_on_ready(c, request, caller, bill)

    return await _run(request, caller, work, action="payables.bill.create", resource="invoice:*")


@router.get("/bills/{bill_id}")
async def get_bill(bill_id: str, request: Request, caller: CallerDep) -> dict[str, Any]:
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.bill_detail(c, _id(bill_id)),
        write=False,
        action="payables.read",
        resource=f"invoice:{bill_id}",
        also=BILL_READERS,
    )


@router.put("/bills/{bill_id}")
async def edit_bill(
    bill_id: str, body: Body, request: Request, caller: CallerDep
) -> dict[str, Any]:
    by = _person(caller)
    raw = body.model_dump()
    bid = _id(bill_id)

    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return await _agent_on_ready(
            c, request, caller, await payables.edit_bill(c, t, bid, raw, by=by)
        )

    return await _run(
        request, caller, work, action="payables.bill.create", resource=f"invoice:{bid}"
    )


@router.post("/bills/{bill_id}/{action}")
async def bill_action(
    bill_id: str, action: str, body: Body, request: Request, caller: CallerDep
) -> dict[str, Any]:
    by = _person(caller)
    raw = body.model_dump()
    bid = _id(bill_id)
    if action == "approve":

        async def approve(c: Any, t: str, d: str) -> dict[str, Any]:
            out = await payables.person_approve(
                c,
                t,
                bid,
                by=by,
                decision_id=d,
                raw=raw,
                limit_check=_limit(c, by, "invoice.approve"),
            )
            if out.get("status") == "APPROVED":
                await audit_if_approved(c, request, caller, "bill", bid)
            return out

        return await _run(
            request, caller, approve, action="invoice.approve", resource=f"invoice:{bid}"
        )
    if action == "audit":
        return await _run(
            request,
            caller,
            lambda c, t, d: _audit_now(c, request, caller, "bill", bid),
            action="payables.read",
            resource=f"invoice:{bid}",
        )
    if action == "recheck":
        return await _run(
            request,
            caller,
            lambda c, t, d: payables.recheck(c, t, bid, by=by),
            action="payables.bill.manage",
            resource=f"invoice:{bid}",
        )
    if action not in ("hold", "release", "reject", "void", "reopen"):
        raise ZidError("NOT_FOUND", "No such bill action.", http_status=404)
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.person_close(
            c, t, bid, action, by=by, reason=raw.get("reason"), raw=raw
        ),
        action="payables.bill.manage",
        resource=f"invoice:{bid}",
    )


async def _agent_on_ready(
    conn: Any, request: Request, caller: Caller, bill: dict[str, Any]
) -> dict[str, Any]:
    """CR-191: when the company turned on "run the bill agent when a bill is ready", the agent looks at a PENDING bill inside this person's request,
    with this person's own decision, exactly as if they had pressed "Run bill agent". If this person may not start the agent, or anything else stops
    the run, the bill is untouched and waits as before; `agent_run` says why. Never raises: adding the bill already succeeded."""
    policy, _ = await store.load_policy(conn)
    if not (
        policy.auto_run_on_ready
        and policy.auto_run_agent_id
        and policy.auto_run_mandate_id
        and policy.auto_run_represented_id
        and bill.get("status") == "PENDING"
    ):
        return bill
    bill_id = str(bill["bill_id"])
    try:
        async with conn.begin_nested():
            runs = await bill_agent_runs(conn, request, caller, policy, [bill_id])
    except (ZidError, MachineError) as e:
        out = await payables.bill_view(conn, bill_id)
        out["agent_run"] = {"ran": False, "reason": e.code}
        return out
    run = runs[0] if runs else {}
    out = await payables.bill_view(conn, bill_id)
    out["agent_run"] = (
        {"ran": False, "reason": run.get("error"), "codes": run.get("codes", [])}
        if "error" in run
        else {
            "ran": True,
            "approved": run.get("outcome") == "EXECUTED",
            "sent_to_people": run.get("sent_to_people", False),
            "run_id": run.get("run_id"),
        }
    )
    return out


READ_NEEDED = ("vendor", "reference", "amount", "currency")


async def _add_read_bill(
    conn: Any, tenant: str, doc: dict[str, Any], by: str
) -> dict[str, Any] | None:
    """CR-191: an upload becomes a bill at once only when the company asked for it and the reader found the supplier (already in the register), the
    reference, the amount and the currency. Anything less, or any check that refuses it, leaves the upload as a suggestion for a person to finish."""
    read = set(doc.get("read_fields") or [])
    if doc.get("duplicate") or not all(k in read for k in READ_NEEDED):
        return None
    suggested = dict(doc.get("suggested") or {})
    supplier = await store.find_supplier_by_name(conn, str(suggested.get("vendor") or ""))
    if supplier is None:
        return None
    raw = {
        k: v
        for k, v in suggested.items()
        if k
        in (
            "vendor",
            "reference",
            "amount",
            "currency",
            "subtotal",
            "tax_amount",
            "issue_date",
            "due_date",
        )
    }
    raw["supplier_id"] = str(supplier["supplier_id"])
    try:
        async with conn.begin_nested():
            return await payables.add_bill(
                conn, tenant, raw, by=by, source="UPLOAD", document_id=str(doc["document_id"])
            )
    except PayablesError:
        return None


def _id(value: str) -> str:
    from zid_platform.modules.machine.domain.payables import uuid_of

    try:
        return uuid_of(value, "id", required=True) or ""
    except PayablesError as e:
        raise ZidError("NOT_FOUND", "No such record.", http_status=404) from e


async def _audit_now(
    conn: Any, request: Request, caller: Caller, kind: str, item_id: str
) -> dict[str, Any]:
    """The "Check this" button."""
    policy, _ = await store.load_policy(conn)
    if not policy.audit_agent_id:
        raise PayablesError("AUDIT_AGENT_NOT_SET", "choose the audit agent in Settings first")
    try:
        return await audit_agent_run(conn, request, caller, policy, kind, item_id)
    except MachineError as e:
        return {"ran": False, "reason": e.code}


# ---------------------------------------------------------------- uploaded bills


class FileBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_name: str = Field(min_length=1, max_length=200)
    content_base64: str = Field(min_length=4, max_length=14_000_000)
    page_image_base64: str | None = Field(default=None, max_length=11_000_000)


def _b64(value: str | None) -> bytes | None:
    if value is None:
        return None
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as e:
        raise ZidError("DOCUMENT_INVALID", "The file is not valid base64.", http_status=422) from e


@router.post("/files", status_code=201)
async def upload_bill(body: FileBody, request: Request, caller: CallerDep) -> dict[str, Any]:
    by = _person(caller)
    content, page = _b64(body.content_base64) or b"", _b64(body.page_image_base64)
    scanner = getattr(request.app.state, "evidence_scanner", None)
    url = ocr_url()

    async def scan(data: bytes) -> tuple[str, str]:
        v = await scan_content(scanner, data)
        return v.state, v.scanner

    async def ocr(image: bytes) -> tuple[str, str]:
        assert url is not None
        regions, engine = await ocr_read(url, image, [], "eng")
        return "\n".join(str(r.get("text", "")) for r in regions), engine

    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        try:
            doc = await payables_documents.upload(
                c, t, content=content, file_name=body.file_name, page_image=page, by=by, scan=scan, seal_blob=seal_blob, ocr=ocr if url else None,
            )  # fmt: skip
        except OcrError as e:  # never raised past the reader; kept for safety
            raise PayablesError("DOCUMENT_NOT_SCANNED", str(e)) from e
        policy, _ = await store.load_policy(c)
        bill = await _add_read_bill(c, t, doc, by) if policy.add_read_bills else None
        if bill is not None:
            doc["bill"] = await _agent_on_ready(c, request, caller, bill)
        return doc

    return await _run(request, caller, work, action="payables.bill.create", resource="invoice:*")


@router.get("/files/{document_id}")
async def download_bill(document_id: str, request: Request, caller: CallerDep) -> Response:
    did = _id(document_id)
    body, media, name = await _run(
        request,
        caller,
        lambda c, t, d: payables_documents.open_document(c, t, did, open_blob=open_blob),
        write=False,
        action="payables.read",
        resource=f"invoice:file:{did}",
        also=BILL_READERS,
    )
    return Response(
        content=body, media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{name}"', "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"},
    )  # fmt: skip


# ---------------------------------------------------------------- suppliers


@router.get("/suppliers")
async def list_suppliers(request: Request, caller: CallerDep) -> dict[str, Any]:
    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return {"suppliers": [payables.supplier_view(s) for s in await store.list_suppliers(c)]}

    return await _run(
        request, caller, work, write=False, action="payables.read", resource="supplier:*"
    )


@router.post("/suppliers", status_code=201)
async def add_supplier(body: Body, request: Request, caller: CallerDep) -> dict[str, Any]:
    by = _person(caller)
    raw = body.model_dump()
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.add_supplier(c, t, raw, by=by),
        action="payables.supplier.manage",
        resource="supplier:*",
    )


@router.get("/suppliers/{supplier_id}")
async def get_supplier(supplier_id: str, request: Request, caller: CallerDep) -> dict[str, Any]:
    sid = _id(supplier_id)
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.supplier_detail(c, sid),
        write=False,
        action="payables.read",
        resource=f"supplier:{sid}",
    )


@router.put("/suppliers/{supplier_id}")
async def edit_supplier(
    supplier_id: str, body: Body, request: Request, caller: CallerDep
) -> dict[str, Any]:
    by, sid, raw = _person(caller), _id(supplier_id), body.model_dump()
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.edit_supplier(c, t, sid, raw, by=by),
        action="payables.supplier.manage",
        resource=f"supplier:{sid}",
    )


@router.post("/suppliers/{supplier_id}/{action}")
async def supplier_action(
    supplier_id: str, action: str, body: Body, request: Request, caller: CallerDep
) -> dict[str, Any]:
    by, sid, raw = _person(caller), _id(supplier_id), body.model_dump()
    if action == "bank":
        pepper = _pepper(request)
        return await _run(
            request,
            caller,
            lambda c, t, d: payables.request_bank_change(
                c, t, sid, raw, by=by, seal=_seal, pepper=pepper
            ),
            action="payables.supplier.bank.change",
            resource=f"supplier:{sid}",
        )
    if action not in ("block", "unblock", "verify", "unverify"):
        raise ZidError("NOT_FOUND", "No such supplier action.", http_status=404)
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.supplier_status(c, t, sid, action, raw, by=by),
        action="payables.supplier.manage",
        resource=f"supplier:{sid}",
    )


@router.get("/bank-changes")
async def list_bank_changes(
    request: Request, caller: CallerDep, open_only: bool = True
) -> dict[str, Any]:
    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return {
            "bank_changes": [
                {k: v for k, v in x.items() if k != "new_fingerprint"}
                for x in await store.bank_changes(c, open_only=open_only)
            ]
        }

    return await _run(
        request, caller, work, write=False, action="payables.read", resource="supplier:*"
    )


@router.post("/bank-changes/{change_id}/{decision}")
async def decide_bank_change(
    change_id: str, decision: str, body: Body, request: Request, caller: CallerDep
) -> dict[str, Any]:
    by, cid, raw = _person(caller), _id(change_id), body.model_dump()
    if decision not in ("confirm", "reject", "cancel"):
        raise ZidError("NOT_FOUND", "No such decision.", http_status=404)
    return await _run(
        request,
        caller,
        lambda c, t, d: payables.decide_bank_change(
            c, t, cid, decision, by=by, reason=raw.get("reason")
        ),
        action="payables.supplier.bank.change",
        resource=f"supplier:bank-change:{cid}",
    )


# ---------------------------------------------------------------- purchase orders


async def _purchase_agent_on_ask(
    conn: Any, request: Request, caller: Caller, order: dict[str, Any]
) -> dict[str, Any]:
    """CR-208: when the company chose a purchase agent, it looks at a request inside the asking person's request. Never raises: asking already
    succeeded; if the agent cannot run or does not approve, the request waits for another person and `agent_run` says why."""
    policy, _ = await store.load_policy(conn)
    if not (
        policy.purchase_agent_id and policy.purchase_mandate_id and policy.purchase_represented_id
    ):
        return order
    request_id = str(order["request_id"])
    try:
        async with conn.begin_nested():
            run = await purchase_agent_run(conn, request, caller, policy, request_id)
    except (ZidError, MachineError) as e:
        agent_run: dict[str, Any] = {"ran": False, "reason": e.code}
    else:
        if not run["allowed"]:
            agent_run = {"ran": False, "reason": "TOOL_RUN_DENIED", "codes": run["codes"]}
        else:
            res = run.get("result") or {}
            agent_run = {
                "ran": True,
                "approved": run["outcome"] == "EXECUTED",
                "checks": res.get("checks", []),
                "run_id": run["run_id"],
            }
    if agent_run.get("approved"):
        await audit_if_approved(conn, request, caller, "order", request_id)
    out = await payables_orders.order_detail(conn, request_id)
    out["agent_run"] = agent_run
    return out


@router.get("/orders")
async def list_orders(
    request: Request, caller: CallerDep, status: str | None = None
) -> dict[str, Any]:
    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return {"orders": await store.list_orders(c, status=status)}

    return await _run(
        request,
        caller,
        work,
        write=False,
        action="payables.read",
        resource="purchase:*",
        also=ORDER_READERS,
    )


@router.post("/orders", status_code=201)
async def add_order(body: Body, request: Request, caller: CallerDep) -> dict[str, Any]:
    by, raw = _person(caller), body.model_dump()

    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        o = await payables_orders.add_order(c, t, raw, by=by)
        return await _purchase_agent_on_ask(c, request, caller, o)

    return await _run(
        request,
        caller,
        work,
        action="purchase.manage",
        resource="purchase:new",
    )


@router.post("/orders/read")
async def read_order_quote(body: FileBody, request: Request, caller: CallerDep) -> dict[str, Any]:
    """CR-208: fill a purchase request in from the supplier's quotation. Read only: the file is scanned, read and not kept."""
    _person(caller)
    content, page = _b64(body.content_base64) or b"", _b64(body.page_image_base64)
    scanner = getattr(request.app.state, "evidence_scanner", None)
    url = ocr_url()

    async def scan(data: bytes) -> tuple[str, str]:
        v = await scan_content(scanner, data)
        return v.state, v.scanner

    async def ocr(image: bytes) -> tuple[str, str]:
        assert url is not None
        regions, engine = await ocr_read(url, image, [], "eng")
        return "\n".join(str(r.get("text", "")) for r in regions), engine

    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return await payables_documents.read_quote_file(
            content=content, page_image=page, scan=scan, ocr=ocr if url else None
        )

    return await _run(request, caller, work, action="purchase.manage", resource="purchase:new")


@router.get("/orders/{request_id}")
async def get_order(request_id: str, request: Request, caller: CallerDep) -> dict[str, Any]:
    rid = _id(request_id)
    return await _run(
        request,
        caller,
        lambda c, t, d: payables_orders.order_detail(c, rid),
        write=False,
        action="payables.read",
        resource=f"purchase:{rid}",
        also=ORDER_READERS,
    )


@router.post("/orders/{request_id}/{action}")
async def order_action(
    request_id: str, action: str, body: Body, request: Request, caller: CallerDep
) -> dict[str, Any]:
    by, rid, raw = _person(caller), _id(request_id), body.model_dump()
    if action not in ("approve", "reject", "order", "receive", "close", "cancel", "audit"):
        raise ZidError("NOT_FOUND", "No such order action.", http_status=404)
    if action == "audit":
        return await _run(
            request,
            caller,
            lambda c, t, d: _audit_now(c, request, caller, "order", rid),
            action="payables.read",
            resource=f"purchase:{rid}",
        )

    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return await payables_orders.order_action(
            c,
            t,
            rid,
            action,
            raw,
            by=by,
            decision_id=d,
            limit_check=_limit(c, by, "purchase.approve"),
        )

    if action in ("approve", "reject"):
        # approving spend is a separate right from running the order

        async def decide(c: Any, t: str, d: str) -> dict[str, Any]:
            out: dict[str, Any] = await work(c, t, d)
            if action == "approve":
                await audit_if_approved(c, request, caller, "order", rid)
            return out

        return await _run(
            request, caller, decide, action="purchase.approve", resource=f"purchase:{rid}"
        )
    return await _run(request, caller, work, action="purchase.manage", resource=f"purchase:{rid}")


# ---------------------------------------------------------------- payment batches


@router.get("/batches")
async def list_batches(request: Request, caller: CallerDep) -> dict[str, Any]:
    async def work(c: Any, t: str, d: str) -> dict[str, Any]:
        return {"batches": await store.list_batches(c)}

    return await _run(
        request,
        caller,
        work,
        write=False,
        action="payables.read",
        resource="payment:*",
        also=BATCH_READERS,
    )


@router.post("/batches", status_code=201)
async def prepare_batch(body: Body, request: Request, caller: CallerDep) -> dict[str, Any]:
    by, raw = _person(caller), body.model_dump()
    return await _run(
        request,
        caller,
        lambda c, t, d: payables_payments.prepare(c, t, raw, by=by, by_type="HUMAN"),
        action="payment.prepare",
        resource="payment:batch",
    )


@router.get("/batches/{batch_id}")
async def get_batch(batch_id: str, request: Request, caller: CallerDep) -> dict[str, Any]:
    bid = _id(batch_id)
    return await _run(
        request,
        caller,
        lambda c, t, d: payables_payments.batch_detail(c, bid),
        write=False,
        action="payables.read",
        resource=f"payment:{bid}",
        also=BATCH_READERS,
    )


class ExportBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: str = Field(default="PAIN001", pattern="^(PAIN001|CSV)$")


@router.post("/batches/{batch_id}/export")
async def batch_file(
    batch_id: str, body: ExportBody, request: Request, caller: CallerDep
) -> Response:
    """The bank file of a released batch. A POST: producing it is recorded and moves the batch to EXPORTED."""
    by, bid, fmt = _person(caller), _id(batch_id), body.format
    content, media, name = await _run(
        request,
        caller,
        lambda c, t, d: payables_payments.export(c, t, bid, fmt, by=by, open_=open_sealed),
        action="payment.release",
        resource=f"payment:{bid}",
    )
    return Response(
        content=content, media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{name}"', "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"},
    )  # fmt: skip


@router.post("/batches/{batch_id}/{action}")
async def batch_action(
    batch_id: str, action: str, body: Body, request: Request, caller: CallerDep
) -> dict[str, Any]:
    by, bid, raw = _person(caller), _id(batch_id), body.model_dump()
    if action == "release":
        return await _run(
            request,
            caller,
            lambda c, t, d: payables_payments.release(
                c, t, bid, raw, by=by, decision_id=d, limit_check=_limit(c, by, "payment.release")
            ),
            action="payment.release",
            resource=f"payment:{bid}",
        )
    if action not in ("paid", "cancel"):
        raise ZidError("NOT_FOUND", "No such batch action.", http_status=404)
    return await _run(
        request,
        caller,
        lambda c, t, d: payables_payments.batch_action(c, t, bid, action, raw, by=by),
        action="payment.release",
        resource=f"payment:{bid}",
    )
