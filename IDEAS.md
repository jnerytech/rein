# Ideas

Possible improvements, not yet planned. Move an item into an issue or a commit when it is picked up.

## Teams, next steps

Teams shipped in 0.4.0 ([plan](.archive/plans/teams.md)) and have grown since: resuming a team, dynamic
teams, the lead ([ADR 0004](docs/adr/0004-lead-and-fewer-personas.md)). Left out so far:

- A shared task board as an MCP server that rein runs. Today the pm keeps it in a file, `board.md`, and
  the lead reads it.
- Opening members as Termix tabs instead of tmux sessions: a new `SessionHost`
  ([ADR 0002](docs/adr/0002-session-host.md)).
- Teams in print mode (`-p`), for scripts and CI.

## The hub, next steps

- A transcript over about 512 MB is skipped by `findSaved` without a word.
- The hub follows a transcript by its size: a file rewritten at the same size or a larger one goes unnoticed.
- The first refresh runs inside `session.start`, so a very large transcript (0.8 s at 214 MB) holds the hook.
  Starting it in the background needs a way for tests to wait for it.
- Does the engine cancel an old `$.clock.every` when a mod reloads? The hub cancels its own on `session.start` only.
