"""The directive's SKU prices on the family rate card (Postgres): one line per SKU and market beside the family-level lines, the same three signatures, and the operator routes that
load, edit and make a card live. Named to run last: it activates a card, and other tests read the live card.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from conftest import CELL, engine
from fastapi.testclient import TestClient
from onboarding_fixture import AUD, ISS
from operator_fixture import activate_grant, operators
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
