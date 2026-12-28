"""CR-190 payables: the pure rules (bill and order lifecycles, the company policy, checks and routing, people's approvals, bank details,
payment batches), the invoice reader and the bank files."""

from __future__ import annotations

import csv
import io
import uuid
import xml.etree.ElementTree as ET
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from zid_platform.modules.machine.domain import payables as pd
from zid_platform.modules.machine.domain import payment_files as pf
from zid_platform.modules.machine.domain.invoice_reader import read_invoice

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
POLICY = pd.PayablesPolicy()  # USD, agent 1000, two people above 10000


def supplier(**over: object) -> pd.SupplierFacts:
    base: dict[str, object] = {"supplier_id": "s1", "status": "ACTIVE", "verified": True}
    base.update(over)
    return pd.SupplierFacts(**base)  # type: ignore[arg-type]


def facts(amount: str = "500.00", currency: str = "USD", **over: object) -> pd.BillFacts:
    base: dict[str, object] = {
        "amount": Decimal(amount),
        "currency": currency,
        "supplier": supplier(),
    }
    base.update(over)
    return pd.BillFacts(**base)  # type: ignore[arg-type]


# ---------------------------------------------------------------- keys and input


def test_the_same_supplier_and_reference_written_differently_have_one_key() -> None:
    assert (
        pd.name_key("ACME Limited")
        == pd.name_key("Acme Ltd.")
        == pd.name_key("The Acme Co")
        == "acme"
    )
    assert pd.name_key("Ltd") == "ltd"  # a name of suffixes only keeps them, never empty
    assert (
        pd.reference_key("INV-1001")
        == pd.reference_key("inv 1001")
        == pd.reference_key("INV/1001")
        == "INV1001"
    )
    assert pd.reference_key("---") == "---"


def test_a_bill_whose_parts_do_not_add_up_is_refused() -> None:
    raw = {
        "vendor": "Acme",
        "reference": "INV-1",
        "amount": "330.00",
        "currency": "USD",
        "subtotal": "300.00",
        "tax_amount": "20.00",
    }
    with pytest.raises(pd.PayablesError) as e:
        pd.bill_input(raw)
    assert e.value.code == "BILL_TOTALS_MISMATCH"
    ok = pd.bill_input(
        {**raw, "tax_amount": "30.00", "issue_date": "2026-12-08", "due_date": "2027-01-07"}
    )
    assert ok.amount == Decimal("330.00") and ok.due_date == date(2027, 1, 7)


@pytest.mark.parametrize("amount", ["0", "-5", "1.234", "1000000000", "abc", True, None])
def test_amounts_are_positive_with_two_decimals(amount: object) -> None:
    with pytest.raises(pd.PayablesError):
        pd.amount_of(amount)


def test_a_due_date_before_the_issue_date_is_refused() -> None:
    with pytest.raises(pd.PayablesError):
        pd.bill_input(
            {
                "vendor": "A",
                "reference": "1",
                "amount": "1.00",
                "currency": "USD",
                "issue_date": "2026-12-08",
                "due_date": "2026-12-01",
            }
        )


# ---------------------------------------------------------------- policy


def test_policy_changes_are_checked_and_keep_what_is_not_named() -> None:
    p = pd.policy_from({"agent_limit": "250.00", "currency": "INR"}, POLICY)
    assert (p.agent_limit, p.currency, p.two_person_limit) == (
        Decimal("250.00"),
        "INR",
        Decimal("10000.00"),
    )
    with pytest.raises(pd.PayablesError):
        pd.policy_from({"agent_limit": "20000.00"}, POLICY)  # above the two-person limit
    with pytest.raises(pd.PayablesError):
        pd.policy_from({"bank_hold_hours": 9999}, POLICY)
    with pytest.raises(pd.PayablesError):
        pd.policy_from({"auto_run": {"agent_id": "not-an-id"}}, POLICY)
    assert POLICY.is_default


# ---------------------------------------------------------------- checks and routing


