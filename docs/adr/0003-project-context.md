# ADR 0003: Project context, appended per role

- **Status:** accepted (implementation not started)
- **Date:** 2026-12-11
- **Related:** [ADR 0001](0001-versioned-run-record.md) (per-session files), [ADR 0002](0002-session-host.md), [architecture roadmap](../plans/architecture-roadmap.md)

## Context

Project knowledge reaches team members only through the coordinator's briefing messages. That covers
things like "stories live in Redmine project X", "tests run with `make check`" and "never touch the
generated migrations". This has three problems:

- **The detail does not last.** Messages are summarized when a session compacts, so details are lost.
  They also carry less weight than the system prompt, which is sent whole on every turn and never
  compacted.
- **The only durable lever is a project persona** (`.rein/personas/<lang>/<name>.md`, layers in
  `src/personas.ts`). A project persona replaces the built-in one entirely, so its user loses every
  improvement rein makes to that persona.
- **Not everything belongs in the repository.** A user may want rules for themselves without sharing
  them with the team.

`CLAUDE.md` does not solve this. It is the same for every role, it is always shared in the repository
(or global to the user), and it applies to every Claude Code session, not only rein's.

## Decision

### 1. An appended context layer

rein appends *context* to the system prompt, after the rendered persona and before rein's team block.
In `prepare()` (`src/launch.ts`) that means: persona, then context, then `extras.appendix`. For a
member, the appendix is the team preamble. The coordinator's team text lives inside its persona
(`{{TEAM}}`), so for the coordinator the context simply follows the persona. Nothing is replaced: the
persona stays the built-in one (or the user's or project's, as today).

Files are read from general to specific. Within each layer, `all.md` comes first, then `<persona>.md`:

| # | Layer | Path | Shared |
|---|---|---|---|
| 1 | user, every project | `$XDG_CONFIG_HOME/rein/context/{all,<persona>}.md` | no |
| 2 | user, this project (**default destination**) | `$XDG_CONFIG_HOME/rein/projects/<key>/context/{all,<persona>}.md` | no, outside the repo |
| 3 | team | `<project root>/.rein/context/{all,<persona>}.md` | yes, in the repo |

A missing file is skipped. Context applies only to sessions that run a persona, solo or in a team;
`rein --plain` stays plain. The block opens with a header that names its sources, so the model can cite
them and the coordinator knows which file to propose a change to:

```
## Project context
(loaded by rein from: ~/.config/rein/projects/shop-3fa9c1e2/context/all.md, …/developer.md)
```

### 2. Project key and `project.json`

- **Project root:**
  - inside git, the main worktree's root: the parent of `git rev-parse --git-common-dir`. Every git
    worktree of a repository shares one key, which matters for roadmap step 9 (a worktree per member);
  - outside git, `findProjectRoot(cwd)` as today, so the nearest `.rein/`, else the folder itself.
- **Key:** `<basename of root>-<first 8 hex of sha256(realpath(root))>`, for example `shop-3fa9c1e2`.
- **`projects/<key>/project.json`:**

  ```json
  { "name": "shop", "path": "/home/u/src/shop", "remote": "github.com/acme/shop" }
  ```

  `remote` is the normalized `origin` URL: no scheme, no credentials, no `.git`, `git@h:o/r` becomes
  `h/o/r`. It is absent outside git or without an `origin`.
- **Lookup:**
  1. A `project.json` whose `path` equals the root is the match.
  2. Otherwise, if a `project.json` has the same `remote` **and its recorded `path` no longer
     exists**, the project has moved. An interactive rein (a TTY, not a team member) asks once:
     "*Is this the project formerly at `<path>`?*". Yes updates `path`, and the folder keeps its old
     key. No creates a new key.
  3. If the recorded `path` still exists, this is a second clone, so it is a separate project and rein
     asks nothing.

  Without a TTY rein never asks and never merges: it uses a new key and prints a one-line hint
  (`rein context link <key>`).
