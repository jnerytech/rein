# Where rein keeps project files

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/project-files.md)

**On this page**

- [What never moves](#what-never-moves)
- [Ignored until you choose](#ignored-until-you-choose)
- [Sharing `.rein/` through git](#sharing-rein-through-git)
- [In a setup](#in-a-setup)
- [Choosing the mode](#choosing-the-mode)
- [Git and `.rein/`](#git-and-rein)
- [Research reports](#research-reports)
- [Specs in git](#specs-in-git)
- [One board per team, or per project](#one-board-per-team-or-per-project)
- [Context in `repo` mode](#context-in-repo-mode)
- [Before `git clean`](#before-git-clean)
- [What rein creates in `.rein/`, and whether git sees it](#what-rein-creates-in-rein-and-whether-git-sees-it)

In a git project rein keeps what it stores for the project in `.rein/` in the repository (`repo`), and git
ignores that folder until you choose otherwise. Outside git, or when the project asks for it, rein keeps the
files outside the repository (`external`):

| File | `repo` (default in git) | `external` |
| --- | --- | --- |
| Your context for this project | `.rein/personas/en/` | `~/.config/rein/projects/<key>/personas/en/` |
| The personas of this project | `.rein/personas/<lang>/` | `~/.config/rein/projects/<key>/personas/<lang>/` |
| The architect's ADRs, when the project keeps none of its own | `.rein/adr/` | `~/.config/rein/projects/<key>/adr/` |
| A team's task board | `.rein/runs/<run>/board.md` | `~/.local/state/rein/teams/<run>/board.md` |
| The [project's board](#one-board-per-team-or-per-project), when its teams share one | `.rein/board/board.md` | `~/.config/rein/projects/<key>/board/board.md` |
| The project's short specs, shared by its teams | `.rein/specs/` | `~/.config/rein/projects/<key>/specs/` |
| The [researcher's reports](#research-reports), shared by its teams and sessions | `.rein/research/` | `~/.config/rein/projects/<key>/research/` |
| The [team notes](team-notes.md), shared by its teams | `.rein/memory/` | `~/.config/rein/projects/<key>/memory/` |
| The boards of [pruned runs](team-lifecycle.md#deleting-old-runs) | `.rein/boards/<run>.md` | `~/.config/rein/projects/<key>/boards/<run>.md` |
| Your [saved teams](teams.md#where-teams-are-stored), in a git project | `.rein/teams/` | `~/.config/rein/teams/` |
| Your [board and spec templates](teams.md#the-lead-only-coordinates), if you add them | `.rein/templates/` | `.rein/templates/` |

A project that keeps its ADRs in `docs/adr/` keeps using that folder in both modes.

## What never moves

A team's record, lock and session files and `projects/<key>/project.json` stay outside the repository in both
modes. They hold machine state, paths and what you have chosen and already seen. Your preferences, the record of
the facts you accepted and what rein keeps about reviews stay there too. The members' worktrees have a
[choice of their own](worktrees.md#choosing-where-worktrees-go), and switching the mode does not move them. They are
outside the repository unless you choose `.rein/worktrees/`.

## Ignored until you choose

Before anything is written in `.rein/`, when a session opens there or rein
saves a file, rein writes `.rein/.gitignore` (first line `# Written by rein`, then `*`). The file ignores
itself too, so it stays on your machine. An ignored `.rein/` is missing from worktrees, so members read the
context, personas and saved teams of the main checkout, and the architect saves ADRs there.

## Sharing `.rein/` through git

`rein project store --no-gitignore` removes that file and records, on this
machine, that you track `.rein/`; rein does not write it back. When a team starts in a project with no context,
rein asks you once, before the guided session, whether git should track `.rein/`; the default is no.

**Private files stay private.** The context and the personas rein keeps outside the repository may be private on
purpose (`rein context edit <all|persona> --project`, `rein persona new --project`), so where git would see them in
`.rein/`, they move only on your yes. `rein project store repo`, and the **Project settings** menu, name the files
and ask first; with no terminal, or from inside a session, they leave them and say so. ADRs move as usual.
`rein context promote <all|persona>` shares one context file on purpose. A file that stayed outside is offered again
the next time you run `rein project store repo`, also one that an earlier switch left there. Context and personas that
are in `.rein/` already and that git does not track yet are named by `--no-gitignore`: the next commit takes them.

**A key, or a value of your `.env`.** rein never makes git see a file that holds what looks like a key, or a value of
the project's `.env` or `.env.local`: your next `git add` would take it. One kept outside stays outside, and is named
with its line. One that is in `.rein/` already stops `rein project store repo`, `--no-gitignore` and `--specs tracked`,
naming the file and the line, never the value; nothing changes until you take it out. What git sees already is not
touched. A `rein project store` that a session runs looks for keys only.

The memory's facts, archived ones too, are asked about in the same question, with the line of anything personal. A fact that stays outside does not load until it is moved:
`rein memory status` says how many there are. Bring them with `rein project store repo` in a terminal, or read them
where they are with `rein project store external`.

**A repository that already tracks `.rein/`.** A clone has made no choice, so rein keeps your context and
ADRs in `~/.config/rein/projects/<key>/`, prints one line saying so, and leaves the repository's files as
they are. A repository cannot choose for you: run `rein project store --no-gitignore` to work in its `.rein/`.

## In a setup

A [setup with Claude](usage.md#interactive-mode) asks where rein's files live, one of three:

| Choice | In the plan | What it means |
|---|---|---|
| In the repository, in git | `files: repo`, `git: yes`, `specs: yes` | The team, instructions, decisions, specs and reviewed facts go with the code: whoever can read the repository reads them |
| In the project's folder, hidden from git | `files: repo`, `git: no` | Only on this machine, in `.rein/`; deleted with the folder, and not in a clone |
| Outside the project | `files: private` | Only on this machine, in `~/.config/rein/projects/<key>/`; nothing in the project's folder shows it |

The first is suggested. Outside a git repository there is only the third. Task boards, session notes and research
reports stay out of git in all three.

The screen of the plan always says which one holds and the folder, also when the plan changes nothing there. Before your
yes it names every file git will see: what the plan writes, what it moves, and what is in `.rein/` already and becomes
visible. It also says:

- A file with a key or a value of your `.env`, as above: the setup cannot be applied while one is in `.rein/` or in a
  text of the plan.
- The lines with something personal, such as an e-mail address.
- The lines of a text that are the same as in a text outside the project (a `CLAUDE.md`, `AGENTS.md` or rules in a
  folder above, or your own), since those may belong to another client. Claude may have put them in other words, which
  rein cannot see.
- A saved team of yours with the same name, which stays where it is.

Private files already left outside a project that is in git are asked about again.

### The commit

Where git will see files, a second answer also commits them on the branch that is checked out: "Apply it, commit these 4
files on main, and start the team". It is a commit of yours, with your hooks and your signature (`--no-verify` is never
passed), and the message "Set up rein for this project". rein never pushes.

- It has the files the screen names, by name, and the copies the plan brings for everyone. What you had staged stays
  staged and out of it.
- A named file that git tracks and that already had changes of yours not committed stays out, and the screen says so. So
  does one that got a key or a value of `.env` after you read the screen.
- A file of instructions that git does not have yet, and that the plan rewrites, is shown whole.
- rein makes no commit with no branch checked out, during a merge or a rebase, with no name or e-mail set in git, with a
  `.env` it cannot read, or from a worktree. The screen says which.
- It comes after everything is written and before the team starts, whose members work from the last commit. If git
  refuses it, the files stay written, the index is left as it was, you see git's reason, and the start goes on. git has
  two minutes.

### A team that is running

To change where the files are, no team of the project can be running. From `rein` or `rein setup` the screen says
"Stops the team app-build first", and rein stops it, as `rein team stop` does, only after your yes. Its conversations stay: rein
says the `rein team resume` line to go on with it. "Decide later" stops nothing. In a `/restart` or a
`rein team resume`, a running team that stands in the way is said, and nothing is stopped.

## Choosing the mode

It is the `storage` key of `.rein/config.json`: `"repo"` or `"external"`. A missing
file or key means `repo` in git and `external` outside it.

- `rein project store` shows the mode, whether git ignores `.rein/`, the specs and board settings, [where worktrees go](worktrees.md#choosing-where-worktrees-go) and what each place holds.
  `rein project store repo` or `rein project store external` moves the files. It then says what moved, what git
  sees now, how to review and commit it, and how to undo.
  `--gitignore` writes `.rein/.gitignore` again, and `--no-gitignore` removes it. rein only removes a file
  it wrote, and never edits your own `.gitignore`.
- The **Project settings** item of the first menu step shows the mode, the ignore state, whether git tracks
  the [specs](#specs-in-git) and which [board](#one-board-per-team-or-per-project) teams get; Enter changes
  the one you pick. When the only ignore rule is on this machine, it says so and offers to write
  `.rein/.gitignore`. It is not shown outside a project.

Switching moves the context, the project's personas, the ADRs, the specs, the team notes, the research reports, the archived boards and the project's board: it copies each file, checks the
copy and only then deletes the original. A persona that git tracks stays in the repository. It refuses and moves nothing when a file is already at the
destination (merging two files is a hand edit), and while another team of the project is running (`rein team
stop <run>` first). The lead may ask for a switch from inside its own team: the specs, the team notes, the research reports and the project's board
then stay until you run the command again with the team stopped. A team started before a switch keeps its own board and specs where they were.
The [logs](logs.md) do not move.
rein also refuses to write through a symbolic link under `.rein/`, and never reads a
context file, persona or team of `.rein/` through one (it skips the file and says why), because a repository
can commit a link that points at a private file.

## Git and `.rein/`

While ignored, the whole `.rein/` is left out, including saved teams, personas and templates. A
file that git already tracks stays tracked: `--gitignore` lists them and tells you to run
`git rm -r --cached .rein`; rein does not change your index. The team boards in `.rein/runs/` and
`.rein/boards/`, the project's board in `.rein/board/`, the team notes in `.rein/memory/`, the research reports in `.rein/research/` and the specs in `.rein/specs/`
([unless you track them](#specs-in-git)) have their own `.gitignore`: git leaves them out, tracked
`.rein/` or not. The one exception is the [reviewed facts of the memory](team-notes.md#facts-and-git), which git sees
where it sees `.rein/`; `--no-gitignore` then names those that hold something personal. A folder of these that has no
`.gitignore` gets rein's before `.rein/` is shown. If a repository ships a `.gitignore` there that lets files through, rein keeps those files in your private
folders and says so.

## Research reports

The [researcher](personas.md) writes each report in the project's research folder, as `YYYY-MM-DD-<subject>.md`:
the question, the short answer, the findings with their sources and dates, and what was not verified. It is the
one file the persona writes. rein makes the folder and its `.gitignore` when a session opens with the researcher,
and tells a team's lead and members where it is. git never sees it, and `rein project store` says where it is and
how many files it holds. Files a repository committed there stay where they are when you switch modes. An
opencode member cannot write there, so it gives its report in its message.

## Specs in git

git does not see the specs until you ask: `rein project store --specs tracked` has git track `.rein/specs/`,
while the rest of `.rein/` stays as it is, and `--specs ignored` goes back. It takes two things, so a
repository cannot choose for you: `"specs": "tracked"` in `.rein/config.json` and your choice on this
machine. The command records both, as does `Specs in git` in **Project settings**. It is refused outside git, in `external` mode, while another team of the
project is running, and when a rule you wrote hides `.rein/`: rein names the rule and changes nothing.

rein makes git see them by adding `!specs/` to its own `.rein/.gitignore` and deleting its
`.rein/specs/.gitignore`. It never edits a `.gitignore` without its `# Written by rein` first line.

In a team, the pm commits each spec when it is ready, in the main checkout and only that file, so the base
branch can move while members work. Committed specs do not count as a repository that tracks `.rein/`.
Going back to `ignored`, or switching to `external`, leaves them in git's index: run
`git rm --cached -r .rein/specs` and commit.

## One board per team, or per project

By default each team has its own task board. `rein project store --board project` makes the project's teams
share one instead: it stays across runs, task and decision IDs continue, and pruning a run keeps it.
`--board run` goes back, and **Project settings** switches it too. It is the `board` key of `.rein/config.json`, and it applies to the teams started
from then on. It is refused while another team of the project is running.

Only one running team uses the project's board at a time:

- A team started while another is on it gets a board of its own, and rein says which and where. The start is
  not blocked.
- Resuming a team that had the project's board, while another is on it, is refused: stop that one first.

## Context in `repo` mode

The lead writes no context: its settings refuse an edit of the persona folders. A guided session (`rein context new`)
writes the files where `rein project store` says they go, and rein asks you to keep each one. When git tracks `.rein/`,
review the files before you commit them.

## Before `git clean`

Do not run `git clean -x` in the main checkout while you use `.rein/`: it deletes the ignored context,
ADRs, boards, team notes, research reports and specs there, and with `-ff` the [worktrees in `.rein/worktrees/`](worktrees.md#choosing-where-worktrees-go),
with the work in them. `rein team prune` deletes a run's folder in `.rein/runs/` with the run; specs and
archived boards stay.

## What rein creates in `.rein/`, and whether git sees it

Git sees none of it by default. In a git repository, rein also writes a few files in `.claude/`: see
[the memory files in your repository](team-notes.md#the-memory-files-in-your-repository).
For `.rein/`: rein writes `.rein/.gitignore` (which ignores everything in the folder) before it
makes the first file there, so a folder that appears later, such as `personas/`, is covered too. A test makes each
of these in a new git repository and checks that `git status` is empty and that git names a `.gitignore` of `.rein/` as the rule.

| What | Made by | Where | Git sees it |
| --- | --- | --- | --- |
| Context of the project | `rein context new`, `edit`, `promote` | `.rein/personas/en/` (`repo` mode, or `--repo`) | No |
| Your private context for the project | `rein context new --project`, `edit --project` | `~/.config/rein/projects/<key>/personas/en/` | Not in the repository |
| Personas of the project | `rein persona new --repo` (or without a flag in `repo` mode), `rein --persona-creator` | `.rein/personas/<lang>/` | No |
| Your private personas for the project | `rein persona new --project` (or without a flag in `external` mode) | `~/.config/rein/projects/<key>/personas/<lang>/` | Not in the repository |
| Saved teams of the project | `rein team ... --save --project` | `.rein/teams/` | No |
| ADRs of the architect | the architect persona | `.rein/adr/` (`repo` mode) | No |
| [Team notes](team-notes.md) and their index | `write_note`, `rein note` | `.rein/memory/`, with its own `.gitignore` (`repo` mode) | No |
| [Reviewed facts](team-notes.md#facts-and-their-review) and their index | [`rein memory curate`](team-notes.md#facts-and-their-review), also by itself | `.rein/memory/facts/`, `archive/` and `INDEX.md` (`repo` mode) | Only when you track `.rein/` |
| [Research reports](#research-reports) | a researcher session | `.rein/research/`, with its own `.gitignore` (`repo` mode) | No |
| Specs, project board, archived boards | a team's lead, `rein team prune` | `.rein/specs/`, `.rein/board/`, `.rein/boards/`: each also has a `.gitignore` of its own | No |
| A run's task board | `rein team` | `.rein/runs/<run>/` (`repo` mode), with its own `.gitignore` | No |
| Board and spec templates | you | `.rein/templates/` in both modes | No |
| The members' worktrees, [unless they go elsewhere](worktrees.md#the-default-place) | `rein team` | `.rein/worktrees/`, with its own `.gitignore` | No |
| The storage choice | `rein project store` | `.rein/config.json` | No, unless your repository tracks it |
| [Logs](logs.md) | `rein` commands and sessions | `.rein/logs/` (`repo` mode), with its own `.gitignore` | No |

In `external` mode the templates and teams of the project stay in `.rein/`, so rein still writes
`.rein/.gitignore` when a session starts in a project that has a `.rein/`. Outside git there is
nothing to ignore. Two cases show in git on purpose: you chose to track `.rein/` (`rein project store --no-gitignore`),
and the specs when you chose to have git track them.
