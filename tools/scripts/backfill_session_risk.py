"""Risk summaries for verifications decided before the summary existed (CR-197).

Builds a summary for each decided Verify API session that has none, from what was stored: the refusal count, the decision's reason codes and face score, and other sessions that used the same customer reference.
Tries used and the time taken were not stored, so those two rules never fire here. Idempotent: a summary that exists is never touched.

    python tools/scripts/backfill_session_risk.py --url postgresql+asyncpg://postgres:PASSWORD@host:port/zid_cell            # dry run: prints how many
    python tools/scripts/backfill_session_risk.py --url ... --apply                                                          # writes them

Run as the database owner (row-level security is bypassed). Needs the platform's Python environment."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend" / "app" / "src"))

from sqlalchemy import text  # noqa: E402
from sqlalchemy.ext.asyncio import create_async_engine  # noqa: E402
from zid_platform.modules.verify_api.domain import risk as rk  # noqa: E402

LATEST = (
    "SELECT DISTINCT ON (d.session_id) d.session_id, d.decision_id, d.tenant_id, d.checks, d.reason_codes, s.refusals, "
    "(SELECT count(*) FROM verify.api_session o WHERE o.application_id = s.application_id AND o.customer_reference = s.customer_reference AND o.session_id <> s.session_id) AS others "
    "FROM verify.api_decision d JOIN verify.api_session s USING (session_id) "
    "WHERE NOT EXISTS (SELECT 1 FROM verify.api_session_risk r WHERE r.session_id = d.session_id AND r.decision_id = d.decision_id) AND NOT d.sandbox "
    "ORDER BY d.session_id, d.decision_version DESC"
)


def facts_of(row) -> rk.Facts:
    face = next((c for c in row.checks if c.get("method") == "face_match"), {})
    score = float(face["score"]) if face.get("score") else None
    threshold = float(face["threshold"]) if face.get("threshold") else None
    return rk.Facts(
        refusals=int(row.refusals),
        face_score=score,
        face_threshold=threshold,
        near_miss="NEAR_MATCH_SENT_FOR_REVIEW" in row.reason_codes,
        reasons=tuple(row.reason_codes),
        other_sessions_same_reference=int(row.others),
    )


async def main(url: str, apply: bool) -> int:
    engine = create_async_engine(url)
    async with engine.begin() as conn:
        rows = (await conn.execute(text(LATEST))).all()
        print(f"{len(rows)} decided sessions have no risk summary")
        if not apply:
            print("dry run: nothing written (add --apply)")
            return 0
        for r in rows:
            risk = rk.assess(facts_of(r))
            await conn.execute(
                text(
                    "INSERT INTO verify.api_session_risk (session_id, decision_id, tenant_id, rules_version, level, reasons) VALUES (:s, :d, :t, :v, :l, CAST(:r AS jsonb)) ON CONFLICT (session_id, decision_id) DO NOTHING"
                ),
                {"s": r.session_id, "d": r.decision_id, "t": r.tenant_id, "v": risk["rules_version"], "l": risk["level"], "r": json.dumps({"reasons": risk["reasons"], "not_available": risk["not_available"]})},
            )
        print(f"{len(rows)} written")
    await engine.dispose()
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", required=True)
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    raise SystemExit(asyncio.run(main(a.url, a.apply)))