def test_a_small_bill_from_a_verified_supplier_may_be_approved_by_an_agent() -> None:
    r = pd.route(facts("500.00"), POLICY, NOW)
    assert r.agent_may_approve and r.approvals_needed == 1 and not r.blocked and r.reasons == []


@pytest.mark.parametrize(
    ("over", "code"),
    [
        ({"supplier": None}, "SUPPLIER_NOT_LINKED"),
        ({"supplier": supplier(verified=False)}, "SUPPLIER_NOT_VERIFIED"),
        ({"supplier": supplier(bank_hold_until=NOW + timedelta(hours=1))}, "SUPPLIER_BANK_HOLD"),
        ({"supplier": supplier(bank_shared_with=1)}, "SUPPLIER_BANK_SHARED"),
        ({"duplicates": 1}, "POSSIBLE_DUPLICATE"),
        ({"subtotal": Decimal("400.00"), "tax_amount": Decimal("10.00")}, "TOTALS_MISMATCH"),
    ],
)
def test_each_finding_sends_the_bill_to_people(over: dict[str, object], code: str) -> None:
    r = pd.route(facts("500.00", **over), POLICY, NOW)
    assert not r.agent_may_approve and code in r.reasons and not r.blocked


def test_over_the_agent_band_goes_to_people_and_over_the_two_person_band_needs_two() -> None:
    r = pd.route(facts("5000.00"), POLICY, NOW)
    assert not r.agent_may_approve and r.reasons == ["OVER_AGENT_LIMIT"] and r.approvals_needed == 1
    r = pd.route(facts("10000.01"), POLICY, NOW)
    assert r.approvals_needed == 2


def test_another_currency_than_the_policy_goes_to_two_people() -> None:
    r = pd.route(facts("10.00", currency="EUR"), POLICY, NOW)
    assert "CURRENCY_NOT_POLICY" in r.reasons and r.approvals_needed == 2


def test_a_blocked_supplier_blocks_everyone() -> None:
    r = pd.route(facts("10.00", supplier=supplier(status="BLOCKED")), POLICY, NOW)
    assert r.blocked and not r.agent_may_approve
    assert (
        pd.person_approval_problem(
            person_id="p2", added_by="p1", approved_this_round=[], route_now=r, status="PENDING"
        )
        == "BILL_BLOCKED"
    )


def test_the_mandate_refusing_the_amount_sends_the_bill_to_people() -> None:
    r = pd.route(facts("10.00"), POLICY, NOW, (pd.mandate_finding("MANDATE_VALUE_LIMIT"),))
    assert not r.agent_may_approve and r.reasons == ["MANDATE_VALUE_LIMIT"]


def test_a_past_due_date_is_shown_but_changes_nothing() -> None:
    r = pd.route(facts("10.00", due_date=date(2026, 12, 1)), POLICY, NOW)
    assert r.agent_may_approve and [x.code for x in r.findings] == ["PAST_DUE"]


def test_three_way_match_against_what_was_received() -> None:
    order = pd.OrderFacts(po_id="o1", status="PARTLY_RECEIVED", supplier_id="s1", currency="USD", amount=Decimal("1000.00"),
                          received_amount=Decimal("500.00"), billed_other=Decimal("0.00"))  # fmt: skip
    assert pd.route(facts("510.00", order=order), POLICY, NOW).agent_may_approve  # inside 2%
    assert "ORDER_OVER_RECEIVED" in pd.route(facts("511.00", order=order), POLICY, NOW).reasons
    nothing = pd.OrderFacts(
        "o1", "ORDERED", "s1", "USD", Decimal("1000.00"), Decimal("0.00"), Decimal("0.00")
    )
    assert "ORDER_NOTHING_RECEIVED" in pd.route(facts("10.00", order=nothing), POLICY, NOW).reasons
    other = pd.OrderFacts(
        "o1", "RECEIVED", "s2", "USD", Decimal("1000.00"), Decimal("1000.00"), Decimal("0.00")
    )
    assert "ORDER_OTHER_SUPPLIER" in pd.route(facts("10.00", order=other), POLICY, NOW).reasons
    closed = pd.OrderFacts(
        "o1", "CLOSED", "s1", "USD", Decimal("1000.00"), Decimal("1000.00"), Decimal("0.00")
    )
    assert "ORDER_NOT_OPEN" in pd.route(facts("10.00", order=closed), POLICY, NOW).reasons


