"""Which cells can actually be recovered, read from the cell catalog (never a list of regions in code).

Pure rules, no I/O. A home cell is recovery-ready when it names at least one approved recovery cell and every
one of them exists in the catalog, is a different cell, is recovery-only and sits in the same legal zone
(a recovery cell in another jurisdiction is a cross-border transfer; that needs a Legal decision recorded in
the catalog, so it is reported as a gap and never assumed). A cell with no approved recovery cell is reported
with the reason, not silently skipped: the operator sees "no backup server" and the owners see the dependency.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Protocol


class CellLike(Protocol):
    # read-only members, so a frozen dataclass such as `Cell` satisfies the protocol
    @property
    def cell_id(self) -> str: ...
    @property
    def legal_zone(self) -> str | None: ...
    @property
    def region(self) -> str | None: ...
    @property
    def approved_recovery_cells(self) -> tuple[str, ...]: ...
    @property
    def recovery_only(self) -> bool: ...


@dataclass(frozen=True, slots=True)
class Posture:
    cell_id: str
    recovery_cells: tuple[str, ...]
    ready: bool
    gaps: tuple[str, ...]

    def view(self) -> dict[str, Any]:
        return {
            "recovery_cells": list(self.recovery_cells),
            "recovery_ready": self.ready,
            "recovery_gaps": list(self.gaps),
        }


def posture_of(cell: CellLike, cells: Mapping[str, CellLike]) -> Posture:
    if cell.recovery_only:
        # a recovery-only cell is a target, not a home: it needs no recovery cell of its own
        return Posture(cell.cell_id, (), True, ())
    gaps: list[str] = []
    approved = cell.approved_recovery_cells
    if not approved:
        gaps.append("NO_APPROVED_RECOVERY_CELL")
    for rid in approved:
        target = cells.get(rid)
        if target is None:
            gaps.append(f"RECOVERY_CELL_UNKNOWN:{rid}")
            continue
        if not target.region:
            gaps.append(f"RECOVERY_CELL_NOT_PROVISIONED:{rid}")
        if rid == cell.cell_id:
            gaps.append(f"RECOVERY_CELL_IS_SELF:{rid}")
        if not target.recovery_only:
            gaps.append(f"RECOVERY_CELL_NOT_RECOVERY_ONLY:{rid}")
        if target.legal_zone != cell.legal_zone:
            gaps.append(f"RECOVERY_CELL_OTHER_LEGAL_ZONE:{rid}")
    return Posture(cell.cell_id, tuple(approved), not gaps, tuple(gaps))


def catalog_posture(cells: Mapping[str, CellLike]) -> dict[str, Posture]:
    return {cid: posture_of(c, cells) for cid, c in cells.items()}


__all__ = ["Posture", "catalog_posture", "posture_of"]
