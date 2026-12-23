"""Recovery operations for every cell in the catalog (ZID-RESILIENCE-001 §11-20; ZID-TENANCY-001 §15-17).

Nothing here names a region: every case is built from `cells.yaml`, so a region added to the catalog is
tested the day it is added. A home cell with no approved recovery cell is not skipped: the test proves it is
refused with a controlled DENY and that it cannot be marked READY.
"""

from __future__ import annotations

import pytest
from zid_platform.modules.resilience.domain.posture import catalog_posture, posture_of
from zid_platform.modules.resilience.domain.runbooks import (
    MIN_HEADROOM,
    PROBES,
    RPO_LIMIT_S,
    RUNBOOKS,
    GateFailure,
    Kind,
    Readiness,
    ResilienceError,
    StepType,
    assess,
    check_probes,
    check_step,
)
from zid_platform.modules.tenant.infrastructure.catalog import catalog
from zid_platform.modules.tenant.infrastructure.offers import offers

CELLS = catalog().cells
# a development stand-in is not a region: a deployed environment never lists it (catalog.py)
REGIONS = {cid: c for cid, c in CELLS.items() if c.region != "local-dev" and c.provisioned}
DECLARED = {cid: c for cid, c in CELLS.items() if c.region != "local-dev"}
HOMES = {cid: c for cid, c in DECLARED.items() if not c.recovery_only}
POSTURE = catalog_posture(CELLS)
PAIRS = [
    (h, r)
    for h, c in HOMES.items()
    for r in c.approved_recovery_cells
    if CELLS[r].provisioned and POSTURE[h].ready
]
# a home with no recovery cell it can actually use: none approved, or approved but not provisioned yet
UNPROTECTED = [h for h in HOMES if not POSTURE[h].ready]


def healthy(cell: str, **kw: object) -> Readiness:
    base: dict[str, object] = {
        "cell_id": cell,
        "replica_lag_s": 1.0,
        "backup_age_s": 60.0,
        "recovery_keys_ready": True,
        "one_az_loss_headroom": 0.6,
        "status": "ACTIVE",
    }
    return Readiness(**{**base, **kw})  # type: ignore[arg-type]


def test_the_catalog_has_regions_to_test() -> None:
    assert HOMES and PAIRS, "no region with a recovery cell: the recovery tests would prove nothing"


@pytest.mark.parametrize("cell", sorted(HOMES))
def test_every_home_cells_recovery_configuration_is_sound(cell: str) -> None:
    # a recovery cell that does not exist, is itself, is not recovery-only or sits in another legal zone is a
    # configuration error. The one accepted state is "none approved yet", which is reported, never assumed.
    accepted = ("NO_APPROVED_RECOVERY_CELL:", "RECOVERY_CELL_NOT_PROVISIONED:")
    gaps = [g for g in POSTURE[cell].gaps if not (g + ":").startswith(accepted)]
    assert gaps == [], f"{cell}: {gaps}"


@pytest.mark.parametrize("cell", sorted(CELLS))
def test_the_posture_names_its_gap_and_never_claims_ready_without_a_target(cell: str) -> None:
    p = posture_of(CELLS[cell], CELLS)
    if CELLS[cell].recovery_only:
        assert p.ready and p.recovery_cells == ()
    elif not CELLS[cell].approved_recovery_cells:
        assert not p.ready and "NO_APPROVED_RECOVERY_CELL" in p.gaps
    elif not all(CELLS[r].provisioned for r in CELLS[cell].approved_recovery_cells):
        assert not p.ready and any(g.startswith("RECOVERY_CELL_NOT_PROVISIONED") for g in p.gaps)
    else:
        assert p.ready == (not p.gaps)


