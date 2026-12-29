"""The person's side of a LIVE (production) verification: the notice and consent, a one-time capture value, and the two photographs (CR-164; docs/specs/verify-api-live-check-product-definition.md).

The link is the only thing the person holds, as for the test page. Each step is checked against the session's state, so the order cannot be skipped: open, consent, nonce, capture. A decline ends the session with nothing photographed.
A failure that is the service's (a file refused, the scanner or the face service down) changes nothing and spends no try: the whole request is rolled back. A face that did not match is a retake while tries remain and then
`inconclusive`, never `not_verified`. The result is recorded exactly like any other decision, so the webhook, the usage fact and the supersession rules behave the same.
"""

from __future__ import annotations

import base64
import binascii
import os
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_db import in_tenant

from zid_platform.modules.verification.ports import (
    CaptureError,
    CaseError,
    PartnerServices,
    partner_capture,
    suspensions,
)
from zid_platform.modules.verify_api.application import media_service as media
from zid_platform.modules.verify_api.application import sessions_service as ss
from zid_platform.modules.verify_api.domain import live as lv
from zid_platform.modules.verify_api.domain import model as m
from zid_platform.modules.verify_api.domain import risk as rk
from zid_platform.modules.verify_api.domain import sessions as s
from zid_platform.modules.verify_api.infrastructure import session_store as db

MAX_IMAGE_BYTES = 6 * 1024 * 1024
MAX_SELFIE_BYTES = 6 * 1024 * 1024
MAX_FRAME_BYTES = 600 * 1024  # one frame of the head-turn recording: a small, compressed picture


def active_liveness_on() -> bool:
    """Whether the head-turn challenge is part of a live check on this deployment (ZID_VERIFY_ACTIVE_LIVENESS=on). Off by default: a deployment turns it on when its page and face service are ready."""
    return os.environ.get("ZID_VERIFY_ACTIVE_LIVENESS", "off").strip().lower() == "on"


def document_camera_only() -> bool:
    """Whether the page takes the document photograph with the camera only and offers no "upload a picture" (ZID_VERIFY_DOCUMENT_CAMERA_ONLY=on, CR-196). Off by default. It removes the easy way of sending an edited file; it is the page's rule, so it is not proof that a photograph came from a camera."""
    return os.environ.get("ZID_VERIFY_DOCUMENT_CAMERA_ONLY", "off").strip().lower() == "on"


def vertical_turns_on() -> bool:
    """Whether the challenge may also ask for up and down (ZID_VERIFY_LIVENESS_VERTICAL=on). Off by default: the sideways turns are the better-tested signal, and the vertical thresholds are not yet measured on real captures."""
    return os.environ.get("ZID_VERIFY_LIVENESS_VERTICAL", "off").strip().lower() == "on"


def _b64(value: str, what: str) -> bytes:
    try:
        raw = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as e:
        raise m.PartnerError("VALIDATION_FAILED", f"The {what} is not valid.") from e
    if not 1 <= len(raw) <= MAX_IMAGE_BYTES:
        raise m.PartnerError("VALIDATION_FAILED", f"The {what} is empty or too large.")
    return raw


class KeptRefusal(m.PartnerError):
    """A refusal whose refused photographs were kept in the request's own transaction. A route catches it INSIDE its transaction block, leaves the block so the kept photographs commit, then answers with the refusal. Anywhere that does not
    catch it treats it as the plain PartnerError it is, and the request rolls back as before."""


def max_refusals() -> int:
    """How many refused photographs end a session (ZID_VERIFY_MAX_REFUSALS, 2 to 50, default 5). A refusal spends no try, so without a limit the refusals could be used to probe what a document says."""
    try:
        n = int(os.environ.get("ZID_VERIFY_MAX_REFUSALS", "5"))
    except ValueError:
        return 5
    return min(50, max(2, n))


def review_band() -> float:
    """How far under the line a face score may fall and still go to a person instead of a retake (ZID_VERIFY_REVIEW_BAND, 0 to 0.3, default 0 = off)."""
    try:
        return min(0.3, max(0.0, float(os.environ.get("ZID_VERIFY_REVIEW_BAND", "0"))))
    except ValueError:
        return 0.0


def _refused(e: CaptureError) -> m.PartnerError:
    """A service problem or a refused file: nothing was spent, and the person may try the same step again."""
    return m.PartnerError("CAPTURE_REFUSED" if e.status < 500 else "CAPTURE_UNAVAILABLE", e.detail)


