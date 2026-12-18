"""Workload identity: SPIFFE ID -> binding -> logical principal, quarantine and revocation, and the
mesh-verified workload token, against PostgreSQL with RLS (F-W6; DEC-F7 acceptance; MACH-03/10/21).
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from conftest import ctx, engine
from sqlalchemy import text
from zid_context.spiffe import SpiffeId, TrustPolicy
from zid_db import tenant_transaction
from zid_platform.modules.evidence.application.runtime import configure_runtime, development_runtime
from zid_platform.modules.machine.application import workload
from zid_platform.modules.machine.domain.agents import (
    ActivationEvidence,
    AgentProfile,
    AgentStatus,
    BlueprintRelease,
    MachineError,
    ReviewStatus,
)
from zid_platform.modules.machine.infrastructure import machine_store
from zid_platform.modules.principal.domain.principal import (
    Principal,
    PrincipalStatus,
    PrincipalType,
)
from zid_platform.modules.principal.infrastructure.principal_store import create_principal

DIGEST = "sha256:" + "ab" * 32
DOMAIN = "uk-1.test.id.zoiko"
POLICY = TrustPolicy(DOMAIN, federated=frozenset({"partner.test.id.zoiko"}))
ISS, AUD = "https://id.zoiko.test", "https://api.zoiko.test"


def uid() -> str:
    return str(uuid.uuid4())


async def seed_agent(c: object, tenant: str, agent_id: str) -> None:
    bp = BlueprintRelease("bp_pay", "1.0.0", DIGEST, "sha256:tools", uid(), ReviewStatus.APPROVED)
    sponsor = uid()
    await create_principal(
        c, Principal(sponsor, tenant, PrincipalType.HUMAN, PrincipalStatus.ACTIVE, "uk-1")
    )  # type: ignore[arg-type]
    await create_principal(  # type: ignore[arg-type]
        c,
        Principal(
            agent_id,
            tenant,
            PrincipalType.AI_AGENT,
            PrincipalStatus.ACTIVE,
            "uk-1",
            sponsor_principal_id=sponsor,
        ),
    )
    await machine_store.save_blueprint(c, tenant, bp)  # type: ignore[arg-type]
    await machine_store.save_agent(  # type: ignore[arg-type]
        c,
        AgentProfile(
            agent_id,
            tenant,
            "Payments agent",
            "bp_pay",
            "1.0.0",
            bp.publisher_principal_id,
            uid(),
            sponsor,
            uid(),
            "any",
            frozenset({"tool_pay"}),
            1,
            AgentStatus.PENDING_APPROVAL,
        ),
    )
    await machine_store.change_agent_status(  # type: ignore[arg-type]
        c,
        agent_id,
        AgentStatus.ACTIVE,
        evidence=ActivationEvidence(True, None, True, True, True, True, True),
    )


def test_workload_resolution_quarantine_and_revocation(rt_url: str) -> None:
    configure_runtime(development_runtime("uk-1"))
    tenant, agent_id, admin = uid(), uid(), uid()
    sid = f"spiffe://{DOMAIN}/t/{tenant}/ns/payments/sa/agent"

    async def run() -> None:
        async with engine(rt_url) as eng, tenant_transaction(eng, ctx(tenant)) as c:
            await seed_agent(c, tenant, agent_id)
            reg = {
                "blueprint_version": "1.0.0",
                "artifact_digest": DIGEST,
                "environment_id": "prod",
                "attestation_required": 0,
                "valid_to": datetime.now(UTC) + timedelta(days=1),
                "actor": admin,
            }
            with pytest.raises(MachineError, match="SPIFFE_TRUST_DOMAIN_UNTRUSTED"):
                await workload.register_binding(
                    c,
                    tenant,
                    policy=POLICY,
                    agent_principal_id=agent_id,
                    spiffe_id=f"spiffe://eu-1.test.id.zoiko/t/{tenant}/sa/x",
                    **reg,
                )
            with pytest.raises(MachineError, match="another tenant"):
                await workload.register_binding(
                    c,
                    tenant,
                    policy=POLICY,
                    agent_principal_id=agent_id,
                    spiffe_id=f"spiffe://{DOMAIN}/t/{uid()}/sa/x",
                    **reg,
                )
            b = await workload.register_binding(
                c, tenant, policy=POLICY, agent_principal_id=agent_id, spiffe_id=sid, **reg
            )
            with pytest.raises(
                MachineError, match="ALREADY_BOUND"
            ):  # one live binding per SPIFFE ID
                await workload.register_binding(
                    c, tenant, policy=POLICY, agent_principal_id=agent_id, spiffe_id=sid, **reg
                )

            def resolve(spiffe: str = sid, digest: str = DIGEST):  # type: ignore[no-untyped-def]
                return workload.resolve_workload(
                    c,
                    spiffe_id=SpiffeId.parse(spiffe),
                    environment_id="prod",
                    artifact_digest=digest,
                    attestation=2,
                )

            p = await resolve()
            assert p.logical_principal_id == agent_id and p.binding_id == b.binding_id
            with pytest.raises(MachineError, match="WORKLOAD_IDENTITY_UNREGISTERED"):
                await resolve(sid + "-2")
            with pytest.raises(MachineError, match="WORKLOAD_ARTIFACT_NOT_APPROVED"):
                await resolve(digest="sha256:" + "00" * 32)
            rev = await workload.quarantine_environment(
                c, tenant, "prod", reason="COMPROMISE_SUSPECTED", actor=admin
            )
            assert rev > p.security_revision
            with pytest.raises(MachineError, match="ENVIRONMENT_QUARANTINED"):  # denied at once
                await resolve()
            await workload.release_environment(c, tenant, "prod", actor=admin)
            p2 = await resolve()
            assert p2.security_revision > p.security_revision  # caches keyed on it are invalid
            await workload.revoke_binding(c, tenant, sid, reason="ROTATED_OUT", actor=admin)
            with pytest.raises(MachineError, match="WORKLOAD_IDENTITY_UNREGISTERED"):
                await resolve()
            audits = set(
                (await c.execute(text("SELECT event_type FROM evidence.audit_record"))).scalars()
            )
            assert {
                "machine.workload.registered",
                "machine.environment.quarantined",
                "machine.workload.binding_revoked",
            } <= audits

    asyncio.run(run())
    configure_runtime(None)