def test_a_recovery_cell_outside_the_legal_zone_is_a_gap_not_a_target() -> None:
    home = next(iter(HOMES.values()))
    foreign = type(home)(
        cell_id="x-dr",
        region=None,
        country="ZZ",
        legal_zone="OTHER",
        supported_profiles=(),
        approved_recovery_cells=(),
        recovery_only=True,
    )
    wired = type(home)(
        cell_id="x-1",
        region=None,
        country="ZZ",
        legal_zone=home.legal_zone,
        supported_profiles=(),
        approved_recovery_cells=("x-dr", "missing", "x-1"),
        recovery_only=False,
    )
    p = posture_of(wired, {"x-dr": foreign, "x-1": wired})
    assert not p.ready
    assert {
        "RECOVERY_CELL_OTHER_LEGAL_ZONE:x-dr",
        "RECOVERY_CELL_UNKNOWN:missing",
        "RECOVERY_CELL_IS_SELF:x-1",
    } <= set(p.gaps)


@pytest.mark.parametrize("cell", sorted(CELLS))
def test_no_cell_is_ready_until_its_recovery_prerequisites_exist(cell: str) -> None:
    state = offers().readiness.get(cell)
    if state is not None and state.status == "READY":
        assert POSTURE[cell].ready, (
            f"{cell} is READY but has no sound recovery cell: {POSTURE[cell].gaps}"
        )


@pytest.mark.parametrize(("home", "dr"), PAIRS)
def test_failover_admits_only_a_healthy_approved_recovery_cell(home: str, dr: str) -> None:
    permitted = CELLS[home].approved_recovery_cells
    ok = assess(target=healthy(dr), permitted_targets=permitted, prohibited=(), target_cell=dr)
    assert all(g["status"] == "PASS" for g in ok)

    def blocked(code: str, **kw: object) -> None:
        with pytest.raises(GateFailure) as e:
            assess(
                target=kw.pop("target", healthy(dr)),  # type: ignore[arg-type]
                permitted_targets=kw.pop("permitted", permitted),  # type: ignore[arg-type]
                prohibited=kw.pop("prohibited", ()),  # type: ignore[arg-type]
                target_cell=dr,
            )
        assert e.value.code == code

    blocked("RECOVERY_REPLICA_TOO_STALE", target=None)
    blocked("RECOVERY_REPLICA_TOO_STALE", target=healthy(dr, replica_lag_s=RPO_LIMIT_S["T2"] + 1))
    blocked("RECOVERY_KEY_UNAVAILABLE", target=healthy(dr, recovery_keys_ready=False))
    blocked("CAPACITY_FAILOVER_BLOCKED", target=healthy(dr, one_az_loss_headroom=MIN_HEADROOM / 2))
    blocked("CELL_UNAVAILABLE", target=healthy(dr, status="QUARANTINED"))
    blocked("RESIDENCY_FAILOVER_BLOCKED", prohibited=(dr,))  # the company prohibits that server
    other = next((c for c in REGIONS if c not in (home, dr)), None)
    if other:  # a server the company never approved is not a failover target, however healthy
        with pytest.raises(GateFailure) as e:
            assess(
                target=healthy(other), permitted_targets=permitted, prohibited=(), target_cell=other
            )
        assert e.value.code == "RESIDENCY_FAILOVER_BLOCKED"


@pytest.mark.parametrize(
    "home",
    UNPROTECTED or [pytest.param(None, marks=pytest.mark.skip("every region has a recovery cell"))],
)
def test_a_region_without_a_recovery_cell_is_a_controlled_deny_never_a_guess(home: str) -> None:
    for target in REGIONS:
        if target == home:
            continue
        with pytest.raises(GateFailure) as e:
            assess(target=healthy(target), permitted_targets=(), prohibited=(), target_cell=target)
        assert e.value.code == "RESIDENCY_FAILOVER_BLOCKED"


