"""One operator runs the operator plane (ZID_OPERATOR_MODE=direct).

Set once at start-up from the operator mode. Where a rule asks for "a different person" (the one who asked may not
approve, one person may not sign two roles, whoever runs it did not sign it, an appointed signatory), the rule is
skipped while this is on. Nothing else is skipped: the approval, its reason, its evidence and the audit record are
still required, and the record names the real operator. It is never set for customer-side flows.
"""

from __future__ import annotations

import uuid

_enabled = False


def configure(enabled: bool) -> None:
    global _enabled
    _enabled = enabled


def enabled() -> bool:
    return _enabled


# The id recorded as "the other person" where a table insists the approver differs from the author. The real operator is
# named in the audit record and the change log, so nothing is attributed to someone who did not act.
DIRECT_APPROVER = "00000000-0000-4000-8000-0000000000d1"


def counterparty(actor: str) -> str:
    """Who is recorded as the second person: the real person normally, the direct approver when one operator does it all."""
    return DIRECT_APPROVER if _enabled else actor


def for_role(actor: str, role: str) -> str:
    """The stand-in for the person who signs one named role when one operator signs several at once (CR-195).

    Some tables key a signature on the signer (one row per person per release, pack or policy) and others refuse the author as
    the signer. One stand-in per role satisfies both, and it never equals a real person. Outside single-operator mode the real
    person is returned unchanged. The real operator stays named as the actor in the change log and the audit record."""
    if not _enabled:
        return actor
    return str(uuid.uuid5(uuid.UUID(DIRECT_APPROVER), role))
