# Ideas

Possible improvements, not yet planned. Move an item into an issue or a commit when it is picked up.

## Teams, next steps

Teams shipped in 0.4.0 ([plan](.archive/plans/teams.md)). Left out on purpose:

- A shared task board (an MCP server rein runs), instead of the coordinator keeping it in its conversation.
- A git worktree per member, so members never touch the same working tree.
- Opening members as Termix tabs instead of tmux sessions.
- Resuming a whole team after it was stopped.
- Teams in print mode (`-p`), for scripts and CI.
- A coordinator that never changes code, documentation or the task board itself: it plans, assigns,
  verifies (reads diffs, runs tests) and talks to the user, and every change goes through a member.
  Decided so far:
  - a devops member integrates: commit, push and publish, once the coordinator approves;
  - a pm member keeps the task board, and the coordinator reads it;
  - the persona forbids edits and rein enforces it, launching the coordinator with
    `--disallowedTools Edit,Write,NotebookEdit` (Bash stays, for tests and `rein team`).
  Open: a team then always needs a devops and a pm, so a dynamic team starts with them or recruits
  them on the first task; and what the coordinator does outside a team, where it guides rein.
