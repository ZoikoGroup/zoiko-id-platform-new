"""Every place that creates an application, connector or agent, or starts a billable check or a new credential, asks whether the account may (CR-027)."""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

MODULES = Path(__file__).resolve().parents[2] / "src" / "zid_platform" / "modules"
STARTS = {
    "integration/api/integration.py": {
        "register_application",
        "register_oauth_client",
        "register_connector",
    },
    "verify_api/api/verify_api.py": {"create_application"},
    "verify_api/application/sessions_service.py": {"_create"},
    "machine/api/agents.py": {"_identity_plan"},
    "credential/api/credentials.py": {"issue_credential"},
    "credential/api/pass_issuance.py": {"create_offer"},
    "credential/api/v2_cases.py": {"open_case"},
    "verification/api/verification.py": {"start", "start_bulk"},
}


@pytest.mark.parametrize("file", sorted(STARTS))
def test_each_starting_point_checks_the_account(file: str) -> None:
    tree = ast.parse((MODULES / file).read_text(encoding="utf-8"))
    asks = {
        f.name
        for f in ast.walk(tree)
        if isinstance(f, ast.AsyncFunctionDef)
        and any(
            isinstance(c, ast.Call)
            and isinstance(c.func, ast.Name)
            and c.func.id == "require_not_restricted"
            for c in ast.walk(f)
        )
    }
    assert STARTS[file] <= asks, f"{file}: {STARTS[file] - asks} starts something without asking"
