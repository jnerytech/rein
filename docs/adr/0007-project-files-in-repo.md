---
id: "0007"
title: "A project's rein files inside the repository, in .rein/, by choice"
status: accepted
implementation: done
date: 2026-12-11
related: ["0001", "0002", "0003", "0004", "0005", "0006"]
supersedes: []
superseded-by: null
refs: ["src/context.ts", "src/project.ts", "src/storage.ts", "src/personas.ts", "src/team/registry.ts", "src/team/lead-settings.ts", "src/interactive.ts"]
---
# ADR 0007: A project's rein files inside the repository, in .rein/, by choice

## Context

The user asked (2026-12-11): every file rein keeps outside the repository should have the option of
being saved inside it, with the option of putting `.rein/` in `.gitignore`.

**What rein keeps per project or per run today, and where:**

| File | Where today | In-repository variant today |
|---|---|---|
| Private project context (ADR 0003, layer 2) | `~/.config/rein/projects/<key>/context/` (`contextDirs`, `src/context.ts:104-111`) | yes: `.rein/context/` (layer 3), reached by `rein context promote` (`src/project.ts:305`) |
| The architect's ADRs when the repository keeps none | `~/.config/rein/projects/<key>/adr` (`{{ADR_DIR}}`, `src/launch.ts:162`, fallback text `src/personas.ts:421`) | only by the project's own convention (`docs/adr/`) |
| Task board and short specs | `<stateDir>/<run>/board.md` and `specs/` (`boardPath`, `src/team/registry.ts:32`) | none |
| Saved teams | `~/.config/rein/teams` | yes: `.rein/teams` (`--project`) |
| Personas | `~/.config/rein/personas` | yes: `.rein/personas` |
| `project.json` (key, path, remote, `seenRepo`, declined setup) | `projects/<key>/project.json` | none |
| Run record, lock, session records | `<stateDir>/<run>.json`, `<run>.lock`, `<run>/sessions/` | none |
| Member worktrees (ADR 0005) | `<stateDir>/worktrees/<run>/<member>` (until ADR 0005, section 9) | none |
| `last.json`, global context, the hub | `~/.config/rein/` | not per project: out of scope |

**Forces:**

- **Worktrees (ADR 0005).** Every worktree is a checkout with its own `.rein/`. A tracked `.rein/`
  gives each member its own copy of what is in it, and an ignored `.rein/` is missing from worktrees.
  The sweep deletes ignored files together with a worktree (ADR 0005, section 4).
- **The lead's guard (ADR 0004).** The lead's settings deny `Edit(//<root>/**)`
  (`src/team/lead-settings.ts:73`). In Claude Code a deny rule wins over any allow rule, and a rule
  cannot carve out a subfolder. So the lead cannot be allowed to edit `.rein/context/` without
  weakening the deny on the whole repository.
- **Repository context is an injection surface** (ADR 0003, section 6). `project.json`'s `seenRepo`
  records which repository context the user has already seen. A file that a repository could write
  itself cannot hold that record.
- **No users yet:** nothing needs compatibility or migration code for old layouts.

## Requirements

- One choice per project: rein's project files live outside the repository (today) or in `.rein/`.
- Optionally, `.rein/` is ignored by git, without touching the user's `.gitignore`.
- The choice can be made in three places: the `rein` menu, `rein project store`, and once during the
  lead's context setup.
- Switching moves the files, never loses one, and refuses a collision.
- It works with worktrees (ADR 0005) and keeps the lead's guard (ADR 0004) whole.

## Decision

### 1. What can live in `.rein/`, and what never does

| Kind | `storage: external` (default) | `storage: repo` |
|---|---|---|
| Project context written by the setup | `projects/<key>/context/` (layer 2) | `.rein/context/` (layer 3) |
| ADRs, when the project has no convention of its own | `projects/<key>/adr/` | `.rein/adr/` |
| Task board and specs of a run | `<stateDir>/<run>/` | `.rein/runs/<run>/` |
| Personas of the project | `projects/<key>/personas/<lang>/` | `.rein/personas/<lang>/` (moved with the context since 2026-12-30, ADR 0017) |
| Saved teams | unchanged: user folder, or `.rein/teams` as today | unchanged |
| Run record, lock, session records, `project.json` (worktrees: ADR 0005, section 9) | always `<stateDir>` or `projects/<key>/` | the same: never in the repository (user, 2026-12-11) |