# ---------------------------------------------------------------- people and lifecycles


def test_whoever_added_a_bill_never_approves_it_and_two_approvals_are_two_people() -> None:
    r = pd.route(facts("20000.00"), POLICY, NOW)
    assert (
        pd.person_approval_problem(
            person_id="p1",
            added_by="p1",
            approved_this_round=[],
            route_now=r,
            status="AWAITING_APPROVAL",
        )
        == "APPROVER_ADDED_BILL"
    )
    assert (
        pd.person_approval_problem(
            person_id="p2",
            added_by="p1",
            approved_this_round=["p2"],
            route_now=r,
            status="AWAITING_APPROVAL",
        )
        == "APPROVER_ALREADY_APPROVED"
    )
    assert (
        pd.person_approval_problem(
            person_id="p3",
            added_by="p1",
            approved_this_round=["p2"],
            route_now=r,
            status="AWAITING_APPROVAL",
        )
        is None
    )
    assert (
        pd.person_approval_problem(
            person_id="p3", added_by="p1", approved_this_round=[], route_now=r, status="APPROVED"
        )
        == "BILL_NOT_OPEN"
    )


def test_bill_lifecycle_moves() -> None:
    pd.check_bill_move("PENDING", "AWAITING_APPROVAL")
    pd.check_bill_move("APPROVED", "SCHEDULED")
    pd.check_bill_move("ON_HOLD", "REJECTED")
    for cur, tgt in (
        ("PAID", "APPROVED"),
        ("REJECTED", "PENDING"),
        ("PENDING", "PAID"),
        ("VOIDED", "APPROVED"),
    ):
        with pytest.raises(pd.PayablesError):
            pd.check_bill_move(cur, tgt)


def test_receiving_more_than_ordered_plus_the_tolerance_is_refused() -> None:
    total, status = pd.receive(Decimal("1000.00"), Decimal("0.00"), Decimal("400.00"), Decimal(2))
    assert (total, status) == (Decimal("400.00"), pd.OrderStatus.PARTLY_RECEIVED)
    total, status = pd.receive(Decimal("1000.00"), total, Decimal("620.00"), Decimal(2))
    assert status is pd.OrderStatus.RECEIVED
    with pytest.raises(pd.PayablesError):
        pd.receive(Decimal("1000.00"), Decimal("1000.00"), Decimal("30.00"), Decimal(2))
    with pytest.raises(pd.PayablesError):
        pd.check_order_move("REQUESTED", "ORDERED")


# ---------------------------------------------------------------- bank details


def test_bank_details_are_checked_by_country() -> None:
    assert pd.iban_ok("GB82 WEST 1234 5698 7654 32") and not pd.iban_ok("GB82WEST12345698765433")
    india = pd.bank_details(
        {
            "account_name": "Acme Pvt Ltd",
            "country": "IN",
            "account_number": "123456789012",
            "bank_code": "HDFC0001234",
        }
    )
    assert india.masked() == "•••• 9012"
    with pytest.raises(pd.PayablesError):
        pd.bank_details(
            {
                "account_name": "Acme",
                "country": "IN",
                "account_number": "123456789012",
                "bank_code": "HDFC1234",
            }
        )
    with pytest.raises(pd.PayablesError):
        pd.bank_details({"account_name": "Acme", "country": "GB", "iban": "GB82WEST12345698765433"})
    with pytest.raises(pd.PayablesError):
        pd.bank_details(
            {
                "account_name": "Acme",
                "country": "GB",
                "iban": "GB82WEST12345698765432",
                "account_number": "1234",
            }
        )
    eu = pd.bank_details(
        {
            "account_name": "Acme GmbH",
            "country": "DE",
            "iban": "DE89 3704 0044 0532 0130 00",
            "bic": "COBADEFFXXX",
        }
    )
    assert eu.iban == "DE89370400440532013000"


