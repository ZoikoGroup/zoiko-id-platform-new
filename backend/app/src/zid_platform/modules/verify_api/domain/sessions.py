"""Verify API sessions and decisions (ZID-EXT-IDV-001 sections 9, 10.1, 10.2, WF-09; CR-150). Pure rules, no I/O.

A SESSION is one verification of one of a partner's customers. The partner's SERVER creates it (never a browser), gets a launch link for the person, and later reads a minimized DECISION. The person gets only
the launch link: a token tied to this one session that ends on its own. Nothing here lets anyone state a result: a decision comes from the engine, or, in the SANDBOX, from a simulator that is always marked as a
simulation and never touches a real person, document or face.

Rules that follow the document:
- a session is bound to the application that created it; another application of the same company cannot read it;
- the same idempotency key with the same request returns the same session, and with a different request is refused;
- the states and the allowed moves between them are fixed here, and a final state never reopens;
- a decision is versioned: a later one supersedes an earlier one and the earlier one is kept, so nothing is quietly overwritten;
- a decision carries a minimal outcome, check results and reason codes. No photograph, document image, score or reviewer note is ever part of it.
"""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import uuid
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Any

from zid_platform.modules.verify_api.domain.model import PartnerError

SESSION_TTL = timedelta(
    hours=24
)  # how long a session can be finished in; a proposal until the owners ratify the launch policy (decision D09)
LAUNCH_TTL = timedelta(minutes=30)  # how long a launch link works
LAUNCH_MAX = timedelta(
    hours=2
)  # CR-192: a person who is still doing the check keeps the link, but never longer than this after it was issued
IDEMPOTENCY_TTL = timedelta(hours=24)
LAUNCH_PREFIX = "zvl_"
MAX_LIST = 100


class Status(StrEnum):
    CREATED = "created"
    READY = "ready"
    OPENED = "opened"
    CAPTURE_STARTED = "capture_started"
    SUBMITTED = "submitted"
    PROCESSING = "processing"
    MANUAL_REVIEW = "manual_review"
    ACTION_REQUIRED = "action_required"
    COMPLETED = "completed"
    INCONCLUSIVE = "inconclusive"
    EXPIRED = "expired"
    CANCELED = "canceled"


FINAL = frozenset({Status.COMPLETED, Status.INCONCLUSIVE, Status.EXPIRED, Status.CANCELED})
# Where a person who was refused a photograph (or asked for another) stands: waiting for the next photographs, notice already answered. Answering the notice again is accepted, not an error.
RETRYABLE = frozenset({Status.CAPTURE_STARTED, Status.ACTION_REQUIRED})

# created -> ready -> opened -> capture_started -> submitted -> processing -> (manual_review | action_required | completed | inconclusive | expired | canceled)
TRANSITIONS: dict[Status, frozenset[Status]] = {
    Status.CREATED: frozenset({Status.READY, Status.CANCELED, Status.EXPIRED}),
    Status.READY: frozenset({Status.OPENED, Status.CANCELED, Status.EXPIRED}),
    Status.OPENED: frozenset({Status.CAPTURE_STARTED, Status.CANCELED, Status.EXPIRED}),
    Status.CAPTURE_STARTED: frozenset({Status.SUBMITTED, Status.CANCELED, Status.EXPIRED}),
    Status.SUBMITTED: frozenset({Status.PROCESSING, Status.CANCELED, Status.EXPIRED}),
    Status.PROCESSING: frozenset(
        {
            Status.MANUAL_REVIEW,
            Status.ACTION_REQUIRED,
            Status.COMPLETED,
            Status.INCONCLUSIVE,
            Status.EXPIRED,
            Status.CANCELED,
        }
    ),
    Status.MANUAL_REVIEW: frozenset(
        {Status.COMPLETED, Status.INCONCLUSIVE, Status.EXPIRED, Status.CANCELED}
    ),
    Status.ACTION_REQUIRED: frozenset({Status.CAPTURE_STARTED, Status.EXPIRED, Status.CANCELED}),
    Status.COMPLETED: frozenset(),
    Status.INCONCLUSIVE: frozenset(),
    Status.EXPIRED: frozenset(),
    Status.CANCELED: frozenset(),
}


