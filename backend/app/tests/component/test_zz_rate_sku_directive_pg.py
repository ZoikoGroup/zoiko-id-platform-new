"""The directive's SKU prices on the family rate card (Postgres): one line per SKU and market beside the family-level lines, the same three signatures, and the operator routes that
load, edit and make a card live. Named to run last: it activates a card, and other tests read the live card.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from conftest import CELL, ctx, engine
from fastapi.testclient import TestClient
from onboarding_fixture import AUD, ISS
from operator_fixture import activate_grant, operators
from sqlalchemy import text
from zid_platform.main import create_app
from zid_platform.modules.commercial.domain import rate_directive as directive
from zid_platform.modules.commercial.domain.family_rates import Rate
from zid_platform.modules.commercial.ports import (
    directive_book,
    directive_skus,
)
from zid_platform.modules.commercial.ports import family_rate_store as store
from zid_platform.modules.operator_access.domain.model import OperatorRole
from zid_platform.settings import Settings


def uid() -> str:
    return str(uuid.uuid4())


def test_sku_lines_sit_beside_family_lines_and_the_estimator_reads_only_the_family_ones(
    rt_url: str,
) -> None:
    async def go() -> None:
        author, activator = uid(), uid()
        async with engine(rt_url) as eng, eng.begin() as c:
            card = (await store.create_draft(c, copy_of=None, created_by=author, note="skus"))[
                "card_id"
            ]
            family_line = Rate(
                "IDV", "US", "MONTHLY", "USD", "completed case", 0, Decimal("2.00"), None, None
            )
            await store.put_line(c, card, family_line, "family line")
            built = directive.lines_for(directive_skus(), directive_book(), ["US", "UK"])
            for rate, ref in built:
                await store.put_line(c, card, rate, ref)
            # writing the same SKU and market again replaces it, it does not add a second
            await store.put_line(c, card, built[0][0], built[0][1])
            stored = await store.lines(c, card)
            assert len(stored) == len(built) + 1
            for role in store.ROLES:
                await store.approve(c, card, role=role, approver=uid())
            now = datetime.now(UTC) - timedelta(seconds=5)
            await store.activate(c, card, activator=activator, effective_from=now, now=now)
            head, sku_lines = await store.sku_rates(c, datetime.now(UTC))
            assert (
                head is not None and str(head["card_id"]) == card and len(sku_lines) == len(built)
            )
            _, family_rates = await store.active_rates(c, datetime.now(UTC))
            assert (
                list(family_rates) == [("IDV", "US", "MONTHLY")]
                and family_rates[("IDV", "US", "MONTHLY")].sku == ""
            )

    asyncio.run(go())


def test_the_operator_loads_edits_and_makes_the_directive_prices_live(rt_url: str) -> None:
    maker, bob, carol = uid(), uid(), uid()
    ops = operators(
        rt_url,
        {
            maker: {OperatorRole.REQUESTER},
            bob: {OperatorRole.APPROVER},
            carol: {OperatorRole.APPROVER},
        },
    )

    def app(single: bool):  # type: ignore[no-untyped-def]
        return create_app(
            Settings(
                database_url=rt_url, token_issuer=ISS, token_audience=AUD, public_base_url=AUD, environment="test", cell_id="uk-1", cell_uuid=CELL,
                operator_tenant_id=ops.tenant, operator_client_ids=(ops.client,), operator_single_approver=single,
            ),
            keyring=ops.ring,
        )  # fmt: skip

    base = "/v1/commercial/family-rate-cards"
    with TestClient(app(False), base_url=ISS) as http:
        activate_grant(
            http,
            ops,
            maker,
            (bob, carol),
            capability="commercial.catalog.manage",
            resource_scope="commercial:finance",
        )
        h = ops.bearer(maker)
        cat = http.get("/v1/commercial/rate-catalogue", headers=h).json()
        assert len(cat["skus"]) == 36 and [m["market"] for m in cat["markets"]][:2] == ["US", "UK"]
        assert (
            http.post(f"{base}:load-directive", json={"markets": ["FR"]}, headers=h).status_code
            == 422
        )
        made = http.post(f"{base}:load-directive", json={"markets": ["US"]}, headers=h)
        assert made.status_code == 201 and made.json()["lines_written"] == 36, made.text
        card = made.json()["card_id"]
        shown = http.get(f"{base}/{card}", headers=h).json()
        std = next(x for x in shown["lines"] if x["sku"] == "IDV-STD")
        assert (std["family"], std["country"], std["currency"], std["unit_amount"]) == (
            "IDV",
            "US",
            "USD",
            "0.950000",
        )
        # a price is edited by writing the line again; an unknown SKU, or one filed under the wrong family, is refused
        edit = {**std, "unit_amount": "0.96"}
        assert http.put(f"{base}/{card}/lines", json=edit, headers=h).status_code == 200
        bad = http.put(f"{base}/{card}/lines", json={**edit, "sku": "NOPE-01"}, headers=h)
        assert bad.status_code == 422 and bad.json()["error"]["code"] == "SKU_UNKNOWN", bad.text
        wrong = http.put(f"{base}/{card}/lines", json={**edit, "family": "DOC"}, headers=h)
        assert (
            wrong.status_code == 422 and wrong.json()["error"]["code"] == "SKU_FAMILY_MISMATCH"
        ), wrong.text
        again = http.get(f"{base}/{card}", headers=h).json()
        assert next(x for x in again["lines"] if x["sku"] == "IDV-STD")["unit_amount"] == "0.960000"
        # where each approval needs its own person, one step is refused
        refused = http.post(f"{base}/{card}:go-live", json={}, headers=h)
        assert (
            refused.status_code == 409 and refused.json()["error"]["code"] == "SINGLE_OPERATOR_ONLY"
        )
    with TestClient(app(True), base_url=ISS) as http:
        h = ops.bearer(maker)
        live = http.post(f"{base}/{card}:go-live", json={}, headers=h)
        assert live.status_code == 200 and live.json()["status"] == "ACTIVE", live.text
        done = http.get(f"{base}/{card}", headers=h).json()
        assert done["status"] == "ACTIVE" and done["missing_approvals"] == []
        # a live card is immutable: its price cannot be edited any more
        assert (
            http.put(
                f"{base}/{card}/lines", json={**edit, "unit_amount": "0.97"}, headers=h
            ).status_code
            == 409
        )
        # the public list shows the live card only, per market, with the label and what each SKU covers; a market the card does not price answers empty
        pub = http.get("/v1/public/pricing/sku-prices?market=US").json()
        std_pub = next(x for x in pub["skus"] if x["sku"] == "IDV-STD")
        assert (pub["currency"], len(pub["skus"]), std_pub["unit_amount"]) == (
            "USD",
            36,
            "0.960000",
        )
        assert (
            std_pub["label"]
            and std_pub["family"] == "IDV"
            and pub["rate_card"]["version"] == done["version"]
        )
        none = http.get("/v1/public/pricing/sku-prices?market=NG").json()
        assert none["skus"] == [] and none["currency"] is None
        assert http.get("/v1/public/pricing/sku-prices?market=usa").status_code == 422
        # the estimate by the directive's formula: the minimum is a floor, a country maps to its market, and what is not priced says Quote required
        est = "/v1/public/pricing/sku-estimate"
        under = http.post(
            est, json={"market": "US", "plan": "ESSENTIALS", "volumes": {"IDV-STD": 10}}
        ).json()
        assert (under["total"], under["shortfall"], under["m_usage"]) == (
            "49.00",
            "39.40",
            "9.60",
        )  # 10 x 0.96, the edited price
        assert [x["kind"] for x in under["lines"]] == ["USAGE_M", "FLOOR_SHORTFALL"]
        infra = http.post(
            est, json={"payer_country": "US", "infrastructure": "INFRA-START", "decisions": 12_000}
        ).json()
        assert infra["total"] == "359.00" and infra["currency"] == "USD"
        assert (
            http.post(est, json={"payer_country": "GB"}).json()["quote_required"] is True
        )  # UK has no live line on this card
        assert http.post(est, json={"payer_country": "BR"}).json()["quote_required"] is True
        twice = http.post(
            est, json={"market": "US", "infrastructure": "INFRA-PRO", "volumes": {"API-DEC": 1}}
        )
        assert (
            twice.status_code == 422 and twice.json()["error"]["code"] == "DECISIONS_DOUBLE_COUNTED"
        ), twice.text


def test_a_companys_month_is_worked_out_from_what_it_used_and_is_not_an_invoice(
    rt_url: str,
) -> None:
    """Usage is recorded once per key, a month is summed by SKU, and the statement follows the directive's formula on the live card."""
    from zid_db import tenant_transaction
    from zid_platform.modules.commercial.application import sku_statement_service as statements
    from zid_platform.modules.commercial.ports import record_billable
    from zid_platform.modules.commercial.ports import sku_usage_store as usage

    tenant = uid()
    june = datetime(2027, 6, 10, 12, tzinfo=UTC)

    async def go() -> None:
        author, activator = uid(), uid()
        async with engine(rt_url) as eng:
            async with eng.begin() as c:
                card = (
                    await store.create_draft(c, copy_of=None, created_by=author, note="statement")
                )["card_id"]
                for rate, ref in directive.lines_for(directive_skus(), directive_book(), ["US"]):
                    await store.put_line(c, card, rate, ref)
                for role in store.ROLES:
                    await store.approve(c, card, role=role, approver=uid())
                now = datetime.now(UTC) - timedelta(seconds=5)
                await store.activate(c, card, activator=activator, effective_from=now, now=now)
            async with tenant_transaction(eng, ctx(tenant)) as c:
                assert await usage.record(
                    c, tenant_id=tenant, sku="IDV-STD", quantity=10, key="a1", at=june
                )
                assert not await usage.record(
                    c, tenant_id=tenant, sku="IDV-STD", quantity=10, key="a1", at=june
                )  # a retry counts once
                assert await usage.record(
                    c, tenant_id=tenant, sku="IDV-STD", quantity=5, key="a2", at=june
                )
                # a different month is not in June's statement
                assert await usage.record(
                    c,
                    tenant_id=tenant,
                    sku="IDV-STD",
                    quantity=999,
                    key="a3",
                    at=june + timedelta(days=40),
                )
                assert await usage.record(
                    c, tenant_id=tenant, sku="API-DEC", quantity=12_000, key="d1", at=june
                )
            async with tenant_transaction(eng, ctx(tenant)) as c:
                plain = await statements.statement(
                    c,
                    tenant_id=tenant,
                    month="2027-06",
                    market="US",
                    plan="ESSENTIALS",
                    infrastructure=None,
                )
                # 15 checks at 0.95 = 14.25 and 12,000 standalone decisions at 0.03 = 360.00; the minimum of 49 is already met by usage
                assert plain["invoiced"] is False and plain["status"] == "STATEMENT"
                assert plain["usage"] == {"API-DEC": 12_000, "IDV-STD": 15}
                # three governed agents running are three DELEG-AGT a month at 0.50 each (the module that counts them passes the number in)
                agents = await statements.statement(
                    c,
                    tenant_id=tenant,
                    month="2027-06",
                    market="US",
                    plan="ESSENTIALS",
                    infrastructure=None,
                    extra_usage={"DELEG-AGT": 3},
                )
                assert agents["usage"] == {"API-DEC": 12_000, "IDV-STD": 15, "DELEG-AGT": 3}
                assert {x["sku"]: x["amount"] for x in agents["lines"]}["DELEG-AGT"] == "1.50"
                infra = await statements.statement(
                    c,
                    tenant_id=tenant,
                    month="2027-06",
                    market="US",
                    plan=None,
                    infrastructure="INFRA-START",
                )
                # the decisions are the option's own quota: 299 + 2,000 above the 10,000 included at 0.03 = 359.00, and the 15 checks at 0.95
                assert infra["usage"] == {"IDV-STD": 15, "decisions": 12_000}
                assert infra["infrastructure"] == "359.00" and infra["total"] == "373.25"
                with pytest.raises(statements.StatementError) as e:
                    await statements.statement(
                        c,
                        tenant_id=tenant,
                        month="2027-06",
                        market="NG",
                        plan=None,
                        infrastructure=None,
                    )
                assert e.value.code == "MARKET_NOT_PRICED"
                with pytest.raises(statements.StatementError) as bad:
                    statements.month_window("2027-13")
                assert bad.value.code == "MONTH_INVALID"
            # a product's own billable event that is exactly one SKU feeds the statement with no second write (VC_ISSUED is one credential issued)
            async with tenant_transaction(eng, ctx(tenant)) as c:
                assert await record_billable(
                    c, tenant_id=tenant, meter="VC_ISSUED", key="vc1", at=june, quantity=3
                )
            async with tenant_transaction(eng, ctx(tenant)) as c:
                more = await statements.statement(
                    c,
                    tenant_id=tenant,
                    month="2027-06",
                    market="US",
                    plan="ESSENTIALS",
                    infrastructure=None,
                )
                assert more["usage"] == {"API-DEC": 12_000, "IDV-STD": 15, "VC-ISS": 3}
            # nobody can rewrite what was used
            async with eng.begin() as c:
                with pytest.raises(Exception, match="append-only|permission denied|row-level"):
                    await c.execute(text("DELETE FROM commercial.sku_usage"))

    asyncio.run(go())