- **Outside git** there is no remote, so there is no move detection. A moved folder loses its link
  until `rein context link` is run. rein prints this when it creates the key.

### 3. Preparing the project: the coordinator interviews, `rein context` manages

The interview needs the model, subagents and `AskUserQuestion`, so it lives with the **coordinator**.
The interview text is a shared block, `blocks/<lang>/project-setup.md`, placed in the coordinator's
`{{TEAM}}` only when layers 2 and 3 are both empty for this project and `project.json` does not say
`"setup": "declined"`. When the block is present, the coordinator runs this phase before recruiting:

1. **Explore.** Explore subagents on haiku, in parallel and read-only, cover:
   - stack, build, tests and CI;
   - conventions: git log, linters, layout;
   - existing docs and rules: README, CONTRIBUTING, `CLAUDE.md`, ADRs;
   - integrations: issue trackers, `refs #N` in commits, configured skills and MCP servers.
2. **Ask** only what exploration did not settle, with `AskUserQuestion` and questions built on what it
   found. It never asks what `CLAUDE.md` already says. A last free-form question collects rules; a rule
   may name a persona ("reviewer: always check migrations").
3. **Split by role.** What applies to everyone goes in `all.md`; the rest goes in each role's
   `<persona>.md`. A free rule that names a persona goes to that persona's file; one without a persona
   goes to `all.md`.
4. **Show, then write.** The coordinator shows the proposed files and writes them only after approval,
   to layer 2 (the exact folder is in the block). Layer 1 is offered only while
   `$XDG_CONFIG_HOME/rein/context/` does not exist; creating it, even empty, means the question was
   answered. A refusal records `"setup": "declined"`.
5. **Maintain.** Later, without exploring again, the coordinator may propose one new line when a
   mistake repeats, always with approval. After a change is written, it refreshes the affected members
   (section 4).

`rein context` is the deterministic, model-free side:

| Command | What it does |
|---|---|
| `rein context` / `status [persona]` | The key, the root, each layer's files with their line counts, and the composed size per persona. |
| `edit <all\|persona> [--repo\|--global]` | Opens `$EDITOR` on the layer-2 file (or layer 3 / layer 1). |
| `promote <all\|persona>` | Moves a layer-2 file to `.rein/context/`. It refuses if the target exists: merging is a human edit. |
| `link <key>` | Points this root at an existing key (moved folder, non-git project). |

A CLI interview outside a team is **not** built now. `rein --coordinator` alone already gets the block
and can run the same phase.

### 4. Updates: the coordinator refreshes running members

The coordinator creates and updates the layer-2 files, and **the user approves every change to their
content**: this text becomes the system prompt of their sessions. Once a change is written, the
coordinator brings running members up to date with:

```
rein team refresh <member>... | --all   [--force]
```

`refresh` restarts a member with its **own conversation**, the same way resume does: `--resume <id>`
found by session name. Its system prompt is composed again (persona + new context + team block), so no
history is lost. It is safe by default:

