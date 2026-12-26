---
id: "0003"
title: "Project context, appended per role"
status: accepted
implementation: done
date: 2026-12-11
related: ["0001", "0002", "0004", "0007"]
supersedes: []
superseded-by: null
refs: [".archive/plans/architecture-roadmap.md"]
---
# ADR 0003: Project context, appended per role

> ADR 0004 renamed the coordinator to the **lead**. This ADR uses the new name throughout.

## Context

Project knowledge reaches team members only through the lead's briefing messages. That covers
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
member, the appendix is the team preamble. The lead's team text lives inside its persona
(`{{TEAM}}`), so for the lead the context simply follows the persona. Nothing is replaced: the
persona stays the built-in one (or the user's or project's, as today).

Files are read from general to specific. Within each layer, `all.md` comes first, then `<persona>.md`:

| # | Layer | Path | Shared |
|---|---|---|---|
| 1 | user, every project | `$XDG_CONFIG_HOME/rein/context/{all,<persona>}.md` | no |
| 2 | user, this project (**default destination**) | `$XDG_CONFIG_HOME/rein/projects/<key>/context/{all,<persona>}.md` | no, outside the repo |
| 3 | team | `<checkout root>/.rein/context/{all,<persona>}.md` | yes, in the repo |

Layers 2 and 3 start from different folders (section 2):

- **The key of layer 2 comes from the project root**, which in git is found through the common dir. All
  worktrees of a repository share the user's private files.
- **Layer 3 is read from the current checkout** (`git rev-parse --show-toplevel`; outside git,
  `findProjectRoot(cwd)`). Each worktree reads the files of its own branch.

A missing or empty file is skipped. Context applies only to sessions that run a persona, solo or in a
team; `rein --plain` stays plain. The block opens with a header that names its sources, so the model can
cite them and the lead knows which file to propose a change to:

```
## Project context
(loaded by rein from: ~/.config/rein/projects/shop-3fa9c1e2/context/all.md, …/developer.md)
```

### 2. Project key and `project.json`

- **Project root**, which identifies the project:
  - inside git, the main worktree's root: the parent of `git rev-parse --git-common-dir`. Every git
    worktree of a repository shares one key, which matters for roadmap step 9 (a worktree per member);
  - in a **submodule**, the git dir is not named `.git`, so rein reads `core.worktree` from its config.
    All worktrees of a submodule share one key;
  - in a **bare repository**, there is no main worktree, so the repository itself is the root;
  - with **`--separate-git-dir`**, git records the main worktree nowhere, so the root is the current
    checkout. Each checkout has its own key;
  - outside git, `findProjectRoot(cwd)`: the nearest `.rein/`, else the folder itself.
- **Key:** `<name>-<first 8 hex of sha256(realpath(root))>`, for example `shop-3fa9c1e2`. The name is
  the root's folder name. For a bare repository in a dot folder, as in `shop/.bare`, it is the folder
  above (`shop`). If another folder's record already holds that key (a project that moved away kept
  it), rein hashes the path with a counter and gets a new key of the same format.
- **`projects/<key>/project.json`:**

  ```json
  { "name": "shop", "path": "/home/u/src/shop", "remote": "github.com/acme/shop" }
  ```

  `remote` is the normalized `origin` URL: no scheme, no credentials, no query, no `.git`, the host in
  lower case, no port for ssh, and `git@h:o/r` becomes `h/o/r`. It is absent outside git or without an
  `origin`. Sections 3 and 6 add the `setup` and `seenRepo` fields.
- **When it is written:** when a session with a persona or a team opens, and by `rein context edit` (on
  the private file), `decline` and `link`.
- **Lookup:**
  1. A `project.json` whose `path` equals the root is the match. The record, not the hash, then decides
     the key of that path.
  2. Otherwise, if a `project.json` has the same `remote` **and its recorded `path` no longer
     exists**, the project has moved. An interactive rein (a TTY, not inside a team session) asks once:
     "*Is this the project formerly at `<path>`?*". Yes updates `path`, and the folder keeps its old
     key. No creates a new key.
  3. If the recorded `path` still exists, this is a second clone, so it is a separate project and rein
     asks nothing.

  Without a TTY, or inside a team session, rein never asks and never merges. It uses a new key, prints
  a one-line hint (`rein context link <key>`) and **does not record the new key**, so a later terminal
  can still ask. Files can be orphaned this way: whatever is written under the new key stays there, no
  longer read, if the user later answers "yes".
