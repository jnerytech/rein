# Requests of Claude Code, as fixtures

Each `.json` file is the body of one `POST /v1/messages` that the installed `claude` (2.1.351) sent to a capturing fake server on
127.0.0.1, with a fake key, an empty config folder and a throw-away working folder. Every text is replaced by `[text]`; what is kept is
the structure (field names, order, block types, tool and property names, ids made by the fake server).

- `simple-turn.json`: a plain turn.
- `tool-turn.json`: a turn that asks for a tool (the same request as the plain turn: the tools are always listed).
- `tool-result-turn.json`: the turn after a `tool_use`: assistant `tool_use`, then a user `tool_result`, and the `system` message in the middle.
- `thinking-turn.json`: the same, with a `thinking` block before the `tool_use`.
