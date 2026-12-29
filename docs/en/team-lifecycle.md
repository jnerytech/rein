# Team lifecycle

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/team-lifecycle.md)

**On this page**

- [Dynamic teams](#dynamic-teams)
- [Removing a member](#removing-a-member)
- [Bringing back a removed member](#bringing-back-a-removed-member)
- [Pausing a team](#pausing-a-team)
- [Resuming a team](#resuming-a-team)
- [Naming a run by its team](#naming-a-run-by-its-team)
- [Deleting old runs](#deleting-old-runs)

How a team changes after it starts: recruit, remove, bring back, pause, resume and delete. To start one, see [Teams](teams.md).

## Dynamic teams

In a dynamic team the lead decides who joins: it recruits members with `rein team add` when a
phase of the work needs them, keeps them while idle, and removes them with `rein team remove` only when
it needs the slot or a member clearly has no further role.
Use it when you cannot tell up front which specialists the work needs; when you can, a fixed team
with `--members` is simpler and more predictable.

```sh
rein team --dynamic                                  # the lead alone; up to 8 members, any persona
rein team --dynamic --members developer              # a starting member, plus recruits
rein team --dynamic --max 3 --allow developer,reviewer,tester --recruit-model sonnet --recruit-effort medium
rein team feature --dynamic                          # make a saved team dynamic for this run
```

| Option | Meaning |
| --- | --- |
| `--members a,b,c` | Starting members (optional). They count toward `--max`. |
| `--max <n>` | Most active members at once, starting members included (default 8). Starting with more is an error. |
| `--allow a,b,c` | Personas the lead may recruit (default: any). |
| `--recruit-model <m>`, `--recruit-effort <e>` | Model and effort for recruits (default: the team's `--model`/`--effort`, else each persona's). |
| `--recruit-autocompact <window>` | [Compaction window](teams.md#compaction-window-per-session) for recruits (default: the team's `--autocompact`). |

`--max`, `--allow` and the `--recruit-*` options work only with `--dynamic`. In the
[menu](teams.md#the-team-menu), **Build a new team** → **Dynamic** asks for optional starting members, the limit (2 to 12, default 8),
the allowed personas (any, or a list), the language and the [cost tier](usage.md#cost-tiers). The recruits'
model, effort and [compaction window](teams.md#compaction-window-per-session) are in **Advanced options**; by default
they are everyone's, else each persona's in the tier (and the default window).

**The limits are enforced by `rein team add`, not only by the prompt.** In a dynamic team, `add`
refuses a persona outside `--allow` (`Persona "<p>" is not allowed in team <run>.`) and a member beyond
`--max` (`Team <run> already has <max> active members (its limit). Remove one with rein team remove
<member> first. The user can also raise the limit, in a terminal outside Claude Code: rein team set --max <n>
--run <run>`). The lead runs `add` in its Bash, so it sees the refusal there. [Bringing back](#bringing-back-a-removed-member) a removed member counts toward `--max` too.

Every member that was not removed counts toward `--max`, including one that is down (`stopped` or
`exited` in `rein team status`). To free its place, remove it with `rein team remove <member>`; to start
it again instead, use [`rein team resume`](#resuming-a-team).

**Changing the limit of a running team.** `rein team set --max <n>` does it without stopping anyone; see
[changing a running team](teams.md#changing-a-team). Only you can raise it, from your own terminal.

The limits control cost; they are not a security boundary. In yolo mode the lead can run most
commands (the [deny rules](teams.md#the-lead-only-coordinates) cover only integration and destructive git commands, tmux commands that close sessions, and files that rein protects), so it could get around them, for example by editing the team's record or starting another
team. Its policy forbids that, but only the prompt stops it. If you need a hard limit, run the team
with `--safe` or `--mode <mode>` and review its commands.

**The lead's lifecycle.** A dynamic team starts with the lead alone, unless you give starting
members. The lead sizes the request first and recruits only what it needs:

| Request | Team |
| --- | --- |
| Trivial: a one-line fix, a question about the code | one developer, checked by the lead's read-only checks; devops only to commit |
| Small: 1 to 3 tasks | + devops to integrate; the lead keeps the board in its conversation |
| Larger: more than 3 tasks, or several phases | + pm from the start (scope, `board.md`); + reviewer and tester |

Each recruit costs a system prompt and a first turn, so a pm and a devops idling through a one-line
fix would be pure overhead. If `--allow` leaves out devops, the lead tells you who integrates. Its
system prompt also adds the team's limits and an engineering lifecycle, going only through the phases
the request needs: a small, clear fix goes straight to build and review, while a new feature or a
risky change goes through all of them.

1. Understand: requirements and acceptance criteria agreed with you (pm, which also writes EARS specs;
   researcher when the answer needs investigation with sources).
2. Design, for new components, interfaces, data or a hard-to-reverse choice (architect, with an ADR).
3. Security, when the change touches authentication, user input, secrets, personal data or
   dependencies (security, on the design and on the final diff).
4. Build (developer; several in parallel only on separate files).
5. Test (tester; debugger for failures nobody can explain).
6. Review gate: a reviewer on every non-trivial diff; nothing is delivered with a blocking finding
   open.
7. Document, when what users see changes (tech-writer).
8. Deliver: devops integrates the verified change (commit, push, CI, release or deploy) with the lead's
   approval; the lead may run read-only checks to confirm.

It recruits for a phase when the phase starts, and follows these staffing rules:

- Give work to an idle member before recruiting.
- Bring a removed member back before recruiting a new one (`--new` when its old context would
  mislead).
- Give searches and reads to a member, not to a subagent.
- Brief each recruit fully, since a recruit has none of its history.
- Keep idle members. Remove one only when it needs the slot near the limit or the member clearly has
  no further role, and then the one whose context is least likely to be needed again.
- Propose the first team to you and ask for your approval before recruiting it. If you comment, it
  revises the proposal and asks again, until you approve it unchanged.
- After that, announce every recruit, return and removal to you in one line (who, why, how many members
  are active of the limit), without asking for approval.
- Never work around a limit.

The personas a phase names are suggestions; the lead sees which ones you have. If `add` refuses
(limit or `--allow`), it removes a member as above or gives the task to an idle member; it never does
the work itself. Its member list is only the starting point:
`rein team status` is the source of truth, and for a dynamic team it says how many members there are and
how many more the lead can add (in a pipe, `dynamic · N/max active members`).

**Cost.** An idle member costs no tokens: it waits for a message and does nothing until one arrives
(in a test, an idle member's transcript stayed unchanged for about five minutes). What costs tokens is
how many members work at the same time. Each open session also uses memory, about 250 MB per Claude
Code process, so the default limit of 8 means up to nine sessions, around 2 GB. Above a limit of eight,
rein warns, at the start and when `set --max` or `edit --max` raises it: `A dynamic limit of <max> allows <max + 1> Claude sessions at once. Idle members cost no
tokens, but each one that works does, and each session uses memory (about 250 MB).` On a machine with
little memory, pass a lower `--max`, or lower it on a running team with `rein team set --max`. rein never removes a member on its own; to free memory, ask the
lead to remove idle members, or run `rein team remove` yourself.

## Removing a member

`rein team remove <member>` stops one member of a running team, fixed or dynamic, and keeps the rest
running:

```sh
rein team remove reviewer-01           # by member name
rein team remove reviewer              # by persona, when only one active member has it
rein team remove tester-01 --run imgx-review-01
```

The member stays in the team's record as removed:

- `rein team status` shows it as `removed <time> ago` (for example `removed 2 h ago`), with no attach
  command; `attach` refuses it.
- `rein team resume` does not bring it back. `rein team list`, the team prompt of a resumed lead
  and the preamble of members started later leave it out.
- Its worktree, when it had one, goes with it if its branch is merged and nothing is uncommitted. If not,
  rein keeps the worktree and the branch and lists the work in them; get it merged, or drop it with
  `rein team remove <member> --discard` ([sweep](worktrees.md#where-members-work-git-worktrees)).
- Its name is never given to a new member: after removing `reviewer-01`, a new reviewer
  (`rein team add reviewer --new`) is `reviewer-02`, a new conversation. To get `reviewer-01` back
  instead, see [below](#bringing-back-a-removed-member).
- If a removal was cut short and the member's session is still running, run `rein team remove <member>`
  again, with its full name: it stops the session.

The commands of a team work from any terminal, also one that is on another tmux server than the team. A session that
rein does not find and that is still open is never counted as stopped: `rein team stop` then says `Team <run> is NOT stopped`,
names who goes on, and leaves the team as running. This is so for a team started with rein 0.65.0 or earlier on another tmux server: type the command there.

To end the whole team, including the lead, use `rein team stop` (a lead outside rein's tmux sessions stays open until you type `/exit`; `rein team remove lead` says so:
`The lead is not a member; stop the whole team with rein team stop <run>.`). A removed member's session
is gone, so its teammates can no longer message it; the lead tells them when it removes one.

## Bringing back a removed member

`rein team add` brings a removed member back by default, resuming its own conversation, so it keeps
what it learned. One on [opencode](opencode.md) comes back only by its name (`rein team add reviewer-01`), after the
checks of its system and provider: a persona starts a new member on Claude Code.

```sh
rein team add reviewer                 # the removed reviewer, when only one reviewer was removed
rein team add reviewer-01              # that member, by name
rein team add reviewer --new           # a new member instead (reviewer-02)
rein team add tester --autocompact 1M  # the removed tester, now with its own window
rein team add reviewer --print-cmd     # show the commands, without doing anything
```

How `add` reads its argument:

| You pass | What happens |
| --- | --- |
| A removed member's name (`reviewer-01`) | Brings that member back. |
| An active member's name | Error: `reviewer-01 is already in team <run> (<state>).` |
| A persona with no removed member | Starts a new member, as before. |
| A persona with one removed member | Brings that member back. |
| A persona with two or more removed members | Error listing them, e.g. `reviewer-01 (removed 3 h ago), reviewer-02 (removed 10 min ago)`, and suggesting `rein team add <name>` or `--new`. rein does not choose. |
| A persona with `--new` or `--name <n>` | Starts a new member. With a member's name instead, `--new` and `--name` are errors. |
| Neither a member nor a persona | Error: `Unknown persona or member "<x>". Personas: …` |

The output says what happened:

```text
✓ reviewer-01 is back in team imgx-review-01.

  It continues its conversation. It was removed 2 h ago.
  It will tell the lead that it is back.
  It works in ~/imgx.

  To open its session:
    rein team attach reviewer-01
```

The member's first new message is a one-time notice: it was brought back (with the removal time in
UTC), the team may have changed, its current teammates are in its system prompt, and it must not
continue earlier work on its own. It introduces itself to the lead and waits for a task. A
member that never saved a conversation starts a new one and introduces itself like a new
member. A later `rein team resume` does not repeat the notice.

In a dynamic team, a member brought back counts toward `--max` again (`add` refuses it at the limit)
but is not checked against `--allow`. It keeps the model, effort and compaction window it had. If its persona no longer
exists, `add` refuses it.

## Pausing a team

Before you turn the computer off, or to go on elsewhere, type `/pause` in the lead's session, or ask for a pause in
words. Nothing is pushed or published, and the members stay open and idle.

1. The lead asks every member at once to finish or undo the step at hand, end the processes it started and write its
   [note](team-notes.md). A member with a worktree commits on its own branch (`WIP:` when the work is not finished);
   one without a worktree commits nothing.
2. The lead checks each worktree with `git status` and `git log`.
3. A member keeps a [copy of what is in no commit](#a-copy-of-what-is-in-no-commit) of each folder that is shared, and
   of the worktree of a member that did not confirm.
4. The lead writes the note `handoff`: the goal, what you decided, what is done, the next step of each member, the
   copies and what waits for you. A new read-only subagent reads it once, to find what is not clear.
5. The lead tells you whether you can turn the computer off, what is in no commit and no copy, and how to come back:
   `continue` in the same session, or `rein team resume <run>` after a shutdown.

On `continue` the lead checks the branches against the handoff and sends each member its next step. It deletes the
handoff only when every member confirmed. A member that does not answer the pause is named to you, and you choose to
wait or to turn the computer off.

### A copy of what is in no commit

```sh
rein team copy [--run <run>]                              # in the folder to copy
rein team copy --delete [<date-time> | --all] [--run <run>]
```

It makes a commit of what is in the folder and keeps it at `refs/rein/paused/<run>/<date-time>`. The files, the branch
and what is staged stay as they are, also in the middle of a merge or a rebase. A submodule with changes gets its own
copy, in its own repository. A later copy never replaces an earlier one, and rein never pushes them; `git push
--mirror` would take them along.

It lists what is in no copy:

- files whose name looks like a secret (`.env*`, `*.pem`, `*.key`, `id_*`), new or changed. This goes by the name
  only, so a copy can still hold a secret;
- repositories inside the folder that are not submodules, and a submodule that git cannot work in;
- what is staged, when it differs from both the last commit and the file, and a staged file mode that the file does
  not have. The copy holds the file;
- what cannot be read. Ignored files are not copied, and are not listed one by one.

In a member's worktree it copies the whole worktree, from any folder of it, and runs no git there when rein cannot
tell that the worktree is as it made it.

To bring a file back: `git restore --source=<the reference> -- <file>`. `--delete` removes the copy, and prints the
line that brings it back until git removes what nothing points to. With copies from more than one pause, name the date
and time of one, or pass `--all`. A session of a team deletes only its own team's copies.

[`rein team prune`](#deleting-old-runs) leaves the copies in the repository, and `rein team copy` no longer takes a run
it removed. Then use git: `git for-each-ref refs/rein/paused/<run>` lists them, `git restore` as above brings a file
back, and `git update-ref -d <the reference>` deletes one.

### A handoff for another machine

`/pause --share` also prepares one file, `docs/handoff/<run>.md`, on a branch of its own, `rein/<run>/handoff`, which
is never merged. It is committed in a temporary worktree, so your folder keeps its branch and what you staged. A later
`--share` takes a new branch, `rein/<run>/handoff-2`, then `-3`, and the earlier handoff stays. A member checks the
file, and what each branch to be sent adds, for keys and personal data. The lead then shows you the whole file in its
reply, and asks in one short question, with the repository and each branch with its commit. **Nothing is pushed without
that yes**, and typing `--share` is not it.

On the other machine: `git fetch`, start a team, and tell the lead `go on from the branch rein/<run>/handoff`, or the
numbered branch that the lead named.
Conversations, notes, board, settings and what was in no commit stay on the first machine.

## Resuming a team

If the machine restarts, or the terminal of a lead that does not [run in tmux](teams.md#where-the-lead-runs) closes,
bring the team back from the project folder:

```sh
rein team resume                  # this folder's team that has something down
rein team resume imgx-review-01   # a specific run (also: --run imgx-review-01)
rein team resume --print-cmd      # show what it would do, without doing it
rein team resume --context        # a guided session updates the project's context first
rein team resume --tier low       # come back in another cost tier (also --worktrees, --no-worktrees)
rein team resume --with-my-setup  # keep your own setup for a team from before isolation
```

**Updating rein.** Stop the team first (`rein team stop <run>`), update, then `rein team resume <run>`. A session left
open keeps what it was started with and runs the new files: its edits can be refused, and a team tool can ask for an
argument it does not offer. If you updated with the team open, stop it and resume it right after. A team from before
isolation then comes back [isolated](isolation.md#teams-from-before-isolation), with its conversations.
For a team of rein 0.53 or older, see [Move an old team](migrate-team.md) before you update.

Typing only `rein team`, the menu's "Resume a team" shows the team's cost tier, with "Resume", "Resume and update the context first" and "Change cost tier"; Esc goes back to the list.

What comes back:

| Session | What `resume` does |
| --- | --- |
| Lead | One that still runs in tmux is opened in this terminal as it is. Else it starts again in the team's folder, resuming its own conversation, [in tmux or in this terminal](teams.md#where-the-lead-runs). Its team prompt is generated again from the current members (including ones added with `rein team add`), with a note saying when it was resumed (UTC) and which members were restarted, so it can check their work. `REIN_TEAM_RUN` is set again. |
| Claude Code member that is down | Starts again in tmux, resuming its own conversation, with no first message: it waits for the lead. A member whose pane exited is restarted the same way. |
| Member on [opencode](opencode.md) that is down | Starts again with its conversation, after its [checks](opencode.md#working-with-it). One that fails a check stays down, with the reason, and the others start. |
| Member still up (or starting) | Left alone, so two processes never share one session. |
| Session that never saved a conversation | Starts as a new session with the same name; a member introduces itself to the lead, as on start. |

`--tier` and `--worktrees` make the change [`rein team set`](teams.md#changing-a-team) makes, before anything starts: the lead and
the members it starts take the new model and effort, and a member that stayed up with a value that changed is
restarted as `set` does (a busy one is named, to refresh later). An invalid tier is refused and nothing is written.
`resume` asks its questions first (the project's files, the account) and writes the tier and worktrees only after
the last "yes": a "no", or `--print-cmd`, leaves the team's record as it was. With no terminal, the option still
applies and nothing more is asked.

A "no" also starts nobody: the questions about the project's files come before any member starts, the lead's too. The
exception is a worktree that `resume` has just made again or reset, whose files can only be read then. A "no" there
closes the members this `resume` had started, and says which. Members that were running before stay open.

A team that began before its project kept its files in `.rein/` also gets the question of moving its board and specs there: see [Where rein keeps project files](project-files.md#choosing-the-mode).

With worktrees, `resume` sweeps the team's worktrees first, and a member it starts gets its worktree again
when it is gone (`rein team stop` removes merged ones), on the member's own branch.

A member whose folder cannot be opened (a subfolder its branch deleted, say) is not started: `resume` names it
and goes on with the others and the lead. `rein team refresh` leaves such a member running.

rein finds each conversation by its exact session name, among the transcripts saved in the team's
folder since the team started and not open right now. A session counts as open only while its
Claude Code process runs: after a crash or reboot, the session file Claude Code leaves behind does not
count, even when its PID now belongs to another process (checked on Linux through `/proc`; elsewhere
only the PID is checked). This also applies to `status`, `list` and the menu.

Model, effort, compaction window, permission mode and language come from the run, so `--model`, `--effort`,
`--autocompact`, `--mode` and `--lang` are rejected. `--tier` changes the cost tier. `/model` changes a model inside a session until it ends; resuming passes the
recorded model again, when the run has one. Each session keeps the model and
effort recorded when it was created, even if its persona's frontmatter changed since. Teams started
before persona defaults existed (rein 0.13 and earlier) recorded none, so their sessions keep running
without them; a member added later with `rein team add` gets its persona's default.

Which team, without `<run>`:

1. The team of the session you run it in (`$REIN_TEAM_RUN`), e.g. a member's Bash, unless that team
   was stopped: then it says that you stopped it, with the command that brings it back.
2. Otherwise this folder's team (or one in a folder above or below it) that is not stopped and has
   its lead closed or a member down. With several, rein asks which one, or, outside an
   interactive terminal, lists them for `--run`. With none, it says `Nothing to resume here.`, or, with
   stopped teams, that you stopped them and how to bring one back.

A team stopped with `rein team stop` is resumed only when you name it with `<run>` or `--run`, and
resuming it marks it as running again. `rein team stop` ends with that command, and `rein team list` shows up to five
stopped teams of the folder, under **Teams of this folder that were stopped**, with the command that brings one back.
A stopped team takes no new session otherwise: `rein team add` and `rein team refresh` say that the team is stopped and give `rein team resume <run>`, and a `resume` that a `stop` interrupts starts no further member. A `rein team add` that fails leaves the team's record as it was.

In an interactive terminal, `resume` opens a lead that runs in tmux, or starts a lead that is closed. Otherwise it brings back the members that are down, says of each
whether it continues its conversation, starts a new one or was already running, and leaves the lead alone:

- If the lead is open in another terminal, `resume` says so.
- A lead that runs in tmux is never started twice. Outside a terminal, `resume` prints `rein team attach` (with `lead --run <run>` where the short command would not mean this team).
- Outside a terminal (for example, from a member's Bash), it says that the lead is not open and prints
  `rein team resume <run>`.

Both cases exit with code 0. Running `resume` again when everything is up changes nothing.

rein shows where resuming is possible: `rein team status` gives `rein team resume <run>` when something is down,
`rein team list` marks running teams whose lead is closed and lists teams with nothing
up (after a reboot, for example) under **Teams of this folder that are down and can be resumed**, and the [team menu](teams.md#the-team-menu) (`rein team`, or
**Team** in `rein`) offers **Resume a team**, after **Go back to team X** when a team is running. tmux and a trusted folder are needed only when a member
has to start.

## Naming a run by its team

A run is called `<folder>-<team>-NN` (`rein team list` shows it), but you
may type the team's name wherever a `<run>` or `--run` is taken: `resume`, `status`, `stop`, `set`,
`refresh`, `add`, `remove`, `attach`, `sweep` and `prune`. rein looks, in this order:

1. A run with exactly that name.
2. The team of that name, among the runs of this folder (or one above or below it): `rein team resume web-shop-ui`.
3. The team with its number, among the same runs: `rein team stop web-shop-ui-01`.

If the name fits more than one run (`-01` and `-02`), or only runs of other folders, rein picks nothing: it
lists the runs, each with the command that names it in full. A short name never takes a run of another
folder. With no name at all, the rules above stay: the team of the session you run it in, else the one
running in this folder.

If nothing fits, rein says `No team run "<name>". See rein team list.`, then `Did you mean ...?` when a run's
name contains what you typed, and, when a saved team has that name, that it is a saved team, not a running one,
and how to start it: `rein team <name>`.

## Deleting old runs

Each run keeps its record in the state folder after it stops. `rein team prune` deletes the records of
runs you no longer need:

```sh
rein team prune                                # pick among this folder's runs
rein team prune --all                          # pick among the runs of every folder
rein team prune imgx-review-01 rein-team-02    # delete these runs, from any folder
rein team prune --dry-run                      # list what it would delete, delete nothing
rein team prune imgx-review-01 --yes           # outside a terminal (a script), --yes is required
rein team prune imgx-review-01 --discard       # also drop worktrees that hold unmerged work
```

Without a run name, rein lists this folder's runs (every folder's with `--all`), least recently active
first, and you mark the ones to delete with Space:

```text
◆  Teams to delete (space selects, enter confirms)
│  ◻ proj-team-01 · stopped · 9 d ago (1 member)
│  ◻ proj-team-02 · running · 1 d ago (rein team stop proj-team-02 first)
```

Each line shows the run, its state (`stopped`, `resumable` or `running`) and the time since it last
started, resumed or stopped; with `--all`, the folder comes after the run
(`other-team-01 · ~/other · stopped · 20 d ago`). Then rein lists the chosen teams and asks
`Delete this team?` (`Delete these 2 teams?`), saying that no version of rein can resume them after, what stays
(specs, team notes, conversations, safe copies and archived task boards) and that a team with work that is not
merged or not committed is not deleted. A team of an older rein that rein 0.56.0 can still resume is marked so.
After deleting, rein says that team notes and safe copies stay, and gives the two git commands that show them and
bring a file back.
`--yes` skips this question. Picking needs an interactive terminal; elsewhere, name the runs and add
`--yes`.

| Option | What it does |
| --- | --- |
| `<run>...` | Deletes these runs, from any folder. Give the run name (`<folder>-<team>-NN`, as `rein team list` shows it) or the [team's name](#naming-a-run-by-its-team); a path or `..` is refused. In a terminal it asks first, unless you pass `--yes`; outside one it fails with `not a terminal: add --yes to delete without asking`. |
| `--all` | Lists the runs of every folder instead of only this one's. |
| `--dry-run` | Prints one line per run and deletes nothing, in a terminal or not: `Would delete proj-team-01 · stopped · 9 d ago` (the state is `stopped` or `resumable`), with the folder after the run (`· ~/proj ·`) with `--all` or named runs. A running run shows as `proj-team-02 is running: skipped`, and one whose worktrees hold unmerged work as `proj-team-03 holds work in worktrees: skipped (developer-01); rein team prune --discard drops it`. Naming a running run is an error. |
| `--yes` | Deletes without the confirmation. |
| `--discard` | Deletes the board without archiving it, and removes the run's worktrees and their branches even when they hold work that is not merged. Without it, a run with such work is kept and rein names the members (`rein: <run> kept: its worktrees hold work (<members>); merge it, or run rein team prune --discard <run>`). A run with a worktree on a [disk that is not mounted](worktrees.md#a-disk-that-is-not-mounted) is kept too, and `--discard` leaves the files on that disk. A run whose record a newer rein wrote is kept, with `--discard` as well. |

What it deletes and what it keeps:

- **Deleted:** rein's files for the run in the state folder: `<run>.json`, the `<run>/` folder (session
  files and the pm's `board.md`) and `<run>.lock`; for a run whose board is in `.rein/runs/<run>/`, that folder too. The run no longer appears in `list`, `status`, the menu or the hub, and cannot be
  resumed.
- **Archived:** the run's `board.md`, copied to `.rein/boards/<run>.md`, or to your private folder for the
  project in `external` mode. rein prints `Archived the board of <run> in
  <path>.` It never writes over an archive: if that file is there, it writes `<run>.2.md`. A board nobody changed
  is not kept, and `--discard` keeps none. When the board cannot be archived, the run is kept and rein says
  why.
- **Kept:** the project's specs and archived boards, and everything of Claude Code: the conversations (you can still open one with `claude
  --resume`), `~/.claude.json` and session titles. Saved team definitions are not touched either.
- **Worktrees.** Before it deletes the record, `prune` [sweeps](worktrees.md#where-members-work-git-worktrees) the run's
  worktrees: merged ones go with their branches, and a run that still holds work is kept (`--discard` drops it).
- **A project folder that is not found keeps its runs**, since its disk may only be away:
  `rein: <run> kept: the project folder <path> is not found, …`. When the project is really gone, `rein team prune
  --discard <run>` deletes the run, with work that is not merged. A member's worktree that is still there keeps the
  run, because no repository confirms it is rein's: delete that folder by hand (rein names it, or its member when the folder is not one rein picks), then run the command
  again. When only the folder the team ran in is gone and the repository is still there, `prune` works as usual.
- **Running runs are refused.** A run is running while a member's Claude Code process is alive, its
  lead is open, or a member's host (see **Session hosts** in [Where teams are stored](teams.md#where-teams-are-stored)) is unknown to this rein, even if the run
  was marked stopped. It is disabled in the list, and naming it fails with `<run> is running: rein
  team stop <run> first`. Run `rein team stop <run>` first; `prune` never stops a live session.
- **Dead tmux sessions are closed.** A run that crashed can leave tmux sessions whose program has
  exited. They do not block `prune`: the list adds `· 1 dead session`, the question says
  `rein also closes 1 tmux session whose program has exited.`, and rein closes them along with the files
  (`Deleted team proj-team-01 and closed rein-proj-team-01-developer-01.`). `--dry-run` names them
  (`… · 1 dead session, closing rein-proj-team-01-developer-01`).
- **A busy run is kept.** If another rein holds the run's lock at that moment, rein warns
  `rein: <run> is busy (another rein holds its lock); try again` and goes on with the others.
