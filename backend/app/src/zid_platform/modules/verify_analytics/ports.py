"""Public interface of the verify_analytics module (ZID-CPS-WF-02 Command Center). Other modules and entrypoints import ONLY this.

- `ingest(conn, event)` / `wanted(type)` / `DOMAINS`: the ingest consumer's fact writer and what it subscribes to
- `purge_expired(conn, before=)`: the worker's retention sweep
- `run_due_reports(conn, tenant, ...)`: the worker's scheduled-report step
"""

from __future__ import annotations

from zid_platform.modules.verify_analytics.application.ingest import (
    DOMAINS,
    ingest,
    purge_expired,
    wanted,
)
from zid_platform.modules.verify_analytics.application.service import run_due as run_due_reports

__all__ = ["DOMAINS", "ingest", "purge_expired", "run_due_reports", "wanted"]