def check_transition(current: Status, target: Status) -> Status:
    if target not in TRANSITIONS[current]:
        raise PartnerError(
            "SESSION_STATE_INVALID",
            f"A session that is {current.value.replace('_', ' ')} cannot become {target.value.replace('_', ' ')}.",
        )
    return target


def launch_limit(now: datetime, session_expires: datetime) -> datetime:
    """The latest a link issued now can ever be extended to."""
    return min(now + LAUNCH_MAX, session_expires)


def extended_expiry(
    now: datetime, current: datetime, limit: datetime | None, session_expires: datetime
) -> datetime | None:
    """The new end of a link after the person took a step, or None when it does not move. Only a link that still works is extended, and it is never made shorter."""
    if limit is None or current <= now:
        return None
    later = min(now + LAUNCH_TTL, limit, session_expires)
    return later if later > current else None


# The sandbox has no capture: a simulated outcome goes straight from a session that is ready, opened or waiting for review to its result. This is the only place the normal path is shortened, and only for SANDBOX.
SIMULATED_FROM = frozenset({Status.READY, Status.OPENED, Status.MANUAL_REVIEW})
SIMULATED_TO = frozenset(
    {Status.COMPLETED, Status.INCONCLUSIVE, Status.MANUAL_REVIEW, Status.EXPIRED}
)


def check_simulated_transition(current: Status, target: Status) -> Status:
    if (
        current not in SIMULATED_FROM
        or target not in SIMULATED_TO
        or (current is Status.MANUAL_REVIEW and target is Status.MANUAL_REVIEW)
    ):
        raise PartnerError(
            "SESSION_STATE_INVALID",
            f"A session that is {current.value.replace('_', ' ')} cannot take a simulated outcome that leaves it {target.value.replace('_', ' ')}.",
        )
    return target


class Outcome(StrEnum):
    VERIFIED = "verified"
    NOT_VERIFIED = "not_verified"
    INCONCLUSIVE = "inconclusive"
    REVIEW_REQUIRED = "review_required"


# ------------------------------------------------------------------------------- the catalogue the sandbox offers

# Approved, immutable workflows (the document's "workflow ids and versions"). A session pins one version; a partner can never name a version that is not listed here.
CURRENT_VERSION = "2026-11-sandbox"
WORKFLOWS: dict[str, dict[str, Any]] = {
    "wf_document_selfie": {
        "name": "Document and selfie",
        "description": "The person photographs an identity document and takes a selfie, and the two are compared. In the sandbox the outcome is simulated; in production this is the one workflow offered, with the same single check.",
        "methods": ["face_match"],
        "versions": [CURRENT_VERSION],
    },
    "wf_document_only": {
        "name": "Document only",
        "description": "The person photographs an identity document. Sandbox only: no live check serves it, so production refuses it.",
        "methods": ["document_authenticity"],
        "versions": [CURRENT_VERSION],
    },
}
PRODUCTS = [
    {
        "method": "document_authenticity",
        "name": "Identity document check",
        "environments": ["sandbox"],
        "note": "Sandbox only: outcomes are simulated. There is no live document authenticity check yet, and a live result never claims one.",
    },
    {
        "method": "face_match",
        "name": "Face match to the document",
        "environments": ["sandbox", "production"],
        "note": "Live where Zoiko iD has enabled the country and your approval names it. A photograph of the document compared with a live photograph: no liveness test, and the document is not checked to be genuine. In the sandbox the outcome is simulated.",
    },
]
PURPOSES = (
    "customer_onboarding",
    "account_recovery",
    "fraud_prevention",
    "regulatory_compliance",
    "employment_screening",
    "tenancy_screening",
)

_REF = re.compile(r"^[\x21-\x7e][\x20-\x7e]{0,126}[\x21-\x7e]$|^[\x21-\x7e]$")
_COUNTRY = re.compile(r"^[A-Z]{2}$")
_REGION = re.compile(r"^[a-z0-9-]{2,16}$")
_LOCALE = re.compile(r"^[a-z]{2}(-[A-Z]{2})?$")
_IDEM = re.compile(r"^[A-Za-z0-9_\-:.]{8,128}$")