async def _live_row(
    conn: AsyncConnection, token: str, now: datetime, sv: PartnerServices | None = None
) -> dict[str, Any]:
    row = await ss.keep_link_alive(conn, await ss._by_link(conn, token, now), now)
    return await ensure_live(conn, row, now, sv)


async def ensure_live(
    conn: AsyncConnection, row: dict[str, Any], now: datetime, sv: PartnerServices | None = None
) -> dict[str, Any]:
    if row["environment"] != "PRODUCTION":
        raise m.PartnerError(
            "ENVIRONMENT_MISMATCH", "There is no photograph step on a sandbox test session."
        )
    if sv is not None and await _paused(conn, sv, row, now):
        raise m.PartnerError(
            "MARKET_NOT_ENABLED",
            "This verification is paused for this country right now. Try again later.",
        )
    return row


async def _paused(
    conn: AsyncConnection, sv: PartnerServices, row: dict[str, Any], now: datetime
) -> bool:
    """True when an operator has suspended the global identity policy and this country is served by it (a country with its own policy is not touched)."""
    try:
        rules = partner_capture.rules_for(sv, row["country"])
    except CaptureError:
        return False
    return rules is not None and bool(await suspensions.global_policy_stopped(conn, rules, at=now))


def _rules(sv: PartnerServices, row: dict[str, Any]) -> Any:
    try:
        rules = partner_capture.enabled_rules(sv, row["country"])
    except CaptureError as e:
        raise _refused(e) from e
    if rules is None:
        raise m.PartnerError(
            "MARKET_NOT_ENABLED",
            "This verification cannot be carried out for this country right now.",
        )
    return rules


async def extras(conn: AsyncConnection, row: dict[str, Any], sv: PartnerServices) -> dict[str, Any]:
    """What the page needs to run a live check, on top of the usual view: that it is live, the notice version the person must be shown, and the tries left. Nothing else about the engine."""
    if row["environment"] != "PRODUCTION":
        return {"live": False}
    try:
        rules = partner_capture.enabled_rules(sv, row["country"])
    except CaptureError:
        rules = None
    if rules is None or await _paused(conn, sv, row, datetime.now(UTC)):
        return {"live": True, "available": False, "notice_version": None, "attempts_left": 0}
    async with in_tenant(conn, str(row["tenant_id"])):
        case = await partner_capture.find(conn, row["session_id"])
    used = partner_capture.attempts_used(case) if case is not None else 0
    return {
        "live": True,
        "available": True,
        "notice_version": partner_capture.notice_version(rules),
        "attempts_left": lv.attempts_left(used, partner_capture.max_attempts(rules)),
        "liveness": active_liveness_on(),  # the page then asks for the head-turn recording
        "camera_only": document_camera_only(),  # the page then offers no file upload for the document
        "name": name_source(row),  # who supplies the name: the page asks for it only when `person`
        "photos_kept_days": media.keep_days(),  # 0: neither photograph is kept; otherwise they are kept this many days and the company can open them under a recorded reason
    }


def _back(row: dict[str, Any]) -> str | None:
    return (
        row["return_origin"] if row["return_origin"] in list(row["application_origins"]) else None
    )


def name_source(row: dict[str, Any]) -> str:
    """Where the name comes from for this session: `company` (sent when the session was created), `person` (typed on the page) or `none` (the company turned the name check off)."""
    if row.get("expected_name"):
        return "company"
    return "person" if row.get("name_check_required", True) else "none"


def _name_to_check(row: dict[str, Any], typed: str | None) -> str | None:
    source = name_source(row)
    if source == "company":
        return str(row["expected_name"])
    if source == "none":
        return None
    if not typed or not typed.strip():
        raise m.PartnerError("VALIDATION_FAILED", "Type your name as it is on the document.")
    return typed


def _challenge_state(case: Any) -> str | None:
    """How the head-turn challenge went on the last attempt: None when it was not asked for, `pass`, or `inconclusive` when the instructions were not followed."""
    if not active_liveness_on():
        return None
    if any(r.startswith("LIVENESS_") and r != "LIVENESS_CHALLENGE_PASSED" for r in case.reasons):
        return "inconclusive"
    return "pass" if "LIVENESS_CHALLENGE_PASSED" in case.reasons else None


