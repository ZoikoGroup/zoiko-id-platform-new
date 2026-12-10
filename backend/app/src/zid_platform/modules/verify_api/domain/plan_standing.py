"""Where a company stands in its identity-verification plan this month (9 Dec 2026). Pure arithmetic, no I/O.

The plan's rules (see application/people_settlement_service.py): the company pays the monthly minimum up front, and the month is charged the greater of (completed production checks x the price per check it
signed) and that minimum. So the minimum is a prepaid credit that completed checks draw down:

    spent so far      = checks x price per check
    credit remaining  = the minimum less what has been spent, never below zero
    checks included   = how many checks at the signed price the minimum covers (rounded down)
    checks remaining  = checks included less checks done, never below zero
    beyond the credit = what the checks cost above the minimum: this is what the monthly settlement will charge

Nothing here is a limit: a company that uses more than its credit keeps verifying and is settled for the difference. Money is Decimal, rounded once to the cent.
"""

from __future__ import annotations

from decimal import ROUND_HALF_EVEN, Decimal

_CENT = Decimal("0.01")
_ZERO = Decimal("0.00")


def standing(*, charge: Decimal, minimum: Decimal, checks: int) -> dict[str, Decimal | int | None]:
    spent = (charge * checks).quantize(_CENT, ROUND_HALF_EVEN)
    credit_used = min(spent, minimum)
    included: int | None = int(minimum // charge) if charge > 0 else None
    return {
        "checks_used": checks,
        "spent": spent,
        "credit_total": minimum,
        "credit_used": credit_used,
        "credit_remaining": max(minimum - spent, _ZERO),
        "checks_included": included,
        "checks_remaining": None if included is None else max(included - checks, 0),
        "checks_beyond_credit": None if included is None else max(checks - included, 0),
        "amount_beyond_credit": max(spent - minimum, _ZERO),
        "month_charge": max(spent, minimum),
    }