def check_idempotency_key(key: str | None) -> str:
    if not key or not _IDEM.fullmatch(key):
        raise PartnerError(
            "VALIDATION_FAILED",
            "Send an Idempotency-Key header of 8 to 128 letters, numbers or - _ : . that is unique for this one business operation.",
        )
    return key


_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}")
_LONG_NUMBER = re.compile(r"(?:\d[ .-]?){9,}")  # an identity, card, account or phone number
_MRZ = re.compile(r"[A-Z0-9<]{25,}")  # a machine-readable line of a passport or ID card


def synthetic_problems(clean: dict[str, Any]) -> list[str]:
    """Why a SANDBOX request looks like real personal data. The sandbox is for synthetic people only: a test must never be the way a real person's details reach a vendor, a log or a screenshot.
    These are patterns, not proof: they catch the common ways real data gets pasted in, and say which field."""
    fields: dict[str, str] = {"customer_reference": str(clean.get("customer_reference", ""))}
    fields.update({f"metadata.{k}": v for k, v in (clean.get("metadata") or {}).items()})
    out: list[str] = []
    for name, value in fields.items():
        if _EMAIL.search(value):
            out.append(f"{name}:LOOKS_LIKE_AN_EMAIL_ADDRESS")
        if _LONG_NUMBER.search(value):
            out.append(f"{name}:LOOKS_LIKE_AN_ID_OR_PHONE_NUMBER")
        if _MRZ.search(value) and ("<<" in value or value.startswith("P<")):
            out.append(f"{name}:LOOKS_LIKE_A_PASSPORT_MACHINE_READABLE_LINE")
    return out


def check_synthetic(clean: dict[str, Any]) -> None:
    problems = synthetic_problems(clean)
    if problems:
        raise PartnerError(
            "SANDBOX_REQUIRES_SYNTHETIC_DATA",
            "The sandbox is for made-up people only. This looks like real personal data ("
            + "; ".join(problems)
            + "). Use an invented reference such as test-user-1.",
        )


def check_session_request(body: dict[str, Any]) -> dict[str, Any]:
    """The request, cleaned and checked. The partner's own reference is opaque to us: it is how the partner finds its customer again, and nothing in it is read as identity."""
    ref = body.get("customer_reference")
    if not isinstance(ref, str) or not _REF.fullmatch(ref):
        raise PartnerError(
            "VALIDATION_FAILED",
            "customer_reference is your own reference for the person: 1 to 128 visible characters.",
        )
    workflow_id = body.get("workflow_id", "wf_document_selfie")
    if workflow_id not in WORKFLOWS:
        raise PartnerError(
            "WORKFLOW_VERSION_UNAVAILABLE",
            f"Unknown workflow {workflow_id!r}. List the available ones with GET /v1/verify-api/workflows.",
        )
    version = body.get("workflow_version") or CURRENT_VERSION
    if version not in WORKFLOWS[workflow_id]["versions"]:
        raise PartnerError(
            "WORKFLOW_VERSION_UNAVAILABLE",
            f"Version {version!r} of {workflow_id} is not available.",
        )
    country = body.get("country")
    if not isinstance(country, str) or not _COUNTRY.fullmatch(country):
        raise PartnerError(
            "VALIDATION_FAILED", "country is a two-letter upper-case code such as US."
        )
    region = body.get("region") or country.lower()
    if not isinstance(region, str) or not _REGION.fullmatch(region):
        raise PartnerError(
            "VALIDATION_FAILED", "region is 2 to 16 lower-case letters, numbers or dashes."
        )
    purpose = body.get("purpose_code")
    if purpose not in PURPOSES:
        raise PartnerError("VALIDATION_FAILED", f"purpose_code is one of: {', '.join(PURPOSES)}.")
    locale = body.get("locale", "en-US")
    if not isinstance(locale, str) or not _LOCALE.fullmatch(locale):
        raise PartnerError("VALIDATION_FAILED", "locale looks like en or en-US.")
    meta = body.get("metadata")
    meta = {} if meta is None else meta
    if (
        not isinstance(meta, dict)
        or len(meta) > 10
        or any(
            not isinstance(k, str) or not isinstance(v, str) or len(k) > 40 or len(v) > 200
            for k, v in meta.items()
        )
    ):
        raise PartnerError(
            "VALIDATION_FAILED",
            "metadata is up to 10 short text pairs. Do not put personal data in it.",
        )
    origin = body.get("return_origin")
    if origin is not None and not isinstance(origin, str):
        raise PartnerError(
            "VALIDATION_FAILED", "return_origin is one of your application's registered origins."
        )
    expected = body.get("expected_name")
    if expected is not None and (
        not isinstance(expected, str)
        or not 2 <= len(expected.strip()) <= 100
        or any(ord(c) < 32 for c in expected)
    ):
        raise PartnerError(
            "VALIDATION_FAILED",
            "expected_name is the person's full name as you hold it: 2 to 100 characters. Leave it out to let the person type it.",
        )
    return {
        **({"expected_name": expected.strip()} if expected is not None else {}),
        "customer_reference": ref,
        "workflow_id": workflow_id,
        "workflow_version": version,
        "country": country,
        "region": region,
        "purpose_code": purpose,
        "locale": locale,
        "metadata": meta,
        "return_origin": origin.lower().rstrip("/") if origin else None,
    }


