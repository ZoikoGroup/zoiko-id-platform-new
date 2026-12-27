"""Approval rights: an Owner lets a member approve bills, purchases or payments up to a limit, for a time (CR-195).

A member holds no approval authority by being a member. The Owner gives it as an ordinary authority grant: a child of the Owner's own grant, so it can carry nothing the Owner
does not hold. It names only the approval actions below, always has a spending limit and an end date, belongs to the person (it ends with them) and cannot be passed on.
Role grants, ownership transfer, billing access and every other privileged change are never part of it: those keep their own independent approval (matrix A, ZID-ENG-DEC-007).

This file decides; it reads nothing and writes nothing.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, InvalidOperation

# What each kind of approval lets a person do, as the action the payables routes ask the policy decision point about.
KINDS: dict[str, tuple[str, str]] = {
    "BILLS": ("invoice.approve", "Approve supplier bills"),
    "PURCHASES": ("purchase.approve", "Approve purchase orders"),
    "PAYMENTS": ("payment.release", "Release payment batches"),
}
APPROVAL_ACTIONS = frozenset(a for a, _ in KINDS.values())
DEFAULT_DAYS = 90
MAX_DAYS = 365
MAX_AMOUNT = Decimal(1000000000)


class ApprovalRightsError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.detail = detail or code.replace("_", " ").capitalize() + "."


@dataclass(frozen=True)
class Chosen:
    actions: tuple[str, ...]
    amount: Decimal
    currency: str
    days: int


def check_request(
    *,
    actor_person: str | None,
    grantee_person: str | None,
    grantee_is_member: bool,
    grantee_is_owner: bool,
    kinds: Iterable[str],
    amount: str,
    currency: str,
    days: int | None,
) -> Chosen:
    """What may be given, or the reason it may not. Nobody gives approval rights to themselves."""
    if actor_person is not None and actor_person == grantee_person:
        raise ApprovalRightsError(
            "APPROVAL_SELF_GRANT", "Nobody gives approval rights to themselves."
        )
    if not grantee_is_member:
        raise ApprovalRightsError(
            "APPROVAL_GRANTEE_NOT_MEMBER", "Approval rights go to an active member only."
        )
    if grantee_is_owner:
        raise ApprovalRightsError(
            "APPROVAL_GRANTEE_IS_OWNER", "An Owner or Administrator already holds every approval."
        )
    chosen = list(dict.fromkeys(str(k).upper() for k in kinds))
    if not chosen:
        raise ApprovalRightsError("APPROVAL_KIND_REQUIRED", "Choose what the person may approve.")
    unknown = [k for k in chosen if k not in KINDS]
    if unknown:
        raise ApprovalRightsError(
            "APPROVAL_KIND_UNKNOWN", "Choose from bills, purchases or payments."
        )
    try:
        limit = Decimal(str(amount).strip())
    except (InvalidOperation, ValueError):
        raise ApprovalRightsError("APPROVAL_LIMIT_INVALID", "The limit is not a number.") from None
    if not limit.is_finite() or limit <= 0 or limit > MAX_AMOUNT:
        raise ApprovalRightsError("APPROVAL_LIMIT_INVALID", "The limit must be more than zero.")
    code = str(currency or "").strip().upper()
    if len(code) != 3 or not code.isalpha():
        raise ApprovalRightsError(
            "APPROVAL_CURRENCY_INVALID", "The currency is a three-letter code, such as USD."
        )
    term = DEFAULT_DAYS if days is None else days
    if term < 1 or term > MAX_DAYS:
        raise ApprovalRightsError("APPROVAL_TERM_INVALID", f"Choose between 1 and {MAX_DAYS} days.")
    return Chosen(tuple(KINDS[k][0] for k in chosen), limit.quantize(Decimal("0.01")), code, term)


def kinds_of(actions: Iterable[str]) -> list[str]:
    held = set(actions)
    return [k for k, (a, _) in KINDS.items() if a in held]


def is_approval_rights(actions: Iterable[str] | None, *, has_parent: bool) -> bool:
    """A grant made through this feature: a child grant that names approval actions and nothing else."""
    if actions is None or not has_parent:
        return False
    held = set(actions)
    return bool(held) and held <= APPROVAL_ACTIONS


@dataclass(frozen=True)
class Cover:
    """One active grant of the person that covers the action: its money limit (None: no limit) and currency."""

    limit: Decimal | None
    currency: str | None


def limit_problem(
    covers: Iterable[Cover], amount: Decimal, currency: str, now: datetime | None = None
) -> str | None:
    """None when the amount is within what the person was given, else the reason. A grant with no money limit (an Owner's) allows any amount.
    The person may use the widest limit among the grants that cover the action, in the same currency."""
    del now  # the window was already judged by the policy decision point; this only reads the money
    held = list(covers)
    if not held:
        return None
    if any(c.limit is None for c in held):
        return None
    same = [
        c.limit
        for c in held
        if c.limit is not None and (c.currency or "").upper() == currency.upper()
    ]
    if not same:
        return "APPROVAL_LIMIT_CURRENCY"
    if amount > max(same):
        return "APPROVAL_LIMIT_EXCEEDED"
    return None
