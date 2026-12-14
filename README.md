# rein

[![npm](https://img.shields.io/npm/v/@jnerytech/rein)](https://www.npmjs.com/package/@jnerytech/rein)
[![license](https://img.shields.io/npm/l/@jnerytech/rein)](LICENSE)
[![coverage](https://sonarcloud.io/api/project_badges/measure?project=jnerytech_rein&metric=coverage)](https://sonarcloud.io/project/overview?id=jnerytech_rein)

Launch [Claude Code](https://claude.com/claude-code) sessions with a persona, in yolo mode by default,
with session names that tell projects and personas apart.

```sh
rein --architect          # claude + architect persona, permissions skipped, named <folder>-architect-01
rein --reviewer --pt      # Brazilian Portuguese variant of the reviewer persona
rein --architect --last   # resume this folder's latest architect session
rein                      # interactive menu: one persona session or a team
rein team --members architect,reviewer   # a lead here, two members in the background
```

> **Yolo by default.** rein starts Claude Code with `--dangerously-skip-permissions`, so Claude runs
> commands and edits files without asking. Use `--safe` or `--mode <mode>` (or pick another mode in the
> menu) when you want approval prompts, and prefer yolo in repositories you trust.
> A `--permission-mode <mode>` or `--dangerously-skip-permissions` you pass on to claude replaces rein's own choice.

## Install

Requires Node.js 26.15+ and the [`claude` CLI](https://docs.claude.com/en/docs/claude-code/setup) v2.1.221 or later
on your `PATH`: rein passes `--autocompact`, which needs that version. With an older Claude Code, set
`REIN_AUTOCOMPACT=off` (see [Context window](#context-window-compaction-at-256k)).

Install globally from npm:

```sh
npm install -g @jnerytech/rein
rein --version
```

The package is scoped, but the command is just `rein`.

Update to the newest release:

```sh
npm install -g @jnerytech/rein@latest
```

This always moves to the latest version, including across `0.x` minor releases (`0.1` → `0.2`), which
`npm update -g` may skip. Remove rein with `npm uninstall -g @jnerytech/rein`.

To try the latest unreleased code, use [a local clone](#from-a-local-clone). Installing straight from
GitHub does not work: the repository does not hold the compiled `dist/`, which `npm publish` builds.

If you use nvm, global packages belong to the active Node version: install again after switching versions.

### From a local clone

For working on rein itself:

```sh
git clone https://github.com/jnerytech/rein.git
cd rein
npm install
npm run build
npm link        # `rein` now runs your local build
```

## Usage

```
rein                        Interactive menu: one persona session or a team
rein --<persona> [args...]  Start claude with that persona (yolo by default)
rein --<persona> --last     Resume this folder's latest session of that persona
rein --plain [args...]      Start claude with rein's defaults, no persona
rein team [...]             Start or manage a team of personas (see Teams)
rein context [...]          Show and edit your context files (see Project context)
```

| Option | Meaning |
| --- | --- |
| `--persona <name>` | Same as `--<name>` |
| `--lang <tag>`, `--pt` | Persona language (default `en`, or `$REIN_LANG`); `--pt` = `--lang pt-BR`. With no persona and no other argument, either one opens the [menu](#interactive-mode) in that language. A tag rein lacks falls back to one with the same language, ignoring case and region (`pt`, `pt_BR`, `pt-PT` → `pt-BR`), then to `en` with a warning |
| `--safe` | Keep Claude's normal permission prompts |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `plan` |
| `-i`, `--interactive` | Open the menu, even with other arguments |
| `--list` | List personas, with their model and effort in each [cost tier](#cost-tiers) |
| `--last` | Resume this folder's latest saved session of the persona (new one if none) |
| `--print-cmd` | Print the `claude` command instead of running it; it may write [`.rein/.gitignore`](#where-rein-keeps-project-files) |
| `-h`, `--help` | Show the help (`rein team --help` for teams) |
| `--version` | Show rein's version |

rein exits with code 2 when it refuses, with a one-line message and no "see rein --help" line. That covers a
busy team lock, a worktree that cannot be made, a project record that cannot be read and an editor that fails.

Everything else is passed to `claude` unchanged, in order:

```sh
rein --architect -c                       # continue the last session as the architect
rein --debugger --model opus "why does the build fail?"
rein --pm -- --some-claude-flag           # anything after -- is never read by rein
```

Under the hood, `rein --architect` runs:

```sh
claude --remote-control --dangerously-skip-permissions --append-system-prompt "<persona text>" --model opus --effort medium --autocompact 256000 --name <folder>-architect-NN
```

### Model and effort

Every built-in persona has a default model and effort (see the [persona table](#personas) or
`rein --list`), and rein passes them as `--model` and `--effort`. Each field is resolved on its own, and
the first value set wins:

1. What you chose: `--model`/`--effort` on the command line, the menu, a team's `--model`/`--effort`, a
   member's `model`/`effort` in a team file, or `--recruit-model`/`--recruit-effort`.
2. The persona's `model:`/`effort:` [frontmatter](#your-own-personas); in a team with a
   [cost tier](#cost-tiers), what the persona declares for that tier.
3. Nothing: rein passes no flag and Claude Code's default applies.

```sh
rein --architect                  # --model opus --effort medium (the persona's)
rein --architect --model sonnet   # --model sonnet --effort medium
rein --developer --effort max     # --model sonnet --effort max
rein --plain                      # no --model or --effort
```

The defaults also apply with `--last`, `-c` and `--resume`. A `--model` after `--` does not count as
yours, so the persona's model is passed too.

> **Since rein 0.14, decision personas run on opus.** Up to rein 0.13, a session without `--model` ran on your
> Claude Code default. Now the deciding personas (lead, architect, security, reviewer, debugger, pm,
> researcher, persona-creator) run on **opus** with medium effort, in single sessions too, and the others
> on sonnet with high effort. That can raise your usage.
>
> - A persona's default is passed as `--model`/`--effort`, so it wins over your Claude Code settings:
>   the `model` in `settings.json` and `ANTHROPIC_MODEL`. If you pinned sonnet there,
>   `rein --architect` now runs on opus, and so does `rein --architect --last`.
> - A model you picked with `/model` inside a session lasts until the session ends. Resuming it with
>   `--last`, `-c` or `--resume` passes the persona's default again; a team's `rein team resume` passes
>   the value recorded in the run.
> - To turn it off, pass `--model`/`--effort` yourself, or write your own copy of the persona in the
>   user or project layer with `model: default` and `effort: default`
>   (see [Your own personas](#your-own-personas)).

### Cost tiers

A [team](#teams) runs in one cost tier, `low`, `medium` (the default) or `high`, and each session gets the
model and effort its persona has in that tier:

| Persona | `low` | `medium` | `high` |
| --- | --- | --- | --- |
| lead, architect, debugger | sonnet · high | opus · medium | opus · high |
| reviewer, security | sonnet · high | opus · medium | opus · xhigh |
| pm, persona-creator | sonnet · medium | opus · medium | opus · high |
| researcher | sonnet · medium | opus · medium | opus · medium |
| developer | sonnet · medium | sonnet · high | opus · high |
| devops, tester | sonnet · medium | sonnet · high | opus · medium |
| tech-writer | sonnet · low | sonnet · high | sonnet · high |

```sh
rein team --members developer,reviewer --tier low   # lead and reviewer sonnet·high, developer sonnet·medium
```

Set it with `rein team --tier <t>`, in the [team menu](#teams), or with `"tier"` in a [team file](#teams)
(`--tier` wins, and `--save` keeps it). It covers the lead, the members and the ones recruited or added later; the run records
it, `rein team status` shows it, and `rein team set --tier <t>` changes it on a [running team](#teams). A `--model`, `--effort` or other value you chose still wins, field by
field. Anything other than the three names is refused before the team starts. A single session has no tier:
it runs on the `medium` values. A persona of yours without [tier lines](#your-own-personas) runs on its
`model:`/`effort:` in every tier.

### Remote Control

Every interactive session rein starts has
[Remote Control](https://code.claude.com/docs/en/remote-control) on (`--remote-control`), so you can follow
and steer it from claude.ai or the Claude app. It shows there under the session's name. In a
[team](#teams), only the lead has it: members start without it, so they do not fill that session list.

- Remote Control needs a claude.ai login (Pro, Max, Ultra, Team or Enterprise; on Team and Enterprise an
  Owner turns it on in the admin settings). With an API key, Bedrock, Vertex or Foundry, Claude Code starts
  the session anyway, with Remote Control off.
- rein leaves it out in print mode (`-p`) and when you pass `--remote-control`/`--rc` yourself.
- Leaving the flag out does not override Claude Code: with **Enable Remote Control for all sessions** on
  in `/config`, team members connect too.
- `REIN_REMOTE_CONTROL=off` turns it off.

### Context window: compaction at 256K

Every session rein starts, on every model, compacts its conversation at 256K tokens, through Claude Code's
[`--autocompact`](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window) flag. Current
models have a 1M context window and Claude Code compacts them near 400K by default; 256K keeps long sessions
smaller and cheaper. Claude Code caps the value at the model's own window, so a 200K model still compacts at
200K. The flag needs Claude Code v2.1.221 or later.

To change it:

- `REIN_AUTOCOMPACT=500k` (any size Claude Code accepts, or `auto` for Claude Code's tuned window) changes
  rein's value; `REIN_AUTOCOMPACT=off` makes rein leave the flag out, so your Claude Code settings apply.
- `rein --architect --autocompact 1M` for one session: a forwarded `--autocompact` replaces rein's.
- A team can choose a window for everyone and one per session: see
  [Compaction window per session](#compaction-window-per-session).
- Claude Code's own `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable takes precedence over the flag.

### Interactive mode

`rein` on its own opens a menu. The first step, **Start**, picks what to launch:

- **Persona**: one Claude Code session. The menu then asks for the persona (or **None** for plain
  Claude Code), the language (when the persona has more than one), permissions, model, effort, the
  session and, for a new persona session, its name. For model and effort, `default (persona: opus)`
  keeps the persona's value.
- **Team**: a lead plus members in the background. The menu continues as [`rein team`](#teams).
- **Project settings**: where rein keeps this project's files, whether git ignores `.rein/` and tracks the
  specs, and whether teams share one board (see
  [Where rein keeps project files](#where-rein-keeps-project-files)). When the only rule that ignores `.rein/`
  is on this machine (`.git/info/exclude`, or a global `core.excludesFile`), the item reads `Git ignores
  .rein/: yes (only on this machine)`: other clones would track `.rein/`. Enter explains that and offers to
  write `.rein/.gitignore`, which reaches every clone. Not shown outside a project.

The session step offers a new session, the persona's five most recent saved sessions in this folder
(e.g. `Resume imgx-architect-02`, with when it was last used), continue latest or Claude's own picker.
rein then shows the resulting `claude` command and asks before launching.

**Esc and Ctrl+C.** In both menus (this one and `rein team`), Esc goes back one step: on lists, text
fields, the Launch question and the wait for Claude's team name ideas. When you build a session or a
team, a step asked again starts on your earlier answer. On a first screen, with nothing to go back to,
Esc leaves the menu. Ctrl+C leaves it from any step.

**Language.** Both menus (this one and `rein team`) speak English and Brazilian Portuguese: titles,
options, key hints, summaries and their own error messages. Names of personas, models, efforts,
permission modes and flags are the same in every language. The menu takes the first of:

1. `--pt` or `--lang <tag>`: with no persona and no other argument, it opens the menu (`rein --pt`,
   `rein -i --pt`, `rein team --pt`). The flag also works before a subcommand: `rein --pt team`,
   `rein --pt project store`, `rein --lang es team list`. Before `context` it does nothing, because `context`
   has no language;
2. `REIN_LANG`;
3. the language last chosen in a menu;
4. `en`.

A language given by flag or `REIN_LANG` is also the personas' and the team's, saved teams included (as
with `rein team <name> --lang`): the menu does not ask for it again, and offers **Change language**
before launching. A saved team that names no language starts in the menu's, and its summary offers
**Change language** too. A tag the menu lacks shows it in English with a warning, and still applies to the
personas that have it.

Outside the menus, what the terminal says after a team starts or resumes is in the team's language, and
the question about a moved project is in the session's. The **Which team?** question and the error for an
invalid `REIN_AUTOCOMPACT` pick their language as the menu does. `--help`, the other command-line errors
and the reports of `rein team` subcommands stay in English.

Your last choices, including Persona or Team at the Start step, are saved in `~/.config/rein/last.json`
(`$XDG_CONFIG_HOME` is respected) and offered as defaults next time. A `last.json` that is not a plain
JSON object is ignored, as if it were missing.

### Session names

New persona sessions are named `<folder>-<persona>-<NN>`, e.g. `imgx-architect-03`. `NN` is one past the
highest number already used for that folder and persona, taken from running sessions
(`~/.claude/sessions`, ignoring ones whose process is gone) and saved transcripts
(`~/.claude/projects/<folder>`), so names stay unique in `/resume`.

Claude only saves a session once you send it a message. If you open `imgx-architect-02` and close it
without typing anything, nothing is kept and the next session is `02` again: a new session with the
same name, never the old one. To go back to a session that has a conversation, use `--last` or pick it
in the menu instead of starting a new one.

rein does not add a name when you pass `--name`, `-c`/`--continue`, `-r`/`--resume` or `-p`/`--print`.
`CLAUDE_CONFIG_DIR` is respected.

## Personas

Built-in personas, each in English (`en`) and Brazilian Portuguese (`pt-BR`). Click a language to read
the exact text rein appends to Claude's system prompt.

After the persona's text rein adds one rule for every persona, your own included: name things instead of
using acronyms or task IDs, and explain the ones it uses ([en](blocks/en/writing.md) ·
[pt-BR](blocks/pt-BR/writing.md)).

| Flag | Role | Model · effort | Prompt |
| --- | --- | --- | --- |
| `--architect` | Designs before coding: requirements, one recommended design with trade-offs, ADRs | opus · medium | [en](personas/en/architect.md) · [pt-BR](personas/pt-BR/architect.md) |
| `--reviewer` | Code review focused on real bugs, security and regressions, each with `file:line` evidence | opus · medium | [en](personas/en/reviewer.md) · [pt-BR](personas/pt-BR/reviewer.md) |
| `--debugger` | Root cause first: reproduce, ranked hypotheses, evidence, regression test | opus · medium | [en](personas/en/debugger.md) · [pt-BR](personas/pt-BR/debugger.md) |
| `--pm` | Turns a request into problem, scope, acceptance criteria and small tasks; keeps a team's task board and one short spec per item; writes full EARS specs when you ask for them | opus · medium | [en](personas/en/pm.md) · [pt-BR](personas/pt-BR/pm.md) |
| `--researcher` | Answers a question with cited evidence from code, docs and the web, splitting it across parallel subagents; never changes code | opus · medium | [en](personas/en/researcher.md) · [pt-BR](personas/pt-BR/researcher.md) |
| `--developer` | Implements features and fixes end to end, with tests, following the project's conventions; has modes for server-side changes, UI and refactoring | sonnet · high | [en](personas/en/developer.md) · [pt-BR](personas/pt-BR/developer.md) |
| `--tester` | Writes and runs tests that catch real bugs; reports failures with reproductions | sonnet · high | [en](personas/en/tester.md) · [pt-BR](personas/pt-BR/tester.md) |
| `--devops` | Builds, CI/CD, containers and infrastructure as code; a team's integrator (commit, push, release); no deploys without approval | sonnet · high | [en](personas/en/devops.md) · [pt-BR](personas/pt-BR/devops.md) |
| `--tech-writer` | READMEs, guides, API docs and changelogs, checked by running every example | sonnet · high | [en](personas/en/tech-writer.md) · [pt-BR](personas/pt-BR/tech-writer.md) |
| `--security` | Finds exploitable vulnerabilities with evidence and fixes them with tests | opus · medium | [en](personas/en/security.md) · [pt-BR](personas/pt-BR/security.md) |
| `--persona-creator` | Reads the project, interviews you with Claude's question dialog and writes a new persona file | opus · medium | [en](personas/en/persona-creator.md) · [pt-BR](personas/pt-BR/persona-creator.md) |
| `--lead` | Leads a rein team: plans, delegates, follows up and decides, never edits the project; alone, a guide to rein | opus · medium | [en](personas/en/lead.md) · [pt-BR](personas/pt-BR/lead.md) |

Thinking personas (architect, reviewer, debugger, pm, researcher) plan, investigate and judge; executor
personas (developer, tester, devops, tech-writer, security) change code and report what they changed and
how they verified it, which makes them good team members. The lead only coordinates (see
[The lead only coordinates](#the-lead-only-coordinates)).

Personas are split by way of working, not by subject. The developer covers server-side, UI and
refactoring work, with a short section for each mode, and the pm writes EARS specs (reading
[guides/en/ears-specs.md](guides/en/ears-specs.md) first) when you ask for specs. The project's own
context says which stack you use.

> **Removed in 0.18:** `--backend`, `--frontend` and `--refactorer` (use `--developer`), `--sdd`
> (use `--pm` and ask for specs) and `--coordinator` (use `--lead`). rein no longer knows these names:
> `rein --persona sdd` fails with `Unknown persona "sdd"`, and `rein --sdd` is passed to `claude` like
> any other flag rein does not know. `rein team --coordinator` fails with `Unknown option
> --coordinator`. A persona file of your own with one of these names still works, like any
> [persona of your own](#your-own-personas).

Every persona follows the same method, built from Anthropic's prompting guidance and recent research on
persona prompting: a one-line identity with no expertise claims, then focus and hand-offs, principles
with their reasons, a workflow naming the discipline's proven methods (OWASP, ISTQB, Fowler, Diátaxis,
ADRs, WCAG and others), a definition of done, autonomy rules and a fixed report format. See
[docs/persona-methodology.md](docs/persona-methodology.md).

Personas also use Claude Code's own tools. Every built-in except persona-creator includes rein's
[subagent guidance](blocks/en/claude-code.md): delegate wide searches and long reads to subagents, run
searches on haiku (`model: haiku`, since Claude Code's Explore agent otherwise runs on the session's
model), and work inline when a task takes a few tool calls. Three personas run a review skill on their
own, without asking: the reviewer `/code-review` (from `low` up to `high`, never `--fix` or `--comment`),
the security persona `/security-review` (only on committed work on a branch, and when `origin/HEAD` exists) and the
developer `/simplify` (after its own pass, only when every uncommitted change is its own). These skills add tokens to a review, while searches on haiku cost less than on the session's model.

The `pt-BR` variants also tell Claude to answer in Brazilian Portuguese.

### Your own personas

Personas come in three layers; a later one replaces a persona with the same name and language:

1. **Built-in**, shipped with rein.
2. **User**: `~/.config/rein/personas/<lang>/<name>.md`, yours in every project (`$XDG_CONFIG_HOME` is respected).
3. **Project**: `.rein/personas/<lang>/<name>.md` at the project root, shared with the team through the
   repository once git tracks `.rein/` (see [Where rein keeps project files](#where-rein-keeps-project-files)). The project root is the nearest folder with `.rein/`, else the git root, else the
   current folder.

The file name becomes the flag, and the file declares it as `name:`. `rein --list` and the menu tag
non-built-in personas with `(user)` or `(project)`, and rein prints the path whenever it uses a project persona. If a persona is missing in the
requested language or in another variant of it (`pt-PT` → `pt-BR`), rein uses the English one and says
so.

The easiest way to write one is `rein --persona-creator`: it looks at the current project and the
personas you already have, asks what you need through Claude's question dialog, shows a draft and
writes the file in the user or project layer, following the
[persona method](docs/persona-methodology.md).

> A project persona is instructions from the repository, like its `CLAUDE.md`, and rein runs in yolo mode
> by default. In repositories you do not trust, check `.rein/personas` or use `--safe`.

A persona file, here `en/dba.md`:

```markdown
---
name: dba
description: Shown by rein --list and in the menu
model: sonnet
effort: high
tier-low: sonnet medium
tier-high: opus high
workspace: worktree
---
Everything after the frontmatter is appended to Claude's system prompt.
```

`name:` is required and is the file name without `.md`. rein does not load a file, and says why on
stderr each time it runs, when:

- `name:` is missing, or is not the file name;
- the name is not lowercase letters, digits and hyphens, starting with a letter or digit;
- the name is a flag of rein (`help`, `interactive`, `lang`, `last`, `list`, `mode`, `persona`, `plain`,
  `print-cmd`, `pt`, `safe`, `version`) or one it passes to claude (`autocompact`, `continue`, `effort`,
  `model`, `name`, `print`, `rc`, `remote-control`, `resume`, `settings`);
- there is no prompt after the frontmatter.

A file refused this way replaces nothing: the persona of the same name and language in an earlier layer
still applies.

`model:` and `effort:` are optional and set the persona's default model and effort, which
[your choices override](#model-and-effort):

| Field | Values |
| --- | --- |
| `model` | A Claude Code alias (`opus`, `sonnet`, `haiku`, `opusplan`) or a full model id (`claude-opus-5-5`, with `[1m]` if you want it). rein does not check the name; Claude Code does when the session starts. |
| `effort` | `low`, `medium`, `high`, `xhigh` or `max`. |
| either | `default`: no default, so Claude Code's applies. |
| `workspace` | In a team in a git repository: `worktree` (default, the member gets its own [git worktree](#where-members-work-git-worktrees)) or `main` (it works in your checkout). Any other value is ignored with a warning, and the default applies. |

`tier-low:` and `tier-high:` are optional too, and say what the persona runs on in a team's low or high
[cost tier](#cost-tiers): a model and an effort on one line, each as in the table above. `medium` has no
line of its own, being `model:`/`effort:`, and a tier without a line uses those.

How a persona's default is found:

- **Each file stands alone.** Your file replaces the built-in one of the same name and language, frontmatter
  included: a user `en/architect.md` without `model:` runs on Claude Code's default, not on opus. To keep
  the built-in's values, copy its `model:`, `effort:` and `tier-*:` lines.
- **Languages fall back to English, per field.** A `pt-BR` file without `model:` uses the `model:` of the
  `en` persona of the same name (the one `rein --list` shows); `model: default` in the `pt-BR` file stops
  that.
- **A wrong value is ignored with a warning,** and the session still starts:
  `rein: <path>: invalid effort "turbo" (expected low, medium, high, xhigh, max); ignoring it`.
  `rein --list` marks that persona with `⚠`. A `tier-*:` line with a wrong half is ignored whole, so that
  tier uses `model:`/`effort:`.

`rein --list` shows the model·effort of each [cost tier](#cost-tiers) (a single session uses `medium`);
`-` means none:

```text
                                         low            medium       high
  --architect        [en, pt-BR] (user)  -              -            -             My architect
  --debugger         [en, pt-BR]         sonnet·high    opus·medium  opus·high     Debugger - finds the root cause …
  --mine             [en, pt-BR] (user)  sonnet·-       sonnet·-     sonnet·-   ⚠  My persona
```

Persona text can use placeholders that rein fills in at launch: `{{USER_PERSONA_DIR}}`,
`{{PROJECT_PERSONA_DIR}}`, `{{PERSONAS}}` (the existing personas with their languages, layers,
default model and effort, and descriptions), `{{CLAUDE_CODE}}` (rein's guidance on when to delegate to
subagents and when to work inline, from [`blocks/<lang>/claude-code.md`](blocks/en/claude-code.md) in the
persona's language, else English), `{{EARS_GUIDE}}` (the path of the EARS spec guide,
[`guides/<lang>/ears-specs.md`](guides/en/ears-specs.md), in the persona's language), `{{ADR_DIR}}` (the
project's own folder for ADRs, see [Where rein keeps project files](#where-rein-keeps-project-files)), `{{BOARD}}` and `{{SPECS_DIR}}` (the team's
board file and the project's specs folder, as the run records them; outside a
team a plain description), `{{SPEC_TEMPLATE}}` (the path of the short spec template, see
[Teams](#teams)), and for the lead `{{TEAM}}` and
`{{REIN_MANUAL}}`.

### Project context

To tell a persona about your project without replacing it, write context files. rein appends them to the
system prompt after the persona and its writing rule (and before a team member's team text), from general
to specific:

| Layer | Folder | Shared |
| --- | --- | --- |
| You, in every project | `~/.config/rein/context/` | no |
| You, in this project | `~/.config/rein/projects/<key>/context/` | no, outside the repository |
| Everyone on the project | `.rein/context/` in the repository | once git tracks `.rein/` |

In each folder, `all.md` is for every persona and `<persona>.md` (for example `developer.md`) for that
one. Missing files are skipped; a file over 64 KB, or with a NUL byte (as UTF-16 has), is skipped with an
error. `rein --plain` gets none. `$XDG_CONFIG_HOME` is respected.

The same project folder holds the architect's ADRs, in `~/.config/rein/projects/<key>/adr/`: outside the
repository, shared by every team of the project, and kept by `rein team prune`. When the project already
keeps its ADRs in the repository (an existing `docs/adr/`, for example) or its context says so, the
architect saves them there instead. In git they go to `.rein/adr/` by default (see
[Where rein keeps project files](#where-rein-keeps-project-files)).

In the prompt the files follow a header, `## Project context`, that names them. When a session opens, rein
prints one line per file it loaded, with its layer (`global`, `project` or `repo`, as in the table) and line
count; in a team, each member prints its own in its pane. Past 80 lines of context rein warns; nothing is
ever cut. The system prompt is a single argument, which Linux caps at 131071 bytes: a file that would pass
it is left out whole, with the ones after it, each named in an error.

```sh
rein context                    # the key, each layer's files and the lines each persona gets
rein context status developer   # only what a developer session loads
rein context edit developer     # write your developer.md for this project
rein context edit all --global  # yours for every project; --repo edits the repository's
rein context promote developer  # move your developer.md for this project into .rein/context/
rein context promote developer --replace  # the same, taking the place of the file already there
rein context decline            # no setup by a team's lead here (--undo offers it again)
```

`edit` creates the file if it is missing and opens it with `$VISUAL`, else `$EDITOR`, else `vi`; if you
leave a new file empty, it is removed again. An editor that opens its own window must be told to wait
(`code --wait`). `promote` refuses when the repository already has that file: merging the two is a hand edit. With
`--replace` it takes the place of that file, and rein counts the new text as seen, so it does not warn you
about text you just approved. The lead uses it to save context you approved (see
[Where rein keeps project files](#where-rein-keeps-project-files)).

The repository's files are those of the checkout you are in, so each worktree reads its own branch's;
outside git, `.rein/context/` is in the same folder as project personas.

Your private files for a project are shared by all its worktrees: `<key>` is the folder name of the
**project root** and the first 8 hex digits of the SHA-256 of its real path, for example `shop-3fa9c1e2`.
In git the project root is the main worktree (the repository itself when it is bare); with
`--separate-git-dir`, each checkout has its own key. A bare repository in a dot folder, as in `shop/.bare`,
takes the name of the folder above (`shop-…`).

```sh
printf %s "$(realpath .)" | sha256sum | cut -c1-8   # run in the project root
```

**Moving a project.** When a session with a persona starts, or you write your own file for the project with
`rein context edit`, rein writes `projects/<key>/project.json` with the project's name, root path and
`origin` URL (without scheme, credentials or `.git`). That file, not the
hash, then decides the key of that path. If you start rein in a new path whose `origin` matches a project
whose folder is gone, it asks once, `Is this the project formerly at <path>?`: yes keeps the old key and its
files, no starts a new one. Without a terminal, and in a team's sessions, it never asks: it uses a new key
and prints the old one. A second clone, with the first still there, always gets its own key. Outside git a
moved folder is not recognized.

`rein context link <key>`, run in the project, points it at an existing key (a folder in `projects/`): its
files are used from then on, here and no longer where it was. A key whose folder still exists is refused.
Sessions already running keep what they started with.

> Like a project persona, `.rein/context` is instructions from the repository. In repositories you do not
> trust, check it or use `--safe`.

The first time you open a session or start a team where `all.md` or a persona's file in `.rein/context/` has
content rein has not shown you, it says so (`the repository adds project context …`) and remembers it in
`project.json`, so switching between worktrees does not repeat it. It does not stop the session.

**Setting a project up, in a team.** While neither your folder for the project nor `.rein/context/` has an
`all.md` or persona file with content, the lead's prompt carries a setup step, to run before it recruits or
delegates: it explores the project with read-only subagents, asks you only what that left open, shows the
files it proposes and writes them to your folder for the project once you approve. When this machine has
not chosen whether git tracks `.rein/`, it also asks you, once, after you approve the files and before it
writes them ([below](#where-rein-keeps-project-files)). It never writes your
files for every project: while `~/.config/rein/context/` does not exist, it suggests `rein context edit all
--global`. If you decline, it runs `rein context decline`, which you can also run yourself, so the setup is
not offered here again; `rein context decline --undo` takes that back. Members, solo sessions (`rein
--lead` included) and a project rein takes for a moved one (above) get no setup step. Once sessions here
take some context, the lead's prompt says instead how to keep it up: propose a line when a mistake repeats,
write it only with your approval, and refresh the members it affects.

**Context out of date.** A running session keeps the context it started with. Each session of a team records
which files it took; once they differ from the files on disk, `rein team status` marks it `(context out of
date)` and the [rein hub](#watching-the-team-the-rein-hub) puts `!` beside its name. A session that starts
or resumes loads the current files: members through `rein team refresh` (below), and the lead when you close
it and run `rein team resume`.

**Refreshing members.** `rein team refresh` restarts members so they take the current files, each one
resuming its own conversation:

```sh
rein team refresh developer-01         # by member name (or persona, when only one member has it)
rein team refresh developer reviewer   # several
rein team refresh --all                # every active member
rein team refresh developer --force    # even while it works, which interrupts it
```

- Only a member that is idle, or whose program has exited, restarts. Any other is refused
  (`developer-01 is busy: try again when it is idle.`) and the rest still restart; `--force` restarts it.
- If a member is stopped but cannot start again, `rein team resume` brings it back, and the members
  after it are not tried, so a broken tmux does not stop them all.
- The restarted member's first message says rein restarted it with the current settings and project
  context, and which context files it has; it waits for work instead of continuing on its own.
- A member that is not running is left alone, since `rein team resume` starts it with the current files.
  A removed one cannot be refreshed, and `--all` skips it.
- The lead is not restarted, as it is the terminal you are in.
- It needs a Claude Code that can compose a resumed session's prompt again (`--system-prompt-snapshot`);
  with an older one nothing is restarted.
- A restart loses the member's prompt cache: its next request writes the whole conversation to the cache
  again, which for a long one is the main cost. Refresh the members whose files changed, not everyone.

**Changing a running team.** `rein team set` changes the cost tier or the worktrees of a team that already
exists. Pass at least one of the two; `--run` picks the team as in `refresh`:

```sh
rein team set --tier low                  # every session takes the model and effort of the new tier
rein team set --no-worktrees              # members new to the team share your folder
rein team set --worktrees                 # members new to the team get a git worktree
rein team set --tier high --run shop-team-01
```

- **Tier.** Every session, removed members included, gets the model and effort its persona has in the new
  [tier](#cost-tiers). A value you chose (`--model`, `--effort`, the team file) stays. A session whose
  persona no longer exists keeps its values.
- **Restarts.** The members whose values changed restart as with `rein team refresh`, with the same
  conditions. A busy one takes the new values at its next restart: `rein team refresh <member>`, or
  `rein team refresh --all --force` to restart it now. One that is not running or was removed takes them when it starts,
  and is listed too; the lead at the next `rein team resume`. Recruits use the new tier from then on.
- **Worktrees.** The change is for members new to the team. The current ones stay where they are, with their
  worktrees and uncommitted work, and a removed one comes back to where it worked. `--worktrees` on a team
  that never had them takes the branch checked out in the team's folder as the base, and is refused where
  [worktrees cannot be used](#where-members-work-git-worktrees).
- **The lead** is not told: it keeps the instructions it started with until `rein team resume`. The lead
  runs `rein team set` only when you ask it to.

### Where rein keeps project files

In a git project rein keeps what it stores for the project in `.rein/` in the repository (`repo`), and git
ignores that folder until you choose otherwise. Outside git, or when the project asks for it, rein keeps the
files outside the repository (`external`):

| File | `repo` (default in git) | `external` |
| --- | --- | --- |
| Your context for this project | `.rein/context/` | `~/.config/rein/projects/<key>/context/` |
| The architect's ADRs, when the project keeps none of its own | `.rein/adr/` | `~/.config/rein/projects/<key>/adr/` |
| A team's task board | `.rein/runs/<run>/board.md` | `~/.local/state/rein/teams/<run>/board.md` |
| The [project's board](#one-board-per-team-or-per-project), when its teams share one | `.rein/board/board.md` | `~/.config/rein/projects/<key>/board/board.md` |
| The project's short specs, shared by its teams | `.rein/specs/` | `~/.config/rein/projects/<key>/specs/` |
| The boards of [pruned runs](#deleting-old-runs) | `.rein/boards/<run>.md` | `~/.config/rein/projects/<key>/boards/<run>.md` |
| Your [board and spec templates](#teams), if you add them | `.rein/templates/` | `.rein/templates/` |

A project that keeps its ADRs in `docs/adr/` keeps using that folder in both modes.

**What never moves.** A team's record, lock and session files, the members' worktrees and
`projects/<key>/project.json` stay outside the repository in both modes. They hold machine state, paths and
what you have chosen and already seen.

**Ignored until you choose.** Before anything is written in `.rein/`, when a session opens there or rein
saves a file, rein writes `.rein/.gitignore` (first line `# Written by rein`, then `*`). The file ignores
itself too, so it stays on your machine. An ignored `.rein/` is missing from worktrees, so members read the
context, personas and saved teams of the main checkout, and the architect saves ADRs there.

**Sharing `.rein/` through git.** `rein project store --no-gitignore` removes that file and records, on this
machine, that you track `.rein/`; rein does not write it back. The lead of a team asks you once, in the
setup, whether git should track `.rein/`; the default is no.

**A repository that already tracks `.rein/`.** A clone has made no choice, so rein keeps your context and
ADRs in `~/.config/rein/projects/<key>/`, prints one line saying so, and leaves the repository's files as
they are. A repository cannot choose for you: run `rein project store --no-gitignore` to work in its `.rein/`.

**Choosing the mode.** It is the `storage` key of `.rein/config.json`: `"repo"` or `"external"`. A missing
file or key means `repo` in git and `external` outside it.

- `rein project store` shows the mode, whether git ignores `.rein/`, the specs and board settings and what each place holds.
  `rein project store repo` or `rein project store external` moves the files, after listing the moves.
  `--gitignore` writes `.rein/.gitignore` again, and `--no-gitignore` removes it. rein only removes a file
  it wrote, and never edits your own `.gitignore`.
- The **Project settings** item of the first menu step shows the mode, the ignore state, whether git tracks
  the [specs](#specs-in-git) and which [board](#one-board-per-team-or-per-project) teams get; Enter changes
  the one you pick. When the only ignore rule is on this machine, it says so and offers to write
  `.rein/.gitignore`. It is not shown outside a project.

Switching moves the context, the ADRs, the specs, the archived boards and the project's board: it copies each file, checks the
copy and only then deletes the original. It refuses and moves nothing when a file is already at the
destination (merging two files is a hand edit), and while another team of the project is running (`rein team
stop <run>` first). The lead may ask for a switch from inside its own team: the specs and the project's board
then stay until you run the command again with the team stopped. A team started before a switch keeps its own
board where it was, and reads the specs and the project's board from their new place when you resume it. It also refuses to write through a symbolic link under `.rein/`, and never reads a
context file, persona or team of `.rein/` through one (it skips the file and says why), because a repository
can commit a link that points at a private file.

**Git and `.rein/`.** While ignored, the whole `.rein/` is left out, including saved teams, personas and templates. A
file that git already tracks stays tracked: `--gitignore` lists them and tells you to run
`git rm -r --cached .rein`; rein does not change your index. The team boards in `.rein/runs/` and
`.rein/boards/`, the project's board in `.rein/board/` and the specs in `.rein/specs/`
([unless you track them](#specs-in-git)) have their own `.gitignore`: git leaves them out, tracked
`.rein/` or not. If a repository ships a `.gitignore` there that lets files through, rein keeps those files in your private
folders and says so.

#### Specs in git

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

#### One board per team, or per project

By default each team has its own task board. `rein project store --board project` makes the project's teams
share one instead: it stays across runs, task and decision IDs continue, and pruning a run keeps it.
`--board run` goes back, and **Project settings** switches it too. It is the `board` key of `.rein/config.json`, and it applies to the teams started
from then on. It is refused while another team of the project is running.

Only one running team uses the project's board at a time:

- A team started while another is on it gets a board of its own, and rein says which and where. The start is
  not blocked.
- Resuming a team that had the project's board, while another is on it, is refused: stop that one first.

**Context in `repo` mode.** The lead still writes only in your private folder for the project, and its
guard on the repository does not change. After you approve a text it runs `rein context promote <all|persona> --replace`,
and rein moves the file into `.rein/context/`. When git tracks `.rein/`, review the files before you commit
them.

**Do not run `git clean -x` in the main checkout while you use `.rein/`**: it deletes the ignored context,
ADRs, boards and specs there. `rein team prune` deletes a run's folder in `.rein/runs/` with the run; specs and
archived boards stay.

### Why `--append-system-prompt`

A persona is appended to Claude Code's own system prompt instead of replacing it:

- **Not `--system-prompt`:** replacing the prompt would drop Claude Code's built-in instructions for its
  tools, editing, git and safety. Appending keeps all of that and only changes the stance.
- **Not a first message:** the system prompt carries more weight, lasts the whole session and survives
  context compaction; rein sends it again when you resume with `--last`, `--continue`, `--resume` or the
  menu, with your context files as they are now (`--system-prompt-snapshot off`, when your Claude Code has
  it). Switching conversations with `/resume` inside a session keeps the prompt that session started with.
- **Not `CLAUDE.md`:** `CLAUDE.md` applies to the whole project. A persona is per session, so an
  architect and a reviewer can run side by side in the same repository, with `CLAUDE.md` still applying
  to both and no project files touched.

Appending cannot remove anything from the default prompt, so personas should change how Claude works
rather than contradict Claude Code's own rules.

## Teams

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
rein team status                           # members, session names, model·effort, idle/busy, attach commands
rein team remove debugger                  # stop one member and drop it from the team (--discard drops its unmerged work too)
rein team add debugger                     # ...and later bring it back with its conversation
rein team refresh developer                # restart a member so it takes changed project context
rein team edit review --tier low           # change a saved team's cost tier or worktrees
rein team set --tier low                   # the same, for a running team
rein team sweep                            # after a merge: reset each member's worktree to the base
rein team stop                             # stop the background members
rein team resume                           # bring a team back after its terminal closed or a reboot
rein team list                             # saved, running and resumable teams
rein team prune                            # pick old runs of this folder to delete (rein's files only; Claude Code conversations stay)
```

On start, rein prints each member's session name and `tmux attach` command, then opens the lead:

```text
◇  Team imgx-design-review-01: 2 members started in the background (yolo):

   architect-01   session imgx-design-review-01-architect-01   tmux attach -t rein-imgx-design-review-01-architect-01
   reviewer-01    session imgx-design-review-01-reviewer-01    tmux attach -t rein-imgx-design-review-01-reviewer-01
```

**The menu** (`rein team`, or **Team** at the first step of `rein`) first asks what to do. It lists
only the choices that exist:

- **Resume a team**: one of this folder's teams that can be [resumed](#resuming-a-team). Resuming starts
  right away, since it creates nothing new.
- **Start a saved team**: each one is labeled `· yours` (saved in `~/.config/rein/teams`) or `· project`
  (in `.rein/teams`), for example `arch-council · yours`; the highlighted one also shows its folder and
  members, or why it cannot start. When no saved team can start, the choice says `none of them can
  start`.
- **Build a new team**: **Fixed members** (you pick the members now) or **Dynamic** (the lead
  recruits as needed; see [below](#dynamic-teams)).

A new team asks for the members (the lead is always there), the language, and the
[cost tier](#cost-tiers) (`medium` unless you change it), under a table of the model·effort each tier gives
each session. **Advanced options** come next, closed by default (**Skip**). **Open** lists what you can set,
until **Done**: model, effort and [compaction window](#compaction-window-per-session) for everyone, for the
lead, for each member (e.g. opus for the lead, sonnet or haiku for members) and, in a dynamic team, for
recruits; and **Git worktrees**, which says whether each member that writes code gets its own
[worktree](#where-members-work-git-worktrees) (yes by default, in a git repository). What you set there wins over the tier.
A dynamic team asks its own questions before this, once the members are chosen: the most active members at
once (2 to 12, default 8), whether the lead may recruit any persona or only the ones you pick, and which. Then it asks for the **team name**: Claude suggests a few (a quick haiku call with the folder, branch and
personas; no tools, not saved as a session) next to rein's own ideas, or you type one, and where to save
the team.

Before launching, rein shows a summary: a table with each session's persona, model·effort (`*` marks the
persona's value in the team's tier) and compaction window (`256k`; `claude's` when rein passes none), the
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

[Esc](#interactive-mode) returns to the previous step; from the first step of `rein team` opened through
`rein`, it returns to **Start**.

**Names.** A run is `<folder>-<team>-NN` and members are numbered per persona, so session names look
like `imgx-design-review-01-architect-01`, `imgx-design-review-01-reviewer-02` and
`imgx-design-review-01-lead-01`. The team name comes from the menu, the saved team or `--name`
(default `team`, or `dynamic` with `--dynamic`).

**Several teams in one project** each get their own run number and sessions. Commands run inside a
team's session (the lead's `rein team add`, for example) act on that team, through
`REIN_TEAM_RUN`. From another terminal, `rein team status` shows every team running in the folder, and
`add`, `attach`, `remove`, `refresh`, `sweep` and `stop` ask which one (or take `--run <run>`). The lead, devops, the reviewer and
the pm of every team work in the same checkout, and so do all members when [worktrees](#where-members-work-git-worktrees) are
off: keep teams on separate parts of the code.

**One change at a time per team.** `add`, `remove`, `resume` and `stop` take a lock on the team's record
(`<run>.lock` next to it in the state folder), so two of them never overwrite each other's changes. A
command waits up to 5 seconds for the lock, then fails with `Team <run> is busy: another rein team
command (pid N) holds <path>. Try again in a moment.` A lock left by a process that died, or whose pid another process got after a reboot, is taken over
on its own. `rein team stop` still ends the sessions when the lock is busy, and says the record was not marked stopped. The lock works only on this machine.

Tell the lead what you want. It splits the work, sends tasks to members, follows their reports, has
the result verified and reports back. It can bring in a specialist with `rein team add <persona>`,
[bring back](#bringing-back-a-removed-member) a member it removed earlier, and let go of one it no longer
needs with [`rein team remove`](#removing-a-member).

#### The lead only coordinates

The lead plans, delegates, follows up, talks to you and decides. The work goes to members:

| Work | Who does it |
| --- | --- |
| Code and docs | developer, tech-writer and the other executor personas |
| Verification | the reviewer reads the diff; the tester runs the tests. The lead may run read-only checks (`git diff`, `git log`, a test command) |
| Integration: commit, push, release | devops, with the lead's approval |
| The task board | the pm, in `~/.local/state/rein/teams/<run>/board.md` (`$XDG_STATE_HOME`), outside the repository, or in `.rein/runs/<run>/board.md` when the project [keeps its files there](#where-rein-keeps-project-files). A project may [share one board](#one-board-per-team-or-per-project) across its teams. In a small team, the lead keeps it in its conversation |
| Short specs | the pm, one per item of work, in `SP-NN-<slug>.md` in the project's [specs folder](#where-rein-keeps-project-files), numbered across its teams; pruning a run keeps them. When git [tracks the specs](#specs-in-git), the pm commits each one |

The board and the short specs start from two templates, so every run looks the same. When a team starts,
rein writes `board.md` from the board template: a header with the date, the flow and the done checks, a
table with one line per task (ID, task, spec, owner now, status, note), and the decisions, open questions
and backlog. It never writes over a board that is there. Each decision is numbered once, there, with who
decided (you or the lead) and the date. The only statuses are `todo`, `doing`, `review`, `integrating`,
`done`, `blocked` and `dropped`; acceptance criteria stay in the spec, and a task's Note ends with the
version or commits once it is integrated. A short spec has a small header (`id`, `title`, `size`,
`priority`, `depends`, `run`, `task`), a line naming the board decisions it uses, and the sections Problem,
Current state, Behaviour in EARS, Out of scope and Open questions. It has no status: that lives only on the
board. The full spec, from the [EARS guide](guides/en/ears-specs.md), is written only when you or the lead
ask for it.

**Your own templates.** Put `board.md` or `spec.md` in the project's `.rein/templates/` to replace rein's,
in any language. In the board, rein fills in `{{RUN}}` and `{{DATE}}`. A file behind a symbolic link, or
outside `.rein/`, is not used: rein says which and takes its own. rein's templates are in
[`templates/`](templates/en), in English and Portuguese; a team gets the ones in its language.

In a team, rein enforces this when it opens the lead, with Claude Code settings passed as
`--settings` (`--print-cmd` shows them as `<lead guard>`; see **See the commands first** below):

- **File edits are refused** outside two folders of this project. One is
  `~/.config/rein/projects/<key>/` (`$XDG_CONFIG_HOME`), its [private context](#project-context). The
  other is Claude Code's persistent memory, `~/.claude/projects/<repository path>/memory/`
  (`$CLAUDE_CONFIG_DIR`). Not another project's, nor your context for every project, nor anything else
  under `~/.claude`. A hook on Edit, Write and NotebookEdit stops them with `rein: the lead does not
  edit files; only <folder> (project context) and <folder> (Claude Code memory). Delegate the change to a
  member.`, and a deny rule on the project's files backs it up if your settings turn hooks off. The rule
  covers the whole repository: the checkout the lead runs in and, when that is a linked worktree, the
  main checkout too. rein sets `REIN_LEAD_WRITABLE` and `REIN_LEAD_MEMORY` to those folders for the hook.
  It does not follow Claude Code's `autoMemoryDirectory` setting or `CLAUDE_CODE_PROJECT_DIR_NAME`: with
  either, memory lives elsewhere and the lead cannot write it.
- **Integration and destructive commands are denied:** `git commit`, `git push`, `git merge`,
  `git rebase`, `git reset`, `git restore`, `git checkout`, `git tag`, `git stash`, `npm publish`,
  `npm version`, `gh pr merge` and `gh release`.

The guard turns a habit or an accident into a visible refusal; it is not a sandbox. Commands such as
`bash -c '…'`, `git -c user.name=x commit` or a shell redirection still get through, and the lead
persona tells it not to work around the refusal. A `lead.md` of your own in the user or project layer
is still the lead and gets the same guard.

Outside a team, `rein --lead` is a guide to rein: it explains rein and offers `rein team` for real work,
without changing the project. rein adds no guard there, and the session keeps the permission mode you
chose.

**How they talk.** Sessions use Claude Code's own session messaging (the `SendMessage` and `ListAgents`
tools), addressing each other by session name: `<run>-<member>` and `<run>-lead-01`. A message wakes
an idle session. The lead's system prompt is generated at start: it lists the members, their
session names and attach commands, plus a manual of rein's commands. To see every session's state,
context and cost while they work, use the [rein hub](#watching-the-team-the-rein-hub) beside the
lead's chat. Members get a preamble with their teammates and the team's rules, and introduce
themselves to the lead when they start.

**Session defaults.** The lead and every member start with
[compaction at 256K](#context-window-compaction-at-256k), as a single session does (a team can choose
other [compaction windows](#compaction-window-per-session)). Only the lead starts with
[Remote Control](#remote-control): you follow the team from claude.ai or the Claude app through it, and
reach a member's terminal with `rein team attach`. rein passes `REIN_AUTOCOMPACT` and
`CLAUDE_CODE_AUTO_COMPACT_WINDOW` (with `REIN_LANG`, `REIN_CLAUDE_BIN`, `CLAUDE_CONFIG_DIR`,
`XDG_CONFIG_HOME`, `XDG_STATE_HOME` and `PATH`) to the members' tmux sessions, so they see the same
settings as the terminal you start the team from. rein passes no other variable; anything else a member
sees comes from the tmux server's own environment.

**Autonomy.** Every session runs in yolo mode by default and is told to work independently: members
finish tasks without asking for approval of intermediate steps, and the lead only stops for a
genuinely ambiguous requirement, a choice with real trade-offs, or before an irreversible action outside
the repository (push, deploy, publish). The lead asks you with Claude Code's AskUserQuestion tool
(two to four options, its recommendation first). Members never use that tool, because nobody watches
their terminals and the question would block them: they ask the lead with `SendMessage`, and it
asks you when the answer is yours to give. That gives several sessions free rein over the repository at once; use `--safe`
or `--mode <mode>` to change it for all of them, and run teams only in repositories you trust.

**Options** for starting a team: `--members a,b,c`, `--name <team>`, `--lang <tag>`/`--pt`,
`--tier <t>` ([cost tier](#cost-tiers)), `--model <m>`, `--effort <e>`,
`--autocompact <w>` ([window](#compaction-window-per-session)), `--safe`/`--mode <m>`, `--no-worktrees`
([below](#where-members-work-git-worktrees)), `--save <name>` (`--project` saves in the repository,
and works only with `--save`), and `--print-cmd` to see the commands without starting anything.
`--dynamic` makes a [dynamic team](#dynamic-teams), with `--max`, `--allow` and
`--recruit-model`/`--recruit-effort`/`--recruit-autocompact`. `rein team
attach architect` and `rein team remove architect` work when only one active member has that persona.
Above five members rein warns about the token cost; for a dynamic team it warns only above a limit of
eight (see [Cost](#dynamic-teams)). `--save` refuses to save a team that would not start.

**Changing a saved team.** `rein team edit <team>` writes a new cost tier or worktrees setting into the
team's file and starts nothing; the rest of the file stays. It takes the file `rein team <team>` would
start from, so the project's one comes before yours; with `--project` it refuses to fall back to yours.
It refuses to write a team that would not start. To change a team that is already running, use
`rein team set`.

```sh
rein team edit review --tier low
rein team edit review --no-worktrees       # --worktrees turns them on again
```

**See the commands first.** `--print-cmd` works when starting a team, with `rein team add` and with
`rein team resume`. It prints exactly what rein would run, from the same plan it would follow, and
records nothing. The one file it may write is `.rein/.gitignore`, so that the
[paths it names](#where-rein-keeps-project-files) stay out of git. For each member, in a git repository: the `git worktree add` and `git worktree lock` commands that
give it a [worktree](#where-members-work-git-worktrees); then the `tmux new-session` command with the variables it passes
(`-c` is the worktree, or your folder without one), the
`tmux set-option` that keeps an exited pane visible, and a `#   which runs:` line with the member's
`claude` command; then the lead's command, with the guard. Lines starting with `#` describe what rein would record.
The `-e` variables are the ones rein forwards, when set in your shell: `XDG_STATE_HOME`, `XDG_CONFIG_HOME`,
`CLAUDE_CONFIG_DIR`, `REIN_CLAUDE_BIN`, `REIN_LANG`, `REIN_AUTOCOMPACT`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW` and `PATH`
(see "Session defaults" above), so an API key or token never appears there.
For example, in a git repository (paths shortened, `-e` and `claude` flags abbreviated):

```text
$ rein team --members developer --print-cmd
# record team run rein-team-01 in the team registry
# developer-01: its own git worktree on branch rein/rein-team-01/developer-01 from main
git -C ~/rein worktree add -b rein/rein-team-01/developer-01 ~/.local/state/rein/teams/worktrees/rein-team-01/developer-01 main
git -C ~/rein worktree lock --reason 'rein team rein-team-01' ~/.local/state/rein/teams/worktrees/rein-team-01/developer-01
# developer-01: tmux session rein-rein-team-01-developer-01
tmux new-session -d -s rein-rein-team-01-developer-01 -c ~/.local/state/rein/teams/worktrees/rein-team-01/developer-01 -x 200 -y 50 -e 'PATH=…' -- node …/dist/cli.js team member rein-team-01 developer-01
tmux set-option -t =rein-rein-team-01-developer-01: remain-on-exit on
#   which runs: claude --dangerously-skip-permissions --append-system-prompt <developer persona + team preamble> --model sonnet --effort high --autocompact 256000 --name rein-team-01-developer-01 'Introduce yourself to the lead (rein-team-01-lead-01) in one line with SendMessage, then wait for work.'
# make ~/.config/rein/projects/rein-3fa9c1e2
# make ~/.local/state/rein/teams/rein-team-01
# write ~/.local/state/rein/teams/rein-team-01/board.md, the task board, from …/templates/en/board.md
# lead, in this terminal:
REIN_TEAM_RUN=rein-team-01 REIN_LEAD_WRITABLE=~/.config/rein/projects/rein-3fa9c1e2 REIN_LEAD_MEMORY=~/.claude/projects/-home-me-rein/memory claude --remote-control --dangerously-skip-permissions --append-system-prompt <lead persona + team> --model opus --effort medium --autocompact 256000 --name rein-team-01-lead-01 --plugin-dir …/mods/rein-hub --settings <lead guard>
```

Outside a git repository (or with `--no-worktrees`) the `git` lines are not there,
and `tmux -c` is your folder.

**Language.** `--lang` sets the language of the personas and of rein's own team texts: the members'
preamble, the lead's team prompt and the first message each member gets. The team texts live in
`blocks/<lang>/team-*.md`. Both pick the language the same way as a single session (see
[`--lang`](#usage)), so `--lang pt` gives the whole team in Portuguese.

**Model and effort per session.** Without `--model`/`--effort`, each session runs on what its persona has
in the team's [cost tier](#cost-tiers). In `medium`, the default,
`rein team --members developer,reviewer` gives the lead and the reviewer opus·medium and the developer sonnet·high. `--model opus` puts every session on opus and leaves each persona's effort
(the developer gets opus·high). For each field, a member's value in the team file wins over the team's,
which wins over the persona's ([precedence](#model-and-effort)). rein resolves the values when it creates
each session and records them in the run. `rein team status` shows them in a `model·effort` column
(`-` when nothing was recorded), and the [hub](#watching-the-team-the-rein-hub) and `resume` use them too,
so editing a persona's frontmatter does not change a running team:

```text
Team imgx-review-01 in /home/me/imgx
  tier medium
  lead          imgx-review-01-lead-01         opus·medium  idle
  developer-01  imgx-review-01-developer-01    sonnet·high  busy      tmux attach -t rein-imgx-review-01-developer-01
  reviewer-01   imgx-review-01-reviewer-01     opus·medium  idle      tmux attach -t rein-imgx-review-01-reviewer-01
```

`--save` saves only what you typed, not the persona defaults.

#### Where members work: git worktrees

In a git repository, each member that writes code works in its own
[git worktree](https://git-scm.com/docs/git-worktree), so one member never sees another's half-done files
and a build in one session never picks up another's changes.

- **Who.** The lead, devops, the reviewer and the pm work in your checkout (`workspace: main` in their
  persona). Every other persona, custom ones included, gets a worktree. A persona of your own chooses with
  `workspace: main` or `workspace: worktree` in its frontmatter.
- **Where.** In rein's state folder, `<state>/teams/worktrees/<run>/<member>` (`$XDG_STATE_HOME/rein`, by default
  `~/.local/state/rein`), on the branch `rein/<run>/<member>`. The base is the branch checked out in your
  checkout when the team starts; a member added later branches from that branch as it is then.
  `rein team status` shows `worktrees: N (base <branch>)` and the hub shows each member's branch.
- **What is in it.** The tracked files, plus the ignored files that the project's `.worktreeinclude` lists
  (Claude Code's convention: patterns like `.gitignore`, and only ignored files are copied). Nothing else is
  copied: a `.claude/settings.local.json` comes along only if `.worktreeinclude` lists it. There are no
  installed dependencies or build output: members set the worktree up as the
  [project context](#project-context) says, and rein runs no install command. The copies live under the state
  folder while the worktree exists, so a `.env` listed there is a copy of a secret outside the repository.
- **Uncommitted changes** in your checkout when the team starts are not in the worktrees. rein warns:
  `rein: uncommitted changes in <folder> are not in members' worktrees`.
- **Trust.** Claude Code trusts a worktree of a trusted repository, so one `claude` run at the repository's
  root is enough (see the requirements below).
- **Off.** `rein team --no-worktrees`, `"worktrees": false` in a saved team, or the menu (**Git
  worktrees**, in a new team's advanced options and on a saved team's summary); for a running team, `rein team set --no-worktrees`, which applies to
  members new to it. There are none outside git, in a bare repository, with a detached HEAD, in a
  repository that has no commit yet, or when the folder is itself a linked worktree; the lead's prompt says
  so, and the members share the folder.

**From a member's branch to the base.** The member commits on its branch and rebases it on the base before it
says "ready". Devops merges each branch into the base in your checkout, one at a time. A conflict, or checks that
fail after the merge, go back to its author, and devops aborts that merge. After a merge that stands, devops runs `rein team sweep <member>`.

**`rein team sweep [<member>...] [--run <run>]`** looks at each member's worktree and never loses work.
It decides without the run's lock and changes a worktree only inside it, checking again first:

| What it finds | What it does |
| --- | --- |
| Merged, clean, member active and idle | Resets the branch to the base. The worktree stays, so the member keeps its setup. |
| Merged and clean, member busy | Leaves it for the next sweep. |
| Merged and clean, member leaving (`remove`, `stop`, `prune`) | Removes the worktree and its branch. |
| New commits not in the base, uncommitted changes, or HEAD off the branch | Keeps it and says what is there, for example `developer-01: kept in progress (3 commits not in main, 2 changed files) in <path> on rein/<run>/developer-01`; it says `kept unmerged work` when the member is leaving. |
| The member's session is still open | Keeps it: a folder is not taken from under a running session. |

rein runs the same sweep by itself in `rein team remove`, `stop`, `resume` and `prune`, so there is no manual
cleanup. A record written by a newer rein is not swept. `rein team stop` removes merged, clean worktrees;
`rein team resume` makes one again for each member it starts.

When a worktree is created, removed or swept, rein also looks after what could go wrong:

- **A failed create leaves nothing.** If git, the lock or the copy of a `.worktreeinclude` file fails, rein
  removes the worktree and the branch it had made, so the member's name is free again.
- **Submodules.** A worktree whose submodule has commits that no remote has is kept, and the sweep names the
  submodule: push the commits, or use `--discard`.
- **Ignored files** that git does not keep (build output, say) go with a removed worktree. They do not hold the
  removal back; the sweep names the first five in a warning. Files that `.worktreeinclude` copied are not named,
  because the project still has them.
- **Your own worktrees stay.** rein drops only the entry of a member's worktree from git's list, never the
  ones you made with `git worktree add`, even when their folder is missing.
- **A renamed or deleted base.** When the base branch is gone (`master` renamed to `main`, say), a branch of
  yours that has the member's commits stands in for it, the one you have checked out first. With none, the
  sweep keeps the worktree and says the base is gone, without suggesting `--discard`: fix the base or merge
  the work by hand. `--discard` would still delete it, along with work rein could not check.
- **A worktree whose folder you deleted by hand.** When its member leaves, rein drops it from git's list, without
  a warning once the work was merged. When the member stays, the sweep says the worktree is gone, and
  `rein team resume` or `add` makes it again.

**`--discard`** is the only way rein deletes work that is not merged: `rein team remove <member> --discard`
and `rein team prune --discard` remove the worktree and its branch with whatever is in them, and print what
they dropped. Without it, rein keeps the work and says so; the lead asks you before it uses `--discard`. A
run whose worktrees still hold work is kept by `prune`, and `prune --dry-run` says so.

**Git version.** To tell that a branch was merged, rein uses `git merge-tree --write-tree` (git 2.38 or
later), which also sees squash and rebase merges. With an older git it checks ancestry only, so a
squash-merged branch looks unmerged and is kept until you use `--discard`.

#### How work flows

The lead holds the gates, and the inner loop runs between the members, so the lead gets outcomes, not
relays. The team's text for this is `blocks/<lang>/team-workflow.md`; it goes into the lead's prompt and
every member's preamble.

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

#### Compaction window per session

Each session of a team has its own auto-compact window. The first of these that is set wins:

1. the session's own: `autocompact` in a member (or in `lead`) of the team file, the menu's advanced
   options, or `rein team add <persona> --autocompact <window>`;
2. for a recruit, the recruits': `rein team --dynamic --recruit-autocompact <window>`, the menu's advanced
   options, or `dynamic.autocompact` in the team file;
3. the team's, for everyone: `rein team --autocompact <window>`, the menu, or `autocompact` in the team file;
4. `REIN_AUTOCOMPACT`;
5. `256000`.

A window is tokens from 100k (`200000`, `500k`, `1M`), `auto`, or `off`, which passes no `--autocompact` and
leaves it to Claude Code. Anything else is refused, with the accepted formats, before anything starts. rein
records each session's window in the run when it creates the session, so `resume` and `refresh` keep it even
if `REIN_AUTOCOMPACT` changed since. To change a member's, remove it and bring it back with
`rein team add <member> --autocompact <window>`; changing the lead's means starting a new team.

**Your repository stays clean.** Team definitions are saved outside it by default and running teams are
tracked in your state folder:

| What | Where |
| --- | --- |
| Saved team (default) | `~/.config/rein/teams/<name>.json` |
| Saved team (shared through git, opt-in) | `.rein/teams/<name>.json` in the project |
| Running team | `~/.local/state/rein/teams/<run>.json` (`$XDG_STATE_HOME`) |
| A team's task board | `~/.local/state/rein/teams/<run>/`, or `.rein/runs/<run>/` when the project [keeps its files in the repository](#where-rein-keeps-project-files) |
| A project's short specs | `.rein/specs/` ([in git if you choose](#specs-in-git)), or `~/.config/rein/projects/<key>/specs/` when it keeps its files outside |
| Each session's compaction window and [context](#project-context), for `status` and the hub | `~/.local/state/rein/teams/<run>/sessions/<session>.json` |

These records stay after a team stops, so `resume` can bring it back. To delete old ones, see
[Deleting old runs](#deleting-old-runs).

**Records from other rein versions.** A running team's record carries a `schemaVersion`. Teams started
before the lead (record versions below 2) can no longer be used: `status` and `list` show them with
`(from an older rein; start a new team)`, `stop` stops their sessions without changing the record, and
`resume`, `add` and `attach` fail with `run <run> is from an older rein; start a new team`. Finish or
stop running teams before upgrading. A record written by a newer rein
is read-only: `status` and `list` show it, `stop` stops its sessions without changing the record and
says `rein: run <run> was written by a newer rein; stopped its sessions without updating the record`,
and commands that change it (`add`, `remove`, `resume`) fail with `run <run> was written by a newer
rein; upgrade rein`.

**Session hosts.** Each member's record names where its session runs, as `host: {kind, id}`, next to the
tmux session name, which is still recorded for older rein versions. Today the only host is tmux. If a
record names a host this rein does not have (from a newer rein), `status` shows that member as `unknown
(<id>: session host <kind> is not available in this rein)`; `stop` warns and stops the other members, and `remove`
warns and still drops the member from the team;
`attach` and bringing the member back with `add` refuse; and `resume` leaves the member as it is and
reopens the lead.

A team file looks like this; a member's `model` or `effort` overrides the team's, and both override the
persona's. The lead is always the `lead` persona: the optional `lead` object holds only its `model`,
`effort` and `autocompact`. `autocompact` ([window](#compaction-window-per-session)) is also valid for the
team, a member and `dynamic`. `tier` ([cost tier](#cost-tiers)) is the team's: `low`, `medium` or `high`;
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

A [dynamic team](#dynamic-teams) adds a `dynamic` object, and its `members` can be empty. Every field of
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

**Requirements and limits.**
- tmux.
- Claude Code must already trust the folder, because background members cannot answer the trust prompt.
  In a git repository it is the repository's root that counts (worktrees and subfolders follow it; a
  trusted parent folder does not); outside git, the folder or a parent. If it isn't trusted, run
  `claude` at that root once and accept the prompt.
- Leaving the lead does not stop the members (their work may be half done); rein prints the
  `rein team stop` command. To reopen the lead later, use [`rein team resume`](#resuming-a-team).
- With [worktrees](#where-members-work-git-worktrees) off (`--no-worktrees`, or outside git), members share one
  working tree, so the lead keeps two members off the same files.
- `rein team add` refuses a member whose tmux session name (`rein-<run>-<member>`) is already taken by
  another tmux session: `A tmux session named <name> already exists, so <member> was not added. Close it
  (tmux kill-session -t =<name>) and run the command again.`
- Teams depend on Claude Code's session messaging between local interactive sessions.

### Watching the team: the rein hub

The lead's session shows the **rein hub**, a pane beside the chat with one line per session
(the lead and every member still in the team). While the pane is not on screen, a one-line summary stands
above the prompt in its place. Type `/team` in the lead to show or hide the pane.

The pane's top line shows the team and run, the active members (of the limit, in a dynamic team), how
many sessions are up, how many members were removed (`N removed`; a removed member has no line, but
what it spent stays in the total), the team's estimated total cost, and your account's usage limits: the 5-hour and
7-day windows, the percentage used and the time until each one renews. The limits come from Claude
Code and belong to your account, so they cover all your sessions, not only this team. When the line
does not fit the pane's width, it goes on below: the usage limits move to a second line first.

Then come the columns:

| Column | What it shows |
| --- | --- |
| `member` | `lead` or the member's name. A `!` after it means its [context is out of date](#project-context): its context files changed since it started. The pane's last line says so. |
| `persona` | The member's persona. |
| `branch` | The member's git branch, when it works in its own worktree. The column shows only when some member has one; a long branch loses its start, not its end. |
| `state` | `busy`, `idle`, `starting`, `exited` or `stopped`; for busy and idle, for how long. |
| `ctx` | Context used, as a bar and a percentage of where the session auto-compacts when the compact column shows a figure (capped at the model's window), else of the model's window; stops at 100%. |
| `tokens` | Context used and the model's context window, in tokens (for example `270.8k/1.0M`). |
| `compact` | `on · @256k · ~Nk left` (threshold and tokens left before auto-compact; `~` when it comes from what rein recorded for the session, as Claude Code compacts a little earlier), `off`, or `auto` (nothing recorded; teams started before 0.13.0). The lead's own line shows Claude Code's actual threshold, without `~`. |
| `compacted` | How many times the session auto-compacted so far (`2×`), counted from its transcript; `/compact` does not count. Blank for none, and the column shows only once some session has compacted. |
| `model`, `effort` | The session's model and effort. |
| `cost` | Estimated cost of the session, from its token counts and list prices built into the hub. It is an estimate, not your bill; `*` marks a model the hub has no price for. |
| `turns`, `tools`, `out` | Turns, tool calls and output tokens so far. |
| `age` | How long the session has been running. |
| `last` | The last tool it used, and how long ago (for example `Bash 47s ago`). |

Columns with several parts (`state`, `tokens`, `compact` and `last`) align each part with the lines
above and below. When the pane is narrow, the tool name in `last` is shortened first (`Send… 2m ago`),
and its age is never cut. If that is not enough, columns go in this order: `age`, `out`, `tools`,
`turns`, `last`, `effort`, `persona`, `branch`, `tokens`, `model`, `compacted`, `compact`. `member`, `state`, `ctx` and `cost`
always stay.

Under the table, the **totals per model** show what the whole team used: one line per model, with
`in`, `out`, `cache wr` (tokens written to the cache) and `cache rd` (tokens read from it) apart, since
cache reads are usually most of the tokens, and the estimated `cost`; a `sum` line adds them up once
there are two models (it can differ a little from the `total` in the top line, which uses the lead's cost as Claude Code reports it). They count every session of the run, the lead and the removed members included,
and the subagents, each response once under the model that produced it. When the pane is short, the
totals go after the blank lines and the rule and before any member, and the last line says `totals hidden`.
The hub finds a session's transcript through `~/.claude/sessions/`, which Claude Code may clear when a
session ends: a member that left before the hub was loaded, or reloaded, can be missing from the totals.

A busy member stands out: its name and state in bold orange, and nothing on its line in grey. A name
that is yellow for an out-of-date context stays yellow.

Color only signals something: a busy member's name and state; the state mark (yellow for a member idle more than 5 minutes); a member's name and its `!`
in yellow when its context is out of date; `ctx` in
yellow from 50% and red above 80%; `compact` in yellow with less than 10% left; and a
usage limit in yellow from 80% and red from 95%.

The summary line above the prompt shows the team, the active and busy members, the exited ones, the
estimated cost, the usage percentages and `/team`. It is hidden while the pane is on screen, which shows
the same, and is back when you close the pane, when another pane's tab covers it, or when the
terminal is too narrow to draw it.

Times count up every second; the data is read again every 5 seconds. The hub only reads: it changes
nothing in the team. The pane opens by itself at start only in a wide terminal (144 columns or more,
a Claude Code rule for panes nobody asked for); `/team` opens it at any width. The hub is in English,
whatever the team's language.

The hub is a Claude Code mod shipped inside the rein package (`mods/rein-hub`). rein loads it only into
the lead, with `--plugin-dir`, when it starts or resumes a team; members and single sessions
don't load it. Set `REIN_HUB=off` to start the lead without it; the team works the same.

### Dynamic teams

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
| `--recruit-autocompact <window>` | [Compaction window](#compaction-window-per-session) for recruits (default: the team's `--autocompact`). |

`--max`, `--allow` and the `--recruit-*` options work only with `--dynamic`. In the
[menu](#teams), **Build a new team** → **Dynamic** asks for optional starting members, the limit (2 to 12, default 8),
the allowed personas (any, or a list), the language and the [cost tier](#cost-tiers). The recruits'
model, effort and [compaction window](#compaction-window-per-session) are in **Advanced options**; by default
they are everyone's, else each persona's in the tier (and the default window).

**The limits are enforced by `rein team add`, not only by the prompt.** In a dynamic team, `add`
refuses a persona outside `--allow` (`Persona "<p>" is not allowed in team <run>.`) and a member beyond
`--max` (`Team <run> already has <max> active members (its limit). Remove one with rein team remove
<member> first.`). The lead runs `add` in its Bash, so it sees the refusal there. Bringing back a
removed member counts toward `--max` like a recruit, but skips `--allow`, since the member already
joined the team once.

Every member that was not removed counts toward `--max`, including one that is down (`stopped` or
`exited` in `rein team status`). To free its place, remove it with `rein team remove <member>`; to start
it again instead, use [`rein team resume`](#resuming-a-team).

The limits control cost; they are not a security boundary. In yolo mode the lead can run most
commands (the [guard](#the-lead-only-coordinates) blocks only file edits and integration commands), so it could get around them, for example by editing the team's record or starting another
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
- Use its own subagents for searches and short checks.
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
`rein team status` is the source of truth, and for a dynamic team it shows `dynamic · N/max active
members` after the tier.

**Cost.** An idle member costs no tokens: it waits for a message and does nothing until one arrives
(in a test, an idle member's transcript stayed unchanged for about five minutes). What costs tokens is
how many members work at the same time. Each open session also uses memory, about 250 MB per Claude
Code process, so the default limit of 8 means up to nine sessions, around 2 GB. Above a limit of eight,
rein warns: `A dynamic limit of <max> allows <max + 1> Claude sessions at once. Idle members cost no
tokens, but each one that works does, and each session uses memory (about 250 MB).` On a machine with
little memory, pass a lower `--max`. rein never removes a member on its own; to free memory, ask the
lead to remove idle members, or run `rein team remove` yourself.

### Removing a member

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
  `rein team remove <member> --discard` ([sweep](#where-members-work-git-worktrees)).
- Its name is never given to a new member: after removing `reviewer-01`, a new reviewer
  (`rein team add reviewer --new`) is `reviewer-02`, a new conversation. To get `reviewer-01` back
  instead, see [below](#bringing-back-a-removed-member).

To end the whole team, including the lead, use `rein team stop` (`rein team remove lead` says so:
`The lead is not a member; stop the whole team with rein team stop <run>.`). A removed member's session
is gone, so its teammates can no longer message it; the lead tells them when it removes one.

### Bringing back a removed member

`rein team add` brings a removed member back by default, resuming its own conversation, so it keeps
what it learned:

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
Brought back reviewer-01 (reviewer) to team imgx-review-01, resuming its conversation (removed 2 h ago).
  session: imgx-review-01-reviewer-01  (it will tell imgx-review-01-lead-01 it is back)
  open it: tmux attach -t rein-imgx-review-01-reviewer-01
```

The member's first new message is a one-time notice: it was brought back (with the removal time in
UTC), the team may have changed, its current teammates are in its system prompt, and it must not
continue earlier work on its own. It introduces itself to the lead and waits for a task. A
member that never saved a conversation comes back `as a new session` and introduces itself like a new
member. A later `rein team resume` does not repeat the notice.

In a dynamic team, a member brought back counts toward `--max` again (`add` refuses it at the limit)
but is not checked against `--allow`. It keeps the model, effort and compaction window it had. If its persona no longer
exists, `add` refuses it.

### Resuming a team

If the lead's terminal closes or the machine restarts, bring the team back from the project
folder:

```sh
rein team resume                  # this folder's team that has something down
rein team resume imgx-review-01   # a specific run (also: --run imgx-review-01)
rein team resume --print-cmd      # show what it would do, without doing it
```

What comes back:

| Session | What `resume` does |
| --- | --- |
| Lead | Reopens in this terminal, in the team's folder, resuming its own conversation. Its team prompt is generated again from the current members (including ones added with `rein team add`), with a note saying when it was resumed (UTC) and which members were restarted, so it can check their work. `REIN_TEAM_RUN` is set again. |
| Member that is down | Starts again in tmux, resuming its own conversation, with no first message: it waits for the lead. A member whose pane exited is restarted the same way. |
| Member still up (or starting) | Left alone, so two processes never share one session. |
| Session that never saved a conversation | Starts as a new session with the same name; a member introduces itself to the lead, as on start. |

With worktrees, `resume` sweeps the team's worktrees first, and a member it starts gets its worktree again
when it is gone (`rein team stop` removes merged ones), on the member's own branch.

rein finds each conversation by its exact session name, among the transcripts saved in the team's
folder since the team started and not open right now. A session counts as open only while its
Claude Code process runs: after a crash or reboot, the session file Claude Code leaves behind does not
count, even when its PID now belongs to another process (checked on Linux through `/proc`; elsewhere
only the PID is checked). This also applies to `status`, `list` and the menu.

Model, effort, cost tier, compaction window, permission mode and language come from the run, so `--model`, `--effort`, `--tier`,
`--autocompact`, `--mode` and `--lang` are rejected. `/model` changes a model inside a session until it ends; resuming passes the
recorded model again, when the run has one. Each session keeps the model and
effort recorded when it was created, even if its persona's frontmatter changed since. Teams started
before persona defaults existed (rein 0.13 and earlier) recorded none, so their sessions keep running
without them; a member added later with `rein team add` gets its persona's default.

Which team, without `<run>`:

1. The team of the session you run it in (`$REIN_TEAM_RUN`), e.g. a member's Bash, unless that team
   was stopped: then it says `Nothing to resume here.` and names it.
2. Otherwise this folder's team (or one in a folder above or below it) that is not stopped and has
   its lead closed or a member down. With several, rein asks which one, or, outside an
   interactive terminal, lists them for `--run`. With none, it says `Nothing to resume here.` and names
   any stopped teams.

A team stopped with `rein team stop` is resumed only when you name it with `<run>` or `--run`, and
resuming it marks it as running again.
A stopped team takes no new session otherwise: `rein team add` and `rein team refresh` say `Team <run> is stopped: bring it back with rein team resume <run> first.`, and a `resume` that a `stop` interrupts starts no further member. A `rein team add` that fails leaves the team's record as it was.

`resume` reopens the lead only in an interactive terminal, and only when it is not open
already. Otherwise it brings back the members that are down, names them (`resumed: x, y · started
fresh: z`, or `no member needed reviving`) and leaves the lead alone:

- If the lead is open in another terminal, `resume` says so.
- Outside a terminal (for example, from a member's Bash), it prints `Open it in a terminal with: rein
  team resume <run>`.

Both cases exit with code 0. Running `resume` again when everything is up changes nothing.

rein shows where resuming is possible: `rein team status` ends with `Resume with: rein team resume
<run>`, `rein team list` marks running teams whose lead is closed and lists teams with nothing
up (after a reboot, for example) under **Resumable here**, and the [team menu](#teams) (`rein team`, or
**Team** in `rein`) offers **Resume a team** first. tmux and a trusted folder are needed only when a member
has to start.

### Deleting old runs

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
◆  Team runs to delete (space selects, enter confirms)
│  ◻ proj-team-01 · stopped · 9 d ago (1 member)
│  ◻ proj-team-02 · running · 1 d ago (rein team stop proj-team-02 first)
```

Each line shows the run, its state (`stopped`, `resumable` or `running`) and the time since it last
started, resumed or stopped; with `--all`, the folder comes after the run
(`other-team-01 · ~/other · stopped · 20 d ago`). Then rein lists the chosen runs and asks
`Delete these team runs?`, saying `Deletes rein's records. Task boards are archived; specs and Claude Code conversations are kept.`
`--yes` skips this question. Picking needs an interactive terminal; elsewhere, name the runs and add
`--yes`.

| Option | What it does |
| --- | --- |
| `<run>...` | Deletes these runs, from any folder. Only run names are accepted (`<folder>-<team>-NN`, as `rein team list` shows them); a path or `..` is refused. In a terminal it asks first, unless you pass `--yes`; outside one it fails with `not a terminal: add --yes to delete without asking`. |
| `--all` | Lists the runs of every folder instead of only this one's. |
| `--dry-run` | Prints one line per run and deletes nothing, in a terminal or not: `Would delete proj-team-01 · stopped · 9 d ago` (the state is `stopped` or `resumable`), with the folder after the run (`· ~/proj ·`) with `--all` or named runs. A running run shows as `proj-team-02 is running: skipped`, and one whose worktrees hold unmerged work as `proj-team-03 holds work in worktrees: skipped (developer-01); rein team prune --discard drops it`. Naming a running run is an error. |
| `--yes` | Deletes without the confirmation. |
| `--discard` | Deletes the board without archiving it, and removes the run's worktrees and their branches even when they hold work that is not merged. Without it, a run with such work is kept and rein names the members (`rein: <run> kept: its worktrees hold work (<members>); merge it, or run rein team prune --discard <run>`). |

What it deletes and what it keeps:

- **Deleted:** rein's files for the run in the state folder: `<run>.json`, the `<run>/` folder (session
  files and the pm's `board.md`) and `<run>.lock`; for a run whose board is in `.rein/runs/<run>/`, that folder too. The run no longer appears in `list`, `status`, the menu or the hub, and cannot be
  resumed.
- **Archived:** the run's `board.md`, copied to `.rein/boards/<run>.md`, or to your private folder for the
  project in `external` mode or when the project folder is gone. rein prints `Archived the board of <run> in
  <path>.` It never writes over an archive: a run name used again gets `<run>.2.md`. A board nobody changed
  is not kept, and `--discard` keeps none. When the board cannot be archived, the run is kept and rein says
  why.
- **Kept:** the project's specs and archived boards, and everything of Claude Code: the conversations (you can still open one with `claude
  --resume`), `~/.claude.json` and session titles. Saved team definitions are not touched either.
- **Worktrees.** Before it deletes the record, `prune` [sweeps](#where-members-work-git-worktrees) the run's
  worktrees: merged ones go with their branches, and a run that still holds work is kept (`--discard` drops it).
- **Running runs are refused.** A run is running while a member's Claude Code process is alive, its
  lead is open, or a member's host (see **Session hosts** above) is unknown to this rein, even if the run
  was marked stopped. It is disabled in the list, and naming it fails with `<run> is running: rein
  team stop <run> first`. Run `rein team stop <run>` first; `prune` never stops a live session.
- **Dead tmux sessions are closed.** A run that crashed can leave tmux sessions whose program has
  exited. They do not block `prune`: the list adds `· 1 dead session`, the confirmation says
  `Deletes rein's records, and closes 1 tmux session whose program has exited. Task boards are
  archived; specs and Claude Code conversations are kept.`, and rein closes them along with the files
  (`Deleted team run proj-team-01 and closed rein-proj-team-01-developer-01.`). `--dry-run` names them
  (`… · 1 dead session, closing rein-proj-team-01-developer-01`).
- **A busy run is kept.** If another rein holds the run's lock at that moment, rein warns
  `rein: <run> is busy (another rein holds its lock); try again` and goes on with the others.

## Environment

| Variable | Meaning |
| --- | --- |
| `REIN_LANG` | Default persona and menu language |
| `REIN_CLAUDE_BIN` | `claude` binary to run (default `claude`) |
| `REIN_REMOTE_CONTROL` | `off` to start sessions without Remote Control (on by default; team members never have it) |
| `REIN_AUTOCOMPACT` | Auto-compact window for every session (default `256000`; `off` to leave it to Claude Code); a team's [own windows](#compaction-window-per-session) win over it |
| `REIN_HUB` | `off` to start a team's lead without the [rein hub](#watching-the-team-the-rein-hub) pane (on by default) |

## Development

```sh
npm test          # vitest (copies src/shared into the hub first)
npm run test:hub  # the hub's own tests, with `claude plugin test`
npm run test:coverage  # the vitest run again, with a coverage report in coverage/
npm run typecheck
npm run build     # compiles src/ into dist/
npm run dev       # recompiles dist/ on every save; with `npm link`, `rein` runs it right away
```

Every push to `main` and every pull request against it is also analyzed by
[SonarCloud](https://sonarcloud.io/project/overview?id=jnerytech_rein), with the coverage of `src/`
(`.github/workflows/sonar.yml`). It only reports: a red quality gate blocks neither a merge nor a
release. Pull requests from forks and from Dependabot get no token, so they are not analyzed.

To check the published package without touching a linked `rein`: `npx @jnerytech/rein@latest --version`.

`dist/` is not in git: `npm publish` builds it, and a clone runs `npm run build` before `rein` works.
Commit a change to `src/` without `dist/`. `mods/rein-hub/shared/` is not in git either: it is a copy of
`src/shared/` that the hub needs inside its own folder, and `npm test`, `npm run test:hub`, `npm run build`
and `npm pack` write it first (`npm run sync:hub` does it alone).

GitHub Actions runs `typecheck`, `test` and `build` on every push to `main` and on every pull request
(`.github/workflows/ci.yml`), on Node 26.15, the oldest version `engines` allows. With nvm, `nvm use` picks
the Node line from `.nvmrc`.

Releasing to npm: do not run `npm publish` yourself. Push a version tag, and GitHub Actions publishes it.

```sh
npm version 0.35.0 --no-git-tag-version   # updates package.json and package-lock.json
git commit -am "Release 0.35.0: <summary>"
git tag -a v0.35.0 -m v0.35.0
git push origin main v0.35.0
```

`.github/workflows/release.yml` checks that the tag is on `main` and matches `package.json`. It tests,
builds and packs the package in one job, publishes that package with provenance from another, and
creates the GitHub release. It holds no token: npm trusts the repository and that file name (trusted
publishing). The trust is set once, from an account with two-factor authentication:

```sh
npm trust github @jnerytech/rein --repo jnerytech/rein --file release.yml --allow-publish
```
