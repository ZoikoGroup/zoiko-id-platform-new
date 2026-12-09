"""Bank files for a released payment batch (CR-190). Pure.

The company hands the file to its own bank; the platform never sends money. Two forms:

* ISO 20022 `pain.001.001.03` (customer credit transfer initiation), the version most banks accept for bulk payments, SEPA included;
* a plain CSV for banks whose bulk upload takes a spreadsheet (common for Indian banks: IFSC and account number).

Every value is escaped by the XML library or quoted by the CSV writer; nothing from a bill is pasted into markup by hand.
"""

from __future__ import annotations

import csv
import io
import re
import xml.etree.ElementTree as ET
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal

NS = "urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"


@dataclass(frozen=True, slots=True)
class FileLine:
    end_to_end_id: str  # the bill's reference, as the supplier will see it
    amount: Decimal
    currency: str
    creditor_name: str
    account: Mapping[str, str | None]  # iban | account_number, bank_code, bic, country
    remittance: str
    bill_id: str


def _text(v: str, limit: int) -> str:
    """Characters every bank accepts in a pain.001 text field (the SWIFT/SEPA latin set), trimmed to the field's limit."""
    clean = re.sub(r"[^A-Za-z0-9/\-?:().,'+ ]", " ", v)
    return " ".join(clean.split())[:limit] or "NOTPROVIDED"


def _sub(parent: ET.Element, tag: str, value: str | None = None, **attrs: str) -> ET.Element:
    el = ET.SubElement(parent, tag, attrs)
    if value is not None:
        el.text = value
    return el


def _account(parent: ET.Element, tag: str, acct: Mapping[str, str | None]) -> None:
    ident = _sub(_sub(parent, tag), "Id")
    if acct.get("iban"):
        _sub(ident, "IBAN", str(acct["iban"]))
    else:
        _sub(_sub(ident, "Othr"), "Id", _text(str(acct.get("account_number") or ""), 34))


def _agent(parent: ET.Element, tag: str, acct: Mapping[str, str | None]) -> None:
    fin = _sub(_sub(parent, tag), "FinInstnId")
    if acct.get("bic"):
        _sub(fin, "BIC", str(acct["bic"]))
    elif acct.get("bank_code"):
        _sub(_sub(fin, "ClrSysMmbId"), "MmbId", _text(str(acct["bank_code"]), 35))
    else:
        _sub(_sub(fin, "Othr"), "Id", "NOTPROVIDED")


def pain001(
    *, batch_id: str, created_at: datetime, pay_on: date, payer_name: str, payer: Mapping[str, str | None], lines: Sequence[FileLine],
) -> bytes:  # fmt: skip
    if not lines:
        raise ValueError("a bank file needs at least one payment")
    if len({x.currency for x in lines}) != 1:
        raise ValueError("one currency per bank file")
    total = sum((x.amount for x in lines), Decimal("0.00"))
    ET.register_namespace("", NS)
    doc = ET.Element(f"{{{NS}}}Document")
    root = _sub(doc, "CstmrCdtTrfInitn")
    hdr = _sub(root, "GrpHdr")
    msg_id = batch_id.replace("-", "")[:35]
    _sub(hdr, "MsgId", msg_id)
    _sub(hdr, "CreDtTm", created_at.strftime("%Y-%m-%dT%H:%M:%S"))
    _sub(hdr, "NbOfTxs", str(len(lines)))
    _sub(hdr, "CtrlSum", f"{total:.2f}")
    _sub(_sub(hdr, "InitgPty"), "Nm", _text(payer_name, 70))
    pmt = _sub(root, "PmtInf")
    _sub(pmt, "PmtInfId", msg_id)
    _sub(pmt, "PmtMtd", "TRF")
    _sub(pmt, "BtchBookg", "true")
    _sub(pmt, "NbOfTxs", str(len(lines)))
    _sub(pmt, "CtrlSum", f"{total:.2f}")
    sepa = (
        lines[0].currency == "EUR"
        and bool(payer.get("iban"))
        and all(x.account.get("iban") for x in lines)
    )
    if sepa:
        _sub(_sub(_sub(pmt, "PmtTpInf"), "SvcLvl"), "Cd", "SEPA")
    _sub(pmt, "ReqdExctnDt", pay_on.isoformat())
    _sub(_sub(pmt, "Dbtr"), "Nm", _text(payer_name, 70))
    _account(pmt, "DbtrAcct", payer)
    _agent(pmt, "DbtrAgt", payer)
    _sub(pmt, "ChrgBr", "SLEV" if sepa else "SHAR")
    for x in lines:
        tx = _sub(pmt, "CdtTrfTxInf")
        _sub(_sub(tx, "PmtId"), "EndToEndId", _text(x.end_to_end_id, 35))
        _sub(_sub(tx, "Amt"), "InstdAmt", f"{x.amount:.2f}", Ccy=x.currency)
        _agent(tx, "CdtrAgt", x.account)
        _sub(_sub(tx, "Cdtr"), "Nm", _text(x.creditor_name, 70))
        _account(tx, "CdtrAcct", x.account)
        _sub(_sub(tx, "RmtInf"), "Ustrd", _text(x.remittance, 140))
    out = io.BytesIO()
    ET.ElementTree(doc).write(out, encoding="utf-8", xml_declaration=True)
    return out.getvalue()


CSV_COLUMNS = (
    "payee_name",
    "account_name",
    "iban",
    "account_number",
    "bank_code",
    "bic",
    "country",
    "amount",
    "currency",
    "reference",
    "bill_id",
)


def csv_file(lines: Sequence[FileLine]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\r\n")
    w.writerow(CSV_COLUMNS)
    for x in lines:
        a = x.account

        def cell(v: str | None) -> str:
            s = v or ""
            return (
                "'" + s if s[:1] in ("=", "+", "-", "@") else s
            )  # a spreadsheet never runs a value as a formula

        w.writerow(
            [
                cell(x.creditor_name), cell(a.get("account_name")), cell(a.get("iban")), cell(a.get("account_number")), cell(a.get("bank_code")),
                cell(a.get("bic")), cell(a.get("country")), f"{x.amount:.2f}", x.currency, cell(x.remittance), x.bill_id,
            ]
        )  # fmt: skip
    return buf.getvalue().encode("utf-8")