def request_hash(clean: dict[str, Any]) -> bytes:
    """The identity of a create request, for idempotency: the same cleaned request always has the same hash."""
    return hashlib.sha256(
        json.dumps(clean, sort_keys=True, separators=(",", ":")).encode()
    ).digest()


# ------------------------------------------------------------------------------- ids and tokens


def new_session_id() -> str:
    return "vfs_" + uuid.uuid4().hex


def new_decision_id() -> str:
    return "dec_" + uuid.uuid4().hex


def new_launch_token() -> str:
    return LAUNCH_PREFIX + secrets.token_urlsafe(32)


# ------------------------------------------------------------------------------- the sandbox simulator


class Fixture(StrEnum):
    APPROVED = "approved"
    DECLINED = "declined"
    REVIEW = "review"
    INCONCLUSIVE = "inconclusive"
    EXPIRED = "expired"


def check_fixture(name: str) -> Fixture:
    try:
        return Fixture(name.lower())
    except ValueError as e:
        raise PartnerError(
            "VALIDATION_FAILED",
            f"The test outcome is one of: {', '.join(f.value for f in Fixture)}.",
        ) from e


def simulate(
    fixture: Fixture, methods: list[str]
) -> tuple[Status, Outcome | None, list[dict[str, str]], list[str]]:
    """What a simulated verification ends as: the session's status, the decision's outcome (none for an expired session), the check results and the reason codes. Always synthetic."""
    if fixture is Fixture.APPROVED:
        return (
            Status.COMPLETED,
            Outcome.VERIFIED,
            [{"method": m, "result": "pass"} for m in methods],
            [],
        )
    if fixture is Fixture.DECLINED:
        return (
            Status.COMPLETED,
            Outcome.NOT_VERIFIED,
            [{"method": m, "result": "fail" if i == 0 else "pass"} for i, m in enumerate(methods)],
            ["SIMULATED_DOCUMENT_NOT_ACCEPTED"],
        )
    if fixture is Fixture.REVIEW:
        return (
            Status.MANUAL_REVIEW,
            Outcome.REVIEW_REQUIRED,
            [{"method": m, "result": "review"} for m in methods],
            ["SIMULATED_HUMAN_REVIEW_NEEDED"],
        )
    if fixture is Fixture.INCONCLUSIVE:
        return (
            Status.INCONCLUSIVE,
            Outcome.INCONCLUSIVE,
            [{"method": m, "result": "inconclusive"} for m in methods],
            ["SIMULATED_PROVIDER_UNAVAILABLE"],
        )
    return Status.EXPIRED, None, [], []
