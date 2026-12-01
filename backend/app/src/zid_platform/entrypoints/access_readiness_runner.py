"""The separate access readiness runner: `python -m zid_platform.entrypoints.access_readiness_runner` (design item 4; CR-179).

It has NO database setting and imports no database code. It needs three things, all by environment:

    ZID_RUNNER_CELL_URL        the cell's address (https://...), where /v1/access-readiness/runner/* answers
    ZID_RUNNER_TOKEN_FILE      a file holding the agent's current access token, read again before every call so a token refreshed on disk is used at once
                               (mint it with the API-agent token flow, POST /v1/machine/api-agent-token, as the attested access readiness agent)
    ZID_RUNNER_AGENT_ID        the agent's principal id (named on the proposals as the reviewer)

and, optionally, ZID_RUNNER_POLL_SECONDS (default 15). The cell must run with ZID_ACCESS_READINESS_RUNNER=service.
"""

from __future__ import annotations

import logging
import os
import sys
import time
from pathlib import Path

import httpx

from zid_platform.access_readiness_runner.client import CellClient, RunnerHttpError
from zid_platform.access_readiness_runner.loop import run_once

log = logging.getLogger("zid.access_readiness_runner")


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"{name} is required")
    return value


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    cell_url = _required("ZID_RUNNER_CELL_URL").rstrip("/")
    token_file = Path(_required("ZID_RUNNER_TOKEN_FILE"))
    agent_id = _required("ZID_RUNNER_AGENT_ID")
    poll = float(os.environ.get("ZID_RUNNER_POLL_SECONDS", "15"))

    def token() -> str:
        return token_file.read_text(encoding="utf-8").strip()

    with httpx.Client(base_url=cell_url, timeout=30.0) as http:
        client = CellClient(http, token)
        log.info("runner started for agent %s against %s", agent_id, cell_url)
        while True:
            try:
                done = run_once(client, reviewer_ref=agent_id)
                if done["did"] != "nothing":
                    log.info("run handled: %s", done["did"])
                    continue  # there may be another waiting
            except RunnerHttpError as e:
                # not attested, not enabled, or a claim lost: nothing to do but wait and try again
                log.warning("the cell refused: %s", e.code)
            except httpx.HTTPError as e:
                log.warning("the cell could not be reached: %s", type(e).__name__)
            time.sleep(poll)


if __name__ == "__main__":
    sys.exit(main())