- **`rein context link <key>`** points the current root at an existing key. It shipped with this step
  (not with step 5), because the hints above tell the user to run it. It refuses a key that does not
  exist, and a key whose recorded folder still exists.
- **Outside git** there is no remote, so there is no move detection. A moved folder loses its link
  until `rein context link` is run. rein prints this when it creates the key.

### 3. Preparing the project: the lead interviews, `rein context` manages

The interview needs the model, subagents and `AskUserQuestion`, so it lives with the **lead** of a
team. The interview text is a shared block, `blocks/<lang>/project-setup.md`, placed in the lead's
`{{TEAM}}` only when all of these are true:

- neither layer 2 nor layer 3 has an `all.md` or a persona's file with content;
- `project.json` does not say `"setup": "declined"`;
- the project does not look moved (section 2), because its context may be under the old key.

**The interview happens only in a team.** Members and solo sessions, `rein --lead` included, do not get
the block. (This ADR first said a solo lead would get it too.) When the block is present, the lead runs
this phase before it recruits or delegates the first task:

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
4. **Show, then write.** The lead shows the proposed files and writes them only after approval, to
   layer 2 (the exact folder is in the block).
5. **Maintain.** Later, without exploring again, the lead may propose one new line when a mistake
   repeats, always with approval. After a change, it refreshes the affected members (section 4).

**Layer 1 is only suggested.** The lead never writes it. While `$XDG_CONFIG_HOME/rein/context/` does not
exist, the block also asks the lead to suggest `rein context edit all --global` to the user. Creating
that folder, even empty, means the question was answered.

**Declining.** If the user declines the setup, the lead runs `rein context decline`, which records
`"setup": "declined"` in `project.json`. The user can run it too, and `rein context decline --undo`
takes it back. (The first design had the lead write the field by hand.)

`rein context` is the deterministic, model-free side:

| Command | What it does |
|---|---|
| `rein context` / `status [persona]` | The key, the root, each layer's files with their line counts, and the composed size per persona. |
| `edit <all\|persona> [--repo\|--global]` | Opens the layer-2 file (or layer 3 / layer 1) with `$VISUAL`, else `$EDITOR`, else `vi` (on native Windows, without `sh`: else Notepad). A new file left empty is removed. An editor can return while the file is still open (Notepad, `code` without `--wait`), so rein first waits for Enter in the terminal: on Windows after every edit, elsewhere before removing an empty new file; with no one to ask, the file stays. |
| `promote <all\|persona>` | Moves a layer-2 file to `.rein/context/`. It refuses if the target exists: merging is a human edit. |
| `link <key>` | Points this root at an existing key (section 2). |
| `decline [--undo]` | Records, or takes back, that the lead must not offer the setup here. It refuses a project that looks moved. |

A CLI interview outside a team is **not** built.

### 4. Updates: sessions record their context, and the lead refreshes members

The lead creates and updates the layer-2 files, and **the user approves every change to their
content**: this text becomes the system prompt of their sessions. A running session keeps the context it
started with.

**Out-of-date mark.** Each team session, the lead included, records the context it starts with in its
per-session file (ADR 0001, `<run>/sessions/<session>.json`, field `context`): every path it could read,
and a digest of the files it took. `rein team status` marks a running session whose files now differ as
`(context out of date)`, and the rein hub puts `!` beside its name.

**`rein team refresh`.** After a change, the lead (or the user) brings running members up to date:

```
rein team refresh <member>... | --all   [--force] [--run <run>]
```

A member is named by its name, or by its persona when only one member has it. `refresh` restarts it with
its **own conversation**, the same way resume does: `--resume <id>` found by session name. Its system
prompt is composed again (persona + new context + team block), so no history is lost. A member that never
saved a conversation starts as a new session instead.

Before it touches any session, `refresh` refuses the whole command when Claude Code cannot compose the
prompt again (see below), or when one of the names is the lead or a removed member. `--all` takes the
active members only. Then it handles each member:

- **Only an idle or exited member restarts.** For a running one, **any live state other than idle counts
  as busy**, including a session still starting, because it may be in the middle of work. It is refused
  with `<member> is busy: try again when it is idle.`, unless `--force` is given.
- **A stopped member is not started.** It has no host session, so rein only says that
  `rein team resume` starts it with the current context.
