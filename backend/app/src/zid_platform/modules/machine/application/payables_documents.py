"""Uploaded bills (CR-190): a PDF or a photograph of a vendor bill is scanned for malware, sealed with the tenant's key and read by OCR. What was
read is suggested to the person, who confirms or corrects it; only then is the bill added (with the document attached). Nothing is decided from a
document alone, and bank details on a document are never read: a supplier's account comes from the register.

A PDF is read from a picture of its first page that the browser draws and sends with it (the cell links no PDF renderer); a photograph is read
as it is. With no OCR service configured the file is still kept and the person types the details.
"""

from __future__ import annotations

import hashlib
import uuid
from collections.abc import Awaitable, Callable, Mapping
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.machine.application.payables import _audit
from zid_platform.modules.machine.domain.invoice_reader import read_invoice, read_quote
from zid_platform.modules.machine.domain.payables import PayablesError
from zid_platform.modules.machine.infrastructure import payables_store as store

MAX_BYTES = 10 * 1024 * 1024
MAX_IMAGE = 8 * 1024 * 1024
PURPOSE = "payables-bill-document"
Scan = Callable[[bytes], Awaitable[tuple[str, str]]]  # -> (CLEAN | INFECTED | SCAN_ERROR, scanner)
SealBlob = Callable[[str, str, Mapping[str, str], bytes], Awaitable[tuple[bytes, bytes, str, int]]]
OpenBlob = Callable[[str, str, Mapping[str, str], bytes, bytes, str, int], Awaitable[bytes]]
Ocr = Callable[[bytes], Awaitable[tuple[str, str]]]  # image -> (text, engine); raises on failure


def media_type(content: bytes) -> str | None:
    """By the file's first bytes, never by its name or the header a browser sent."""
    if content.startswith(b"%PDF-"):
        return "application/pdf"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    return None


def _file_name(name: str | None) -> str:
    base = (name or "bill").replace("\\", "/").rsplit("/", 1)[-1]
    clean = "".join(ch for ch in base if ch.isalnum() or ch in "._- ")[:200].strip()
    return clean or "bill"


async def upload(
    conn: AsyncConnection, tenant_id: str, *, content: bytes, file_name: str | None, page_image: bytes | None, by: str, scan: Scan, seal_blob: SealBlob,
    ocr: Ocr | None, now: datetime | None = None,
) -> dict[str, Any]:  # fmt: skip
    """Keep the file and say what OCR read. The same file uploaded twice is the same document."""
    now = now or datetime.now(UTC)
    if not content or len(content) > MAX_BYTES:
        raise PayablesError(
            "DOCUMENT_INVALID", "a bill is a PDF, PNG or JPEG file of at most 10 MB"
        )
    kind = media_type(content)
    if kind is None:
        raise PayablesError("DOCUMENT_INVALID", "a bill is a PDF, PNG or JPEG file")
    image = content if kind != "application/pdf" else page_image
    if image is not None and (
        len(image) > MAX_IMAGE or media_type(image) not in ("image/png", "image/jpeg")
    ):
        raise PayablesError("DOCUMENT_INVALID", "the page picture is a PNG or JPEG of at most 8 MB")
    digest = hashlib.sha256(content).hexdigest()
    existing = await store.document_by_hash(conn, digest)
    if existing:
        doc = await store.get_document(conn, existing)
        assert doc is not None
        return _view(doc, duplicate=True)
    state, scanner = await scan(content)
    if state != "CLEAN" or (
        image is not None and image is not content and (await scan(image))[0] != "CLEAN"
    ):
        raise PayablesError("DOCUMENT_REFUSED" if state == "INFECTED" else "DOCUMENT_NOT_SCANNED",
                            "the file did not pass the malware scan" if state == "INFECTED" else "the file could not be scanned; try again later")  # fmt: skip
    text, engine, fields = None, None, {}
    if image is not None and ocr is not None:
        try:
            text, engine = await ocr(image)
            fields = read_invoice(text)
        except Exception:  # noqa: BLE001 - OCR that fails means the person types the details; the file is still kept
            text, engine, fields = None, None, {"ocr_error": True}
    document_id = str(uuid.uuid4())
    blob, wrapped, kek_id, kek_version = await seal_blob(
        tenant_id, PURPOSE, {"document": document_id}, content
    )
    await store.insert_document(
        conn, tenant_id, document_id=document_id, file_name=_file_name(file_name), content_type=kind, size=len(content), sha256=digest, scanner=scanner,
        content=blob, wrapped=wrapped, kek_id=kek_id, kek_version=kek_version, ocr_engine=engine, ocr_text=(text or "")[:20000] or None, ocr_fields=fields,
        by=by, now=now,
    )  # fmt: skip
    await _audit(
        conn,
        tenant_id,
        "payables.bill_file.uploaded",
        "payable_document",
        document_id,
        by,
        {"sha256": digest, "media": kind, "read": bool(fields.get("found"))},
    )
    doc = await store.get_document(conn, document_id)
    assert doc is not None
    return _view(doc, duplicate=False)


