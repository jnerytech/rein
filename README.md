# rein

[![npm](https://img.shields.io/npm/v/@jnerytech/rein)](https://www.npmjs.com/package/@jnerytech/rein)
[![license](https://img.shields.io/npm/l/@jnerytech/rein)](LICENSE)
[![coverage](https://sonarcloud.io/api/project_badges/measure?project=jnerytech_rein&metric=coverage)](https://sonarcloud.io/project/overview?id=jnerytech_rein)

English · [Português (Brasil)](docs/pt-BR/README.md)

Start a team of [Claude Code](https://claude.com/claude-code) sessions that work together: a **lead** you talk to,
which plans and delegates, and **members** in the background, each with a persona: written instructions for one role, such as developer or
reviewer. A developer works in its own git worktree, so nobody steps on anybody's files. Or start one session with a persona.

## Get started

With [Claude Code](https://docs.claude.com/en/docs/claude-code/setup) 2.1.275 or later signed in, open it in your project and type:

```text
/plugin install rein --marketplace jnerytech/rein
/rein:setup
```

The first line asks to add the source of the plugin (`y`) and where to install it (Enter means for you). Then Claude:

1. looks at what your machine has and offers to install what is missing, one yes for each;
2. reads the project and its history, and asks a few questions, each with a suggestion;
3. drafts the setup with you. Type `/exit`, then `rein`: it shows the plan, and nothing changes until you confirm it.

With npm instead, run `rein`: it offers once to add `/rein:setup` to Claude Code, and in a project with no instructions yet the first row of the menu sets it up.

```sh
npm install -g @jnerytech/rein
rein
```

![A lead delegated a task to its developer: one line above the prompt counts the team's members, the busy ones and the cost](https://raw.githubusercontent.com/jnerytech/rein/main/docs/images/team-delegated.en.svg)

The line above the lead's prompt is the [rein hub](docs/en/hub.md); `/team` switches between this line and a table of every session. The pictures on this page are the real program
on a demo project, with a scripted model, so their token and cost figures are examples.

> **Yolo by default.** rein starts Claude Code with `--dangerously-skip-permissions`, so Claude runs commands and edits
> files without asking. For approval prompts use `--safe` or `--mode <mode>`, or your own `--permission-mode`
> ([Permission modes](docs/en/usage.md#permission-modes); `auto` asks little and keeps a check). Prefer yolo in
> repositories you trust. The first time, Claude Code asks whether you trust the folder and to accept this mode, and both
> questions start on **No, exit**. Members of a team cannot answer them, so before your first team rein opens Claude Code for you to answer, and then goes on.

## Requirements and updates

rein needs Node.js 26.15+, and `claude` v2.1.221 or later on your `PATH`, signed in: it passes `--autocompact`. With
an older Claude Code, set `REIN_AUTOCOMPACT=off` (see [Usage](docs/en/usage.md#context-window-compaction-at-400k)). On
native Windows, a guided session needs v2.1.295 or later (see [Edit and manage the files](docs/en/project-context.md#edit-and-manage-the-files)).

- **Update:** `npm install -g @jnerytech/rein@latest`. This always moves to the latest version, including
  across `0.x` minor releases (`0.1` → `0.2`), which `npm update -g` may skip. rein says when there is a [newer version](docs/en/usage.md#new-versions). With nvm, install again after switching Node versions.
- **Remove:** stop your teams, run `rein memory uninstall` in your projects, then `npm uninstall -g @jnerytech/rein`, and take out the plugin if you added it ([Remove rein](docs/en/usage.md#remove-rein)).
- **Native Windows:** rein looks its programs up on your `PATH` only, never in the folder you start it in. One step
  comes before rein: in `cmd.exe`, npm's launcher looks for `node` in the current folder first. In Windows
  PowerShell it does not. In a folder you do not trust, use PowerShell, or set `NoDefaultCurrentDirectoryInExePath=1` for your Windows account.

## First steps

```sh
rein                      # menu: one persona session or a team
rein --architect          # the architect, named <folder>-architect-01
rein --reviewer --pt      # the reviewer, answering you in Brazilian Portuguese
rein team --members developer,reviewer   # a lead here, two members in the background
```

![The start menu of rein, with the row that sets the project up with Claude selected](https://raw.githubusercontent.com/jnerytech/rein/main/docs/images/menu.en.svg)

- In a git repository, the first session also adds rein's memory to the project, hidden from git: a hook, two skills
  and `.rein/`. `rein memory uninstall` takes them out ([Team notes](docs/en/team-notes.md#the-memory-files-in-your-repository)).
- A team needs [tmux](https://github.com/tmux/tmux/wiki). `/leave` in the lead keeps it running and `rein team attach` comes
  back. `/exit` ends only the lead, `rein team stop` the team, `rein team resume <name>` brings it back ([Teams](docs/en/teams.md#where-the-lead-runs)).
- Anything else you type goes to `claude`: `rein --debugger --model opus "why does the build fail?"`.
- To keep your own setup out of a project, add `--repo-only`, which isolates it ([what that does and does not](docs/en/repo-only.md)).
- Sessions are kept from reading your `.env` passwords by accident ([what it does not stop](docs/en/secrets.md)).

## How a team works

You tell the lead what you want. It sends the task to a member, has another one check the result, and reports back.

In a git repository, a devops member merges the work into your branch. Without one, as in the team above, a change stays on the member's
branch until you run `git merge rein/<run>/<member>` (or add one with `rein team add devops`). A member starts from
the files git tracks: no `.env` and no installed dependencies. List the ignored files it needs in [`.worktreeinclude`](docs/en/worktrees.md).

![Animation: the team starts, you ask for a discount code, the lead delegates, and reports the verified change](https://raw.githubusercontent.com/jnerytech/rein/main/docs/images/team-session.en.svg)

![Diagram: the lead sends a task to the developer, the reviewer checks the commit, and devops merges it](https://raw.githubusercontent.com/jnerytech/rein/main/docs/images/how-a-team-works.en.svg)

At any time, from another terminal, `rein team status` lists the sessions and how to open each one, and `rein team attach developer-01` puts you in a member's terminal.

## Personas

The personas are written in English, because they steer a model. Claude answers in the language you write in; `--pt` (or `--lang <tag>`) makes it answer in that language and puts rein's own menus, help and most messages in it; a copy of a persona to read in your language is made on request (see [Personas](docs/en/personas.md)).

| Flag | What it does |
| --- | --- |
| `--architect` | Designs before coding: one recommended design with trade-offs, recorded as an architecture decision record |
| `--reviewer` | Reviews code for real bugs, security and regressions, each with `file:line` evidence |
| `--debugger` | Finds the root cause first, then proves the fix with a regression test |
| `--pm` | Turns a request into scope, acceptance criteria and small tasks; keeps a team's board and specs |
| `--researcher` | Answers a question with cited evidence from code, docs and the web; never changes code |
| `--developer` | Implements features and fixes end to end, with tests |
| `--tester` | Writes and runs tests that catch real bugs |
| `--devops` | Builds, CI/CD and infrastructure; a team's integrator (commit, push, release) |
| `--tech-writer` | READMEs, guides, API docs and changelogs, checked by running every example |
| `--security` | Finds exploitable vulnerabilities with evidence and fixes them with tests |
| `--game-designer` | Designs the rules, loop, balance and levels of a game; keeps the design document |
| `--gameplay-developer` | Game mechanics, physics, player control, camera and gameplay scenes, in any engine |
| `--technical-artist` | Shaders, effects, animation, game UI and the asset pipeline |
| `--3d-artist` | 3D models, scenes, renders, CAD parts and print files, measured before delivery |
| `--audio-designer` | Sound effects, adaptive music, mixing and audio integration |
| `--persona-creator` | Interviews you and writes a new persona file |
| `--lead` | Leads a team: plans, delegates and decides, leaves product code to members |

Models, efforts, your own personas and the method behind them are in [Personas](docs/en/personas.md).

## Documentation

| Document | What it covers |
| --- | --- |
| [Usage](docs/en/usage.md) | Options, model and effort, cost tiers, Remote Control, compaction, the menu, session names, environment variables |
| [Accounts and gateways](docs/en/accounts.md) | Which account each session uses, gateways, keys, proxies and certificates |
| [Isolated sessions](docs/en/repo-only.md) | `--repo-only`: sessions and teams that take their context from the repository alone |
| [Passwords of .env](docs/en/secrets.md) | A session uses a password without reading it, and what that does not stop |
| [Personas](docs/en/personas.md) | The full list, your own personas, why `--append-system-prompt` |
| [Project context](docs/en/project-context.md) | Context files that tell every persona about your project |
| [Project files](docs/en/project-files.md) | Where rein keeps its files, `.rein/` in git, specs and the task board |
| [Read and hear](docs/en/read.md) | `rein read`: the project's documents in one page, to read, hear and practise with |
| [Teams](docs/en/teams.md) | Start a team, the lead, how work flows, team options and files |
| [Limits](docs/en/limits.md) | How much of your quota a team may use, and how a looping session is stopped |
| [Members on opencode](docs/en/opencode.md) | A team member on another coding agent and provider: how to add one, what it receives, what it cannot do |
| [Worktrees](docs/en/worktrees.md) | Where team members work, and how rein sweeps their branches |
| [Team lifecycle](docs/en/team-lifecycle.md) | Dynamic teams, add, remove, bring back, resume and delete runs; [move an old team](docs/en/migrate-team.md) to this version |
| [Team notes](docs/en/team-notes.md) | What one session learns reaches the others and stays after the team ends |
| [The rein hub](docs/en/hub.md) | The table above the prompt with each session's state, context and cost |
| [Logs and bug reports](docs/en/logs.md) | The two logs rein keeps, how to turn them off, and `rein report` |
| [Development](docs/en/development.md) | Clone, check, CI and release |
| [Persona method](docs/persona-methodology.md) | How the built-in personas are written (English only) |
| [Decisions](docs/adr) | Architecture decision records (English only) |

## Advanced

You do not need these to use a team.

| Document | What it covers |
| --- | --- |
| [Gateway profiles](docs/en/profiles.md) | A company model gateway in `REIN_*` files, one profile for each session or team member |
| [rein from another AI program](docs/en/mcp.md) | The MCP (Model Context Protocol) server: Claude Desktop or Claude Code asks about your teams and uses your personas |