- **Only idle members restart.** A member that is idle (Claude's live state) or exited is restarted.
  A busy one is refused with `<member> is busy: try again when it is idle`, unless `--force` is given.
  A member that was removed cannot be refreshed.
- **The run lock is held** while the host session is stopped and started again, as in `add`. A
  concurrent `add`, `remove` or `resume` waits, and the host's `start` exclusivity (ADR 0002) prevents
  a double start.
- **The member is told what happened.** The restarted session gets a first message, a team block
  `team-refresh.md`: "your system prompt was refreshed because the project context changed (files…);
  wait for work". The member does not resume earlier work on its own.
- **Its context digest is updated** in its per-session file (ADR 0001,
  `<run>/sessions/<session>.json`, field `context`). `rein team status` and the hub mark a member whose
  digest differs from the current files as *context out of date*.

The coordinator block says: after changing a context file, refresh the affected members once they are
idle. A change to `all.md` affects everyone; a change to `<persona>.md` affects the members of that
persona. For a member that stays busy, send the change by message as a stopgap, and refresh it later.
The coordinator itself is not refreshed by this command, because it is the terminal the user is in.
Its new context applies at its next `rein team resume`.

**Checked: Claude Code keeps a snapshot of the system prompt on resume.** This was tested on Claude
Code 2.1.345 with `-p` and haiku:

| Launch | System prompt the model sees |
|---|---|
| new session with `--append-system-prompt "codeword APPLE"` | APPLE |
| `--resume <id> --append-system-prompt "color PURPLE"` | **APPLE** (the new text is ignored) |
| `--resume <id> --fork-session --append-system-prompt "color GREEN"` | **APPLE** (the fork inherits the snapshot) |
| `--resume <id> --system-prompt-snapshot off --append-system-prompt "color PURPLE"` | PURPLE |
| a later plain `--resume <id>` | **APPLE** again (`off` does not re-record) |

`claude --help` confirms this. `--system-prompt-snapshot` is `on` by default: "every later request and
resume sends the record as-is, even when a later launch passes different text, until the
conversation is compacted". So:

- **Every launch of a team session passes `--system-prompt-snapshot off`.** This covers start, add,
  resume, refresh and the member process. Doing it on refresh alone would not be enough, because the
  next resume would bring back the old prompt. With `off`, Claude Code composes the prompt fresh on
  every request; rein's text is identical across requests, so the cache is unaffected within a
  process.
- rein checks once that the installed `claude` supports the flag (a cached `--help` probe). If it
  does not, `refresh` refuses with "Claude Code is too old to refresh a session's prompt", and the
  other commands launch without the flag, as today.
- **This also fixes an existing bug.** Today `rein team resume` sends a newly composed prompt (the
  coordinator's `{{TEAM}}` with the resume note, each member's teammate list), and Claude Code silently
  ignores it. The fix is its own step (step 0 below) and does not wait for this ADR.

**Cost.** A refresh ends the process, so its prompt cache is lost: the first request after the restart
writes the whole conversation to the cache again, at cache-write price. For a long conversation that is
the largest cost of a refresh. This is why refresh is per member and only when the member's own files
changed, rather than automatic.

### 5. Size

The interview aims for about 30 lines in `all.md` and about 30 per persona. When the composed context
of one session is over **80 lines**, rein prints a warning when the session opens and
`rein context status` shows it. The text is never truncated, so a rule is never cut in half. A single
file over **64 KB** is skipped with an error, as a guard against pasting a log by mistake.

### 6. Security

`.rein/context` in a repository someone else wrote injects instructions into sessions that usually run
in yolo mode. This is the same trust model as `.rein/personas`: the repository is trusted once Claude
Code trusts the folder. The mitigations are:

- **The load list is always printed.** When each session opens, rein prints one stderr line per loaded
  file, with its layer and line count. This is shown in the terminal, and in each member's pane for
  members.
- **New repository content is announced.** `project.json` keeps `seenRepo: { "<file>": "<sha256>" }`.
  When a team starts or a solo session opens and a layer-3 file is new or changed, rein prints a notice
  beside the existing `projectTeamNotice`:
  > `rein: the repository adds project context .rein/context/all.md (14 lines). It applies to every session here. Review it before you continue.`

  Then it records the hash. Nothing blocks, which matches project personas.
- **Writes are limited.** The coordinator block only writes to layer 2. Layer 3 changes only through
  `promote` or an explicit user request.

### 7. Language

Context files are free text in whatever language the user writes them. They have no `<lang>/`
variants (YAGNI), and `--lang` does not select among them. The interview writes in the session's
`--lang`. The header line rein adds follows the text language of the shared blocks.

## Alternatives considered

- **Project personas only (status quo):** they replace the whole persona, which loses rein's updates,
  and they live only in the repository.
- **Generate or extend `CLAUDE.md`:** it is one text for every role, always shared or always global,
  and it leaks into the user's non-rein sessions.
- **Coordinator briefing only:** lost on compaction, and it carries less weight than the system prompt.
- **Persona "patch" files (sections replacing sections):** they are fragile across rein versions, and
  they solve a harder problem than the one at hand.
- **Keying projects by remote only:** this would merge distinct clones and forks, and it does not work
  outside git.
- **Interview in a `rein context init` CLI:** it would duplicate the coordinator's tools (subagents,
  questions) with nothing gained now. It stays possible later.