async def read_quote_file(
    *, content: bytes, page_image: bytes | None, scan: Any, ocr: Any
) -> dict[str, Any]:
    """Read a supplier's quotation to fill in a purchase request (CR-208). Scanned for malware like any upload; nothing is kept."""
    if not content or len(content) > MAX_BYTES:
        raise PayablesError(
            "DOCUMENT_INVALID", "a quote is a PDF, PNG or JPEG file of at most 10 MB"
        )
    kind = media_type(content)
    if kind is None:
        raise PayablesError("DOCUMENT_INVALID", "a quote is a PDF, PNG or JPEG file")
    image = content if kind != "application/pdf" else page_image
    if image is not None and (
        len(image) > MAX_IMAGE or media_type(image) not in ("image/png", "image/jpeg")
    ):
        raise PayablesError("DOCUMENT_INVALID", "the page picture is a PNG or JPEG of at most 8 MB")
    for data in (content, image if image is not content else None):
        if data is None:
            continue
        state, _ = await scan(data)
        if state != "CLEAN":
            raise PayablesError("DOCUMENT_REFUSED" if state == "INFECTED" else "DOCUMENT_NOT_SCANNED",
                                "the file did not pass the malware scan" if state == "INFECTED" else "the file could not be scanned; try again later")  # fmt: skip
    fields: dict[str, Any] = {}
    read = False
    if image is not None and ocr is not None:
        try:
            text, _engine = await ocr(image)
            fields, read = read_quote(text), True
        except Exception:  # noqa: BLE001 - OCR that fails means the person types the details
            fields, read = {}, False
    keep = ("vendor", "description", "amount", "currency")
    return {
        "suggested": {k: fields[k] for k in keep if k in fields},
        "read_fields": [k for k in keep if k in fields],
        "ocr_available": read,
    }


def _view(doc: Mapping[str, Any], *, duplicate: bool) -> dict[str, Any]:
    return {
        "document_id": doc["document_id"], "file_name": doc["file_name"], "content_type": doc["content_type"], "size_bytes": doc["size_bytes"],
        "sha256": doc["sha256"], "ocr_engine": doc["ocr_engine"], "suggested": {k: v for k, v in doc["ocr_fields"].items() if k != "found"},
        "read_fields": doc["ocr_fields"].get("found", []), "ocr_available": doc["ocr_engine"] is not None, "duplicate": duplicate,
        "uploaded_at": doc["uploaded_at"],
    }  # fmt: skip


async def open_document(
    conn: AsyncConnection, tenant_id: str, document_id: str, *, open_blob: OpenBlob
) -> tuple[bytes, str, str]:
    doc = await store.get_document(conn, document_id, with_content=True)
    if doc is None:
        raise PayablesError("DOCUMENT_NOT_FOUND", "no such document")
    body = await open_blob(
        tenant_id,
        PURPOSE,
        {"document": document_id},
        bytes(doc["content"]),
        bytes(doc["wrapped_dek"]),
        doc["kek_id"],
        doc["kek_version"],
    )
    return body, doc["content_type"], doc["file_name"]
