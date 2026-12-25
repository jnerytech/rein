---
id: "0004"
title: "A lead that only coordinates, and 12 personas instead of 16"
status: accepted
implementation: done
date: 2026-12-11
related: ["0001", "0002", "0003", "0005", "0006", "0007"]
supersedes: []
superseded-by: null
refs: ["docs/persona-methodology.md", ".archive/plans/persona-defaults.md"]
---
# ADR 0004: A lead that only coordinates, and 12 personas instead of 16

## Context

**The coordinator does too much.** It plans, assigns, verifies, and when convenient it also edits
code, commits and keeps the task board in its own conversation. In a yolo team nothing stops it.
When it works with its own hands, nobody coordinates: members wait, the board goes stale, and the one
session the user talks to fills its context with diffs. IDEAS.md already records part of the answer:
devops integrates, the pm keeps the board, and rein enforces the rule.

**Several personas differ by subject rather than by way of working.**

- backend and frontend are developers for a given layer;
- refactorer is a developer with one extra constraint (behaviour does not change);
- sdd is a pm whose output is EARS specs.

With ADR 0003 the subject ("this is a React app", "the API follows RFC 9457", "stories live in
Redmine") comes from the project's context. Keeping separate personas for subjects means:

- **Choosing is harder:** 16 personas to choose from, for the user and for the coordinator.
- **More text to maintain:** 16 files × 2 languages.
- **Duplicated method:** "read before you write" and "small steps with tests" are written four times.

## Decision

### 0. No compatibility, because the product has no users yet

The user's decision: nothing in this ADR keeps old names working. There are:

- no aliases and no notices;
- no handling of old runs or saved teams;
- no migration.

`rein --coordinator`, `--backend`, `--frontend`, `--sdd` and `--refactorer` become unknown personas,
with the same error as any unknown name. A saved team that names one of them fails validation like any
other unknown persona.

This is cheap now and gets expensive the moment rein has users. Later renames go back to the ADR 0001
rule: tolerant reading, plus a migration.

### 1. `coordinator` becomes `lead`, everywhere

| Thing | New |
|---|---|
| Persona | `personas/<lang>/lead.md` (`coordinator.md` is deleted) |
| Flags | `rein --lead` (solo). `rein team --coordinator <persona>` is removed with no replacement |
| Saved teams | no key for the leader's persona; an optional `lead: { model, effort }` keeps its tuning |
| Session name | `<run>-lead-01` |
| Record field | `lead` (was `coordinator`), see below |
| A member running the lead persona | name `lead-member-NN` |
| Hub and `rein team status` label | `lead` |
| Code identifiers | `COORDINATOR_NAME` → `LEAD_NAME`, `coordinatorArgs` → `leadArgs`, and so on |
| Text in blocks and personas | en "the lead"; pt-BR "a líder" |

**The leader of a team is always the `lead` persona (user decision).** There is no configurable seat.
The `rein team` option and the saved-team key that chose the coordinator's persona are removed. In the
team menu, the "coordinator" step of `buildTeam` goes, and so does "Change coordinator" in the review;
the review keeps the lead's model and effort. A `lead.md` in the user or project layer still overrides
the built-in one through the existing layers. That file is still "the lead": rein runs it as the
leader and applies the guard to it.

**The record field is renamed, and `schemaVersion` goes to 2.** ADR 0001 raises the version for a
change an older reader would misread, and a missing `coordinator` is exactly that. Under this ADR's
"no compatibility" rule, `migrateRun` does **not** migrate versions 0 and 1. It reads them only far
enough to list them, as `(from an older rein; start a new team)`. `resume`, `add` and `attach` refuse
them with that message. Records from a newer rein are handled as ADR 0001 already says (read only).
This is the one place where the decision touches ADR 0001: the version mechanism is used to *reject*
cleanly, not to migrate.

**pt-BR wording:** "a líder" is common gender and matches the current "a coordenadora", so sentence
agreement in the blocks does not change. Identifiers stay English (`lead`) in both languages.

### 2. The lead only coordinates, and rein enforces it in a team

The lead plans, delegates, follows up, talks to the user and decides. It does not edit code, docs or
the board, and it does no hands-on work. Who does what the coordinator used to do:

| Work | Owner | What the lead does |
|---|---|---|
| Verify | the reviewer reads the diff; the tester runs the tests | receives the result *with evidence*; may run read-only checks itself (`git diff`, `git log`, a test command) |
| Integrate | devops, now the **integrator**: commit, push, release, and later merging the per-member worktrees (roadmap step 9) | approves |
| Board | the pm keeps `<stateDir>/<run>/board.md` (outside the repo, next to the run record, ADR 0001) | reads it; until the MCP board exists |
| Project context (ADR 0003) | the lead interviews and writes the private layer 2, after the user approves | the only place it writes |

**Enforcement.** This applies to every team's leader, which is always the lead, and is tested on Claude
Code 2.1.345 in bypassPermissions mode (`--dangerously-skip-permissions`, `-p`, haiku). rein passes
`--settings '<json>'` with three layers:

1. **A `PreToolUse` hook on `Edit|Write|NotebookEdit`**, running
   `"<node>" "<rein>/dist/hooks/lead-guard.js"`. The script reads the tool input, resolves `file_path`
   or `notebook_path` with `path.resolve` plus `realpath` of the nearest existing parent, and allows it
   only under `REIN_LEAD_WRITABLE`. rein sets that variable to
   `$XDG_CONFIG_HOME/rein/projects/<key>`, this project's folder only. Anything else exits 2 with the
   message `rein: the lead does not edit files; only <dir> (project context). Delegate the change to a
   member.`
   - Tested: a write outside the folder is **blocked** and the model sees the message; a write inside
     the folder **succeeds**; a `..` path back into the project **is blocked**.
2. **Deny rules on the project's files** (defence in depth, for example when the user's settings
   disable hooks): `Edit(//<root>/**)`, `Write(//<root>/**)`, `NotebookEdit(//<root>/**)`. (Shipped as
   one `Edit(//<root>/**)` rule: see "Decided after review".)
   - Tested: **deny holds in bypass mode** ("File is in a directory that is denied by your permission
     settings"), and a write outside `<root>` is not affected.
3. **Bash deny rules** for integration and destructive git: `git commit`, `git push`, `git merge`,
   `git rebase`, `git reset`, `git restore`, `git checkout`, `git tag`, `git stash`, `npm publish`,
   `npm version`, `gh pr merge`, `gh release`, written as `Bash(<cmd>:*)`.
   - Tested: plain `git commit …` is **denied**, and so is `git status && git commit …` (compound
     commands are checked part by part).
   - **Bash does not close everything.** These still run: `git -c user.name=x commit …` (the prefix no
     longer matches), `bash -c 'git commit …'`, `echo x > file`, `sed -i`, any script.

   **The persona covers the rest.** It says why the lead does not do the work and what it does
   instead, following the methodology: say what to do, with the reason. The rules turn an accident or
   a habit into a visible refusal. They are not a sandbox, and this ADR does not claim they are.

`--disallowedTools Edit,Write,NotebookEdit`, as IDEAS.md proposed, is **not** used. It removes the
tools entirely, which would also remove the layer-2 exception the user chose. Permission rules cannot
express "deny everywhere except X" either: deny always beats allow. The hook is the only exact
mechanism, and it works in bypass mode.

**Outside a team** (`rein --lead` alone) the lead is a guide to rein.
There, rein **does not** add the guard. The user is at the terminal, solo sessions keep the user's
chosen permission mode, and there are no members to delegate to. The persona says that, outside a
team, it explains rein and offers to start a team for real work; it does not change the project. It
does not prepare the project's context: that interview happens only in a team (ADR 0003, section 3).
(This ADR first made the solo lead the context interviewer too.)

### 3. A dynamic team starts with the lead alone

pm and devops are **not** started up front. The lead recruits what the request needs, and the
`project-setup` block (ADR 0003) and the lead persona describe the rule:

| Request | Team |
|---|---|
| Trivial: a one-line fix, a question about the code | lead + one developer. The developer's diff is reviewed by the lead's read-only checks; devops is recruited only if something must be committed |
| Small: 1–3 tasks | + devops at integration time. The board stays in the lead's conversation (reading and talking are not editing) |
| Larger: more than 3 tasks, or several phases | + pm from the start, for scope and `board.md`; + reviewer and tester for verification |

**Why:** each recruit costs a system prompt written to cache and a kickoff turn, roughly cents for
haiku/sonnet and more for opus. A pm and a devops idling through a one-line fix are pure overhead. An
idle member costs nothing after that, so recruiting at the start of the phase, as the dynamic policy
already says, is the cheap rule. The limits (`max`, `allow`) stay in code; a team whose `allow`
excludes devops makes the lead tell the user who integrates. Static teams start with whatever their
definition lists, as today.

### 4. 16 personas become 12, by way of working

**What stays:**

| Persona | Default (persona-defaults.md) |
|---|---|
| lead | opus + medium |
| pm | opus + medium |
| architect | opus + medium |
| developer | sonnet + high |
| tester | sonnet + high |
| debugger | opus + medium |
| reviewer | opus + medium |
| security | opus + medium |
| researcher | unchanged |
| devops | sonnet + high; now also the integrator |
| tech-writer | sonnet + high |
| persona-creator | opus + medium |

**What merges:**

| Removed | Into | What carries over (the valuable part) | What is dropped |
|---|---|---|---|
| backend | developer, section *"When the change is server-side"* | contract first, consistent with the API (RFC 9110; RFC 9457 when the project has no error convention); validate input and authorize every object (OWASP API #1, BOLA); idempotent retried writes; expand-and-contract migrations, indexes, no N+1; timeouts and backoff with jitter; structured logs with no secrets | its Focus/ownership lines; the separate report (Contract, Data and Deploy become optional report lines in developer) |
| frontend | developer, section *"When the change is UI"* | reuse components; style from design tokens; WCAG 2.2 AA with native semantics before ARIA; every state (loading, empty, error, long, slow); Testing Library queries by role/label; Core Web Vitals; check it running at two widths and with the keyboard | its ownership lines; "How to see it" becomes an optional report line |
| refactorer | developer, section *"When the task is a refactor"* | behaviour fixed; characterization tests first (Feathers); one named refactoring at a time, green after each (Fowler); Mikado and strangler fig for large moves; deletion over abstraction; the `/simplify` procedure with its save point and its single-owner-tree rule | the smell catalogue list (the names stay, the long enumeration goes); its separate report (one line, "Behaviour unchanged: tests"), kept only in that mode |
| sdd | pm, section *"Spec mode (EARS)"*, used when the user asks for specs | what-not-how; one responsibility per spec; backend and frontend specs apart; frontend described in words; EARS patterns and rules; read the whole board first | the full BE/FE spec templates and folder layout move to a guide file the pm reads **when** it writes specs (`guides/<lang>/ears-specs.md`, path given by a placeholder) instead of living in every pm prompt |

**Mode sections stay short:** 5 to 8 bullets each. The methodology's evidence says longer persona
text hurts: identity text costs accuracy, and behaviour text earns its place only while it is short.
The developer grows from about 50 to about 75 lines, and the pm by about 12 plus the on-demand guide.
"Checking a persona" (methodology) is run on both before release.

**No aliases** (section 0). The removed persona files are deleted in both languages. A user or
project persona that happens to be called `backend` still works, as any custom persona does, through
the existing layers.

## Alternatives considered

- **Keep everything:** 16 personas, and a coordinator that can edit. Nothing to migrate, but the
  problems in Context stay. With ADR 0003 the subject personas become redundant.
- **Generalize further, to about 5 roles** (lead, pm, builder, checker, integrator): fewer files, but
  it merges *ways of working* that conflict. A reviewer must not fix what it reviews, and security
  and debugging each have a distinct method. The evidence favours one specific method per persona.
- **A lead with Edit enabled, restricted by the persona only:** simplest, but in yolo mode nothing
  turns the habit into a visible refusal. The user explicitly chose enforcement.
- **`--disallowedTools Edit,Write`** (IDEAS.md): loses the layer-2 exception (section 2).
- **Permission rules only, without the hook:** they cannot express "only this folder".
- **pm and devops always started:** predictable, but costs two idle members on every small request.

## Consequences

- The user's one session stays a coordination channel. Its context holds decisions and reports, not
  diffs.
- **Every change has a second pair of eyes:** the developer writes, the reviewer and tester verify,
  devops integrates. This takes more turns for trivial work, which the "trivial" row of section 3
  keeps small.
- **devops becomes a gate.** Its persona gains integration (commit conventions, merging,
  release order), and roadmap step 9 (a worktree per member) lands on it.
- **Enforcement depends on Claude Code features:** `--settings` hooks and deny rules. A change in
  their behaviour shows up as a guard failure, so the scenario test (step 3 below) checks the
  composed settings, and a manual check with a real binary goes in the PR.
- **There are known gaps** (`bash -c`, `git -c`, redirection). The persona is the main line, and the
  guard catches the common accident.
- **12 personas × 2 languages:** 8 fewer files to maintain.
- **Breaking, on purpose (section 0):**
  - runs started before this change (record versions 0 and 1) can no longer be resumed;
  - saved teams and command lines that use the old names stop working.

  This includes the team that designed this change. Finish or stop running teams before upgrading.
- **The release notes list the removed flags and personas**, so a later user's search for
  `--coordinator` finds the answer.

## Implementation plan

Each step ships alone and leaves rein working. The order relative to ADR 0003 is: **ADR 0003 step 0**
(snapshot off) → steps 1 to 3 here → ADR 0003 steps 1 to 6. This way the context interview lands in
the already-restricted lead, and its write exception is ready for it.

1. **Merge the personas.**
   - developer gets the three mode sections.
   - pm gets the spec mode plus `guides/<lang>/ears-specs.md` (with the placeholder that renders its
     path).
   - Delete backend, frontend, refactorer and sdd in en and pt-BR.
   - Update `persona-defaults.md`, the README list and `persona-structure.test.ts`.
   - Check:
     - "Checking a persona" from the methodology;
     - a test that greps the new files for the carried-over points in section 4's table.
2. **Rename to lead and assign the roles.**
   - **Lead persona:** `personas/<lang>/lead.md`, rewritten from coordinator. It covers:
     - delegation;
     - section 3's table;
     - reading `board.md`;
     - never committing;
     - its solo role.
   - **Names, flags and identifiers:**
     - `LEAD_NAME = 'lead-01'`;
     - the member name `lead-member`;
     - `rein --lead` for solo sessions;
     - `rein team --coordinator` removed, and the saved-team key reduced to `lead: { model, effort }`;
     - the menu loses the "coordinator" step of `buildTeam` and "Change coordinator" in the review;
     - identifier renames in `src/` and in the hub.
   - **Record:** the field becomes `lead` with `RUN_SCHEMA_VERSION = 2`, and versions below 2 are
     listed but refused with "start a new team". Run `npm run sync:hub`.
   - **Texts:** blocks say en "the lead" / pt-BR "a líder", and the hub label changes.
   - **Roles:** devops gains the integrator section, and pm gains the `board.md` duty.
   - Tests:
     - the golden texts are updated once, in this step;
     - a new run's session is `<run>-lead-01`;
     - a v1 record is listed and refused by `resume`;
     - `rein --coordinator` is an unknown persona, and `rein team --coordinator x` is an unknown option;
     - a saved team with a persona for the leader fails validation, and the menu shows no coordinator step.
3. **Lead guard.**
   - `src/hooks/lead-guard.ts`, built to `dist/hooks/lead-guard.js`.
   - `leadSettings(root, writable)` builds the settings JSON.
   - `leadArgs` always passes `--settings` and sets `REIN_LEAD_WRITABLE` (every team leader is the lead,
     including a user or project `lead.md`).
   - Tests:
     - the guard script: inside the folder, outside it, `..`, a symlink out of the folder, a missing
       `file_path`;
     - the settings composition;
     - solo `--lead` gets no guard.
   - In the PR, a manual check with the real binary: the four probes from section 2.

## Decided after review

- **Only the lead leads a team** (user, 2026-12-11). There is no option to put another persona in the
  leader's seat, so the guard always applies to a team's leader. To change how the leader works, the
  user overrides `lead.md` through the persona layers.
- **The file deny is one rule, `Edit(//<root>/**)`** (implementation, 2026-12-11). Claude Code 2.1.345
  warns that `Write(...)` and `NotebookEdit(...)` path rules do not match, and an `Edit(...)` rule covers
  every file-editing tool (developer-03's probes). Section 2, layer 2, is implemented with that one rule.

## Notes (2026-12-11)

- **IDEAS.md** no longer holds the lead idea (removed in `339a100`, once this ADR shipped). The
  mentions of IDEAS.md above are its history. `persona-defaults.md` is now
  `.archive/plans/persona-defaults.md`.
- **The board's place (ADR 0007).** The table in section 1 puts the board at
  `<stateDir>/<run>/board.md`. In repo mode it is `<root>/.rein/runs/<run>/board.md`; a run records
  its folder as `options.workDir` at its start. The lead still only reads it.
- **`<root>` of the deny rule** is meant as the git repository (the main checkout), so a lead started
  in a linked worktree cannot edit the main checkout. The code takes the checkout's top folder
  (`src/team/lead-settings.ts:34`), which differs in a linked worktree; board B3 fixes the code to
  match this ADR.

**Amended (2026-12-14):** the lead may also write in Claude Code's persistent memory of the project
(user decision). This replaces "this project's folder only" in section 2 and "the only place it writes"
in the table of section 1.

- The folder is `<Claude config>/projects/<root>/memory`, where `<Claude config>` is
  `CLAUDE_CONFIG_DIR` or `~/.claude`, and `<root>` is the main worktree's path (the folder itself
  outside git) with every non-alphanumeric character turned into `-`. Nothing else under the Claude
  configuration is writable.
- rein passes it in `REIN_LEAD_MEMORY`. It is a second variable rather than a list in
  `REIN_LEAD_WRITABLE`, so that a path holding the separator cannot open another folder.
- The guard resolves links in each of the two roots, as before. The refusal names both.

## Note (2026-12-16)

ADR 0017 changes one thing here: a `lead.md` in a layer is a complement of the lead, in plain text, and no longer
replaces it. The lead that only coordinates stays rein's own in every layer.

## Note (2026-12-22): native Windows

Claude Code runs a hook command in PowerShell when it finds no Git Bash, and PowerShell does not read
`"<node>" "<script>" || exit 2`: the guard did not run and the write went through (measured). On Windows
only, the hooks of section 2 are written without a shell (`command` is node, `args` the script), and the
`PreToolUse` guard has `"onFailure": "block"` in place of `|| exit 2`. That needs Claude Code 2.1.295, so
rein does not open a lead or a guided session on an older one. Elsewhere the hooks are written as
before. On every system each `Bash(...)` deny rule has a `PowerShell(...)` one beside it, because the
PowerShell tool can be turned on outside Windows too. These rules stop mistakes; they are not a
security boundary.

## Note (2026-12-23): what the lead wants written

The user weighed removing the lead's guard, after a lead could not write its plan file, and kept it. The hook,
the deny rules and the denied commands stay. What changes is what the lead does: whatever it wants written, a
plan or a `HANDOFF.md` included, it asks of a member with the fitting persona, right away, and tells the user
the path. It writes only its Claude Code memory itself. The guard's refusal says the same.

## Note (2026-12-25): the lead writes files

The user decided to remove the lead's edit lock, because it got in the way. This reverses the note of 2026-12-23 and
replaces layers 1 and 2 of section 2.

- **Removed:** the `PreToolUse` hook on the lead's edits, the `Edit` deny rules on the project and on the members'
  worktrees, `REIN_LEAD_MEMORY`, and with the hook the Claude Code 2.1.295 a team needed on native Windows.
  `git tag` left the denied commands: its rule also refused listing tags, and a tag goes nowhere without the push.
- **Kept:** the other denied commands of layer 3, since devops integrates, and deny rules on the context and persona
  files (the project's `.rein/personas/`, now with a rule of its own, and the user's folders), since they enter every
  session's prompt and are the user's.
- **Added:** the lead gets the deny rules a member has on the team notes, the quota files and the model-call counters.
  The removed rules were what kept its file tools off them.
- **The prompt, not a lock, draws the line:** the lead writes plans, handoffs, reports and other Markdown when that is
  quicker than delegating; product code goes to a member, a one-line fix included; it leaves a file a member is working
  on to that member; devops commits what it writes in the repository. So a lead can now change product code by mistake,
  and only the prompt and the verification of the change stand against it.

This also ends what other decisions say of the lead's deny rule on the worktrees (ADR 0005, ADR 0010) and that the lead
cannot write in the project (ADR 0023).

The old hook refused everything outside the memory folder, so the lead now also reaches `~/.claude`, the rest of
rein's config and the team record, as a member does.
