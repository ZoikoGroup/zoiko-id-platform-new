"""Bank files for a released payment batch (CR-190). Pure.

The company hands the file to its own bank; the platform never sends money. Two forms:

* ISO 20022 `pain.001.001.03` (customer credit transfer initiation), the version most banks accept for bulk payments, SEPA included;
* a plain CSV for banks whose bulk upload takes a spreadsheet (common for Indian banks: IFSC and account number).

The file is only written here, never read, so there is no XML parser and no input to parse. Every value is escaped by `_escape` (and the
free-text ones first reduced to the characters every bank accepts) or quoted by the CSV writer; nothing from a bill is pasted into markup raw.
"""

from __future__ import annotations

import csv
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal

NS = "urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"

_XML_INVALID = re.compile(r"[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]")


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


def _escape(v: str) -> str:
    """Text safe inside an element or a double-quoted attribute: the five markup characters escaped, characters XML cannot hold removed."""
    clean = _XML_INVALID.sub("", v)
    return (
        clean.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&apos;")
    )


class _El:
    """One element of the file being written."""

    __slots__ = ("attrs", "kids", "tag", "text")

    def __init__(
        self, tag: str, text: str | None = None, attrs: Mapping[str, str] | None = None
    ) -> None:
        self.tag = tag
        self.text = text
        self.attrs = dict(attrs or {})
        self.kids: list[_El] = []

    def write(self, out: list[str]) -> None:
        attrs = "".join(f' {k}="{_escape(v)}"' for k, v in self.attrs.items())
        if self.text is None and not self.kids:
            out.append(f"<{self.tag}{attrs}/>")
            return
        out.append(f"<{self.tag}{attrs}>")
        if self.text is not None:
            out.append(_escape(self.text))
        for kid in self.kids:
            kid.write(out)
        out.append(f"</{self.tag}>")


def _sub(parent: _El, tag: str, value: str | None = None, **attrs: str) -> _El:
    el = _El(tag, value, attrs)
    parent.kids.append(el)
    return el


def _account(parent: _El, tag: str, acct: Mapping[str, str | None]) -> None:
    ident = _sub(_sub(parent, tag), "Id")
    if acct.get("iban"):
        _sub(ident, "IBAN", str(acct["iban"]))
    else:
        _sub(_sub(ident, "Othr"), "Id", _text(str(acct.get("account_number") or ""), 34))


def _agent(parent: _El, tag: str, acct: Mapping[str, str | None]) -> None:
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
    doc = _El("Document", attrs={"xmlns": NS})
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
    parts = ['<?xml version="1.0" encoding="UTF-8"?>\n']
    doc.write(parts)
    return "".join(parts).encode("utf-8")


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


class _Collector:
    """What the CSV writer writes to: it only needs `write`, so no file object is involved."""

    def __init__(self) -> None:
        self.parts: list[str] = []

    def write(self, s: str) -> int:
        self.parts.append(s)
        return len(s)


def csv_file(lines: Sequence[FileLine]) -> bytes:
    buf = _Collector()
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
    return "".join(buf.parts).encode("utf-8")
