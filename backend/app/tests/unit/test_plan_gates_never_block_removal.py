"""A plan never stops a company reading, stopping or removing what it has (docs/specs/plan-enforcement-design.md, PE-4).

Reads every API module and finds the routes that reach a plan check, directly or through a module's own helper. None of them may be a DELETE or a route that pauses, stops, revokes, retires or exports.
"""

from __future__ import annotations

import ast
from pathlib import Path

MODULES = Path(__file__).resolve().parents[2] / "src" / "zid_platform" / "modules"
REMOVAL = (
    "revoke",
    "pause",
    "stop",
    "suspend",
    "retire",
    "withdraw",
    "cancel",
    "export",
    "disable",
    "remove",
    "delete",
)
GATES = {"require_feature", "require_production_environment"}


def _called(node: ast.AST) -> set[str]:
    return {
        c.func.id
        for c in ast.walk(node)
        if isinstance(c, ast.Call) and isinstance(c.func, ast.Name)
    }


def gated_routes() -> list[tuple[str, str, str]]:
    found = []
    for path in sorted(MODULES.glob("*/api/*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        functions = [
            n for n in ast.walk(tree) if isinstance(n, ast.AsyncFunctionDef | ast.FunctionDef)
        ]
        helpers = {
            f.name
            for f in tree.body
            if isinstance(f, ast.AsyncFunctionDef | ast.FunctionDef)
            and not f.decorator_list
            and _called(f) & GATES
        }
        for f in functions:
            for d in f.decorator_list:
                is_route = (
                    isinstance(d, ast.Call)
                    and isinstance(d.func, ast.Attribute)
                    and d.func.attr in {"get", "post", "put", "patch", "delete"}
                )
                if (
                    is_route
                    and d.args
                    and _called(f) & (GATES | helpers)
                    and isinstance(d.args[0], ast.Constant)
                ):
                    found.append((path.parent.parent.name, d.func.attr, str(d.args[0].value)))
    return found


def test_the_scan_sees_the_gated_routes() -> None:
    assert ("machine", "post", "/governance/delegates") in gated_routes()
    assert len(gated_routes()) > 20


def test_no_route_that_removes_stops_or_exports_is_behind_a_plan() -> None:
    wrong = [
        r for r in gated_routes() if r[1] == "delete" or any(w in r[2].lower() for w in REMOVAL)
    ]
    assert wrong == [], f"a plan must never block these: {wrong}"
