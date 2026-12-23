"""All four recovery operations, end to end through the operator API, for every region in the cell catalog.

Cases come from `cells.yaml` (no region is named here): for each home cell with an approved recovery cell the test runs a
failover to it, a failback to the home cell, a planned migration to another region and a restore, checking the placement and
writer epochs, the audit trail, the one-open-operation rule and that a restore never moves production. A home cell with no
approved recovery cell must be refused with a controlled DENY: nothing is invented for it.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from conftest import ctx, engine
from fastapi.testclient import TestClient
from onboarding_fixture import onboard
from sqlalchemy import text
from zid_crypto import KeyRing, LocalSigner
from zid_db import tenant_transaction
from zid_platform.main import create_app
from zid_platform.modules.mandate.ports import advance_writer
from zid_platform.modules.operator_access.application import service as operator_service
from zid_platform.modules.operator_access.domain.model import OperatorRole
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import (
    create_principal,
    load_principal,
)
from zid_platform.modules.session.domain.oauth import OAuthClient
from zid_platform.modules.session.domain.session import Session, SessionStatus
from zid_platform.modules.session.infrastructure.oauth_store import create_client
from zid_platform.modules.session.infrastructure.session_store import create_session
from zid_platform.modules.session.ports import issue_access_token
from zid_platform.modules.tenant.application import residency
from zid_platform.settings import Settings

ISS, AUD = "https://id.zoiko.test", "https://api.zoiko.test"
PROBES_ALL = {
    p: True
    for p in (
        "authentication",
        "authorization_allow",
        "authorization_deny",
        "mandate",
        "evidence",
        "revocation",
    )
}


from zid_platform.modules.tenant.domain.residency import ResidencyError
from zid_platform.modules.tenant.infrastructure.catalog import catalog

CELLS = catalog().cells
REGIONS = {c: v for c, v in CELLS.items() if v.region != "local-dev" and v.provisioned}
DECLARED = {c: v for c, v in CELLS.items() if v.region != "local-dev"}
HOMES = {c: v for c, v in DECLARED.items() if not v.recovery_only}
USABLE = {
    h: [r for r in v.approved_recovery_cells if CELLS[r].provisioned] for h, v in HOMES.items()
}
PAIRS = [(h, r) for h, rs in USABLE.items() for r in rs]
UNPROTECTED = [h for h, rs in USABLE.items() if not rs]
V_PROBES = PROBES_ALL
RESTORE_PROBES = {
    "VERIFY_INTEGRITY": {
        p: True for p in ("database_consistency", "evidence_chain", "erasure_preserved")
    },
    "PROBES": {
        p: True for p in ("authentication", "authorization_allow", "authorization_deny", "evidence")
    },
}
READY = {"replica_lag_s": 2.0, "recovery_keys_ready": True, "one_az_loss_headroom": 0.6}


def uid() -> str:
    return str(uuid.uuid4())


def code(r: Any) -> str:
    return str(r.json()["error"]["code"])


def run_region(rt_url: str, owner_url: str, home: str, dr: str | None) -> None:
    o = onboard(rt_url)
    customer = o.tenant
    op_tenant = uid()
    alice, bob, carol = uid(), uid(), uid()
    ring = KeyRing(LocalSigner("issuer-region"))
    OPERATOR = f"zoiko-operator-{uid()[:8]}"
    sessions: dict[str, str] = {}
    # a planned move goes to a different region than home and recovery
    away = next((c for c in HOMES if c in REGIONS and c not in (home, dr)), None)

    async def seed() -> None:
        now = datetime.now(UTC)
        async with engine(rt_url) as eng:
            async with tenant_transaction(eng, ctx(op_tenant)) as c:
                await create_client(
                    c,
                    OAuthClient(
                        OPERATOR,
                        op_tenant,
                        "PUBLIC",
                        "STANDARD",
                        ("https://op.example/cb",),
                        frozenset({"authorization_code"}),
                        frozenset({"openid"}),
                        (AUD,),
                        "none",
                        False,
                        "ACTIVE",
                        first_party=True,
                    ),
                )
                for p in (alice, bob, carol):
                    await create_principal(
                        c,
                        Principal(
                            p, op_tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1"
                        ),
                    )
                    principal, _ = await load_principal(c, p)
                    sid = uid()
                    await create_session(
                        c,
                        Session(
                            sid,
                            op_tenant,
                            p,
                            now - timedelta(seconds=5),
                            "native:webauthn",
                            2,
                            principal.security_revision,
                            1,
                            SessionStatus.ACTIVE,
                            now + timedelta(hours=1),
                            now,
                        ),
                    )
                    sessions[p] = sid
                for p, r in {
                    alice: {OperatorRole.REQUESTER},
                    bob: {OperatorRole.APPROVER},
                    carol: {OperatorRole.APPROVER},
                }.items():
                    await operator_service.register_operator(
                        c,
                        tenant_id=op_tenant,
                        principal_id=p,
                        jurisdiction="GB",
                        roles=frozenset(r),
                        now=now,
                    )
            async with engine(owner_url) as oeng, oeng.begin() as oc:
                await oc.execute(
                    text("UPDATE platform.tenant SET home_cell_id = :h WHERE tenant_id = :t"),
                    {"h": home, "t": uuid.UUID(customer)},
                )
            async with tenant_transaction(eng, ctx(customer)) as c:
                await residency.set_residency(
                    c,
                    customer,
                    profile="SRP-0",
                    home_cell_id=home,
                    recovery_cells=USABLE[home],
                    prohibited_cells=[],
                    operator_juris=[],
                    key_profile="PLATFORM_MANAGED",
                    jurisdiction_pack_id="eu-gdpr",
                    approval_ref="TEST-RES",
                    actor=o.owner,
                )
                await advance_writer(
                    c, customer, uuid.uuid5(uuid.NAMESPACE_URL, f"zoiko-cell:{home}")
                )
        async with engine(owner_url) as eng, eng.begin() as c:
            await c.execute(
                text("UPDATE platform.tenant SET status = 'ACTIVE' WHERE tenant_id = :t"),
                {"t": uuid.UUID(customer)},
            )

    asyncio.run(seed())
    app = create_app(
        Settings(
            database_url=rt_url,
            token_issuer=ISS,
            token_audience=AUD,
            public_base_url=AUD,
            environment="test",
            cell_id="uk-1",
            operator_tenant_id=op_tenant,
            operator_client_ids=(OPERATOR,),
        ),
        keyring=ring,
    )

    def as_(p: str) -> dict[str, str]:
        now = datetime.now(UTC)
        tok = issue_access_token(
            ring,
            issuer=ISS,
            audience=AUD,
            subject=p,
            tenant_id=op_tenant,
            client_id=OPERATOR,
            now=now,
            session_id=sessions[p],
            auth_time=now - timedelta(seconds=5),
        )
        return {"Authorization": f"Bearer {tok}"}

    async def placement() -> tuple[str, int, str]:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(customer)) as c:
            r = (
                await c.execute(
                    text("SELECT home_cell_id, placement_epoch FROM platform.tenant_residency")
                )
            ).one()
            t = (await c.execute(text("SELECT home_cell_id FROM platform.tenant"))).one()
            return r.home_cell_id, int(r.placement_epoch), t.home_cell_id

    async def fence() -> tuple[uuid.UUID, int]:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(customer)) as c:
            row = (await c.execute(text("SELECT cell_id, epoch FROM agent.writer_fence"))).one()
            return row.cell_id, int(row.epoch)

    async def audit(kind: str) -> int:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(customer)) as c:
            return int(
                (
                    await c.execute(
                        text("SELECT count(*) FROM evidence.audit_record WHERE event_type = :e"),
                        {"e": kind},
                    )
                ).scalar_one()
            )

    with TestClient(app) as api:

        def grant(
            capability: str,
            tenant: str | None,
            scope: str,
            approvers: tuple[str, ...] = (bob, carol),
        ) -> None:
            body: dict[str, Any] = {
                "capability": capability,
                "case_ref": "INC-REGION",
                "reason": "regional recovery verification",
                "resource_scope": scope,
                "duration_minutes": 60,
            }
            if tenant:
                body["target_tenant_id"] = tenant
            r = api.post("/operator/access-requests", json=body, headers=as_(alice))
            assert r.status_code == 201, r.text
            gid = r.json()["jit_grant_id"]
            for a in approvers:
                assert (
                    api.post(f"/operator/access-requests/{gid}:approve", headers=as_(a)).status_code
                    == 200
                )
            r = api.post(f"/operator/access-requests/{gid}:activate", headers=as_(alice))
            assert r.status_code == 200 and r.json()["state"] == "ACTIVE", r.text

        def report(cell: str) -> None:
            r = api.put(f"/platform/cells/{cell}/readiness", headers=as_(alice), json=READY)
            assert r.status_code == 200, r.text

        def declare(path: str, target: str) -> Any:
            return api.post(path, json={"target_cell_id": target}, headers=as_(alice))

        def run(op: str, steps: list[tuple[str, dict[str, Any]]]) -> dict[str, Any]:
            last: dict[str, Any] = {}
            for name, kw in steps:
                r = api.post(
                    f"/platform/operations/{op}:advance",
                    json={"step": name, **kw},
                    headers=as_(alice),
                )
                assert r.status_code == 200, (name, r.text)
                last = r.json()
            assert last["status"] == "COMPLETED", last
            return last

        move = f"/platform/tenants/{customer}"
        grant("platform.dr.execute", customer, f"tenant:{customer}")
        grant("platform.migration.execute", customer, f"tenant:{customer}")
        grant("platform.cell.manage", None, "cell:*", (bob,))

        # --- the options screen shows this region's backup posture ---------------------------
        r = api.get("/platform/recovery-options", headers=as_(alice))
        assert r.status_code == 200, r.text
        server = {s["cell_id"]: s for s in r.json()["servers"]}
        assert set(REGIONS) <= set(server), "every catalog region is offered"
        assert server[home]["recovery_ready"] is (dr is not None)

        # an approved cell with no cloud region is not a server: not offered, not nameable by a company, not a target
        for pending in (r for r in CELLS[home].approved_recovery_cells if not CELLS[r].provisioned):
            assert pending not in server
            r = declare(f"{move}:failover", pending)
            assert r.status_code == 422 and code(r) == "RECOVERY_TARGET_INVALID", r.text

            async def name_it(cell: str = pending) -> None:
                async with engine(rt_url) as eng, tenant_transaction(eng, ctx(customer)) as c:
                    await residency.set_residency(
                        c,
                        customer,
                        profile="SRP-0",
                        home_cell_id=home,
                        recovery_cells=[cell],
                        prohibited_cells=[],
                        operator_juris=[],
                        key_profile="PLATFORM_MANAGED",
                        jurisdiction_pack_id="eu-gdpr",
                        approval_ref="TEST-RES",
                        actor=o.owner,
                    )

            with pytest.raises(ResidencyError) as refused:
                asyncio.run(name_it())
            assert refused.value.code == "BACKUP_REGION_DENIED"

        if dr is None:
            # --- no approved recovery cell: a controlled DENY, never an invented target -------
            target = next(c for c in REGIONS if c != home)
            report(target)
            r = declare(f"{move}:failover", target)
            assert r.status_code == 201, r.text
            op = r.json()["operation_id"]
            assert (
                api.post(
                    f"/platform/operations/{op}:advance",
                    json={"step": "FREEZE_OLD_WRITER", "evidence_ref": "CHG-0"},
                    headers=as_(alice),
                ).status_code
                == 200
            )
            r = api.post(
                f"/platform/operations/{op}:advance", json={"step": "ASSESS"}, headers=as_(alice)
            )
            assert r.status_code == 409 and code(r) == "RESIDENCY_FAILOVER_BLOCKED", r.text
            assert asyncio.run(placement()) == (home, 1, home)  # nothing moved
            assert (
                api.post(
                    f"/platform/operations/{op}:abort",
                    json={"reason": "no recovery cell"},
                    headers=as_(alice),
                ).json()["status"]
                == "ABORTED"
            )
            return

        report(dr)
        report(home)

        # --- FAILOVER home -> recovery cell ---------------------------------------------------
        r = declare(f"{move}:failover", dr)
        assert r.status_code == 201, r.text
        op = r.json()["operation_id"]
        assert r.json()["source_cell_id"] == home and r.json()["target_cell_id"] == dr
        assert declare(f"{move}:failover", dr).status_code == 409  # one open operation per company
        done = run(
            op,
            [
                ("FREEZE_OLD_WRITER", {"evidence_ref": "CHG-1"}),
                ("ASSESS", {}),
                ("PROMOTE_DATA", {"evidence_ref": "CHG-2"}),
                ("ACTIVATE_KEYS", {"evidence_ref": "KMS-3"}),
                ("ADVANCE_EPOCHS", {}),
                ("VALIDATE", {"evidence_ref": "SYN-4", "probes": V_PROBES}),
                ("ROUTE", {}),
                ("RECONCILE", {}),
            ],
        )
        assert done["observed_rto_s"] is not None
        assert asyncio.run(placement()) == (dr, 2, dr)
        assert asyncio.run(fence()) == (uuid.uuid5(uuid.NAMESPACE_URL, f"zoiko-cell:{dr}"), 2)

        # --- FAILBACK recovery cell -> home ----------------------------------------------------
        r = declare(f"{move}:failback", home)
        assert r.status_code == 201, r.text
        assert r.json()["source_cell_id"] == dr
        run(
            r.json()["operation_id"],
            [
                ("PREPARE", {}),
                ("RESYNC_VERIFIED", {"evidence_ref": "RS-1"}),
                ("FENCE_RECOVERY_WRITER", {"evidence_ref": "CHG-5"}),
                ("ADVANCE_EPOCHS", {}),
                ("VALIDATE", {"evidence_ref": "SYN-6", "probes": V_PROBES}),
                ("ROUTE", {}),
            ],
        )
        assert asyncio.run(placement()) == (home, 3, home)
        assert asyncio.run(fence()) == (uuid.uuid5(uuid.NAMESPACE_URL, f"zoiko-cell:{home}"), 3)

        # --- RESTORE: an isolated copy, production is not touched --------------------------------
        r = api.post(
            "/platform/restore-jobs",
            json={"target_cell_id": dr, "target_tenant_id": customer},
            headers=as_(alice),
        )
        assert r.status_code == 201, r.text
        run(
            r.json()["operation_id"],
            [
                ("SELECT_POINT", {"evidence_ref": "BK-1"}),
                ("RESTORE_ISOLATED", {"evidence_ref": "ENV-2"}),
                (
                    "VERIFY_INTEGRITY",
                    {"evidence_ref": "CHK-3", "probes": RESTORE_PROBES["VERIFY_INTEGRITY"]},
                ),
                ("PROBES", {"evidence_ref": "SYN-4", "probes": RESTORE_PROBES["PROBES"]}),
            ],
        )
        assert asyncio.run(placement()) == (home, 3, home), "a restore must never move production"
        assert asyncio.run(fence())[1] == 3

        # --- MIGRATION home -> another region (only where the catalog has one) -------------------
        if away:
            report(away)
            r = declare(f"{move}:migrate", away)
            assert r.status_code == 201, r.text
            assert r.json()["source_cell_id"] == home
            run(
                r.json()["operation_id"],
                [
                    ("PREPARE", {}),
                    ("COPY_VERIFIED", {"evidence_ref": "CP-1"}),
                    ("QUIESCE", {"evidence_ref": "Q-2"}),
                    ("ADVANCE_EPOCHS", {}),
                    ("VALIDATE", {"evidence_ref": "SYN-3", "probes": V_PROBES}),
                    ("ROUTE", {}),
                    ("RETIRE_OLD_COPY", {"evidence_ref": "RET-4"}),
                ],
            )
            assert asyncio.run(placement()) == (away, 4, away)

        # --- everything above left its audit trail, once each -----------------------------------
        assert asyncio.run(audit("tenant.placement.changed")) == (3 if away else 2)


@pytest.mark.parametrize(
    ("home", "dr"),
    PAIRS or [pytest.param("", "", marks=pytest.mark.skip("no region has a recovery cell"))],
)
def test_every_region_runs_failover_failback_restore_and_migration(
    rt_url: str, owner_url: str, home: str, dr: str
) -> None:
    run_region(rt_url, owner_url, home, dr)


@pytest.mark.parametrize(
    "home",
    UNPROTECTED or [pytest.param("", marks=pytest.mark.skip("every region has a recovery cell"))],
)
def test_a_region_without_a_recovery_cell_is_refused_and_nothing_moves(
    rt_url: str, owner_url: str, home: str
) -> None:
    run_region(rt_url, owner_url, home, None)