- **Refused even with `--force`:**
  - a conversation open outside its host session, because a second process on the same conversation
    would follow the restart;
  - a member that asks to refresh itself, because stopping it would end the command too;
  - a member whose persona no longer exists, because it could not start again.
- **The old Claude Code closes first.** After the stop, rein waits up to **4 s** for it to leave the
  live sessions before it starts the new one. If it does not, the member stays stopped, and rein says to
  run `rein team resume` once it has closed.
- **The run lock is held** while one member is checked, stopped and started, and released before the
  next, so a concurrent `add`, `remove` or `resume` does not wait for all of them. The 4 s wait is under
  the lock, so it is shorter than the 5 s another rein waits for it. The host's `start` exclusivity
  (ADR 0002) prevents a double start.
- **The member is told what happened.** A resumed member gets a first message, the team block
  `team-refresh.md`: its system prompt was refreshed because the project context changed, which context
  files it has now, and that it must wait for work instead of continuing on its own.
- **Its context digest is updated.**

A refused member does not stop the command: the others still restart, and the refusals are reported
together at the end. A **failure to start** is different. If the host (tmux) cannot start a member it has
just stopped, `refresh` stops there, with `--all` and with several names alike, because the next member
would likely fail the same way. The failed start leaves only that member stopped, and `rein team resume`
brings it back. The report names it, with any earlier refusals, and lists the members it did not try,
which stay as they were: `not tried: <members> (fix tmux and run rein team refresh again)`. In both cases
the command fails.

One limit is left open: there is no `--print-cmd`.

The lead's blocks, not its persona, say: after changing a context file, refresh the affected members
once they are idle. A change to `all.md` affects everyone; a change to `<persona>.md` affects the
members of that persona. For a member that stays busy, send the change by message as a stopgap, and
refresh it later. `project-setup.md` says this during the setup. Once sessions here take context from any
layer, the lead's `{{TEAM}}` carries `team-context.md` instead, with the maintenance rule of section 3.
(It is left out while the project looks moved.) The lead itself is not refreshed by this command, because
it is the terminal the user is in. Its new context applies at its next `rein team resume`.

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

- **A team or persona launch that resumes a conversation passes `--system-prompt-snapshot off`**, and no
  other launch does. That covers `rein team resume`, a member that comes back with its conversation,
  `refresh`, and solo persona sessions resumed with `--last`, `--continue`, `--resume` or the menu. Every
  resume rein makes needs it, because a resume without it goes back to the record. New sessions do not
  get it, on purpose: a plain `claude --resume` of a team session then still has the prompt it started
  with. (The first design passed the flag on every launch of a team session.) A
  `--system-prompt-snapshot` that the user forwards wins. With `off`, Claude Code composes the prompt
  fresh on every request; rein's text is identical across requests, so the cache is unaffected within a
  process.
- **Without the flag**, nothing changes in how sessions launch. rein probes `claude --help` once per
  process. A resumed session keeps its old prompt, and `rein team resume`, and `add` when it brings a
  member back, warn: "this Claude Code cannot refresh the system prompt on resume; update it". A solo
  resume stays silent. **A limit:** a resumed team session still records the digest of the current
  files, so it is not marked *context out of date* although its prompt is the old one. `refresh`
  refuses with "Claude Code is too old to refresh a session's prompt", and restarts nothing either when
  `claude` does not run.