def test_a_bank_change_is_confirmed_by_a_second_person() -> None:
    assert (
        pd.bank_change_problem(person_id="p1", requested_by="p1", status="REQUESTED")
        == "BANK_CHANGE_SAME_PERSON"
    )
    assert (
        pd.bank_change_problem(person_id="p2", requested_by="p1", status="CONFIRMED")
        == "BANK_CHANGE_NOT_OPEN"
    )
    assert pd.bank_change_problem(person_id="p2", requested_by="p1", status="REQUESTED") is None
    assert (
        pd.bank_hold_until(NOW, 72) == NOW + timedelta(hours=72)
        and pd.bank_hold_until(NOW, 0) is None
    )


# ---------------------------------------------------------------- payment batches


def line(**over: object) -> pd.BatchLine:
    base: dict[str, object] = {
        "bill_id": "b1000000", "status": "APPROVED", "currency": "USD", "amount": Decimal("10.00"), "supplier_id": "s1", "supplier_status": "ACTIVE",
        "bank_fingerprint": "f1", "bank_fingerprint_at_prepare": "f1", "bank_hold_until": None, "approvers": frozenset({"p2"}),
    }  # fmt: skip
    base.update(over)
    return pd.BatchLine(**base)  # type: ignore[arg-type]


def test_a_batch_needs_approved_bills_one_currency_and_safe_bank_details() -> None:
    assert pd.batch_problems([line()], NOW, at_release=False) == []
    assert pd.batch_problems([], NOW, at_release=False) == ["BATCH_EMPTY"]
    assert "BATCH_MIXED_CURRENCY" in pd.batch_problems(
        [line(), line(bill_id="b2000000", currency="EUR")], NOW, at_release=False
    )
    assert pd.batch_problems([line(status="PENDING")], NOW, at_release=False) == [
        "BILL_NOT_APPROVED:b1000000"
    ]
    assert pd.batch_problems([line(bank_fingerprint=None)], NOW, at_release=False) == [
        "SUPPLIER_NO_BANK:b1000000"
    ]
    assert pd.batch_problems(
        [line(bank_hold_until=NOW + timedelta(hours=1))], NOW, at_release=False
    ) == ["SUPPLIER_BANK_HOLD:b1000000"]
    assert pd.batch_problems([line(bank_fingerprint="f2")], NOW, at_release=True) == [
        "SUPPLIER_BANK_CHANGED:b1000000"
    ]


def test_the_releaser_did_not_prepare_the_batch_or_approve_its_bills() -> None:
    assert (
        pd.release_problem(person_id="p1", prepared_by="p1", lines=[line()])
        == "RELEASER_PREPARED_BATCH"
    )
    assert (
        pd.release_problem(person_id="p2", prepared_by="agent", lines=[line()])
        == "RELEASER_APPROVED_BILL"
    )
    assert pd.release_problem(person_id="p3", prepared_by="agent", lines=[line()]) is None
    with pytest.raises(pd.PayablesError):
        pd.check_batch_move("DRAFT", "PAID")


# ---------------------------------------------------------------- the invoice reader

SAMPLE = """TEST DOCUMENT: a made-up vendor and invoice for testing bill approval. Not a real invoice.
INVOICE
Northwind Test Supplies (fictional)
12 Sample Street, Testville
Invoice no: NW-TEST-1001
Date: 8 Dec 2026
Due: 7 Jan 2027
Office chairs 2 120.00 240.00
Printer paper (box) 5 18.00 90.00
Total (USD) 330.00
"""


def test_the_reader_finds_the_usual_fields_of_a_bill() -> None:
    got = read_invoice(SAMPLE)
    assert got["vendor"] == "Northwind Test Supplies"
    assert got["reference"] == "NW-TEST-1001"
    assert got["issue_date"] == "2026-12-08" and got["due_date"] == "2027-01-07"
    assert got["amount"] == "330.00" and got["currency"] == "USD"
    assert "account" not in " ".join(got)  # bank details are never read from a bill


