"""A separate runner for the access readiness agent (design: docs/specs/daara-remaining-design.md item 4).

The cell holds the database role and the keys. A runner is a different process with NO database credential: it talks to the cell only over its API, as the attested agent identity the run
belongs to. Four calls:

    claim      the cell takes the agent's oldest queued run through preflight, the limits and the credential (the same `_begin` a run in the cell takes), records who holds it and
               until when, and hands the runner the selector, the record limit and a fixed clock for the rules. A run is claimed by at most one runner (a locked row).
    read       the cell reads one kind of metadata through the same authorized, granted read a run in the cell makes, keeps what it served, and returns it.
    heartbeat  extends the claim. A stop that arrives mid-run (pause, emergency stop, a revoked credential) ends the run here.
    result     the runner says what it found as a digest. The cell recomputes the rules from exactly what it served, at the same clock, and refuses a result that does not match
               (nothing is written). When it matches, the cell writes the review proposals itself: a runner can propose nothing the cell has not verified.

A runner that stops heartbeating loses the run: the worker takes it back once (the run is queued again, its credential revoked) and the second loss fails the run visibly
(RUNNER_LOST), with the sponsor told. A runner whose agent is not attested at the configured level gets RUNNER_NOT_ATTESTED and the run stays queued.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncConnection
from zid_db import as_role

from zid_platform.modules.access_readiness.application import read_grants
from zid_platform.modules.access_readiness.application.adapters import MetadataAdapter
from zid_platform.modules.access_readiness.application.common import Runtime, utcnow
from zid_platform.modules.access_readiness.application.facts_codec import (
    decode_agents,
    decode_mandates,
    encode_all,
)
from zid_platform.modules.access_readiness.application.observe import alert_policy_drift, run_log
from zid_platform.modules.access_readiness.application.quota import effective_limits
from zid_platform.modules.access_readiness.application.runs import (
    _begin,
    _Ctx,
    _decide,
    _end,
    _evidence,
    _finish,
    _preflight,
    _prepare,
    _release,
    _summary,
    evaluate_facts,
    run_view,
)
from zid_platform.modules.access_readiness.domain.policy import (
    READ_AGENT,
    READ_MANDATE,
    ReadinessError,
    RunState,
)
from zid_platform.modules.access_readiness.domain.rules import agent_facts_digest, facts_digest
from zid_platform.modules.access_readiness.infrastructure import store
from zid_platform.modules.machine.ports import WorkloadLease, agent_identity_status

log = logging.getLogger("zid.access_readiness")

RUNNER_NOT_ENABLED = "RUNNER_NOT_ENABLED"
RUNNER_NOT_AGENT = "RUNNER_NOT_AGENT"
RUNNER_NOT_ATTESTED = "RUNNER_NOT_ATTESTED"
RUN_NOT_CLAIMED = "RUN_NOT_CLAIMED"
RUN_NOT_READ = "RUN_NOT_READ"
RESULT_MISMATCH = "RESULT_MISMATCH"
RULE_SET_UNSUPPORTED = "RULE_SET_UNSUPPORTED"
RUNNER_LOST = "RUNNER_LOST"
MAX_ATTEMPTS = 2  # the first loss queues the run again, the second fails it
SWEEP_LIMIT = 25
CREDENTIAL_WINDOW = timedelta(
    minutes=5
)  # one credential lasts five minutes; a heartbeat renews it (the machine module's own lease lifetime)
TOOL_OF = {"mandates": READ_MANDATE, "agents": READ_AGENT}
KINDS = ("mandates", "agents")


# ---------------------------------------------------------------- the lease, as ids and times only


def _lease_json(lease: WorkloadLease, as_of: datetime) -> dict[str, Any]:
    return {
        "lease_id": lease.lease_id,
        "agent_principal_id": lease.agent_principal_id,
        "binding_id": lease.binding_id,
        "environment_id": lease.environment_id,
        "security_revision": lease.security_revision,
        "audience": lease.audience,
        "purpose": lease.purpose,
        "scope": sorted(lease.scope),
        "issued_at": lease.issued_at.isoformat(),
        "expires_at": lease.expires_at.isoformat(),
        "workload_identity_id": lease.workload_identity_id,
        "artifact_digest": lease.artifact_digest,
        "kind": lease.kind,
        "as_of": as_of.isoformat(),  # the clock the rules use, fixed at the claim so the cell can recompute the runner's result
    }


def _lease_from(raw: dict[str, Any]) -> WorkloadLease:
    return WorkloadLease(
        lease_id=raw["lease_id"],
        agent_principal_id=raw["agent_principal_id"],
        binding_id=raw["binding_id"],
        environment_id=raw["environment_id"],
        security_revision=int(raw["security_revision"]),
        audience=raw["audience"],
        purpose=raw["purpose"],
        scope=frozenset(raw["scope"]),
        issued_at=datetime.fromisoformat(raw["issued_at"]),
        expires_at=datetime.fromisoformat(raw["expires_at"]),
        workload_identity_id=raw.get("workload_identity_id", ""),
        artifact_digest=raw.get("artifact_digest", ""),
        kind=raw.get("kind", "WORKLOAD"),
    )


# ---------------------------------------------------------------- who may be a runner


async def _gate(conn: AsyncConnection, rt: Runtime, runner_id: str, now: datetime) -> None:
    """Only while the cell runs in `service` mode, and only the attested agent identity itself, at the level the deployment requires."""
    if rt.runner_mode != "service":
        raise ReadinessError(RUNNER_NOT_ENABLED, "this cell runs the agent in its own process")
    agent = await agent_identity_status(conn, runner_id, now=now)
    if agent is None:
        raise ReadinessError(RUNNER_NOT_AGENT, "a runner is an agent identity")
    if (
        agent.status != "ACTIVE"
        or not agent.attested
        or agent.attestation_level < rt.runner_min_attestation
    ):
        raise ReadinessError(
            RUNNER_NOT_ATTESTED,
            f"the runner's image must be attested at level {rt.runner_min_attestation} or above",
        )


async def _resume(
    conn: AsyncConnection, rt: Runtime, tenant_id: str, run_id: str, runner_id: str
) -> _Ctx:
    """Rebuild a claimed run's context from the records: only the runner that holds the claim, only while the run is running."""
    run = await store.load_run(conn, run_id, lock=True)
    if run is None:
        raise ReadinessError("RUN_NOT_FOUND")
    lease_raw = run.get("claim_lease")
    if (
        run["state"] != RunState.RUNNING.value
        or str(run.get("claimed_by")) != runner_id
        or not lease_raw
    ):
        raise ReadinessError(RUN_NOT_CLAIMED, "this run is not claimed by this runner")
    setup = await store.load_setup(conn, run["agent_principal_id"])
    if setup is None:
        raise ReadinessError("SETUP_NOT_FOUND")
    limits, _own, _plan, _counts = await effective_limits(conn, rt.plan_enforcement)
    return _prepare(
        conn,
        rt,
        tenant_id,
        run,
        setup,
        _lease_from(lease_raw),
        limits,
        None,
        datetime.fromisoformat(lease_raw["as_of"]),
    )


