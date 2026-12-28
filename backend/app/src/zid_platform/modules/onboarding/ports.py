"""Public Protocol interface of the onboarding module. Other modules import ONLY this.

- `apply_overlay(conn, tenant_id=..., tenant_status=..., client_id=..., ...)`: the overlay verdict
  on an AuthZEN decision - PEP obligation and context checks, pilot scope, ENFORCE vs EVALUATE_ONLY,
  and the shadow observation (ZID-OVERLAY-001 §12, §18-19).
"""

from __future__ import annotations

from zid_platform.modules.onboarding.application.claims import organization_state
from zid_platform.modules.onboarding.application.deletion import (
    DeletionError,
    deletion_pass,
    deletion_status,
    request_deletion,
)
from zid_platform.modules.onboarding.application.offboarding import offboarding_pass
from zid_platform.modules.onboarding.application.organization import (
    admin_grant_top_up_pass,
    development_verification,
    seed_administrator_grant,
)
from zid_platform.modules.onboarding.application.overlay import apply_overlay
from zid_platform.modules.onboarding.application.registration import follow_address_change
from zid_platform.modules.onboarding.domain.gates import require_owner_approval_ack
from zid_platform.modules.onboarding.domain.plan import Enforcement, Verdict

__all__ = [
    "DeletionError",
    "Enforcement",
    "Verdict",
    "admin_grant_top_up_pass",
    "apply_overlay",
    "deletion_pass",
    "deletion_status",
    "development_verification",
    "follow_address_change",
    "offboarding_pass",
    "organization_state",
    "request_deletion",
    "require_owner_approval_ack",
    "seed_administrator_grant",
]