@pytest.mark.parametrize("target", sorted(REGIONS))
def test_a_planned_move_needs_no_replica_but_still_obeys_residency_and_capacity(
    target: str,
) -> None:
    # MIGRATION / FAILBACK copy rather than promote: replica lag and recovery keys are not asked, headroom is
    ok = assess(
        target=healthy(target, replica_lag_s=None, recovery_keys_ready=False),
        permitted_targets=(target,),
        prohibited=(),
        target_cell=target,
        needs_replica=False,
    )
    assert all(g["status"] == "PASS" for g in ok)
    with pytest.raises(GateFailure) as e:
        assess(
            target=healthy(target),
            permitted_targets=(target,),
            prohibited=(target,),
            target_cell=target,
            needs_replica=False,
        )
    assert e.value.code == "RESIDENCY_FAILOVER_BLOCKED"
    with pytest.raises(GateFailure) as e:
        assess(
            target=healthy(target, one_az_loss_headroom=0.0),
            permitted_targets=(target,),
            prohibited=(),
            target_cell=target,
            needs_replica=False,
        )
    assert e.value.code == "CAPACITY_FAILOVER_BLOCKED"


@pytest.mark.parametrize("kind", list(Kind))
def test_every_runbook_runs_in_order_with_evidence_and_probes(kind: Kind) -> None:
    steps = RUNBOOKS[kind]
    assert steps and len({s.name for s in steps}) == len(steps)
    for done, spec in enumerate(steps):
        assert check_step(kind, done, spec.name) is spec
        # confirmations that validate a cutover or restore carry the full probe set, no partial credit
        if spec.name in PROBES:
            required = PROBES[spec.name]
            assert check_probes({p: True for p in required}, required)
            with pytest.raises(GateFailure):
                check_probes({p: True for p in required[:-1]}, required)
    with pytest.raises(ResilienceError) as e:
        check_step(kind, len(steps), steps[0].name)
    assert e.value.code == "RECOVERY_OPERATION_COMPLETE"


def test_restore_is_all_confirmations_so_it_can_never_touch_production_placement() -> None:
    # no AUTO step means no epoch advance, no routing change and no writer move: a restore lands in an
    # isolated environment and production is changed only by a failover, migration or failback
    assert all(s.type is StepType.CONFIRM for s in RUNBOOKS[Kind.RESTORE])
    assert "ADVANCE_EPOCHS" not in {s.name for s in RUNBOOKS[Kind.RESTORE]}
    assert "ROUTE" not in {s.name for s in RUNBOOKS[Kind.RESTORE]}


@pytest.mark.parametrize("kind", [Kind.FAILOVER, Kind.MIGRATION, Kind.FAILBACK])
def test_a_move_changes_the_writer_once_and_routes_only_after_validation(kind: Kind) -> None:
    names = [s.name for s in RUNBOOKS[kind]]
    assert names.count("ADVANCE_EPOCHS") == 1
    assert names.index("ADVANCE_EPOCHS") < names.index("VALIDATE") < names.index("ROUTE")


def test_a_declared_cell_with_no_cloud_region_is_never_ready_or_offered() -> None:
    home = next(iter(HOMES.values()))
    dr = type(home)(
        cell_id="y-dr",
        region=None,
        country="GB",
        legal_zone=home.legal_zone,
        supported_profiles=(),
        approved_recovery_cells=(),
        recovery_only=True,
    )
    wired = type(home)(
        cell_id="y-1",
        region="r",
        country="GB",
        legal_zone=home.legal_zone,
        supported_profiles=(),
        approved_recovery_cells=("y-dr",),
        recovery_only=False,
    )
    assert not dr.provisioned
    p = posture_of(wired, {"y-dr": dr, "y-1": wired})
    assert not p.ready and p.gaps == ("RECOVERY_CELL_NOT_PROVISIONED:y-dr",)


def test_a_company_can_name_at_most_five_recovery_cells() -> None:
    from pydantic import ValidationError
    from zid_platform.modules.tenant.api.residency import ResidencyBody

    base = {"residency_profile_id": "SRP-1", "home_cell_id": "x-1"}
    ResidencyBody(**base, permitted_recovery_cells=[f"c-{i}" for i in range(5)])  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        ResidencyBody(**base, permitted_recovery_cells=[f"c-{i}" for i in range(6)])  # type: ignore[arg-type]