def test_the_reader_handles_gst_and_rupees() -> None:
    text = "Sharma Traders\nTax Invoice\nInvoice No. ST/2026/0042\nInvoice Date: 05/12/2026\nSub Total ₹ 10,000.00\nIGST 18% 1,800.00\nGrand Total ₹ 11,800.00\nGSTIN 29ABCDE1234F1Z5"
    got = read_invoice(text)
    assert got["reference"] == "ST/2026/0042" and got["issue_date"] == "2026-12-05"
    assert (got["amount"], got["subtotal"], got["tax_amount"], got["currency"]) == (
        "11800.00",
        "10000.00",
        "1800.00",
        "INR",
    )


def test_the_reader_says_nothing_when_nothing_is_there() -> None:
    assert read_invoice("")["found"] == []


# ---------------------------------------------------------------- bank files


def _lines() -> list[pf.FileLine]:
    return [
        pf.FileLine("NW-TEST-1001", Decimal("330.00"), "EUR", "Northwind <Supplies> & Co", {"iban": "DE89370400440532013000", "bic": "COBADEFFXXX"},
                    "Invoice NW-TEST-1001", "b1"),
        pf.FileLine("=HYPERLINK(1)", Decimal("20.50"), "EUR", "Second", {"iban": "FR1420041010050500013M02606"}, "Invoice 2", "b2"),
    ]  # fmt: skip


def test_the_pain001_file_is_well_formed_and_adds_up() -> None:
    body = pf.pain001(batch_id="0b8f6c3a-0000-4000-8000-000000000001", created_at=NOW, pay_on=date(2026, 12, 10), payer_name="Zoiko Test Ltd",
                      payer={"iban": "GB82WEST12345698765432", "bic": "NWBKGB2L"}, lines=_lines())  # fmt: skip
    root = ET.fromstring(body)
    ns = {"p": pf.NS}
    assert root.find("p:CstmrCdtTrfInitn/p:GrpHdr/p:NbOfTxs", ns).text == "2"  # type: ignore[union-attr]
    assert root.find("p:CstmrCdtTrfInitn/p:GrpHdr/p:CtrlSum", ns).text == "350.50"  # type: ignore[union-attr]
    names = [x.text for x in root.iterfind(".//p:Cdtr/p:Nm", ns)]
    assert (
        names[0] == "Northwind Supplies Co"
    )  # characters outside the bank set are dropped, never pasted as markup
    assert b"<Supplies>" not in body
    with pytest.raises(ValueError):
        pf.pain001(
            batch_id="x",
            created_at=NOW,
            pay_on=date(2026, 12, 10),
            payer_name="P",
            payer={},
            lines=[],
        )


def test_the_csv_file_never_runs_a_value_as_a_formula() -> None:
    rows = list(csv.reader(io.StringIO(pf.csv_file(_lines()).decode())))
    assert rows[0] == list(pf.CSV_COLUMNS)
    assert rows[2][9] == "Invoice 2" and rows[2][0] == "Second"
    rows2 = list(
        csv.reader(
            io.StringIO(
                pf.csv_file(
                    [
                        pf.FileLine(
                            "x",
                            Decimal("1.00"),
                            "USD",
                            "=cmd",
                            {"account_number": "1"},
                            "-1+1",
                            "b",
                        )
                    ]
                ).decode()
            )
        )
    )
    assert rows2[1][0] == "'=cmd" and rows2[1][9] == "'-1+1"


# ---------------------------------------------------------------- CR-191: automatic steps and the daily summary