## Consequences

- Project knowledge lives in the system prompt, per role, and survives compaction. Personas stay
  rein's, so users get improvements on upgrade.
- A first team in a new project spends one exploration phase (haiku subagents) and a few questions
  before recruiting.
- The format is **one-way**: the folder layout, the key format and `project.json` are read by every
  later rein version. The key format must not change, or every user loses their context links.
- The coordinator can bring running members up to date with `rein team refresh`, without losing their
  conversation. A refresh costs a cold prompt cache for that member, and a busy member waits until it
  is idle, or is forced.
- Team sessions always launch with `--system-prompt-snapshot off`. This ties rein to a Claude Code
  flag; there is a fallback when the flag is missing. It also means a Claude Code change to snapshot
  behaviour would show up as refresh or resume failures; the scenario test in step 0 is there to catch
  that.
- **Next step, not decided here:** personas that differ only in *subject* can merge once context
  carries the subject. Examples are backend and frontend into developer, and perhaps sdd into pm.
  That needs its own decision with the pm.

## Implementation plan

Each step ships alone and leaves rein working.

0. **Resume really recomposes the prompt.** This fixes an existing bug and is independent of the rest.
   - Pass `--system-prompt-snapshot off` in `memberArgs` and `coordinatorArgs`, behind a cached probe
     of `claude --help`.
   - Tests:
     - the argv carries the flag when the probe says it is supported, and omits it otherwise;
     - a manual check with a real binary, using the codeword procedure from section 4, documented in
       the PR.

1. **Load and order** (`src/context.ts`, plus a call in `prepare()`).
   - `loadContext(root, key, persona, env): { text: string; files: { path; layer; lines }[] }`, read
     in the order of section 1. The key is computed simply, with no `project.json` yet.
   - Tests:
     - the order of the 6 files;
     - missing files;
     - the composed placement before the appendix;
     - `--plain` gets none;
     - the 64 KB guard.
2. **Key and `project.json`.**
   - The git common-dir root, remote normalization, lookup by path, move detection with the TTY
     question, `link`.
   - Tests:
     - two clones get two keys;
     - a moved repository asks, and a "yes" updates `path`;
     - no TTY means no merge;
     - a non-git folder works;
     - two worktrees share one key.
3. **Transparency and size.**
   - The stderr load list, the header line in the prompt, the 80-line warning, and the `seenRepo`
     notice.
   - `rein context status`.
4. **Coordinator interview.**
   - `blocks/{en,pt-BR}/project-setup.md`, and the condition that injects it into `{{TEAM}}`
     (layers 2 and 3 empty, not declined).
   - The layer-2 path given in the text.
   - The `context` digest in the per-session file, and the "out of date" mark in status and the hub.
     This depends on roadmap step 4b.
5. **`edit`, `promote`, `link`.** Tests: `promote` moves the file, and refuses on an existing target.
6. **`rein team refresh`.** This depends on steps 0 and 4 and on roadmap steps 5 and 7a (ports and
   `SessionHost`).
   - Under the run lock: check the live state (idle or exited, unless `--force`), `host.stop`, then
     `host.start` with the member command and a `--refreshed` marker that makes the first message
     `team-refresh.md`. Then write the context digest.
   - Add the refresh instruction to `project-setup.md` and the coordinator block.
   - Scenario tests with fakes:
     - an idle member restarts with `--resume` and the new prompt;
     - a busy member is refused;
     - `--force` restarts a busy one;
     - `--all` skips removed members;
     - the digest is updated;
     - a concurrent `add` waits on the lock.

## Open questions

- Whether layer 3 should be able to *disable* a user-layer file. Proposed answer: no. The order already
  lets the team speak last, and a user removes their own files.