- **This also fixed an existing bug.** `rein team resume` sent a newly composed prompt (the lead's
  `{{TEAM}}` with the resume note, each member's teammate list), and Claude Code silently ignored it.
  The fix was its own step (step 0 below).

**Cost.** A refresh ends the process, so its prompt cache is lost: the first request after the restart
writes the whole conversation to the cache again, at cache-write price. For a long conversation that is
the largest cost of a refresh. This is why refresh is per member and on request, rather than automatic:
refresh the members whose files changed, not everyone.

### 5. Size

The interview aims for about 30 lines in `all.md` and about 30 per persona. When the composed context
of one session is over **80 lines**, rein prints a warning when the session opens and
`rein context status` shows it. The text is never truncated, so a rule is never cut in half. A single
file over **64 KB** is skipped with an error, as a guard against pasting a log by mistake. So is a file
with a NUL byte (a UTF-16 file has them), since it is not the text claude would read.

The system prompt (persona + context + team block) goes to `claude` in a file, with
`--append-system-prompt-file`: a command line of Windows holds 32,767 characters, and a lead's prompt alone is
longer. The file is in rein's state folder (`prompts/<process id>-<n>.md`, mode 600), is written as the session
starts and is deleted when `claude` ends, as the `--settings` file is (ADR 0012, section 10); a file that a
killed rein left is deleted at the next start. Claude Code reads it once, as it starts, and a later resume takes
the text from the conversation's own record. On Claude Code 2.1.355 the file form keeps and refreshes that
snapshot (section 4) as the inline flag does, also for a conversation that began with the inline flag. It is the
same on every platform, so there is one path to test.

- A forwarded `--append-system-prompt` takes the place of rein's text, as it did when both were inline.
- Beside a forwarded `--append-system-prompt-file`, rein passes its text inline: of two file flags `claude`
  reads only the last.
- With `--bg` or `--tmux`, rein passes its text inline: the `claude` that rein started exits at once, and the
  session it leaves behind reads its arguments after the file would be gone. On Claude Code 2.1.355 both crash
  with a file, and a `--bg` job keeps the path to start itself again, so keeping the file a while would not do.
- When the file cannot be written, rein says so and passes the text inline.
- In these cases the Windows limit still applies.

rein still builds a prompt of at most **131071 bytes**, what Linux lets the inline flag carry. When the context
would pass that, rein leaves out whole the file that would pass it and every file after it in load order, names
each one in an error, and opens the session. It never truncates a file.

### 6. Security

`.rein/context` in a repository someone else wrote injects instructions into sessions that usually run
in yolo mode. This is the same trust model as `.rein/personas`: the repository is trusted once Claude
Code trusts the folder. The mitigations are:

- **The load list is always printed.** When each session opens, rein prints one stderr line per loaded
  file, with its layer and line count. This is shown in the terminal, and in each member's pane for
  members.
- **New repository content is announced.** When a team starts or resumes, or a solo persona session
  opens, and `all.md` or a persona's file in layer 3 has content never shown before, rein prints:
  > `rein: the repository adds project context .rein/context/all.md (14 lines). It applies to every session here. Review it before you continue.`

  Then it records the hash in `project.json`, as `seenRepo: { "<file>": ["<sha256>", …] }`. It keeps
  every hash seen, so switching between worktrees with different content does not repeat the notice.
  Nothing blocks, which matches project personas.
- **Writes are limited.** The setup writes only to layer 2, and the guard of a team's lead (ADR 0004)
  lets it write only in this project's `projects/<key>/`. Layer 3 changes only through `promote`,
  `edit --repo` or an explicit user request.

> **Amended (2026-12-11):** `projects/<key>/` also holds `adr/`, the architect's ADRs when the
> repository does not keep them. That is the user's content and rein cannot regenerate it, so no
> cleanup command may delete the whole folder.

### 7. Language

Context files are free text in whatever language the user writes them. They have no `<lang>/`
variants (YAGNI), and `--lang` does not select among them. The interview writes in the session's
`--lang`. The header line rein adds follows the language of the persona text.

## Alternatives considered

- **Project personas only (status quo):** they replace the whole persona, which loses rein's updates,
  and they live only in the repository.
- **Generate or extend `CLAUDE.md`:** it is one text for every role, always shared or always global,
  and it leaks into the user's non-rein sessions.
- **Lead briefing only:** lost on compaction, and it carries less weight than the system prompt.
- **Persona "patch" files (sections replacing sections):** they are fragile across rein versions, and
  they solve a harder problem than the one at hand.
- **Keying projects by remote only:** this would merge distinct clones and forks, and it does not work
  outside git.
- **Interview in a `rein context init` CLI:** it would duplicate the lead's tools (subagents,
  questions) with nothing gained now. It stays possible later.

## Consequences

- Project knowledge lives in the system prompt, per role, and survives compaction. Personas stay
  rein's, so users get improvements on upgrade.
- A first team in a new project spends one exploration phase (haiku subagents) and a few questions
  before recruiting.
- The format is **one-way**: the folder layout, the key format and `project.json` are read by every
  later rein version. The key format must not change, or every user loses their context links.
- The lead can bring running members up to date with `rein team refresh`, without losing their
  conversation. A refresh costs a cold prompt cache for that member, and a busy member waits until it
  is idle, or is forced.
- Every resume rein makes passes `--system-prompt-snapshot off`. This ties rein to a Claude Code
  flag; there is a fallback when the flag is missing. It also means a Claude Code change to snapshot
  behaviour would show up as refresh or resume failures; the scenario test in step 0 is there to catch
  that.