Why the last row never moves:

- **The run record, lock and session records** are machine state (absolute paths, process ids, host
  sessions), read by the hub and by prune from `<stateDir>`.
- **Worktrees** do not follow the storage mode. ADR 0005, section 9 (2026-12-22) decides their place: outside
  the repository by default, and in `.rein/worktrees` only when the user chooses it. Switching the mode never
  moves them, since Claude Code keys conversations on their path.
- **`project.json`** holds `seenRepo`. In the repository, a cloned project could mark its own context
  as already seen and skip the warning.

Reading does not change: rein reads the three context layers as today, in either mode. The mode
decides only where rein and its sessions **write**.

### 2. Where the choice lives: `.rein/config.json` (user decision)

- `<mainRoot>/.rein/config.json` holds `{ "storage": "repo" }`. A missing file or key means
  `external`.
- `<mainRoot>` is the main worktree's root (`contextRoot`, `src/context.ts:66`), so every worktree of
  the repository sees one answer.
- The file is meant to be committed, so the whole team shares the decision. When `.rein/` is ignored
  (section 3), it is local to that clone, and a fresh clone starts as `external`.
- Unknown keys are kept on write. An invalid file is reported and treated as `external`, so a broken
  file never makes rein write into the repository.
- **A `storage: repo` that came with the repository is not trusted until the user confirms it on this
  machine** (review B2). Otherwise a cloned repository could make the lead write the user's context,
  and the architect its ADRs, into tracked files that devops then pushes to someone else.
  - `project.json` (outside the repository) records `storageSeen: "repo"`: the decision the user
    accepted, not the file's bytes (second review, N1). A teammate who adds a key or reformats the file
    does not undo the confirmation, so `{{ADR_DIR}}` never falls back to an empty folder.
  - That is enough protection because `project.json` belongs to the local project key: a fresh clone of
    a hostile repository gets a new key, with no `storageSeen`.
  - `setStorage` records it when the user switches on this machine, from any of the three entry points.
  - A file saying `external`, or no file, needs no confirmation.
  - While the file says `repo` and `storageSeen` is not `repo`, rein uses `external` and prints one line:
    `rein: this repository asks to keep rein files in .rein/ (.rein/config.json). Run rein project store repo to accept.`
  - The lead's setup asks the question of section 6c in this case too.
- Outside git the project root is `findProjectRoot` (`src/personas.ts:115`), which already treats a
  folder holding `.rein/` as the project.

### 3. Ignoring `.rein/` in git: a self-contained `.rein/.gitignore` (user decision)