def _renewed_lease(rt: Runtime, lease_raw: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """The stored lease with its end moved forward by one window, never past the run's ceiling and never earlier than it was; None when nothing moves."""
    issued = datetime.fromisoformat(lease_raw["issued_at"])
    current = datetime.fromisoformat(lease_raw["expires_at"])
    ceiling = issued + timedelta(seconds=rt.runner_max_run_seconds)
    wanted = min(now + CREDENTIAL_WINDOW, ceiling)
    if wanted <= current:
        return None
    return {**lease_raw, "expires_at": wanted.isoformat()}


def _deadline(rt: Runtime, now: datetime) -> datetime:
    return now + timedelta(seconds=rt.runner_lease_seconds)


# ---------------------------------------------------------------- the four calls


async def claim(
    conn: AsyncConnection,
    rt: Runtime,
    tenant_id: str,
    runner_id: str,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Hand the runner its oldest queued run, or nothing. A run the preflight refuses ends here, recorded as DENIED, and is not handed out."""
    clock = now or utcnow()
    await _gate(conn, rt, runner_id, clock)
    run_id = await store.claim_candidate(conn, runner_id)
    if run_id is None:
        return {"claimed": False, "run": None}
    begun = await _begin(conn, rt, tenant_id, run_id, None, clock)
    if isinstance(begun, dict):
        return {"claimed": False, "run": run_view(begun)}
    deadline = _deadline(rt, clock)
    await store.set_claim(
        conn,
        run_id,
        claimed_by=runner_id,
        deadline=deadline,
        lease=_lease_json(begun.lease, clock),
    )
    await _evidence(
        conn,
        begun.run,
        "runner_claimed",
        "access-readiness-runner/1",
        {"runner": runner_id, "deadline": deadline.isoformat()},
    )
    return {
        "claimed": True,
        "run_id": run_id,
        "kinds": list(begun.kinds),
        "selector": begun.run["resource_selector"],
        "max_records": begun.limits.records_cap(begun.selector.max_records),
        "warning_window_days": int(begun.run["warning_window_days"]),
        "rule_set_version": begun.run["rule_set_version"],
        "as_of": clock.isoformat(),
        "deadline": deadline.isoformat(),
        "credential_expires_at": begun.lease.expires_at.isoformat(),
        "max_run_seconds": rt.runner_max_run_seconds,
    }


async def grant(
    conn: AsyncConnection,
    rt: Runtime,
    tenant_id: str,
    runner_id: str,
    run_id: str,
    kind: str,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """The runner asks for permission to read one kind: the cell signs a single-use grant bound to this run and this kind, which the runner presents with its read. Nothing
    is signed when this cell has no signing key (reads are then authorised in the cell as before)."""
    clock = now or utcnow()
    if kind not in KINDS:
        raise ReadinessError("SELECTOR_INVALID", "kind must be mandates or agents")
    await _gate(conn, rt, runner_id, clock)
    c = await _resume(conn, rt, tenant_id, run_id, runner_id)
    if kind not in c.kinds:
        raise ReadinessError("SOURCE_NOT_APPROVED", "this run does not read that kind")
    if rt.read_grants is None:
        return {"grant": None}
    stop = await c.credential_stop(TOOL_OF[kind])
    if stop:
        raise ReadinessError(stop)
    token = await read_grants.issue(
        conn,
        rt.read_grants,
        c.run,
        tool=TOOL_OF[kind],
        resource=f"runner:{kind}",
        page=0,
        now=clock,
    )
    return {"grant": token}


async def read(
    conn: AsyncConnection,
    rt: Runtime,
    tenant_id: str,
    runner_id: str,
    run_id: str,
    kind: str,
    *,
    grant: str | None = None,
    adapter: MetadataAdapter | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Serve one kind of metadata through the same authorized, granted read a run in the cell makes, and keep exactly what was served. Where the cell signs grants the runner
    must present the one it was given for this kind: a read without one, or with one that is used up, forged or for another run, is refused before anything is read."""
    clock = now or utcnow()
    if kind not in KINDS:
        raise ReadinessError("SELECTOR_INVALID", "kind must be mandates or agents")
    await _gate(conn, rt, runner_id, clock)
    c = await _resume(conn, rt, tenant_id, run_id, runner_id)
    if kind not in c.kinds:
        raise ReadinessError("SOURCE_NOT_APPROVED", "this run does not read that kind")
    if rt.read_grants is not None:
        problem = await read_grants.redeem(
            conn,
            rt.read_grants,
            c.run,
            grant,
            tool=TOOL_OF[kind],
            resource=f"runner:{kind}",
            page=0,
            now=clock,
        )
        if problem:
            raise ReadinessError(problem)
    from zid_platform.modules.access_readiness.application.runs import _read, _reload

    got = await _read(c, adapter, only=(kind,))
    if isinstance(got, dict):  # the read failed and the run ended
        return {"ended": True, "run": run_view(await _reload(conn, run_id))}
    facts, agent_facts = got
    items = facts if kind == "mandates" else agent_facts
    digest = facts_digest(facts) if kind == "mandates" else agent_facts_digest(agent_facts)
    more = bool(getattr(items, "more", False))
    if (
        rt.read_grants is not None
    ):  # the runner's own grant also holds the digest of what its read returned
        await read_grants.record_result(conn, run_id, TOOL_OF[kind], f"runner:{kind}", digest)
    payload = encode_all(list(items))
    await store.save_runner_facts(
        conn, tenant_id, run_id, kind, payload=payload, facts_digest=digest, more=more
    )
    await store.set_claim(conn, run_id, claimed_by=runner_id, deadline=_deadline(rt, clock))
    return {"ended": False, "kind": kind, "records": payload, "more": more, "facts_digest": digest}


async def heartbeat(
    conn: AsyncConnection,
    rt: Runtime,
    tenant_id: str,
    runner_id: str,
    run_id: str,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Extend the claim. A stop that arrived since the last call ends the run: the credential was revoked or expired, or the agent was paused, stopped or its policy changed."""
    clock = now or utcnow()
    await _gate(conn, rt, runner_id, clock)
    c = await _resume(conn, rt, tenant_id, run_id, runner_id)
    stop = await c.credential_stop(
        READ_MANDATE
    )  # is the run's credential still live (revoked, expired)? any tool it covers will say
    again, _agent, _setup = await _preflight(conn, rt, tenant_id, c.run, None)
    if stop or again:
        codes = again or [str(stop)]
        await alert_policy_drift(conn, c.run, codes)
        await _decide(
            conn,
            c.run,
            action="heartbeat",
            resource=f"run:{run_id}",
            outcome="DENY",
            reason=codes[0],
        )
        await store.clear_claim(conn, run_id)
        await c.end(
            conn,
            c.run,
            RunState.CANCELED,
            reason=codes[0],
            summary=_summary(0, None, 0, 0),
            codes=codes,
        )
        from zid_platform.modules.access_readiness.application.runs import _reload

        return {"continue": False, "run": run_view(await _reload(conn, run_id))}
    deadline = _deadline(rt, clock)
    # the credential lasts five minutes at a time: it was just re-checked above (live, and the agent still passes every check), so it is renewed, up to the run's ceiling
    renewed = _renewed_lease(rt, dict(c.run["claim_lease"]), clock)
    await store.set_claim(conn, run_id, claimed_by=runner_id, deadline=deadline, lease=renewed)
    expires = (renewed or c.run["claim_lease"])["expires_at"]
    return {"continue": True, "deadline": deadline.isoformat(), "credential_expires_at": expires}


async def result(
    conn: AsyncConnection,
    rt: Runtime,
    tenant_id: str,
    runner_id: str,
    run_id: str,
    *,
    rule_set_version: str,
    result_digest: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Judge the runner's result: the cell recomputes the rules from exactly what it served, at the clock fixed at the claim. A different result is refused and nothing is written."""
    clock = now or utcnow()
    await _gate(conn, rt, runner_id, clock)
    c = await _resume(conn, rt, tenant_id, run_id, runner_id)
    if rule_set_version != c.run["rule_set_version"]:
        return await _refuse(c, RULE_SET_UNSUPPORTED)
    stored = await store.load_runner_facts(conn, run_id)
    missing = [k for k in c.kinds if k not in stored]
    if missing:
        raise ReadinessError(RUN_NOT_READ, "read " + ", ".join(missing) + " first")
    facts = (
        decode_mandates(stored["mandates"]["payload"], more=stored["mandates"]["more"])
        if "mandates" in c.kinds
        else decode_mandates([])
    )
    agent_facts = (
        decode_agents(stored["agents"]["payload"], more=stored["agents"]["more"])
        if "agents" in c.kinds
        else decode_agents([])
    )
    # the table is the cell's own, but what is rules-checked must be what was digested when it was served
    if "mandates" in c.kinds and facts_digest(facts) != stored["mandates"]["facts_digest"]:
        return await _refuse(c, RESULT_MISMATCH)
    if "agents" in c.kinds and agent_facts_digest(agent_facts) != stored["agents"]["facts_digest"]:
        return await _refuse(c, RESULT_MISMATCH)
    mine = evaluate_facts(c.run, facts, agent_facts, c.now or clock)
    if mine.result_digest != result_digest:
        return await _refuse(c, RESULT_MISMATCH)
    await store.clear_claim(
        conn, run_id
    )  # a finished run is final: the claim is released before the run ends
    final = await _finish(c, facts, agent_facts)
    return {"accepted": True, "run": run_view(final)}


async def _refuse(c: _Ctx, code: str) -> dict[str, Any]:
    """A result the cell will not accept: the run fails, nothing is written, the credential is revoked."""
    await store.clear_claim(c.conn, c.run["run_id"])
    await c.end(
        c.conn,
        c.run,
        RunState.FAILED,
        reason=code,
        summary=_summary(0, None, 0, 0),
        codes=[code],
    )
    from zid_platform.modules.access_readiness.application.runs import _reload

    return {
        "accepted": False,
        "reason": code,
        "run": run_view(await _reload(c.conn, c.run["run_id"])),
    }


# ---------------------------------------------------------------- a runner that went quiet


async def sweep_lost_claims(
    conn: AsyncConnection, rt: Runtime, now: datetime | None = None, *, limit: int = SWEEP_LIMIT
) -> dict[str, Any]:
    """The worker step, on the worker's BYPASSRLS connection. A run whose runner stopped heartbeating is taken back: its credential is revoked and, the first time, it is queued
    again; the second time it fails visibly (RUNNER_LOST) and the sponsor is told. Off unless the cell runs in `service` mode."""
    if not (rt.enabled and rt.runner_mode == "service"):
        return {"enabled": False}
    clock = now or utcnow()
    requeued = failed = errors = 0
    try:
        for tenant_id, run_id, trace_id in await store.expired_claims(conn, clock, limit):
            await store.use_tenant(conn, tenant_id)
            try:
                async with conn.begin_nested(), as_role(conn, rt.run_role):
                    run = await store.load_run(conn, run_id, lock=True)
                    if run is None or run["state"] != RunState.RUNNING.value:
                        continue
                    lease = _lease_from(run["claim_lease"]) if run.get("claim_lease") else None
                    await _evidence(
                        conn,
                        run,
                        "runner_lost",
                        "access-readiness-runner/1",
                        {"runner": str(run.get("claimed_by")), "attempt": int(run["attempt"])},
                    )
                    await store.clear_claim(conn, run_id)
                    if int(run["attempt"]) < MAX_ATTEMPTS:
                        await _release(conn, run, lease, RUNNER_LOST)
                        await store.set_run_state(conn, run_id, RunState.QUEUED.value)
                        requeued += 1
                    else:
                        await _end(
                            conn,
                            run,
                            RunState.FAILED,
                            reason=RUNNER_LOST,
                            summary=_summary(0, None, 0, 0),
                            codes=[RUNNER_LOST],
                            lease=lease,
                        )
                        failed += 1
            except Exception as e:  # noqa: BLE001 - one run's failure never stops the pass
                errors += 1
                run_log(
                    {"run_id": run_id, "trace_id": trace_id},
                    "could not take back a lost run error=%s",
                    type(e).__name__,
                    level=logging.ERROR,
                )
    finally:
        await store.use_tenant(conn, "")
    return {"enabled": True, "requeued": requeued, "failed": failed, "errors": errors}
