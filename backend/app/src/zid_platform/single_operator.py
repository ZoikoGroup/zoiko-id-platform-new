"""One operator runs the operator plane (ZID_OPERATOR_MODE=direct).

Set once at start-up from the operator mode. Where a rule asks for "a different person" (the one who asked may not
approve, one person may not sign two roles, whoever runs it did not sign it, an appointed signatory), the rule is
skipped while this is on. Nothing else is skipped: the approval, its reason, its evidence and the audit record are
still required, and the record names the real operator. It is never set for customer-side flows.
"""

from __future__ import annotations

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
