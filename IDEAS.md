# Ideas

Possible improvements, not yet planned. Move an item into an issue or a commit when it is picked up.

## Teams, next steps

Teams shipped in 0.4.0 ([plan](.archive/plans/teams.md)) and have grown since: resuming a team, dynamic
teams, the lead ([ADR 0004](docs/adr/0004-lead-and-fewer-personas.md)). Left out so far:

- A shared task board as an MCP server that rein runs. Today the pm keeps it in a file, `board.md`, and
  the lead reads it.
- A git worktree per member, so members never touch the same working tree. This is roadmap step 9
  (ADRs [0001](docs/adr/0001-versioned-run-record.md), [0003](docs/adr/0003-project-context.md) and
  [0004](docs/adr/0004-lead-and-fewer-personas.md) refer to it).
- Opening members as Termix tabs instead of tmux sessions: a new `SessionHost`
  ([ADR 0002](docs/adr/0002-session-host.md)).
- Teams in print mode (`-p`), for scripts and CI.
