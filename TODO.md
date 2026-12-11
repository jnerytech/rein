# TODO

Agreed work, not started yet. Ideas still being weighed live in [IDEAS.md](IDEAS.md); the
architecture behind the first two items is in [the roadmap](docs/plans/architecture-roadmap.md)
(extension points marked **→9**). Remove an item when its commit lands.

## Teams

- **Project context per role ([ADR 0003](docs/adr/0003-project-context.md), accepted).** Steps 1–6:
  load and order, project key and `project.json`, transparency and size, the coordinator's
  interview, `rein context edit/promote/link`, `rein team refresh`. Step 0 (resume passes
  `--system-prompt-snapshot off`) is a bug fix and goes first on its own.
- **A git worktree per member.** Each member works in its own worktree instead of everyone
  sharing one tree, so two members can never overwrite the same file (today the coordinator avoids
  that by splitting work by file). The execution plan (`src/team/plan.ts`) is where a
  `create-worktree` step goes; `<run>/sessions/` is where per-session worktree state would be
  recorded. Open: how and when members' branches are merged back, and cleanup on `stop`/`prune`.
- **A shared task board as an MCP server.** The board lives in a server rein runs, and the
  coordinator and members read and update tasks through tools, instead of the board existing only
  in the coordinator's conversation. Pairs with the IDEAS.md entry where a pm member keeps the
  board.
- **A coordinator that never changes code, docs or the board itself.** Recorded in IDEAS.md with
  the decisions already taken (a devops member integrates, a pm member keeps the board, persona
  plus `--disallowedTools Edit,Write,NotebookEdit`). Builds on the MCP board above.
- **Translate the pt-BR team texts.** `blocks/pt-BR/team-description*.md` and
  `blocks/pt-BR/team-resume*.md` are copies of the English on purpose, so a pt-BR team still shows
  those two texts in English. Translate them and drop the test in `tests/team/texts.test.ts` that
  requires the copy.
- **One message for a session host rein does not have.** `attach` and `add` say "session host X
  is not available in this rein"; `status` says "this rein cannot open it". Pick one wording.
- **`printMembers` returns its lines** (`src/team/start.ts`) instead of writing through a
  substitute `ports.out` in the plan's `say` step.

## rein hub

- **Wide characters.** Column widths count code points; emoji and CJK take two cells and
  misalign the table. Measure with a wcwidth.
- **A clock you can inject in "how long ago".** `timeAgo` reads `new Date()` directly, which makes
  it awkward to test.

## Not planned

- Termix as a session host, and headless teams for print or CI: left out on purpose
  (`SessionHost` and the run record's `host` field keep the door open).
