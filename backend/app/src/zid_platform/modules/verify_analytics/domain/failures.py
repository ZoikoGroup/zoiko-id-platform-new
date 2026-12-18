"""Why verifications fail, in plain words (Command Center: "Why verifications fail").

Pure: takes the counts the Verify API recorded (`verify_api.failure_facts`) and returns reasons a person can act on. Two kinds are kept apart because they are fixed by different people:
the *applicant* could not finish (a photograph, a name that does not match), and the *integration* is set up wrongly (a market not switched on, a missing scope). Polling for a decision that is not
ready yet is waiting, not failing, so it is never counted. A group smaller than the policy minimum is withheld, with its neighbour (differencing, as everywhere else in the Command Center)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from zid_platform.modules.verify_analytics.domain import metrics as mx

APPLICANT = "applicant"
INTEGRATION = "integration"
WAITING = "waiting"

# code -> (who fixes it, what happened, what to do)
CODES: dict[str, tuple[str, str, str]] = {
    "CAPTURE_REFUSED": (
        APPLICANT,
        "The document photograph was refused: the typed details were not found on it, or it could not be read.",
        "Photograph the side that prints the name, flat and in good light, and type the name exactly as printed.",
    ),
    "SESSION_STATE_INVALID": (
        APPLICANT,
        "A step was repeated or sent in the wrong order (for example consent sent again after the session moved on).",
        "Usually a double tap or a reload. If it is frequent, check that your page does not resend a step.",
    ),
    "SESSION_EXPIRED": (
        APPLICANT,
        "The person came back after the link expired.",
        "Create a new session; consider a longer expiry.",
    ),
    "DECISION_NOT_AVAILABLE": (
        WAITING,
        "A decision was asked for before one was made.",
        "Wait for the decision webhook, or ask again shortly.",
    ),
    "MARKET_NOT_ENABLED": (
        INTEGRATION,
        "A session was requested for a country that is not switched on for this application.",
        "Enable the market for the application, or stop offering it.",
    ),
    "RETURN_ORIGIN_NOT_REGISTERED": (
        INTEGRATION,
        "The return address given is not one the application registered.",
        "Register the exact address under the application's redirect origins.",
    ),
    "TENANT_SCOPE_DENIED": (
        INTEGRATION,
        "The credential used does not hold the scope this step needs.",
        "Add the scope to the application and approve the change.",
    ),
    "VALIDATION_FAILED": (
        INTEGRATION,
        "A request was missing a field or had a wrong value.",
        "Check the request against the API reference.",
    ),
    "NOT_FOUND": (
        INTEGRATION,
        "A session that does not exist was asked for.",
        "Check the session id your system stored.",
    ),
}
STAGES = {
    "ready": "Link created, never opened",
    "opened": "Opened, not started",
    "capture_started": "Started the photographs, did not finish",
    "submitted": "Submitted, waiting for a decision",
    "action_required": "Needs the person to do something more",
}
REASONS = {
    "FACE_MATCHES_DOCUMENT_PHOTO": "Face matches the document photograph",
    "FACE_DOES_NOT_MATCH": "Face does not match the document photograph",
    "LIVENESS_FAILED": "The live check was not passed",
    "DOCUMENT_NAME_MISMATCH": "Name does not match the document",
    "DOCUMENT_EXPIRED": "The document has expired",
    "FACE_DOES_NOT_MATCH_DOCUMENT_PHOTO": "Face does not match the document photograph",
    "FACE_NOT_FOUND_OR_UNCLEAR": "No clear face was found in the photograph",
    "LIVENESS_NOT_CONFIRMED": "The head-turn instructions were not followed",
    "DOCUMENT_UNREADABLE": "The document could not be read",
    "DETAILS_DO_NOT_MATCH_DOCUMENT": "The typed name was not found on the document",
    "NEAR_MATCH_SENT_FOR_REVIEW": "Face score just under the line: sent to a person",
    "DOCUMENT_SENT_FOR_REVIEW": "Document photograph may have been edited: sent to a person",
    "ATTEMPTS_USED_UP": "All tries were used",
    "ENGINE_UNAVAILABLE": "The checking service was unavailable",
}
ATTEMPT_RESULTS = {
    "ACCEPTED": "Accepted",
    "RETAKE": "Asked to retake",
    "REFUSED": "Refused before checking",
    "REVIEW": "Sent to a person",
    "INCONCLUSIVE": "Ended without a result",
}


def _words(code: str) -> str:
    return REASONS.get(code) or code.replace("_", " ").capitalize()


def _iso(v: Any) -> str | None:
    return v.isoformat() if isinstance(v, datetime) else (str(v) if v else None)


def build(raw: dict[str, Any], *, k: int) -> dict[str, Any]:
    errors = [
        e for e in raw.get("errors", []) if CODES.get(e["error_code"], (INTEGRATION,))[0] != WAITING
    ]
    rows = []
    for e in errors:
        who, what, todo = CODES.get(
            e["error_code"],
            (
                INTEGRATION,
                f"The API answered {e['status']} ({e['error_code']}).",
                "See the API reference for this code.",
            ),
        )
        rows.append(
            {
                "code": e["error_code"],
                "who": who,
                "what": what,
                "todo": todo,
                "status": int(e["status"]),
                "count": int(e["n"]),
                "sessions": int(e["sessions"]),
                "last_at": _iso(e["last_at"]),
            }
        )
    # the size of a group is the number of sessions it touched: one person retrying ten times is one person, not ten. An error that came before any session existed has no session to count, so its requests are.
    shown = mx.protect_rows([{**r, "denominator": r["sessions"] or r["count"]} for r in rows], k=k)
    for r in shown:
        r.pop("denominator", None)
    states = raw.get("states", {})
    total = sum(states.values())
    unfinished = [
        {"status": s, "label": STAGES[s], "count": states[s]} for s in STAGES if states.get(s)
    ]
    stages = mx.protect_rows([{**u, "denominator": u["count"]} for u in unfinished], k=k)
    for r in stages:
        r.pop("denominator", None)
    outcomes = raw.get("outcomes", {})
    decided = sum(outcomes.values())
    reasons = mx.protect_rows(
        [
            {
                "outcome": r["outcome"],
                "code": r["reason"],
                "label": _words(r["reason"]),
                "count": int(r["n"]),
                "denominator": int(r["n"]),
            }
            for r in raw.get("reasons", [])
        ],
        k=k,
    )
    for r in reasons:
        r.pop("denominator", None)
    stuck = [
        {
            "session_ref": s["session_id"], "status": s["status"], "stage": STAGES.get(s["status"], s["status"]), "market": s.get("country"), "started_at": _iso(s["created_at"]),
            "refusals": int(s.get("refusals") or 0), "last_error": s.get("last_error"),
            "why": CODES[s["last_error"]][1] if s.get("last_error") in CODES else None,
        }
        for s in raw.get("stuck", [])
    ]  # fmt: skip
    daily = mx.protect_rows(
        [
            {
                "day": d["day"].isoformat() if hasattr(d["day"], "isoformat") else str(d["day"]),
                "started": int(d["started"]),
                "verified": int(d["verified"]),
                "not_verified": int(d["not_verified"]),
                "unfinished": int(d["unfinished"]),
                "denominator": int(d["started"]),
            }
            for d in raw.get("daily", [])
        ],
        k=k,
        size_key="denominator",
    )
    for r in daily:
        r.pop("denominator", None)
        if r.get("suppressed"):
            for key in ("started", "verified", "not_verified", "unfinished"):
                r[key] = None
    attempts = mx.protect_rows(
        [
            {
                "result": a["result"],
                "result_label": ATTEMPT_RESULTS.get(a["result"], a["result"]),
                "code": a["reason"] or None,
                "label": _words(a["reason"]) if a["reason"] else None,
                "count": int(a["n"]),
                "sessions": int(a["sessions"]),
                "denominator": int(a["sessions"]),
            }
            for a in raw.get("attempts", [])
        ],
        k=k,
    )
    for r in attempts:
        r.pop("denominator", None)
    risk_counts = raw.get("risk", {})
    risk = mx.protect_rows(
        [
            {"level": lv, "count": int(n), "denominator": int(n)}
            for lv, n in sorted(risk_counts.items())
        ],
        k=k,
    )
    for r in risk:
        r.pop("denominator", None)
    risk_reasons = mx.protect_rows(
        [
            {
                "code": r["code"],
                "label": r["text"],
                "count": int(r["n"]),
                "denominator": int(r["n"]),
            }
            for r in raw.get("risk_reasons", [])
        ],
        k=k,
    )
    for r in risk_reasons:
        r.pop("denominator", None)
    return {
        "risk": risk,
        "risk_reasons": risk_reasons,
        "attempts": attempts,
        "daily": daily,
        "sessions": {
            "total": total if total >= k else None,
            "decided": decided if decided >= k else None,
            "unfinished": sum(u["count"] for u in unfinished) if total >= k else None,
        },
        "outcomes": [
            {"outcome": o, "count": n if n >= k else None, "suppressed": n < k}
            for o, n in sorted(outcomes.items())
        ],
        "refusals": shown,
        "stages": stages,
        "decision_reasons": reasons,
        "unfinished_sessions": stuck if total >= k else [],
        "min_group": k,
    }
