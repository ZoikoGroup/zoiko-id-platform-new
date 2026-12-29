"""The partner's own screens for a LIVE check (CR-190): the partner's server takes the notice answer, the one-time capture value and the photographs from its own page and sends them with its credentials, so the person never needs a launch link.

Same engine, same checks and same limits as the person's page (hosted_live): a decline ends the session with nothing photographed, a face that does not match is a retake and never an accusation, every decision is recorded the same way. What
differs is who attests the notice. The partner must show the person the exact text from `requirements` and says so in every consent call, and that is recorded with the call. Needs the scope `verifications:capture`, which an application is given only
after Zoiko iD has approved it, and only on a production application."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection

from zid_platform.modules.verification.ports import PartnerServices
from zid_platform.modules.verify_api.application import hosted_live as hl
from zid_platform.modules.verify_api.application import sessions_service as ss
from zid_platform.modules.verify_api.domain import model as m
from zid_platform.modules.verify_api.domain import sessions as s
from zid_platform.modules.verify_api.domain.notice import notice_lines
from zid_platform.modules.verify_api.infrastructure import session_store as db

SCOPE = "verifications:capture"


async def _row(
    conn: AsyncConnection, caller: Any, session_id: str, sv: PartnerServices, now: datetime
) -> dict[str, Any]:
    caller.require(SCOPE)
    row = await db.session_for_capture(conn, session_id, caller.application_id)
    if row is None:
        raise m.PartnerError("NOT_FOUND", "No such session.")
    ss._own_environment(caller, row)
    row = await ss._expire_if_due(conn, row, now)
    if s.Status(row["status"]) in s.FINAL or row["application_status"] != "ACTIVE":
        raise m.PartnerError(
            "SESSION_STATE_INVALID", "This verification has ended. Start a new one."
        )
    return await hl.ensure_live(conn, row, now, sv)


async def requirements(
    conn: AsyncConnection,
    caller: Any,
    session_id: str,
    sv: PartnerServices,
    now: datetime | None = None,
) -> dict[str, Any]:
    """What the partner's screens need: the notice to show, its version, the tries left and which steps the person will be asked for."""
    now = now or datetime.now(UTC)
    row = await _row(conn, caller, session_id, sv, now)
    extra = await hl.extras(conn, row, sv)
    if not extra.get("available"):
        raise m.PartnerError(
            "MARKET_NOT_ENABLED",
            "This verification cannot be carried out for this country right now.",
        )
    branding = dict(row.get("branding") or {})
    who = branding.get("display_name") or row["application_name"]
    return {
        "session_id": session_id,
        "status": row["status"],
        "notice_version": extra["notice_version"],
        "notice": notice_lines(who, int(extra["photos_kept_days"]), bool(extra["liveness"])),
        "attempts_left": extra["attempts_left"],
        "liveness": extra["liveness"],
        "name": extra[
            "name"
        ],  # `company`: the name sent with the session is used; `person`: send `name` with the capture; `none`
    }


async def consent(
    conn: AsyncConnection,
    caller: Any,
    session_id: str,
    sv: PartnerServices,
    *,
    notice_version: str,
    consented: bool,
    notice_shown: bool,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    row = await _row(conn, caller, session_id, sv, now)
    if consented and not notice_shown:
        raise m.PartnerError(
            "VALIDATION_FAILED",
            "Show the person the notice returned by the requirements call, in full, before asking them to agree.",
        )
    return await hl.consent_for(
        conn, row, sv, notice_version=notice_version, consented=consented, now=now
    )


async def nonce(
    conn: AsyncConnection,
    caller: Any,
    session_id: str,
    sv: PartnerServices,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    return await hl.nonce_for(conn, await _row(conn, caller, session_id, sv, now), sv, now)


async def capture(
    conn: AsyncConnection,
    caller: Any,
    session_id: str,
    sv: PartnerServices,
    *,
    nonce: str,
    captured_at: str,
    image_base64: str,
    selfie_base64: str,
    back_image_base64: str | None = None,
    name: str | None = None,
    number: str | None = None,
    birth_date: Any = None,
    liveness_frames: list[tuple[int, str]] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    row = await _row(conn, caller, session_id, sv, now)
    return await hl.capture_for(
        conn,
        row,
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
