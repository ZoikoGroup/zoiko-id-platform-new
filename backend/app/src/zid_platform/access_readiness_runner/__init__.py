"""The separate access readiness runner (design: docs/specs/daara-remaining-design.md item 4; CR-179).

A process with no database credential and no database code: it imports only the pure rule engine and an HTTP client, and talks to the cell over its API as the attested agent identity
the run belongs to. See `loop.run_once` for what it does and `zid_platform.entrypoints.access_readiness_runner` for how it is started.
"""