- `--gitignore` (or the menu's toggle) writes `<mainRoot>/.rein/.gitignore`:

  ```gitignore
  # Written by rein (rein project store --gitignore). Delete this file to track .rein/ again.
  *
  ```

- It covers the whole `.rein/`, the file itself included (user, 2026-12-11).
- rein never edits the user's `.gitignore`. Writing is idempotent: the file is written only when it is
  missing, so nothing is ever duplicated.
- Turning it off deletes the file only when its content is exactly rein's. Otherwise rein refuses and
  names the file, since the user has edited it.
- **Three states** (review S1; tested: a `*` rule does not untrack a file that is already tracked):
  - **ignored:** `git check-ignore -q <mainRoot>/.rein/config.json` succeeds, and `git ls-files .rein`
    is empty;
  - **tracked:** the check fails;
  - **ignored, but files still tracked:** the rule is there and `git ls-files .rein` is not empty.
    Edits to those files still show in `git status`.

  The menu and `rein project store` show which one. The check also catches a rule the user wrote
  elsewhere.
- **Turning ignore on with tracked files** lists them and prints: "run `git rm -r --cached .rein` and
  commit". rein does not run it, because it changes the user's index.
- **Note:** ignoring the whole `.rein/` also takes the project's saved teams and personas out of git.
  The command prints this once when they exist.

### 4. Which `.rein/`: always the main checkout's, except for files that travel by git

**Safety checks before any write** (review S2). Git commits symbolic links, so a repository could ship
`.rein/runs` or `.rein/context` as a link to `~/.ssh` or `/tmp/x`. Before writing, moving or creating
anything under `.rein/`, rein runs `lstat` on `.rein` and on each subfolder it uses. It refuses when one
is a symbolic link, or when its real path leaves `<mainRoot>`, and names the path. Reading follows the
same rule (audit A3, S1): a context file, persona or team under `.rein/` that is a link, or sits below one,
is skipped with a warning, so a committed link cannot put a private file into a system prompt.

- **Task board and specs** go to `<mainRoot>/.rein/runs/<run>/`, an absolute path, for every member
  wherever its worktree is. A board is shared live, so each member cannot have its own copy.
  - `.rein/runs/` always holds its own `.gitignore` (`*`), even when the rest of `.rein/` is tracked.
    A board changes all the time, and devops would otherwise sweep it into commits.
  - The run records its folder at start, as `options.workDir` (absolute). Switching modes later does
    not move a running team's board. A record without it uses `<stateDir>/<run>/`, as today.
- **ADRs:**
  - When `.rein/` is tracked, `{{ADR_DIR}}` is `.rein/adr` relative to the session's checkout. The
    architect writes and commits ADRs in its own worktree, like any other file, and devops merges
    them. This is the rule the architect already follows for `docs/adr/`.
  - When `.rein/` is ignored, `{{ADR_DIR}}` is `<mainRoot>/.rein/adr`, absolute. A worktree would lose
    an ignored file at the next sweep (ADR 0005, section 4).
  - A project with its own convention (`docs/adr/`) keeps it in both modes, as today.
- **Context:**
  - When tracked, sessions read `.rein/context/` from their own checkout (ADR 0003, `checkoutRoot`).
    A change reaches a worktree when it is merged and the worktree is reset.
  - When ignored, a worktree has no `.rein/context/`, so the repository layer is read from `<mainRoot>`
    instead. That needs one change in `contextDirs`.
  - A team's member is the exception, for its context and its project personas: they are read from the folder the team
    was started in, never from the member's worktree, whose copy may be old or edited by the member (2026-12-29).
- **Project personas and saved teams** (review B1), the same rule:
  - When tracked, `.rein/personas` and `.rein/teams` come from the session's checkout, as today.
  - When `.rein/` is not in the checkout (ignored, so missing from a worktree), they come from
    `<mainRoot>`.
  - Today `projectPersonaDir` and `projectTeamDir` use `findProjectRoot` (`src/personas.ts:115-128`).
    In a worktree, that finds the worktree's own root, where an ignored `.rein/` does not exist. A
    member with a project-only persona would fail with "unknown persona", and a project override of a
    built-in persona would silently fall back to the built-in.
  - Both functions go through one helper, `projectReinDir(cwd)`. It returns `<checkout>/.rein` when it
    exists, else `<mainRoot>/.rein`.
  - This bug exists already for anyone who ignores `.rein/` by hand once ADR 0005 ships, so it lands in
    step 1.
- **`git clean -x` in the main checkout** would delete the board and specs of a running team, since
  they now live there as ignored files. Today they are in `<stateDir>`, out of reach. The devops
  persona gains: "never run `git clean -x` in the main checkout while a team runs" (step 4). The risk
  of a project's own clean script remains, and is accepted.

### 5. The lead writes context through rein, and its guard stays whole

The lead keeps writing only in its writable folder, `projects/<key>/` (`leadWritableDir`). In repo
mode it then runs `rein context promote <all|persona> --replace`:

- rein moves the approved file into `<mainRoot>/.rein/context/`, replacing the previous version.
  Without `--replace`, `promote` still refuses a file that exists.
- rein adds the new content's hash to `seenRepo`, so the user is not warned about text they just
  approved.
- The deny rule on the repository stays exactly as ADR 0004 wrote it, and no allow-list is needed.
- The `project-setup` and `team-context` blocks say when to run it: only in repo mode, through a
  `{{CONTEXT_SAVE}}` placeholder that renders the step or nothing.
  - The step reads: "only after the user approved this text". It follows the setup's approval rule of
    ADR 0003, section 4. `promote --replace` marks the text as seen, so it may carry only text that the
    user has read (review S5).

### 6. Where the choice is made: three entry points, one function

All three call one function, `setStorage(root, mode, { gitignore })`, in `src/project.ts`.

**a. `rein project store repo|external [--gitignore|--no-gitignore]`**

- With no mode, it prints the current mode, whether `.rein/` is ignored, and the files each mode
  holds.
- With a mode, it shows the moves and does them.

**b. The interactive menu** (user request, 2026-12-11)

- The first step, Start (`src/interactive.ts:522`), gains a third item:

  | Item | Hint |
  |---|---|
  | Persona | one Claude Code session with a persona |
  | Team | a lead plus members in the background |
  | **Project settings** | **where rein keeps this project's files: `<mode>`, `.rein/` `<ignored or tracked>`** |

  The hint shows the current state, so the user can see it without opening the item.
- **Project settings** is a select:
  - **Files:** "outside the repository" or "in the repository (`.rein/`)". Choosing the other mode
    shows the list of moves and asks to confirm, then moves.
  - **Ignore `.rein/` in git:** on or off. Choosing it toggles `.rein/.gitignore`.
  - **Back.**
- After an action, the result line is printed and the settings select comes back, showing the new
  state.
- **Esc** goes back one step: from the confirmation to the settings, and from the settings to Start.
  Esc on Start still leaves the menu.
- Choosing Project settings is not saved as the next default in `last.json`.
- Outside a project (no git and no `.rein/`), the item is not shown.
- The texts are in `src/menu-texts.ts`, en and pt-BR, under a new `settings` group.

**c. The lead's context setup**

- The `project-setup` block gains one question, asked only when the project has no context yet and no
  `.rein/config.json`, or one this machine has not confirmed (section 2): "keep this project's rein files inside the repository, in `.rein/`, or outside
  it (default)? If inside, should git ignore `.rein/`?"
- The lead runs `rein project store …` with the answer.
- It is asked once. Declining the setup (`rein context decline`) skips it too.

### 7. Switching modes: move, check, then delete (user decision)

The function `setStorage`:

0. **Refuses while a team of this project is running** (review S4): any run with the same project
   (`sameProject`) for which `isRunActive` (`src/team/commands.ts:105`) is true, so a team that died
   without a stop does not block it (N2). The message is "run `rein team stop <run>` first". A run that
   can only be resumed is safe: it keeps its own `workDir`, and a resume renders the new `{{ADR_DIR}}`. A running lead and
   architect would keep writing to the old places until a refresh, and worktrees with a tracked
   `.rein/context` would read the old layer 3 next to the new layer 2. Refusing is simpler than
   coordinating. The run in `REIN_TEAM_RUN` is exempt, since the lead's own setup runs `rein project store` inside its team: it has no members or board yet, and the output asks for `rein team refresh --all` when it has some.
1. **Lists the moves:**
   - external → repo: `projects/<key>/context/*` to `.rein/context/`, and `projects/<key>/adr/*` to
     `.rein/adr/`;
   - repo → external: the reverse.

   Boards and specs stay where they are: runs keep their recorded `workDir`, and prune cleans them up.
2. **Refuses** if any destination file exists, and lists every collision. Nothing moves. Merging two
   files is a human edit, as with `promote` (ADR 0003).
3. **Copies** each file with `COPYFILE_EXCL`, reads the copy back and compares bytes.
4. **Writes `config.json`** and `storageSeen`, then `.gitignore` if asked. A failure before this point
   removes the copies already made, so the old mode is left complete.
5. **Deletes the sources**, last (review S3). A crash during this step leaves harmless duplicates in
   the old place, and the configuration already points at the full new one. Nothing ever points at an
   empty folder: with an empty `{{ADR_DIR}}`, the architect would start numbering again at 0001. A
   second `store` run sees the duplicates as collisions and lists them.

Then it prints, when files moved into a tracked `.rein/`: "review them before you commit"; when files
left a tracked `.rein/`: "deleted from the repository: commit the removal".

> **Amended (2026-12-25):** context that git would see in `.rein/` moves only after a yes to its names (ADR 0011,
> section 1).

The move runs under a project lock (`projects/<key>/store.lock`, same helper as the run lock), so two
switches cannot interleave. It runs the safety checks of section 4 first.

### 8. Prune and cleanup

- `rein team prune` deletes `options.workDir` (`.rein/runs/<run>/`) as it deletes `<stateDir>/<run>/`
  today.
- `adr/` is never deleted by any cleanup, in either place (ADR 0003, amended).

## Alternatives considered

- **One setting per kind** (context, ADRs, board): more control, but three answers to give and explain
  for the same wish. Rejected by the user.
- **A marked block in the user's `.gitignore`, or `.git/info/exclude`:** the first edits a user file,
  and the second is invisible and local only. The self-contained `.rein/.gitignore` touches nothing of
  the user's. Rejected by the user.
- **Reading both places instead of moving:** every file would then have two possible homes, forever.
  Rejected by the user.
- **Letting the lead edit `.rein/context/` directly:** this needs an exception in a deny rule, and
  Claude Code cannot express one. Promoting through rein keeps the guard whole and records `seenRepo`.
- **A tracked board** (`.rein/runs/` committed): it would churn on every status change and end up in
  devops' commits. It is always ignored.
- **A per-worktree `.rein/` for everything:** members would diverge on the board, and an ignored
  `.rein/` would be lost at the sweep.

## Consequences

- A user can keep everything about the project next to the code, shared or private, with one switch.
- The lead's guard and the run state do not change.
- **New surface:** a committed `.rein/config.json` comes from the repository, like `.rein/context`.
  Unconfirmed, it would make the user's context and ADRs land in tracked files and leave with the next
  push. So it counts only after the user confirms it on this machine (`storageSeen`, section 2).
  Committed symbolic links under `.rein/` are refused (section 4).
- The board lives in the main checkout as an ignored file, where `git clean -x` can delete it. The
  devops persona warns against it, and a project's own clean script remains a risk.
- Switching modes needs every team of the project stopped.
- Worktree members get the right files in both modes, at the cost of a mode-dependent `{{ADR_DIR}}`
  and a `contextDirs` change for ignored mode.
- **One-way doors:**
  - the `.rein/` layout (`context/`, `adr/`, `runs/`, `config.json`, `.gitignore`) becomes something
    users commit;
  - the `config.json` key name `storage`.

  Both are cheap now (no users), so they are fixed here.

## Implementation plan

The work comes after ADRs 0005 and 0006 (board D27). It uses `contextRoot`/mainRoot and run record v3
from ADR 0005 step 1. Each step changes en and pt-BR together, ships with README and the rebuilt
`dist/`, and passes `npm run typecheck`, `npm test` and `npm run build`.

### Step 1: the setting and the path resolver

- **Scope:**
  - `readStorage(root)` and `writeStorage(root, mode)` for `.rein/config.json` (invalid → external,
    with a warning; unknown keys kept).
  - One resolver, `projectPaths(cwd, env)`, returning the context write folder, the ADR folder and the
    run work folder for the current mode, as section 4 says.
  - `options.workDir` on new runs; `boardPath` reads it.
  - `.rein/runs/.gitignore` written when a run folder is made there.
  - `contextDirs` reads the repository layer from `<mainRoot>` when `.rein/` is ignored.
  - `projectReinDir(cwd)`, used by `projectPersonaDir` and `projectTeamDir` (B1).
  - `storageSeen` in `project.json`: an unconfirmed `storage: repo` reads as `external`, with the
    one-line notice (B2).
  - The safety checks: `lstat` and real path, before any write under `.rein/` (S2).
- **Observable result:**
  - With no `config.json`, every path is exactly today's (golden texts unchanged).
  - With `storage: repo` written by hand, a new team's `{{BOARD}}` is `<mainRoot>/.rein/runs/<run>/board.md`
    for every member, the architect's `{{ADR_DIR}}` follows section 4, and `git status` does not show
    the board.
  - Unit tests cover: worktree vs main checkout, tracked vs ignored, an invalid file.
  - With `.rein/` ignored, a member in a worktree gets the project's persona and saved team from
    `<mainRoot>`.
  - A cloned `config.json` with `storage: repo` reads as external until it is confirmed. After the
    confirmation, adding a key to the file keeps repo mode.
  - A symbolic link at `.rein/runs` makes the start refuse.
- **Out of scope:** any command, menu, move or `.gitignore` writing.

### Step 2: `rein project store` and the move

- **Scope:**
  - `setStorage` with the steps of section 7 (refusal while a team runs, config before deleting), the
    project lock, and the `.rein/.gitignore` on and off of section 3, with its three states and the
    `git rm -r --cached` hint.
  - `rein project store [repo|external] [--gitignore|--no-gitignore]`, its help text and README.
  - `rein context promote … --replace` with the `seenRepo` update (section 5).
  - prune deleting `options.workDir` (section 8).
- **Observable result:**
  - A round trip external → repo → external leaves the same files, byte for byte.
  - A collision lists the files and changes nothing.
  - A failure injected before the config is written leaves the old mode complete. A crash after it
    leaves duplicates, which the next run lists as collisions.
  - With a team running, it refuses and names the team.
  - Turning ignore on with tracked files lists them and prints the hint.
  - `--gitignore` twice writes one file; `--no-gitignore` deletes only rein's own content.
  - After `promote --replace`, opening a session prints no "new repository context" warning for that
    file.
- **Out of scope:** the menu; persona and block texts.

### Step 3: the menu item

- **Scope:**
  - "Project settings" on Start, with its hint, select, confirmation and Esc behaviour (section 6b).
  - The `settings` group in `src/menu-texts.ts`, en and pt-BR.
- **Observable result:**
  - The hint shows the current mode and one of the three ignore states.
  - Switching from the menu gives the same result and messages as the command, since both call
    `setStorage`.
  - Esc from the confirmation returns to the settings, and from the settings to Start.
  - Outside a project the item is absent.
  - Interactive tests in the existing style.
- **Out of scope:** the lead's question.

### Step 4: the lead's question and the texts

- **Scope:**
  - `project-setup` gains the one-time question; `project-setup` and `team-context` gain
    `{{CONTEXT_SAVE}}` (section 5).
  - The architect persona: `{{ADR_DIR}}` wording for both modes, within the cap rule of ADR 0006 D9.
  - The devops persona: "never run `git clean -x` in the main checkout while a team runs".
  - `{{CONTEXT_SAVE}}` says "only after the user approved this text" (S5).
  - `src/manual.ts` lines for the board, specs and ADRs name both locations.
  - README: a "Where rein keeps project files" section.
  - `implementation: done` here.
- **Observable result:**
  - In a project without context, the lead asks the question, runs `rein project store …`, and in repo
    mode saves context through `promote --replace`, with no guard denial.
  - A manual run in both modes is recorded in the commit message.
  - The persona structure test passes.
- **Out of scope:** moving saved teams or personas (they already have their in-repository variant).

## Decided after review

- **D1. One key per project, `storage: repo | external`, in a committed `.rein/config.json`** (user,
  2026-12-11).
- **D2. Ignoring is a self-contained `.rein/.gitignore` with `*`, and covers the whole `.rein/`**
  (user, 2026-12-11). rein never edits the user's `.gitignore`.
- **D3. Three entry points: `rein project store`, a one-time question in the lead's setup, and a
  "Project settings" item in the `rein` menu** (user, 2026-12-11).
- **D4. Switching moves the files: copy, check, delete the source, refuse a collision** (user,
  2026-12-11).
- **D5. The run record, lock, session records, worktrees and `project.json` always stay outside the
  repository** (user, 2026-12-11). **Amended (2026-12-22):** the worktrees have a choice of their own, ADR 0005,
  section 9.

## Review fixes (reviewer-01, 2026-12-11)

D1 to D5 hold. Each fix is in the section and step cited.

- **B1 (blocking):** with `.rein/` ignored, members in worktrees lost the project's personas and teams.
  These now come from `<mainRoot>` (section 4, step 1).
- **B2 (blocking):** a `storage: repo` from the repository decided without asking, and could publish
  private context. It now counts only after it is confirmed on this machine (section 2, step 1).
- **S1:** ignoring does not untrack. There are now three states and a `git rm --cached` hint (section 3,
  step 2).
- **S2:** committed symbolic links under `.rein/` are refused (section 4, step 1).
- **S3:** the config is written before the sources are deleted (section 7).
- **S4:** switching refuses while a team of the project runs (section 7).
- **S5:** `promote --replace` carries only text the user approved (section 5, step 4).
- **Note:** the `git clean -x` risk for the board, with a devops line (section 4, step 4).
- **Second pass:** N1, `storageSeen` records the accepted mode, not a hash of the file (section 2).
  N2, the running-team check uses `isRunActive` (section 7).
- The premise of section 5 (a deny rule wins and has no exceptions) is likely but not verified against
  current docs. The design does not depend on it: the lead's hook would need the exception too, and
  promoting through rein avoids both.

## Open questions

- Should a project with `docs/adr/` be offered `.rein/adr/` at all? Proposed answer: no. The project's
  convention wins in both modes, as section 4 says.
- Should `rein project store` move the boards of finished runs too? Proposed answer: no. They are
  temporary, and prune removes them where they are.
- Should the menu item also open the context files (`rein context edit`)? Proposed answer: not now
  (YAGNI). It can be added to the same select later.