async def _save_risk(
    conn: AsyncConnection,
    row: dict[str, Any],
    made: dict[str, Any],
    case: Any,
    *,
    score: float | None,
    threshold: float | None,
    near_miss: bool,
) -> None:
    """The risk summary for the decision just made: advice for the company's reviewers, stored with the rules version. Never changes the outcome."""
    seen = await db.risk_inputs(conn, row["session_id"])
    risk = rk.assess(
        rk.Facts(
            refusals=seen["refusals"],
            attempts_used=partner_capture.attempts_used(case),
            face_score=score,
            face_threshold=threshold,
            near_miss=near_miss,
            reasons=tuple(made["reason_codes"]),
            other_sessions_same_reference=seen["others"],
            seconds_to_finish=seen["seconds"],
        )
    )
    async with in_tenant(conn, str(row["tenant_id"])):
        await db.save_risk(
            conn,
            session_id=row["session_id"],
            decision_id=made["decision_id"],
            tenant_id=str(row["tenant_id"]),
            risk=risk,
        )


async def _finish(
    conn: AsyncConnection,
    row: dict[str, Any],
    case: Any,
    result: lv.Result,
    reasons: tuple[str, ...],
    now: datetime,
    challenge: str | None = None,
    score: float | None = None,
    threshold: float | None = None,
    name_checked: bool = True,
) -> None:
    target = s.Status.COMPLETED if result is lv.Result.VERIFIED else s.Status.INCONCLUSIVE
    s.check_transition(s.Status.PROCESSING, target)
    made = await ss.record_decision(
        conn,
        row,
        target=target,
        outcome=s.Outcome(result.value),
        checks=lv.checks_for(
            result, challenge=challenge, score=score, threshold=threshold, name_checked=name_checked
        ),
        reasons=list(reasons),
        sandbox=False,
        policy_version=case.policy_version,
        now=now,
    )
    await _save_risk(conn, row, made, case, score=score, threshold=threshold, near_miss=False)
    async with in_tenant(conn, str(row["tenant_id"])):
        if result is lv.Result.VERIFIED:
            await partner_capture.revoke_claim(conn, case.case_id, now)


async def _send_to_review(
    conn: AsyncConnection,
    row: dict[str, Any],
    case: Any,
    now: datetime,
    *,
    score: float | None,
    threshold: float | None,
    name_checked: bool,
    challenge: str | None,
    reason: str = "NEAR_MATCH_SENT_FOR_REVIEW",
    findings: list[str] | None = None,
) -> dict[str, Any]:
    """The face fell just short of the line, or the document photograph needs looking at: the session waits for a person at the company (the review queue, with its clock) instead of asking the person to try again. Nothing here says the person is not who they claim. `findings` go on the review case only, for the company's reviewers."""
    from zid_platform.modules.verify_api.application import review_service

    s.check_transition(s.Status.PROCESSING, s.Status.MANUAL_REVIEW)
    made = await ss.record_decision(
        conn,
        row,
        target=s.Status.MANUAL_REVIEW,
        outcome=s.Outcome.REVIEW_REQUIRED,
        checks=lv.checks_for(
            lv.Result.INCONCLUSIVE,
            challenge=challenge,
            score=score,
            threshold=threshold,
            name_checked=name_checked,
            review=True,
        ),
        reasons=[reason],
        sandbox=False,
        policy_version=case.policy_version,
        now=now,
    )
    await _save_risk(
        conn,
        row,
        made,
        case,
        score=score,
        threshold=threshold,
        near_miss=reason == "NEAR_MATCH_SENT_FOR_REVIEW",
    )
    async with in_tenant(conn, str(row["tenant_id"])):
        await review_service.open_from_session(
            conn, {**row, "status": s.Status.MANUAL_REVIEW.value}, now
        )
        if findings:
            await review_service.attach_for_session(
                conn,
                row["session_id"],
                kind="document_integrity",
                label="Why the document photograph needs a look",
                summary={"findings": list(findings)},
                now=now,
            )
    return {"done": True, "closed": False, "review": True, "return_origin": _back(row)}


