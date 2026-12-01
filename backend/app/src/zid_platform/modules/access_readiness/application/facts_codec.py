"""The metadata projections as JSON, for the runner protocol (design item 4). Pure.

The cell serves the runner exactly the facts it read; the runner applies the rules to them. Both sides must see the same value, so the encoding is fixed: a datetime is an ISO string, a set
is a sorted list, nothing else changes. `more` (the data held more than the run's limit) travels beside the list so a runner can never make an incomplete read look complete.
"""

from __future__ import annotations

from dataclasses import fields
from datetime import datetime
from typing import Any

from zid_platform.modules.access_readiness.domain.factlist import FactList
from zid_platform.modules.access_readiness.domain.rules import AgentFacts, MandateFacts

_MANDATE_DATES = {"valid_to"}
_MANDATE_SETS = {
    "assigned_actions",
    "assigned_tools",
    "approved_actions",
    "approved_tools",
    "executor_allowed_actions",
}
_AGENT_DATES = {"expires_at"}


def encode(record: MandateFacts | AgentFacts) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for f in fields(record):
        v = getattr(record, f.name)
        if isinstance(v, datetime):
            out[f.name] = v.isoformat()
        elif isinstance(v, (frozenset, set)):
            out[f.name] = sorted(v)
        else:
            out[f.name] = v
    return out


def _decode(cls: Any, raw: dict[str, Any], dates: set[str], sets: set[str]) -> Any:
    known = {f.name for f in fields(cls)}
    values: dict[str, Any] = {}
    for key, v in raw.items():
        if key not in known:
            continue  # a field this version does not know is ignored, never trusted
        if key in dates and v is not None:
            values[key] = datetime.fromisoformat(v)
        elif key in sets and v is not None:
            values[key] = frozenset(v)
        else:
            values[key] = v
    return cls(**values)


def decode_mandates(items: list[dict[str, Any]], *, more: bool = False) -> FactList:
    out = FactList(_decode(MandateFacts, r, _MANDATE_DATES, _MANDATE_SETS) for r in items)
    out.more = more
    return out


def decode_agents(items: list[dict[str, Any]], *, more: bool = False) -> FactList:
    out = FactList(_decode(AgentFacts, r, _AGENT_DATES, set()) for r in items)
    out.more = more
    return out


def encode_all(records: list[Any]) -> list[dict[str, Any]]:
    return [encode(r) for r in records]
