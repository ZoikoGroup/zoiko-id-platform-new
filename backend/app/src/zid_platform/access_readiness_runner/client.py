"""The runner's four calls to the cell. `http` is anything with `.post(url, json=..., headers=...)` returning a response with `.status_code` and `.json()`: an `httpx.Client` in the
process, a test client in tests. `token` returns the agent's current access token each time it is asked, so a token refreshed on disk or in memory is picked up without a restart."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

PREFIX = "/v1/access-readiness/runner"


class RunnerHttpError(Exception):
    """The cell refused a call. `code` is the cell's own error code (RUNNER_NOT_ATTESTED, RUN_NOT_CLAIMED, RESULT_MISMATCH, ...)."""

    def __init__(self, status: int, code: str, message: str = "") -> None:
        super().__init__(f"{status} {code} {message}".strip())
        self.status = status
        self.code = code


class CellClient:
    def __init__(self, http: Any, token: Callable[[], str]) -> None:
        self._http = http
        self._token = token

    def _post(self, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        response = self._http.post(
            PREFIX + path,
            json=body or {},
            headers={"Authorization": f"Bearer {self._token()}"},
        )
        if response.status_code >= 400:
            try:
                err = response.json().get("error", {})
            except Exception:  # noqa: BLE001 - an answer that is not JSON is still a refusal
                err = {}
            raise RunnerHttpError(
                response.status_code,
                str(err.get("code", "HTTP_ERROR")),
                str(err.get("message", "")),
            )
        out: dict[str, Any] = response.json()
        return out

    def claim(self) -> dict[str, Any]:
        return self._post("/claim")

    def grant(self, run_id: str, kind: str) -> dict[str, Any]:
        return self._post(f"/runs/{run_id}/grant", {"kind": kind})

    def read(self, run_id: str, kind: str, grant: str | None = None) -> dict[str, Any]:
        body: dict[str, Any] = {"kind": kind}
        if grant is not None:
            body["grant"] = grant
        return self._post(f"/runs/{run_id}/read", body)

    def heartbeat(self, run_id: str) -> dict[str, Any]:
        return self._post(f"/runs/{run_id}/heartbeat")

    def result(self, run_id: str, *, rule_set_version: str, result_digest: str) -> dict[str, Any]:
        return self._post(
            f"/runs/{run_id}/result",
            {"rule_set_version": rule_set_version, "result_digest": result_digest},
        )