async def consent(
    conn: AsyncConnection,
    token: str,
    sv: PartnerServices,
    *,
    notice_version: str,
    consented: bool,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    return await consent_for(
        conn,
        await _live_row(conn, token, now, sv),
        sv,
        notice_version=notice_version,
        consented=consented,
        now=now,
    )


async def consent_for(
    conn: AsyncConnection,
    row: dict[str, Any],
    sv: PartnerServices,
    *,
    notice_version: str,
    consented: bool,
    now: datetime,
) -> dict[str, Any]:
    """The notice answer for a session already loaded (by the person's link, or by the partner's own credentials)."""
    status = s.Status(row["status"])
    if status in s.RETRYABLE and consented:
        # A photograph that was refused (a misspelt name, a poor picture) spends no try and leaves the session waiting for the next photographs. The person is
        # sent back to the same step, and their page asks for the notice answer again: that is the same answer, so it is accepted, not refused as "already started".
        tenant = str(row["tenant_id"])
        async with in_tenant(conn, tenant):
            case = await partner_capture.find(conn, row["session_id"])
        rules = _rules(sv, row)
        if (
            case is not None
            and case.consent_at is not None
            and case.withdrawn_at is None
            and notice_version == partner_capture.notice_version(rules)
        ):
            return {"consented": True, "done": False, "already": True}
    if status not in (s.Status.READY, s.Status.OPENED):
        raise m.PartnerError(
            "SESSION_STATE_INVALID", "This verification has already started or ended."
        )
    rules = _rules(sv, row)
    if notice_version != partner_capture.notice_version(rules):
        raise m.PartnerError(
            "VALIDATION_FAILED", "The notice has changed. Reload the page and read it again."
        )
    if s.Status(row["status"]) is s.Status.READY:
        await db.set_status(conn, row["session_id"], s.Status.OPENED.value, now, opened=True)
        await ss.announce_progress(conn, row, s.Status.OPENED)
    tenant = str(row["tenant_id"])
    try:
        async with in_tenant(conn, tenant):
            case = await partner_capture.find(conn, row["session_id"])
            if case is None:
                case = await partner_capture.start(
                    conn, tenant_id=tenant, session_id=row["session_id"], rules=rules, now=now
                )
            case = await partner_capture.consent(
                conn,
                case.case_id,
                rules,
                notice_version=notice_version,
                consented=consented,
                now=now,
            )
            if not consented:
                await partner_capture.abandon(conn, case.case_id, rules, now)
    except CaseError as e:
        raise m.PartnerError("CAPTURE_REFUSED", e.detail or e.code) from e
    if consented:
        return {"consented": True, "done": False}
    await db.set_status(conn, row["session_id"], s.Status.CANCELED.value, now, completed=True)
    await db.end_launch(
        conn, row["session_id"]
    )  # nothing was photographed, and the person has said no
    await ss._announce_closed(conn, row, s.Status.CANCELED)
    return {"consented": False, "done": True, "return_origin": _back(row)}


async def nonce(
    conn: AsyncConnection, token: str, sv: PartnerServices, now: datetime | None = None
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    row = await _live_row(conn, token, now, sv)
    out = await nonce_for(conn, row, sv, now)
    return {**out, "link_seconds_left": ss.seconds_left(row, now)}


async def nonce_for(
    conn: AsyncConnection, row: dict[str, Any], sv: PartnerServices, now: datetime
) -> dict[str, Any]:
    status = s.Status(row["status"])
    if status not in (s.Status.OPENED, s.Status.ACTION_REQUIRED, s.Status.CAPTURE_STARTED):
        raise m.PartnerError(
            "SESSION_STATE_INVALID", "This verification is not waiting for photographs."
        )
    rules = _rules(sv, row)
    tenant = str(row["tenant_id"])
    try:
        async with in_tenant(conn, tenant):
            case = await partner_capture.find(conn, row["session_id"])
            if case is None or case.consent_at is None or case.withdrawn_at is not None:
                raise m.PartnerError("SESSION_STATE_INVALID", "Agree to the notice first.")
            value = await partner_capture.issue_nonce(conn, case.case_id, now)
    except CaseError as e:
        raise m.PartnerError("CAPTURE_REFUSED", e.detail or e.code) from e
    if status is not s.Status.CAPTURE_STARTED:
        s.check_transition(status, s.Status.CAPTURE_STARTED)
        await db.set_status(conn, row["session_id"], s.Status.CAPTURE_STARTED.value, now)
        await ss.announce_progress(conn, row, s.Status.CAPTURE_STARTED)
    out: dict[str, Any] = {
        "nonce": value,
        "attempts_left": lv.attempts_left(
            partner_capture.attempts_used(case), partner_capture.max_attempts(rules)
        ),
    }
    if active_liveness_on():
        out["challenge"] = list(
            partner_capture.challenge_for(value, vertical=vertical_turns_on())
        )  # the server decides the order; it judges the recording against it
    return out


async def capture(
    conn: AsyncConnection,
    token: str,
    sv: PartnerServices,
    *,
    nonce: str,
    captured_at: str,
    image_base64: str,
    selfie_base64: str,
    back_image_base64: str | None = None,
    name: str | None = None,
    number: str | None = None,
    birth_date: date | None = None,
    liveness_frames: list[tuple[int, str]] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    return await capture_for(
        conn,
        await _live_row(conn, token, now, sv),
        sv,
        nonce=nonce,
        captured_at=captured_at,
        image_base64=image_base64,
        selfie_base64=selfie_base64,
        back_image_base64=back_image_base64,
        name=name,
        number=number,
        birth_date=birth_date,
        liveness_frames=liveness_frames,
        now=now,
    )


async def capture_for(
    conn: AsyncConnection,
    row: dict[str, Any],
    sv: PartnerServices,
    *,
    nonce: str,
    captured_at: str,
    image_base64: str,
    selfie_base64: str,
    back_image_base64: str | None = None,
    name: str | None = None,
    number: str | None = None,
    birth_date: date | None = None,
    liveness_frames: list[tuple[int, str]] | None = None,
    now: datetime,
) -> dict[str, Any]:
    # Whose name the document is held to: the one the company sent (the person's own typing is then ignored), else the one the person types, else none when the company turned the check off.
    name = _name_to_check(row, name)
    if s.Status(row["status"]) is not s.Status.CAPTURE_STARTED:
        raise m.PartnerError("SESSION_STATE_INVALID", "Ask for a new capture step first.")
    rules = _rules(sv, row)
    image, selfie = (
        _b64(image_base64, "document photograph"),
        _b64(selfie_base64, "live photograph"),
    )
    # scanned and cleaned only where photographs are kept at all; nothing else is done with it
    back = None
    if back_image_base64 and media.keep_days() > 0:
        back = await partner_capture.clean_back(
            _b64(back_image_base64, "back of the document"),
            scanner=sv.scanner,
            transport=sv.imaging,
        )
    liveness = None
    if active_liveness_on():
        if not liveness_frames:
            raise m.PartnerError(
                "VALIDATION_FAILED", "Follow the head-turn instructions while the camera records."
            )
        frames: list[tuple[int, bytes]] = []
        for t_ms, b64 in liveness_frames:
            raw = _b64(b64, "recording")
            if len(raw) > MAX_FRAME_BYTES:
                raise m.PartnerError("VALIDATION_FAILED", "The recording is too large.")
            frames.append((t_ms, raw))
        liveness = (frames, partner_capture.challenge_for(nonce, vertical=vertical_turns_on()))
    try:
        taken = datetime.fromisoformat(captured_at)
    except ValueError as e:
        raise m.PartnerError("VALIDATION_FAILED", "The capture time is not valid.") from e
    if taken.tzinfo is None:
        raise m.PartnerError("VALIDATION_FAILED", "The capture time needs a time zone.")
    tenant = str(row["tenant_id"])
    exhausted = False
    integrity_findings: list[str] = []
    async with in_tenant(conn, tenant):
        case = await partner_capture.find(conn, row["session_id"])
        if case is None or case.policy_hash != rules.policy_hash:
            raise m.PartnerError(
                "CAPTURE_REFUSED", "This verification cannot continue. Ask for a new link."
            )
        # A savepoint before the status change: a refused photograph undoes only this (no try is spent, the session is still waiting for photographs) while the request itself still commits, so the refused photographs can be kept.
        undo = await conn.begin_nested()
        await db.set_status(conn, row["session_id"], s.Status.SUBMITTED.value, now)
        await ss.announce_progress(conn, row, s.Status.SUBMITTED)
        try:
            case, _problem, face_score = await partner_capture.submit(
                conn,
                case.case_id,
                rules,
                sv,
                nonce=nonce,
                captured_at=taken,
                image=image,
                selfie=selfie,
                now=now,
                details={"name": name, "number": number, "birth_date": birth_date},
                liveness=liveness,
                integrity_findings=integrity_findings,
            )
            # Only when the deployment chose to keep photographs (ZID_VERIFY_KEEP_PHOTOS_DAYS): kept encrypted with an end date, for the people at the company to look at under a recorded reason.
            await media.keep_capture(
                conn,
                tenant_id=tenant,
                session_id=row["session_id"],
                document=image,
                back=back,
                selfie=selfie,
                captured_at=taken,
                now=now,
            )
            await undo.commit()
        except CaptureError as e:
            await undo.rollback()  # nothing is decided and no try is spent
            refusal = _refused(e)
            if e.status < 500:
                # What the person sent was refused (a name not on the document, an unreadable picture). The company can look at it with the reason, so it is kept in this same transaction, and the
                # request is allowed to commit before the person is told (`KeptRefusal`: the route answers with the refusal after the commit).
                await media.keep_capture(
                    conn, tenant_id=tenant, session_id=row["session_id"], document=image, selfie=selfie, back=back,
                    captured_at=taken, now=now, result="REFUSED", reason_code=e.code,
                )  # fmt: skip
                await ss.announce_attempt(
                    conn,
                    row,
                    attempt_no=partner_capture.attempts_used(case) + 1,
                    result="REFUSED",
                    reason=e.code,
                )
                if await db.add_refusal(conn, row["session_id"]) >= max_refusals():
                    await db.set_status(
                        conn, row["session_id"], s.Status.CANCELED.value, now, completed=True
                    )
                    await db.end_launch(conn, row["session_id"])
                    await ss._announce_closed(conn, row, s.Status.CANCELED)
                    raise KeptRefusal(
                        "SESSION_STATE_INVALID",
                        "This verification was ended after too many refused photographs. Ask for a new link.",
                    ) from e
                raise KeptRefusal(refusal.code, refusal.detail) from e
            raise refusal from e
        except CaseError as e:
            if e.code not in partner_capture.EXHAUSTED_CODES:
                raise m.PartnerError("CAPTURE_REFUSED", e.detail or e.code) from e
            await undo.commit()  # as before: the tries ran out, the status change stays
            exhausted = True
            case = await partner_capture.get(conn, case.case_id) or case
    await db.set_status(conn, row["session_id"], s.Status.PROCESSING.value, now)
    left = lv.attempts_left(
        partner_capture.attempts_used(case), partner_capture.max_attempts(rules)
    )
    outcome = lv.outcome_of(
        case.decision.value,
        case.reasons,
        attempts_left=left,
        exhausted=exhausted,
        closed=case.state == "CLOSED",
    )
    threshold = partner_capture.face_threshold(rules)
    attempt_no = partner_capture.attempts_used(case)
    if lv.held_for_document(case.decision.value, case.reasons) and not exhausted:
        await ss.announce_attempt(
            conn, row, attempt_no=attempt_no, result="REVIEW", reason=lv.DOCUMENT_REVIEW_REASON
        )
        return await _send_to_review(
            conn,
            row,
            case,
            now,
            score=face_score,
            threshold=threshold,
            name_checked=name is not None,
            challenge=_challenge_state(case),
            reason=lv.DOCUMENT_REVIEW_REASON,
            findings=integrity_findings,
        )
    if outcome.result is not lv.Result.VERIFIED and lv.near_miss(
        case.reasons, face_score, threshold, review_band()
    ):
        await ss.announce_attempt(
            conn, row, attempt_no=attempt_no, result="REVIEW", reason="NEAR_MATCH_SENT_FOR_REVIEW"
        )
        return await _send_to_review(
            conn,
            row,
            case,
            now,
            score=face_score,
            threshold=threshold,
            name_checked=name is not None,
            challenge=_challenge_state(case),
        )
    if outcome.result is lv.Result.RETRY:
        s.check_transition(s.Status.PROCESSING, s.Status.ACTION_REQUIRED)
        await db.set_status(conn, row["session_id"], s.Status.ACTION_REQUIRED.value, now)
        await ss.announce_progress(conn, row, s.Status.ACTION_REQUIRED)
        await ss.announce_attempt(
            conn, row, attempt_no=attempt_no, result="RETAKE", reason=outcome.reasons[0]
        )
        return {"done": False, "retry": True, "reason": outcome.reasons[0], "attempts_left": left}
    await ss.announce_attempt(
        conn, row, attempt_no=attempt_no, result="ACCEPTED" if outcome.result is lv.Result.VERIFIED else "INCONCLUSIVE",
        reason=None if outcome.result is lv.Result.VERIFIED else outcome.reasons[0],
    )  # fmt: skip
    await _finish(
        conn,
        row,
        case,
        outcome.result,
        outcome.reasons,
        now,
        challenge=_challenge_state(case),
        score=face_score,
        threshold=threshold,
        name_checked=name is not None,
    )
    await db.end_launch(conn, row["session_id"])
    return {
        "done": True,
        "closed": outcome.result is not lv.Result.VERIFIED,
        "return_origin": _back(row),
    }


async def extras_for(
    conn: AsyncConnection, token: str, sv: PartnerServices, now: datetime | None = None
) -> dict[str, Any]:
    """The live extras for a person's link (the page asks for them when it opens)."""
    row = await ss._by_link(conn, token, now or datetime.now(UTC))
    return await extras(conn, row, sv)
