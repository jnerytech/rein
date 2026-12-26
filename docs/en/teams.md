# Teams

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/teams.md)

**On this page**

- [The team menu](#the-team-menu)
- [Where the lead runs](#where-the-lead-runs)
- [Names, several teams and the lock](#names-several-teams-and-the-lock)
- [The lead only coordinates](#the-lead-only-coordinates)
- [How the sessions talk and run](#how-the-sessions-talk-and-run)
- [Starting a team: options and checks](#starting-a-team-options-and-checks)
- [The quota limit](#the-quota-limit)
- [The model-call limit of a turn](#the-model-call-limit-of-a-turn)
- [How work flows](#how-work-flows)
- [Compaction window per session](#compaction-window-per-session)
- [Where teams are stored](#where-teams-are-stored)
- [The team file](#the-team-file)
- [Requirements and limits](#requirements-and-limits)

`rein team` starts several Claude Code sessions that work together. The terminal you run it in becomes
the **lead**, which plans, delegates and decides but does not change the project; each **member** runs
in its own detached tmux session with its own persona and does the work.

```sh
rein team                                  # menu: pick a saved team or build one (also: rein → Team)
rein team --members architect,reviewer     # ad hoc team, no menu
rein team --dynamic                        # the lead recruits members as the work needs them
rein team feature                          # start the saved team "feature"
rein team add debugger                     # one more member in the background
rein team attach reviewer                  # open a member here (detach: Ctrl+B then D)
rein team attach lead                      # come back to the lead
rein team status                           # members, session names, model·effort, idle/busy, attach commands
rein team remove debugger                  # stop one member and drop it from the team (--discard drops its unmerged work too)
rein team add debugger                     # ...and later bring it back with its conversation
rein team refresh developer                # restart a member so it takes changed project context
rein team edit review --tier low           # change a saved team's cost tier, worktrees or member limit
rein team set --tier low                   # the same, for a running team
rein team sweep                            # after a merge: reset each member's worktree to the base
rein team copy                             # keep what is in no commit of this folder (a pause)
rein team stop                             # stop the background members
rein team resume                           # bring a team back after its terminal closed or a reboot
rein team list                             # saved, running and resumable teams (each run with its team)
rein team prune                            # pick old runs of this folder to delete (rein's files only; Claude Code conversations stay)
```

On start, rein prints each member's session name and `tmux attach` command, then opens the lead:

```text
◇  Team imgx-design-review-01: 2 members started in the background (yolo):

   architect-01   session imgx-design-review-01-architect-01   tmux attach -t rein-imgx-design-review-01-architect-01
   reviewer-01    session imgx-design-review-01-reviewer-01    tmux attach -t rein-imgx-design-review-01-reviewer-01
```

The lead then works for you: here it reports a change that the reviewer verified, with the [rein hub](hub.md) above
its prompt.

![The lead reports a verified change and asks whether to add a devops member to merge it](../images/team-done.en.svg)

## The team menu

`rein team` (or **Team** at the first step of `rein`) first asks what to do. It lists
only the choices that exist:

- **Resume a team**: one of this folder's teams that can be [resumed](team-lifecycle.md#resuming-a-team). Resuming starts
  right away, since it creates nothing new.
- **Start a saved team**: each one is labeled `· yours` (saved in `~/.config/rein/teams`) or `· project`
  (in `.rein/teams`), for example `arch-council · yours`; the highlighted one also shows its folder and
  members, or why it cannot start. When no saved team can start, the choice says `none of them can
  start`.
- **Build a new team**: **Fixed members** (you pick the members now) or **Dynamic** (the lead
  recruits as needed; see [Dynamic teams](team-lifecycle.md#dynamic-teams)).

A new team asks for the members (the lead is always there), the language, and the
[cost tier](usage.md#cost-tiers) (`medium` unless you change it), under a table of the model·effort each tier gives
each session. **Advanced options** come next, closed by default (**Skip**). **Open** lists what you can set,
until **Done**: model, effort and [compaction window](#compaction-window-per-session) for everyone, for the
lead, for each member (e.g. opus for the lead, sonnet or haiku for members) and, in a dynamic team, for
recruits; and **Git worktrees**, which says whether each member that writes code gets its own
[worktree](worktrees.md#where-members-work-git-worktrees) (yes by default, in a git repository). What you set there wins over the tier.
A dynamic team asks its own questions before this, once the members are chosen: the most active members at
once (2 to 12, default 8), whether the lead may recruit any persona or only the ones you pick, and which. Then it asks for the **team name**. A random two-word name, such as `calm-otter`, comes first and is preset, and
**Draw another random name** gets another. The list also has Claude's ideas (a quick haiku call with the folder, branch
and personas; no tools, not saved as a session), names made of the personas, and typing your own. Then it asks where to
save the team.

Before launching, rein shows a summary: a table with each session's persona, model·effort (`*` marks the
persona's value in the team's tier) and compaction window (`400k`; `claude's` when rein passes none), the
tier (`Cost tier: medium.`), how the session names are formed, the recruits' choices (dynamic team), the permission mode, the language (`Language: English.`) and, for a team you chose to save, `Will be
saved as "<name>" … on Launch or Cancel (Ctrl+C saves nothing).` Then it asks:

| Choice | What it does |
| --- | --- |
| **Launch** | Starts the team. |
| **Change kind (fixed or dynamic)**, **Change members** (**Change starting members** in a dynamic team), **Change recruiting** (dynamic team), **Change language**, **Change cost tier**, **Change advanced options**, **Change name or saving** | Asks only that part again, then comes back to the summary. New teams only, except **Change language** and **Change cost tier**, which saved teams offer too. |
| **Cancel** | Leaves without starting anything. |

A new team is saved when you leave the summary, with **Launch** or **Cancel**. Ctrl+C saves nothing.

A saved team's summary offers **Launch**, **Change language**, **Change cost tier**, **Git worktrees** and
**Cancel**. Changes there are for this start until you say otherwise: on **Launch** or **Cancel**, rein asks
once whether to save them in the team's file.

| Answer | Offered after | What it does |
| --- | --- | --- |
| **Save and start** | Launch | Writes the changes to the file, then starts. |
| **Start without saving** | Launch | Starts with the changes; the file stays as it was. |
| **Save only, do not start** | Launch, Cancel | Writes the changes and starts nothing. |
| **Discard the changes** | Cancel | Starts nothing and writes nothing. |

[Esc](usage.md#interactive-mode) returns to the previous step; from the first step of `rein team` opened through
`rein`, it returns to **Start**.

## Where the lead runs

Started from a terminal outside tmux, the lead runs in a tmux session of its own, `rein-<run>-lead-01`, and your
terminal is attached to it. It looks as one command: the lead on the screen, and `/exit` back to your shell. A closed
terminal or a dropped SSH connection does not end it.

- **Leave it running:** press `Ctrl+B` then `D` (your tmux prefix, if you changed it), or close the terminal. rein says
  that the lead goes on, and how to come back and how to stop.
- **Come back:** `rein team attach lead` opens it from any terminal, with or without `CLAUDE_CONFIG_DIR`.
  `rein team resume` also restarts the members that are down, and needs the terminal to use the team's Claude Code
  folder (see [A team's account](accounts.md#a-teams-account)): in another one it stops and says both ways.
- **Two terminals** on the same lead show the same screen, and both can type.
- **End it:** `/exit` in the lead, or `rein team stop <run>`, which ends the whole team. Run from a session of the
  team, `stop` leaves the lead up, so that it can report, and says how to end it. A lead that fails leaves its last
  lines in your terminal.

The lead runs in your terminal itself, not in tmux, in these cases:

| Case | Why |
| --- | --- |
| You start the team in a tmux pane | That pane survives already, and nothing is nested |
| No terminal (a script), or no working tmux | There is nothing to attach. Only a dynamic team with no starting member starts without tmux |
| Native Windows | There is no tmux |
| The account is a cloud provider's (Bedrock and the like) | Its credentials are your terminal's, and in tmux the lead would get those of whoever started the tmux server. rein says so |
| [`REIN_LEAD_TMUX=off`](usage.md#the-lead-in-your-terminal) | You asked for it |

**In the lead's tmux session:**

- **Scrolling and copying.** The mouse wheel scrolls the session's history. Dragging selects and copies through tmux;
  for your terminal's own selection, hold `Shift` while you drag (`Option` on some Macs).
- **`Ctrl+B` twice.** Claude Code uses `Ctrl+B` to send a command to the background: in tmux, press it twice.
- **Variables you exported.** The lead does not see them, only the ones rein forwards (see
  [How the sessions talk and run](#how-the-sessions-talk-and-run)), as with members. Put what it needs in the `env` of
  the `settings.json` of your Claude Code folder. What it does see is the tmux server's environment, so a command such
  as `aws` can run with the login of whoever started that server.
- **Your own tmux configuration** stays as it is, and with a configuration file rein sets none of the above. For the
  same behaviour, add `set -g mouse on`, `set -s extended-keys on` (it lets `Shift+Enter` make a new line) and
  `set -g history-limit 50000`. For notifications only, add `set -g allow-passthrough on`: it then holds for every
  window, and you can leave it out. The status line stays yours.
- **A hint about `focus-events`.** Claude Code may say that tmux's `focus-events` is off: `set -g focus-events on` in
  `~/.tmux.conf` ends it. If that creates the file, add the lines above to it too.

**Who can type in it.** Any program of your user, a member's shell included, can read the lead's screen and type in it,
and what it types looks like yours. That is weaker than a plain terminal, and tmux cannot change it. Members get a rule
that refuses tmux commands naming the lead's session: it stops a mistake, not an agent that sets out to get around it.
Where that matters, set `REIN_LEAD_TMUX=off`.

**What can close it.** The sessions of a team have rules that refuse the tmux commands that close it by a slip:
`kill-server`, `kill-session` with no target or with `-a`, and, for a member, a kill that names a session of the team.
They do not see the same command inside a script or `bash -c`, after `tmux -f`, or on a pane by its number; a tmux of
its own, named with `tmux -L <name>`, stays free.

## Names, several teams and the lock

**Names.** A run is `<folder>-<team>-NN` and members are numbered per persona, so session names look
like `imgx-design-review-01-architect-01`, `imgx-design-review-01-reviewer-02` and
`imgx-design-review-01-lead-01`. The team name comes from the menu, the saved team or `--name`
(without one, rein draws a random two-word name such as `calm-otter` and prints it at the start;
it avoids your saved teams' names and this folder's runs). A number is not used again while something of an older run of that
name is left in the project: for a team with worktrees, a branch or worktrees folder; for any team, a [safe copy](team-lifecycle.md#a-copy-of-what-is-in-no-commit), a team
note, an archived board or the run's folder in `.rein/runs/`. So a new team never takes an older team's notes, copies or board for its own.

**Several teams in one project** each get their own run number and sessions. Commands run inside a
team's session (the lead's `rein team add`, for example) act on that team, through
`REIN_TEAM_RUN`. From another terminal, `rein team status` shows every team running in the folder, and
`add`, `attach`, `remove`, `refresh`, `sweep` and `stop` ask which one (or take `--run <run>`). The lead, devops, the reviewer and
the pm of every team work in the same checkout, and so do all members when [worktrees](worktrees.md#where-members-work-git-worktrees) are
off: keep teams on separate parts of the code.

**Status as data.** `rein team status --json` prints the same teams as JSON, for scripts: each team's name, project folder
name, state, number of members, start time and quota level, and for the lead and each member the persona, state, model,
effort, branch, context use and estimated cost, as the [hub](hub.md) last wrote them. Times are in the local time of this
machine, with the offset, and `stateMeanings` says what each state found means. It leaves out full paths, tmux and
session names, process ids, the account, the gateway, network options and the board. [Another AI program](mcp.md) can get the same
data.

**One change at a time per team.** `add`, `remove`, `resume` and `stop` take a lock on the team's record
(`<run>.lock` next to it in the state folder), so two of them never overwrite each other's changes. A
command waits up to 5 seconds for the lock, then fails with `Team <run> is busy: another rein team
command (pid N) holds <path>. Try again in a moment.` A lock left by a process that died, or whose pid another process got after a reboot, is taken over
on its own. `rein team stop` still ends the sessions when the lock is busy, and says the record was not marked stopped. The lock works only on this machine.

Tell the lead what you want. It splits the work, sends tasks to members, follows their reports, has
the result verified and reports back. It can bring in a specialist with `rein team add <persona>`,
[bring back](team-lifecycle.md#bringing-back-a-removed-member) a member it removed earlier, and let go of one it no longer
needs with [`rein team remove`](team-lifecycle.md#removing-a-member).
The lead talks to you only when it needs a decision or approval, when you ask how it is going (a compact table, one row per active task), when a request is finished (a closing summary) and when something blocks or is risky. Routine messages from members (verified, integrated) it handles without passing them on. When it does pass one on, it uses one short block that is always the same (who and task, status, what changed, evidence, next step, and what it needs from you).

#### A stuck session

`rein team status`, its `--json` form and the [hub](hub.md) show a session as `stuck` when the system has stopped its
process (`kill -STOP`, or a `Ctrl+Z` in a shell that started it). Such a session does nothing, messages included, and its
own files still say what it did before, often `idle`. `rein team status` adds the command that lets it go on:
`kill -CONT <pid>`. For one you stopped
with `Ctrl+Z` in your own shell, type `fg` there instead.

rein does not take a stuck member for an idle one. `rein team sweep` keeps its worktree and says it is stuck, with that
command; `rein team refresh` leaves it running unless you pass `--force`; the [quota](#the-quota-limit) stop closes it
along with the members still at work; and it does not get the line that wakes members when the team goes on.
`rein team stop` and `rein team refresh --force` end it like any other member.

That is the only thing rein calls stuck. A session that is quiet for a long time, runs a long command or waits for an
answer keeps its own state. rein reads the process in `/proc`, so it tells on Linux and WSL; on macOS and on native
Windows the status shows what the session last said.

`Ctrl+Z` inside a member's pane is not such a stop, and it does not leave the member suspended. The pane says
`Claude Code is suspended. Run fg to bring it back`, but there is no shell to type `fg` in, so the member's own rein
process looks at the terminal every 5 seconds and brings Claude Code back, in about 10 seconds. In your own shell,
`Ctrl+Z` works as always. If a member's pane stays that way (rein reads the terminal with `stty`, and stops looking
where it cannot), this brings it back from another terminal (`<name>` is what follows `tmux attach -t` on the member's
line in `rein team status`):

```bash
kill -CONT -"$(tmux display-message -p -t '=<name>:' '#{pane_pid}')"
```

## The lead only coordinates

The lead plans, delegates, follows up, talks to you and decides. The work goes to members:

| Work | Who does it |
| --- | --- |
| Code and docs | developer, tech-writer and the other executor personas |
| Verification | the reviewer reads the diff; the tester runs the tests. The lead may run read-only checks (`git diff`, `git log`, a test command) |
| Integration: commit, push, release | devops, with the lead's approval |
| The task board | the pm, in `.rein/runs/<run>/board.md` (the default in a git project), or in `~/.local/state/rein/teams/<run>/board.md` (`$XDG_STATE_HOME`) when the project [keeps its files outside the repository](project-files.md#where-rein-keeps-project-files). A project may [share one board](project-files.md#one-board-per-team-or-per-project) across its teams. In a small team, the lead keeps it in its conversation |
| Short specs | the pm, one per item of work, in `SP-NN-<slug>.md` in the project's [specs folder](project-files.md#where-rein-keeps-project-files), numbered across its teams; pruning a run keeps them. When git [tracks the specs](project-files.md#specs-in-git), the pm commits each one |
| Research reports | the researcher, in the project's [research folder](project-files.md#research-reports); its message to the lead carries the short answer and the file's path |

The board and the short specs start from two templates, so every run looks the same. When a team starts,
rein writes `board.md` from the board template: a header with the date, the flow and the done checks, a
table with one line per task (ID, task, spec, owner now, status, note), and the decisions, open questions
and backlog. It never writes over a board that is there. Each decision is numbered once, there, with who
decided (you or the lead) and the date. The only statuses are `todo`, `doing`, `review`, `integrating`,
`done`, `blocked` and `dropped`; acceptance criteria stay in the spec, and a task's Note ends with the
version or commits once it is integrated. A short spec has a small header (`id`, `title`, `size`,
`priority`, `depends`, `run`, `task`), a line naming the board decisions it uses, and the sections Problem,
Current state, Behaviour in EARS, Out of scope and Open questions. It has no status: that lives only on the
board. The full spec, from the [EARS guide](../../guides/en/ears-specs.md), is written only when you or the lead
ask for it.

**Your own templates.** Put `board.md` or `spec.md` in the project's `.rein/templates/` to replace rein's,
in any language. In the board, rein fills in `{{RUN}}` and `{{DATE}}`. A file behind a symbolic link, or
outside `.rein/`, is not used: rein says which and takes its own. rein's templates are in
[`templates/`](../../templates/en), in English and Portuguese; a team gets the ones in its language.

The lead writes some things itself: a plan, a handoff, a report, notes or another Markdown text that is not worth a
delegation. Its prompt, not a lock, tells it to leave product code (source, tests, build and CI configuration) to a
member, a one-line fix included, and not to edit a file a member is working on. What it writes in the repository,
devops commits.

rein still refuses some things when it opens the lead, with Claude Code settings passed as `--settings`
(`--print-cmd` shows them as `<lead settings>`; see **See the commands first** below):

- **The context and persona files are refused**, as to every session but the persona-creator's
  (see [who writes them](project-context.md#who-writes-these-files)).
- **What rein keeps for the team** is refused too, as to a member: the [team notes](team-notes.md#who-may-write-and-delete-what),
  which `write_note` writes, and the files of the quota and model-call limits.
- **Integration and destructive commands are denied:** `git commit`, `git push`, `git merge`,
  `git rebase`, `git reset`, `git restore`, `git checkout`, `git stash`, `npm publish`,
  `npm version`, `gh pr merge` and `gh release`.

These rules turn a habit or an accident into a visible refusal; they are not a sandbox. Commands such as
`bash -c '…'`, `git -c user.name=x commit` or a shell redirection still get through, and the lead
persona tells it not to work around the refusal. A `lead.md` in a `personas/en/` folder is a
[complement](project-context.md#project-context) of the lead, not a replacement: the lead stays rein's own and gets the
same rules.

On native Windows the lead's hooks run `node` with no shell, so they work with and without Git Bash.

On every system, each command denied above, and `rein team quota` and `rein team calls` for a member, is denied in the
PowerShell tool too.

Outside a team, `rein --lead` is a guide to rein: it explains rein and offers `rein team` for real work,
without changing the project. rein adds no rules there, and the session keeps the permission mode you
chose.

## How the sessions talk and run

**How they talk.** Sessions use Claude Code's own session messaging (the `SendMessage` and `ListAgents`
tools), addressing each other by session name: `<run>-<member>` and `<run>-lead-01`. A message wakes
an idle session. The lead's system prompt is generated at start: it lists the members, their
session names and attach commands, plus a manual of rein's commands. To see every session's state,
context and cost while they work, use the [rein hub](hub.md#watching-the-team-the-rein-hub) above the
lead's prompt. A session whose turn ended while a command of its own still runs in the background shows as `idle`, there
and in `rein team status`. Members get a preamble with their teammates and the team's rules, and introduce
themselves to the lead when they start.

**The team's tools.** The lead and every member also get tools from rein: `team_status` and `read_board` show the
session's own team and its board, and `write_note` writes one of the [team notes](team-notes.md). There is nothing to set
up, and Claude Code asks no permission for them.

A member can also run on another coding agent: see [Members on opencode](opencode.md).

**Session defaults.** The lead and every member start with
[compaction at 400K](usage.md#context-window-compaction-at-400k) (a team can choose
other [windows](#compaction-window-per-session)). Only the lead starts with
[Remote Control](usage.md#remote-control): follow the team from claude.ai or the Claude app through it, and
reach a member's terminal with `rein team attach`. rein passes `REIN_AUTOCOMPACT` and
`CLAUDE_CODE_AUTO_COMPACT_WINDOW` (with `REIN_LANG`, `REIN_CLAUDE_BIN`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME` and
`PATH`) to the tmux sessions of the members and of the lead, so they see the same settings as the terminal you start
the team from. The lead's session also gets the editor's connection (`CLAUDE_CODE_SSE_PORT` and
`ENABLE_IDE_INTEGRATION`) and, on a terminal that says `COLORTERM=truecolor`, its full colours. A
variable that is not set there reaches the member unset, not with the value the tmux server holds. The account is the
exception: no address, key or Claude Code folder travels in the tmux command. Every member reads the folder the run
recorded, and takes every account variable out of its own process: see [A team's account](accounts.md#a-teams-account).
rein passes no other variable; anything else a member sees comes from the tmux server's own environment.

**Autonomy.** Every session runs in yolo mode by default and is told to work independently: members
finish tasks without asking for approval of intermediate steps, and the lead only stops for a
genuinely ambiguous requirement, a choice with real trade-offs, or before an irreversible action outside
the repository (push, deploy, publish). The lead asks you with Claude Code's AskUserQuestion tool
(two to four options, its recommendation first). Members never use that tool, because nobody watches
their terminals and the question would block them: they ask the lead with `SendMessage`, and it
asks you when the answer is yours to give. That gives several sessions free rein over the repository at once; use `--safe`
or `--mode <mode>` to change it for all of them, and run teams only in repositories you trust. In a mode that
asks, a session stops at each permission prompt until you answer it in that session's terminal. After two minutes the
lead tells you: see [When a member waits for an answer](hub.md#when-a-member-waits-for-an-answer).

## Starting a team: options and checks

**Options** for starting a team: `--members a,b,c`, `--name <team>`, `--lang <tag>`/`--pt`,
`--tier <t>` ([cost tier](usage.md#cost-tiers)), `--model <m>`, `--effort <e>`,
`--autocompact <w>` ([window](#compaction-window-per-session)), `--safe`/`--mode <m>`, `--no-worktrees`
([Where members work](worktrees.md#where-members-work-git-worktrees)), `--save <name>` (in a git project it saves in the repository's `.rein/teams`, with the
rest of the project's files; elsewhere, or when the project keeps its files outside the repository, in `~/.config/rein/teams`.
`--project` and `--user` choose the place, and work only with `--save`), and `--print-cmd` to see the commands without starting anything.
`--dynamic` makes a [dynamic team](team-lifecycle.md#dynamic-teams), with `--max`, `--allow` and
`--recruit-model`/`--recruit-effort`/`--recruit-autocompact`. `rein team
attach architect` and `rein team remove architect` work when only one active member has that persona.
Above five members rein warns about the token cost; for a dynamic team it warns only above a limit of
eight (see [Cost](team-lifecycle.md#dynamic-teams)). `--save` refuses to save a team that would not start.

**Changing a saved team.** `rein team edit <team>` writes a new cost tier, worktrees setting or member limit into the
team's file and starts nothing; the rest of the file stays. It takes the file `rein team <team>` would
start from, so the project's one comes before yours; with `--project` it refuses to fall back to yours.
It refuses to write a team that would not start. To change a team that is already running, use
`rein team set`.

```sh
rein team edit review --tier low
rein team edit review --no-worktrees       # --worktrees turns them on again
rein team edit review --max 5              # a dynamic team's member limit
```

**Changing a running team.** `rein team set` changes the cost tier, the worktrees or the member limit of a team that already
exists. Pass at least one of the three; `--run` picks the team as in `refresh`:

```sh
rein team set --tier low                  # every session takes the model and effort of the new tier
rein team set --no-worktrees              # members new to the team share your folder
rein team set --worktrees                 # members new to the team get a git worktree
rein team set --tier high --run shop-team-01
rein team set --max 12                    # a dynamic team's member limit
```

- **Tier.** Every session, removed members included, gets the model and effort its persona has in the new
  [tier](usage.md#cost-tiers). A value you chose (`--model`, `--effort`, the team file) stays. A session whose
  persona no longer exists keeps its values.
- **Restarts.** The members whose values changed restart as with `rein team refresh`, with the same
  conditions. A busy one takes the new values at its next restart: `rein team refresh <member>`, or
  `rein team refresh --all --force` to restart it now. One that is not running or was removed takes them when it starts,
  and is listed too; the lead at the next `rein team resume`. Recruits use the new tier from then on.
- **Worktrees.** The change is for members new to the team. The current ones stay where they are, with their
  worktrees and uncommitted work, and a removed one comes back to where it worked. `--worktrees` on a team
  that never had them takes the branch checked out in the team's folder as the base, and is refused where
  [worktrees cannot be used](worktrees.md#where-members-work-git-worktrees).
- **Member limit.** `--max` changes the limit of a [dynamic team](team-lifecycle.md#dynamic-teams) (any other team
  has none, and the command says so). It restarts nobody and counts from the next `rein team add`;
  `rein team status` shows the new number at once. A number under the active members is accepted: nobody is
  removed, and `add` refuses until there is room. The limit is your control over the lead, so **raising it takes
  your own terminal**: a Claude Code session, or a command with no terminal, can keep or lower it, and is told the
  command for you to run. `rein team edit --max` follows the same rule, and refuses a limit under the team's
  starting members. The lead's instructions keep the old number until `rein team resume`: tell it.
- **The lead** is not told: it keeps the instructions it started with until `rein team resume`. The lead
  runs `rein team set` only when you ask it to.

**See the commands first.** `--print-cmd` works when starting a team, with `rein team add` and with
`rein team resume`. It prints exactly what rein would run, from the same plan it would follow, and
records nothing. The one file it may write is `.rein/.gitignore`, so that the
[paths it names](project-files.md#where-rein-keeps-project-files) stay out of git. For each member, in a git repository: the `git worktree add` and `git worktree lock` commands that
give it a [worktree](worktrees.md#where-members-work-git-worktrees); then the `tmux new-session` command with the variables it passes, run in a
subshell that first `cd`s to the folder the session starts in (the worktree, or your folder without one), the
`tmux set-option` that keeps an exited pane visible, and a `#   which runs:` line with the member's
`claude` command; then the lead's: the tmux command of its session, what runs in it, and the attach (a lead that
runs in the terminal shows its `claude` command). Lines starting with `#` describe what rein would record.
The `-e` variables are the ones rein forwards, empty when not set in your shell: `XDG_STATE_HOME`, `XDG_CONFIG_HOME`,
`REIN_CLAUDE_BIN`, `REIN_LANG`, `REIN_AUTOCOMPACT`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW` and `PATH`. No account variable is
among them (see "Session defaults" above and [A team's account](accounts.md#a-teams-account)), so an address, an API key or a
token never appears there. Where rein would ask about an account your terminal exports, or stop, a `#` line says so.
For example, in a git repository (paths shortened, `-e` and `claude` flags abbreviated):

```text
$ rein team --members developer --name team --print-cmd
# record team run rein-team-01 in the team registry
# developer-01: its own git worktree on branch rein/rein-team-01/developer-01 from main
git -C ~/code/rein worktree add -b rein/rein-team-01/developer-01 ~/code/rein/.rein/worktrees/rein-team-01/developer-01 main
git -C ~/code/rein worktree lock --reason 'rein team rein-team-01' ~/code/rein/.rein/worktrees/rein-team-01/developer-01
# developer-01: tmux session rein-rein-team-01-developer-01
(cd ~/code/rein/.rein/worktrees/rein-team-01/developer-01 && tmux new-session -d -s rein-rein-team-01-developer-01 -x 200 -y 50 -e 'PATH=…' -- node …/dist/cli.js team member rein-team-01 developer-01)
tmux set-option -t =rein-rein-team-01-developer-01: remain-on-exit on
#   which runs: claude --dangerously-skip-permissions --append-system-prompt-file <developer persona + team preamble> --model sonnet --effort high --autocompact 400000 --name rein-team-01-developer-01 --mcp-config '{"mcpServers":{"rein-team-…":…}}' --settings '{…}' 'Introduce yourself to the lead (rein-team-01-lead-01) in one line with SendMessage, then wait for work.'
# make ~/.config/rein/projects/rein-3fa9c1e2
# make ~/.local/state/rein/teams/rein-team-01
# make ~/code/rein/.rein/runs/rein-team-01
# make ~/code/rein/.rein/specs
# write ~/code/rein/.rein/runs/rein-team-01/board.md, the task board, from …/templates/en/board.md
# lead: tmux session rein-rein-team-01-lead-01
(cd ~/code/rein && tmux new-session -d -s rein-rein-team-01-lead-01 -x 200 -y 50 -e 'PATH=…' … node …/dist/cli.js team lead-session rein-team-01 --first …)
#   which runs: claude --remote-control --dangerously-skip-permissions --append-system-prompt-file <lead persona + team> --model opus --effort medium --autocompact 400000 --name rein-team-01-lead-01 --mcp-config '{"mcpServers":{"rein-team-…":…}}' --settings <lead settings> --plugin-dir …/mods/rein-hub
# then, in this terminal:
tmux attach -t rein-rein-team-01-lead-01
```

Outside a git repository (or with `--no-worktrees`) the `git` lines are not there,
and the `cd` goes to your folder. Pasted in a shell, the lines leave you in the folder you were in, so a lead that
runs in the terminal runs there; a member whose folder is missing gets no session. On native Windows the lines are for
PowerShell instead: see [the printed commands](usage.md#options).

**Language.** The prompts of a team (the personas, the members' preamble, the lead's team prompt and the first message
each member gets) are English, which is what a model reads best. `--lang` sets the language the members answer in and
the language of what rein prints. It is picked the same way as in a single session (see
[`--lang`](usage.md#usage)), so `--lang pt` gives you the whole team in Portuguese.

**Model and effort per session.** Without `--model`/`--effort`, each session runs on what its persona has
in the team's [cost tier](usage.md#cost-tiers). In `medium`, the default,
`rein team --members developer,reviewer` gives the lead and the reviewer opus·medium and the developer sonnet·high. `--model opus` puts every session on opus and leaves each persona's effort
(the developer gets opus·high). For each field, a member's value in the team file wins over the team's,
which wins over the persona's ([precedence](usage.md#model-and-effort)). rein resolves the values when it creates
each session and records them in the run. `rein team status` shows them in a `model·effort` column
(`-` when nothing was recorded), and the [hub](hub.md#watching-the-team-the-rein-hub) and `resume` use them too,
so editing a persona's frontmatter does not change a running team:

```text
Team imgx-review-01 in /home/me/imgx
  tier medium
  lead          imgx-review-01-lead-01         opus·medium  idle      rein team attach lead --run imgx-review-01
  developer-01  imgx-review-01-developer-01    sonnet·high  busy      tmux attach -t rein-imgx-review-01-developer-01
  reviewer-01   imgx-review-01-reviewer-01     opus·medium  idle      tmux attach -t rein-imgx-review-01-reviewer-01
```

`--save` saves only what you typed, not the persona defaults.

## The quota limit

A subscription has a share of use for each window of time: the last 5 hours (`5h`) and the last 7 days (`7d`).
A team can use it up fast. `--quota` gives the team a limit for each window, in percent of the share:
`5h=80,7d=60` for one per window, or `80` for both. rein measures the use as the team works and tells you where
it stands, asks the members to save their work when the team nears the limit, and stops the team before it reaches it.

```sh
rein team --members developer,reviewer --quota 5h=80,7d=60
rein team quota
rein team quota --limit 5h=70
```

- **Steps.** Under each limit sit three steps: a warning 10 points under it, a checkpoint 5 under and a stop 2 under
  (80 gives 70, 75 and 78). `--quota-margins 10,5,2` changes the distances; `--quota-margins 7d=15,8,3` changes one window.
  `--quota-resume auto|manual` says what comes after a stop: `auto` (the default) resumes by itself at the reset, and `manual` waits for `--continue` (both below).
- **How it measures.** Each session shows a status line that keeps the numbers Claude Code gives it (the share of
  each window and when it resets) in a file of the team's run folder. It shows `quota 5h 62/80 · 7d 31/60`,
  or your own status line when your Claude Code folder has one. The status line of the project is turned off while the limit is on,
  and rein says so at the start. A team with no limit has no status line of ours, no file and no setting.
  On native Windows the line starts with the `node` of your `PATH`, so that Git Bash and PowerShell read it the same.
  A team with a limit does not start or resume when the path of rein, of its state folder or of the Claude Code folder
  has a quote or a control character. Without Git Bash, your own status line is not shown; the meter still measures.
- **The team's level** is the highest of the windows, from the highest reading of the last ten minutes. A level
  shown from the checkpoint level up is kept: it does not fall because a reading is late or missing, or when the window resets, only when you
  go on (`--continue`) or change the limit or the margins. A window that climbs fast counts two minutes ahead.
  The warning level goes down by the numbers.
  `rein team status` shows the line, and `rein team quota` shows each window, its steps and any file it ignored.
- **Warnings.** Every rein process of the team (the lead's and each member's) checks the readings every 15 seconds.
  When the level goes up (warning, checkpoint, stop), the lead's tmux pane shows one message, once per level (only when the lead runs inside tmux; otherwise see `status` and the hub).
  After 10 minutes with no fresh reading it says so once: the limit is not being measured. `rein team status` names a
  process that stopped checking, and `rein team resume` tells the level a team is at when it is not within the limit.
- **The checkpoint.** At the checkpoint level a hook (`PostToolBatch`, in every session's settings) tells each member, once in each stretch of that level, to write what
  it did, what is left and where it stopped to `<run>/quota/checkpoints/<member>.md`, and to stop. When every member is idle with a
  checkpoint newer than the level (a member already idle counts), the team is `checkpointed` (work saved): it stays idle until you go on.
  `rein team quota` shows the first 500 characters of each checkpoint; only you read them, they are not given to a model.
- **The stop.** At the stop level the same hook ends the turn of every member at its next batch of model calls. Two minutes later, the lead's
  process closes the sessions of the members still working. The hook reads a small file, `<run>/quota/state.json`, that every rein process
  keeps; a file deleted or edited is written again and `rein team quota` says so. Members are denied editing it and running `rein team quota` (permission rules); the rule that holds is that a session cannot loosen the limit, and a changed file is written again.
  A team with `disableAllHooks` in your settings (yours, the project's or the managed one) does not start or resume with a limit: the hooks are what stop it.
- **Going on.** `rein team quota --continue` (from another terminal: the `!` shortcut of Claude Code does not work for it) wakes the members:
  each one's own process types a fixed line into its idle session. From the stop level, every window must be below its checkpoint line,
  or the command says which one is not (`--limit 7d=70 --continue` raises it and goes on together). From the checkpoint levels the team stays `checkpointed`.
  A change of the limit or the margins that lowers the level goes on the same way, and so does `--off`. The lead is not woken: you are there.
- **Resuming by itself.** By default (`--resume auto`) the team goes on when the windows that stopped it reset, with no one there. The lead's
  process does it (a member's, if the lead's is not checking: silent for a minute, or opened before the team had a limit) when all of this holds: every window at the checkpoint level or above has
  reset; the wait from the stop to the last of those resets is at most `--max-wait-hours` (6; exactly 6 resumes); fewer than `--max-resumes` (2) automatic
  resumes were done; the last one was more than 30 minutes ago; a rein process is up. The notice at the stop says "will resume at 14:10" or
  "stays stopped: the wait for the reset is longer than --max-wait-hours". The first reading after the reset is not trusted as zero: a team still high stops again,
  and that counts as a resume. A team that you stopped with `rein team stop` does not come back this way: at the reset its level goes down, for a lead that
  you left open, and no member is started or woken. `rein team resume` brings it back. If one condition fails, nothing frees the team: the level stays, the hook goes on blocking, and the pane notice, `rein team status`
  and `rein team quota` say which condition (manual resume, resumes used up, less than 30 minutes, wait too long), or that the window has reset and no rein process resumed the team. Only `--continue` (or `--off`) frees it; a person at a terminal who runs `--continue`, a new limit or `--resume` counts the automatic resumes from zero
  (from inside a Claude Code session or with no terminal the change is written but the count is kept, so no session can renew the resumes). `--resume manual` and `--off` also stop the wait. Members whose session was closed (the hard brake, a restart) are started by the
  lead's process, as `rein team resume` does, also when a member's process resumed the team; if that would ask a question (the account, the network, a folder to trust), it starts nobody and says to run `rein team resume`.
  With no lead checking, the notice of the resume names the members that stay closed and says to run `rein team resume`.
  If a member's input box is not empty or its editor mode is vim, the line that wakes it is not typed (a person's text is never mixed with it): the member stays idle and
  the team is not stopped, but nothing is silent: `rein team status` and `rein team quota` say "member not woken: <member>: its input box is not empty" (or vim mode, a closed window, or a line typed but not sent) with the time, and
  the lead's pane says so once per member and wake, with what to run: `rein team attach <member>` and type there, or `rein team quota --continue` to try again.
- **In the menu.** The new-team menu has the limit in the advanced options (`5h=80,7d=60`; empty for none). The menu of a team to resume shows
  "Go on after the quota stop" while the team is held, which is `rein team quota --continue`.
  The hub shows `team 5h 44/80% · 7d 37/60%` in its top line, at the stop level when its window resets, and after that why the team is still held.
- **Changing it.** `rein team quota [<run>]` takes `--limit`, `--margins`, `--resume`, `--max-resumes`,
  `--max-wait-hours`, `--off` and `--continue`. A session of Claude Code, or a command with no terminal to answer in, can tighten the limit but
  cannot loosen it (a higher limit, no limit for a window, smaller margins, more resumes, `--off`, `--continue`): run those yourself in a terminal.
  A limit given to a team that had none takes hold when the sessions restart: `rein team refresh --all`, and `rein team resume` for the lead.
- **Accounts.** The shares come with a subscription account (claude.ai). An account with an API key gives none, and
  the team shows `no reading yet`.
- **A team file** can hold the same as a `quota` object: `"quota": { "limits": { "5h": 80, "7d": 60 }, "margins": [10, 5, 2] }`.
  The start prints the limits in force before a session opens.

## The model-call limit of a turn

A model can loop inside one prompt: the same call, the same failure, for hundreds of calls, and no turn ever ends.
Every session of a team counts its model calls (the rounds of the agent) in the turn it is in (a turn is what one prompt starts), and rein acts at two numbers.
A batch of tools run in parallel is one call, and a subagent's calls are not counted:

- **Warning, at 100 calls.** The session is told once, in that turn, to check that it is not in a loop.
- **Stop, at 200 calls.** A **member** is told, in rein's fixed words, to stop and write the lead (`SendMessage`) what it tried, what failed and why
  it thinks it is stuck, and not to repeat the same approach. For the rest of that turn only messages go through; any other tool call ends the turn.
  The lead receives the message like any other and decides: another approach, another member, or a question to you.
  rein also says so once in the lead's pane, in case the member could not write. The **lead** (which has nobody above it) ends its turn at once,
  with the words "stop and tell the user what you tried and why you are stuck"; send it a message to go on.
- **A new turn counts from zero.** Nobody has to release a member or the lead.
- **Three stops in a row** of the same member, with no turn in between that stayed under the stop, pause it: in its next turn the first batch of model calls that is not only messages ends the turn, so it can only write
  to the lead. The pane, `rein team status` and the hub tell you, so you look at what it is doing. The turn after that is free.
- **Seeing it.** `rein team status` and `rein team calls` show the numbers and who passed the stop; the hub's top line names them
  (`model calls dev-01 over the stop · dev-02 paused`).
- **Changing it.** `rein team calls [<run>] --max-model-calls warn=100,stop=200` (either number alone changes only that one), `off` to turn it off,
  or `--max-model-calls` when you start a team; a team file holds `"modelCalls": { "warn": 100, "stop": 200 }` or `{ "off": true }`. A session of Claude Code, or a command
  with no terminal to answer in, can tighten the limit but cannot loosen it (a higher number, `off`): run those yourself in a terminal.
  The limit holds in sessions that are already open, from their next batch of calls.
- **Apart from the quota.** The two limits are independent: one never releases the other. A member held by the quota stop is not
  released by a new turn, and a member over the model-call stop is not stopped by the quota.
- **The limit of the hook.** The counters are files of rein's. A member's settings deny it editing them and running `rein team calls`,
  but a deny rule is not a wall: it stops a confused agent, not one set on getting around it.

## How work flows

The lead holds the gates, and the inner loop runs between the members, so the lead gets outcomes, not
relays. The team's text for this is `blocks/<lang>/team-workflow.md`; it goes into the lead's prompt and
every member's preamble.

![Diagram: the lead sends a task to the developer, the reviewer checks the commit, and devops merges it](../images/how-a-team-works.en.svg)

- **The brief.** Besides the goal, context, constraints and done checks, the lead's brief names the
  **Task** (the board ID; every message about it starts with it), **Verify by** (the reviewer, tester or
  security, or "lead" for trivial work) and **Integrate by** (a devops session, or "none").
- **The loop.**
  1. The author sends "ready at `<id>`" to its verifiers and the lead.
  2. A verifier sends findings, each marked blocking or not, to the author. The author fixes the blocking
     ones and sends "ready" with a new id, or disputes.
  3. When no blocking finding is open, every verifier sends the lead "verified at `<id>`" with the evidence.
  4. The lead sends devops "integrate `<task>` at `<id>`, approved", with your approval for a push or a
     publish when one is needed. That is the go: devops does not ask again.
  5. Devops merges and reports the commit, the checks it ran and what was pushed. The task is done here.
- **The id** is the commit hash on the author's branch with worktrees, and a fingerprint of the diff with the
  list of changed files without them, so everyone checks the same thing.
- **Escalation.** A dispute, or a third round on one task, goes to the lead. The lead nudges a member that
  went quiet (`rein team status` shows who is idle) and tells everyone when a member is removed or a task is
  cancelled.
- **The board.** When there is a pm, each brief, "ready", "findings sent", "verified" and "integrated"
  also sends it one line, and it updates the board from them.

## Compaction window per session

Each session of a team has its own auto-compact window. The first of these that is set wins:

1. the session's own: `autocompact` in a member (or in `lead`) of the team file, the menu's advanced
   options, or `rein team add <persona> --autocompact <window>`;
2. for a recruit, the recruits': `rein team --dynamic --recruit-autocompact <window>`, the menu's advanced
   options, or `dynamic.autocompact` in the team file;
3. the team's, for everyone: `rein team --autocompact <window>`, the menu, or `autocompact` in the team file;
4. `REIN_AUTOCOMPACT`;
5. `400000`.

A window is tokens from 100k (`200000`, `500k`, `1M`), `auto`, or `off`, which passes no `--autocompact` and
leaves it to Claude Code. Anything else is refused, with the accepted formats, before anything starts. rein
records each session's window in the run when it creates the session, so `resume` and `refresh` keep it even
if `REIN_AUTOCOMPACT` changed since. To change a member's, remove it and bring it back with
`rein team add <member> --autocompact <window>`; changing the lead's means starting a new team.

## Where teams are stored

**Your repository stays clean.** Team definitions are saved outside it by default and running teams are
tracked in your state folder:

| What | Where |
| --- | --- |
| Saved team, in a git project (default there) | `.rein/teams/<name>.json` in the project |
| Saved team, elsewhere, or with `--user` | `~/.config/rein/teams/<name>.json` |
| Running team | `~/.local/state/rein/teams/<run>.json` (`$XDG_STATE_HOME`) |
| A team's task board | `.rein/runs/<run>/` (the default in a git project), or `~/.local/state/rein/teams/<run>/` when the project [keeps its files outside the repository](project-files.md#where-rein-keeps-project-files) |
| A project's short specs | `.rein/specs/` ([in git if you choose](project-files.md#specs-in-git)), or `~/.config/rein/projects/<key>/specs/` when it keeps its files outside |
| A project's [research reports](project-files.md#research-reports) | `.rein/research/`, or `~/.config/rein/projects/<key>/research/` when it keeps its files outside |
| A project's [team notes](team-notes.md) | `.rein/memory/`, or `~/.config/rein/projects/<key>/memory/` when it keeps its files outside |
| The members' worktrees | `.rein/worktrees/<run>/` in the project, `~/rein/<project>/worktrees/<run>/` when [that cannot be used](worktrees.md#the-default-place), or [the place you choose](worktrees.md#choosing-where-worktrees-go) |
| Each session's compaction window and [context](project-context.md#project-context), for `status` and the hub | `~/.local/state/rein/teams/<run>/sessions/<session>.json` |

These records stay after a team stops, so `resume` can bring it back. To delete old ones, see
[Deleting old runs](team-lifecycle.md#deleting-old-runs).

**Records from other rein versions.** A team's record carries a `schemaVersion`, and rein reads as a team only the
version it writes, 7. A run with a lower one is from an older rein: `status` and `list` name it, [`rein team
prune`](team-lifecycle.md#deleting-old-runs) deletes it, and every other command refuses it with `run <run> is from
an older rein (record version N): close any tmux session it left by hand (tmux ls), then rein team prune <run>`.
`prune` leaves such a run's worktrees, branches and folder in `.rein/runs/`, and names what is there. Finish or stop running teams before
upgrading. A record written by a newer rein is read-only: `status` and `list` show it, `stop` stops its sessions
without changing the record and says `rein: run <run> was written by a newer rein; stopped its sessions without
updating the record`, and commands that change it (`add`, `remove`, `resume`) fail with `run <run> was written by a
newer rein; upgrade rein`.

**Session hosts.** Each member's record names where its session runs, as `host: {kind, id}`. Today the only host
is tmux. If a record names a host this rein does not have (from a newer rein), `status` shows that member as `unknown
(<id>: session host <kind> is not available in this rein)`; `stop` warns and stops the other members, and `remove`
warns and still drops the member from the team;
`attach` and bringing the member back with `add` refuse; and `resume` leaves the member as it is and
reopens the lead.

## The team file

A team file looks like this; a member's `model` or `effort` overrides the team's, and both override the
persona's. The lead is always the `lead` persona: the optional `lead` object holds only its `model`,
`effort` and `autocompact`. `autocompact` ([window](#compaction-window-per-session)) is also valid for the
team, a member and `dynamic`. `tier` ([cost tier](usage.md#cost-tiers)) is the team's: `low`, `medium` or `high`;
a `model` or `effort` set anywhere in the file wins over it.

```json
{
  "lead": { "model": "opus" },
  "members": [
    { "name": "architect-01", "persona": "architect" },
    { "name": "reviewer-01", "persona": "reviewer", "model": "sonnet", "effort": "high" }
  ],
  "lang": "en",
  "model": "opus",
  "autocompact": "500k"
}
```

A [dynamic team](team-lifecycle.md#dynamic-teams) adds a `dynamic` object, and its `members` can be empty. Every field of
`dynamic` is optional (`{}` means the defaults: up to 8 active members, any persona, recruits on the
team's model and effort, else their persona's):

```json
{
  "lead": { "model": "opus" },
  "members": [],
  "dynamic": { "max": 4, "allow": ["developer", "reviewer", "tester"], "model": "sonnet", "effort": "medium" }
}
```

A team file with a `coordinator` key, or with a `persona` in `lead`, is invalid: `A team cannot choose
its leader: the lead always leads. Keep only lead: { model, effort, autocompact }.` (`rein team list` shows it as
`invalid`).

## Requirements and limits

- tmux. On Windows, teams run in WSL. A dynamic team without tmux still opens its lead, after a warning that
  the lead cannot recruit members.
- A tmux built for native Windows garbles accented letters and other alphabets. The project's folder and the
  members' worktrees may have them. A member cannot start when your Windows user folder, the folders of rein or
  Node, or a profile file of a member has them in its path: rein says which path, and starts nothing.
- In PowerShell, write a list in quotes: `rein team --members 'developer,reviewer' --quota '5h=80,7d=60'`.
  Without them PowerShell hands rein `developer reviewer`, with a space, which rein reads as the same list.
- Claude Code must already trust the folder, because background members cannot answer the trust prompt.
  In a git repository it is the repository's root that counts (worktrees and subfolders follow it; a
  trusted parent folder does not); outside git, the folder or a parent. If it isn't trusted, run
  `claude` at that root once and accept the prompt.
- Ending the lead does not stop the members (their work may be half done); rein prints the
  `rein team stop` command. To reopen the lead later, use [`rein team resume`](team-lifecycle.md#resuming-a-team).
  Leaving a lead that runs in tmux ends nothing: see [Where the lead runs](#where-the-lead-runs).
- With [worktrees](worktrees.md#where-members-work-git-worktrees) off (`--no-worktrees`, or outside git), members share one
  working tree, so the lead keeps two members off the same files.
- `rein team add` refuses a member whose tmux session name (`rein-<run>-<member>`) is already taken by
  another tmux session: `A tmux session named <name> already exists, so <member> was not added. Close it
  (tmux kill-session -t =<name>) and run the command again.`
- Teams depend on Claude Code's session messaging between local interactive sessions.
