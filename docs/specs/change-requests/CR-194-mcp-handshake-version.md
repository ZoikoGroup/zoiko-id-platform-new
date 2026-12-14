# CR-194: the MCP endpoints answer the handshake with a version a client accepts

Status: built 14 Dec 2026. Target: agent tool gateway (ZID-CP-WF07) and developer documentation MCP (ZID-CP-WF10).

Found by connecting the official Python MCP client (`mcp` 2.3.0): both endpoints answered `initialize` with `2026-07-28`, a revision that has no
handshake, so the client refused with "Unsupported protocol version from the server" and could not list or call any tool.

## Change

- `initialize` answers with the client's version when it is `2025-03-26`, `2025-06-18` or `2025-11-25`, and with `2025-11-25` otherwise.
- The published metadata and the developer registry name `2025-11-25`.

## Not done

The `2026-07-28` revision (`server/discover`, no handshake) is not offered. No real MCP host has been tried.
