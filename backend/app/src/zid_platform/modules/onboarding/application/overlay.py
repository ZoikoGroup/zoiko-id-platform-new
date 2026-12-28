"""The overlay verdict on the AuthZEN path (ZID-OVERLAY-001 §12, §18-19; OVL-16..21; G-W4).

Called by the AuthZEN endpoint after the PDP decided. It finds the PEP's registered application
(its enforceable obligations and required context), the tenant's active pilot scopes and applies the
pure `overlay_verdict`. In SHADOW the answer is EVALUATE_ONLY: the incumbent still decides, and
nothing is recorded for comparison (CR-200).
"""

from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.integration.ports import pep_application
from zid_platform.modules.onboarding.domain.plan import (
    Verdict,
    overlay_verdict,
)
from zid_platform.modules.onboarding.infrastructure import store


async def apply_overlay(
    conn: AsyncConnection,
    *,
    tenant_status: str | None,
    client_id: str,
    subject: str,
    action: str,
    risk: int,
    decision_allow: bool,
    obligations: Iterable[str],
    present_context: frozenset[str],
) -> Verdict:
    app = await pep_application(conn, client_id)
    in_scope = False
    if tenant_status == "PILOT":
        in_scope = any(
            st.scope.covers(
                application_id=app.application_id if app else None,
                action=action,
                risk=risk,
                subject=subject,
            )
            for st in await store.stages(conn, active_only=True)
        )
    obligation_types = [str(o) for o in obligations]
    verdict = overlay_verdict(
        tenant_status=tenant_status,
        decision_allow=decision_allow,
        risk=risk,
        obligations=obligation_types,
        supported_obligations=app.pep_obligations if app else None,
        required_context=app.pep_context_fields if app else frozenset(),
        present_context=present_context,
        in_enforcing_scope=in_scope,
    )
    return verdict