- **Next step, not decided here:** personas that differ only in *subject* can merge once context
  carries the subject. Examples are backend and frontend into developer, and perhaps sdd into pm.
  That needs its own decision with the pm. (Decided since, in ADR 0004.)

## Implementation plan

Each step ships alone and leaves rein working. The steps keep their numbers, listed in the order they
shipped: **step 5 came before step 4**, because the interview suggests `rein context edit`.

- **Step 0: resume really recomposes the prompt** (shipped in 0.16.2). This fixes an existing bug and is
  independent of the rest.
  - Pass `--system-prompt-snapshot off` on resumes in `memberArgs` and `leadArgs`, behind a cached
    probe of `claude --help`.
  - Tests:
    - the argv carries the flag when the probe says it is supported, and omits it otherwise;
    - a manual check with a real binary, using the codeword procedure from section 4, documented in
      the PR.
- **Step 1: load and order** (0.19.0). `src/context.ts`, plus a call in `prepare()`.
  - `loadContext(checkout, key, persona, env): { files, warnings }`, read in the order of section 1.
  - Tests:
    - the order of the 6 files;
    - missing files;
    - the composed placement before the appendix;
    - `--plain` gets none;
    - the 64 KB guard.
- **Step 2: key, `project.json` and `link`** (0.20.0).
  - The git common-dir root, remote normalization, lookup by path, move detection with the TTY
    question, `rein context link`. The lead's writable folder narrows to this project's key.
  - Tests:
    - two clones get two keys;
    - a moved repository asks, and a "yes" updates `path`;
    - no TTY means no merge;
    - a non-git folder works;
    - two worktrees share one key.
- **Step 3: transparency and size** (0.21.0).
  - The stderr load list, the header line in the prompt, the 80-line warning, the argument cap, and the
    `seenRepo` notice.
  - `rein context status`.
  - Solo resumes pass `--system-prompt-snapshot off`.
- **Step 5: `edit` and `promote`** (0.22.0). Tests: `promote` moves the file, and refuses on an existing
  target.
- **Step 4: the lead's interview** (0.23.0).
  - `blocks/{en,pt-BR}/project-setup.md` and `project-setup-global.md`, and the condition that injects
    them into `{{TEAM}}`.
  - The layer-2 path given in the text.
  - `rein context decline`.
  - The `context` digest in the per-session file, and the "out of date" mark in status and the hub.
- **Step 6: `rein team refresh`** (0.24.0). This depends on steps 0 and 4 and on roadmap steps 5 and 7a
  (ports and `SessionHost`).
  - Under the run lock, per member: check the live state (idle or exited, unless `--force`), `host.stop`,
    wait for the old Claude Code to close, then `host.start` with the member command and a `--refreshed`
    marker that makes the first message `team-refresh.md`. Then write the context digest.
  - Add the refresh instruction to `project-setup.md`, and `team-context.md` to the lead's team text.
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

## Notes (2026-12-11)

- **Amended by ADR 0007.** `promote` also takes `--replace`, for a file the user approved to take
  the place of the repository's. In repo mode the lead still writes layer 2 first, then runs
  `rein context promote --replace` to move it into `.rein/context/`; layer 2 stays the default
  destination only in external mode.
- **Where `$XDG_CONFIG_HOME` points** (lead, board D77): `XDG_CONFIG_HOME` wins when it is set;
  otherwise rein uses `os.homedir()` + `.config`. The same rule holds for `XDG_STATE_HOME` and
  `.local/state` (ADR 0001's state folder). One module computes both (board R2, `locations.ts`),
  so every folder rein reads agrees.

## Note (2026-12-16)

ADR 0017 changes where the context files live. The folders `context/` of this ADR (`~/.config/rein/context/`,
`projects/<key>/context/` and `.rein/context/`) are not read any more: `all.md` and `<persona>.md` now sit in
`personas/en/` of the same three layers, as plain text complements, with `--repo`, `--project` and `--global` choosing
the layer. The rest of this ADR (the order of the layers, the limits, the header in the prompt) stands.

## Note (2026-12-26)

A relative `XDG_CONFIG_HOME` or `XDG_STATE_HOME` does not count: rein warns once and uses the default folder. It would be
read from the folder a command runs in, so a repository could supply rein's configuration. The rule is
`src/shared/xdg-folder.ts`, which the hub uses too. `rein mcp config` refuses a relative one, as before. The user's choice.