def test_automatic_steps_are_off_until_turned_on_and_need_a_bill_agent_to_run() -> None:
    p = pd.PayablesPolicy()
    assert not p.auto_run_on_ready and not p.add_read_bills
    assert pd.policy_from({"add_read_bills": True}, p).add_read_bills
    # nothing to run without a bill agent: the switch stays off
    assert not pd.policy_from({"auto_run_on_ready": True}, p).auto_run_on_ready
    agent = {
        "agent_id": str(uuid.uuid4()),
        "mandate_id": str(uuid.uuid4()),
        "represented_principal_id": str(uuid.uuid4()),
    }
    on = pd.policy_from({"auto_run": agent, "auto_run_on_ready": True}, p)
    assert on.auto_run_on_ready
    # removing the bill agent turns the automatic run off with it
    assert not pd.policy_from({"auto_run": None}, on).auto_run_on_ready
    for bad in ("yes", 1, None):
        with pytest.raises(pd.PayablesError):
            pd.policy_from({"add_read_bills": bad}, p)


def test_daily_summary_counts_by_event_and_never_adds_currencies() -> None:
    s = pd.summary_totals(
        [
            ("APPROVED", "USD", 2, Decimal("300.00")),
            ("APPROVED", "EUR", 1, Decimal("50.5")),
            ("SENT_TO_PEOPLE", "USD", 3, Decimal(15000)),
            ("SOMETHING_ELSE", "USD", 9, Decimal(1)),
        ]
    )
    assert s == {
        "approved": 3,
        "approved_totals": "EUR 50.50, USD 300.00",
        "sent_to_people": 3,
        "sent_totals": "USD 15000.00",
    }
    assert pd.summary_totals([]) == {
        "approved": 0,
        "approved_totals": "nothing",
        "sent_to_people": 0,
        "sent_totals": "nothing",
    }


def test_a_possible_duplicate_names_the_bill_it_may_repeat() -> None:
    one = pd.findings(facts("500.00", duplicates=1, duplicate_of=("INV-1042",)), POLICY, NOW)
    msg = next(f.text for f in one if f.code == "POSSIBLE_DUPLICATE")
    assert "INV-1042" in msg and "Possible duplicate of bill INV-1042" in msg
    many = pd.findings(
        facts("500.00", duplicates=5, duplicate_of=("A-1", "A-2", "A-3", "A-4", "A-5")), POLICY, NOW
    )
    msg = next(f.text for f in many if f.code == "POSSIBLE_DUPLICATE")
    assert "A-1, A-2, A-3 and 2 more" in msg
    bare = pd.findings(
        facts("500.00", duplicates=2), POLICY, NOW
    )  # older callers that give only a count still read well
    assert any("2 other bill(s)" in f.text for f in bare)


def test_a_quote_gives_the_supplier_what_is_bought_and_the_total() -> None:
    from zid_platform.modules.machine.domain.invoice_reader import read_quote

    got = read_quote(
        "Brightline Office Supplies Ltd.\n14 Harbour Street, London\nQUOTATION\nQuote No: Q-3001\nDate: 2026-12-27\nBill To: BP Technology Ventures\n"
        "Item USD\nPrinter paper, 10 boxes 230.00\nSubtotal: 230.00\nTax: 20.00\nTotal (USD): 250.00\n"
    )
    assert (got["vendor"], got["description"], got["amount"], got["currency"]) == (
        "Brightline Office Supplies Ltd.",
        "Printer paper, 10 boxes",
        "250.00",
        "USD",
    )
    assert (
        read_quote("Item USD\nOffice chairs, 4 830.00\nSubtotal: 830.00\n")["description"]
        == "Office chairs, 4"
    )


def test_the_audit_rules_flag_what_an_approval_should_never_be() -> None:
    from decimal import Decimal

    from zid_platform.modules.machine.domain.payables import audit_reasons

    ok = {
        "records": 3,
        "asked_by": "a",
        "approvers": ["b"],
        "agent_approval": None,
        "amount": Decimal(100),
    }
    assert audit_reasons(**ok) == []
    assert "approved it" in " ".join(audit_reasons(**{**ok, "approvers": ["a"]}))
    assert "No approval" in " ".join(audit_reasons(**{**ok, "approvers": []}))
    over = {"agent_limit": "50.00", "action_id": None}
    assert len(audit_reasons(**{**ok, "agent_approval": over})) == 2
    assert "more than what was received" in " ".join(
        audit_reasons(**ok, billed=Decimal(120), received=Decimal(100))
    )
