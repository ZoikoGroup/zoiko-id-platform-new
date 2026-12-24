"""Which of today's billable meters is one directive SKU, with no guessing (ZID-COM-PRC-001). Pure domain.

Products already write a billable event for each chargeable operation. Where an event is exactly one SKU's unit, the monthly statement reads it from there, so no product writes a second row on
its hot path. A meter that does not say which SKU it is stays out of this table on purpose and its product records the SKU itself (`commercial.sku_usage`) when it knows:
  VERIFY_CHECK_COMPLETE  the identity level (standard, enhanced, compliance) is not on the event, so IDV-STD, IDV-ENH and IDV-CMP cannot be told apart
  VERIFY_SESSION_START, IDV_SUBMISSION  a session start or submission is not a completed case
  CREDENTIAL_CHECK, CREDENTIAL_SENSITIVE_CHECK  a claim check can be a qualification, a licence, an employment or an insurance check
  AUTH_EVENT  a sign-in is included in the person's month, not a SKU
  M2M_GRANT  a grant is not a governed principal per month
"""

from __future__ import annotations

METER_SKU: dict[str, str] = {
    "MAH": "AUTHN-MAU",
    "VC_ISSUED": "VC-ISS",
    "VC_PRESENTED": "VC-VER",
    "POLICY_DECISION": "API-DEC",
    "SCREEN_CHECK": "SCR-INIT",
    "SCREEN_MONITOR_PERIOD": "SCR-MON",
}


def usage_by_sku(meter_totals: dict[str, int]) -> dict[str, int]:
    """The month's units by SKU from the totals of the mapped meters; a meter that is not mapped is ignored and a zero is dropped."""
    out: dict[str, int] = {}
    for meter, sku in METER_SKU.items():
        n = int(meter_totals.get(meter, 0))
        if n > 0:
            out[sku] = out.get(sku, 0) + n
    return out
