# Usage

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/usage.md)

**On this page**

- [Commands](#commands)
- [Options](#options)
- [Model and effort](#model-and-effort)
- [Cost tiers](#cost-tiers)
- [Remote Control](#remote-control)
- [Context window: compaction at 256K](#context-window-compaction-at-256k)
- [Interactive mode](#interactive-mode)
- [Session names](#session-names)
- [Environment](#environment)

The commands, then the options they share.

## Commands

```
rein                        Interactive menu: one persona session or a team
rein --<persona> [args...]  Start claude with that persona (yolo by default)
rein --<persona> --last     Resume this folder's latest session of that persona
rein --plain [args...]      Start claude with rein's defaults, no persona
rein team [...]             Start or manage a team of personas (see Teams)
rein context [...]          Show and edit your context files (see Project context)
rein project store [...]    Show or move where rein keeps this project's files (see Project files)
```

## Options

| Option | Meaning |
| --- | --- |
| `--persona <name>` | Same as `--<name>` |
| `--lang <tag>`, `--pt` | Persona language (default `en`, or `$REIN_LANG`); `--pt` = `--lang pt-BR`. With no persona and no other argument, either one opens the [menu](#interactive-mode) in that language. A tag rein lacks falls back to one with the same language, ignoring case and region (`pt`, `pt_BR`, `pt-PT` → `pt-BR`), then to `en` with a warning |
| `--safe` | Keep Claude's normal permission prompts (same as `--mode default`) |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `plan` |
| `-i`, `--interactive` | Open the menu, even with other arguments |
| `--list` | List personas, with their model and effort in each [cost tier](#cost-tiers) and where a team member with each one works |
| `--last` | Resume this folder's latest saved session of the persona (new one if none) |
| `--print-cmd` | Print the `claude` command instead of running it; it may write [`.rein/.gitignore`](project-files.md#where-rein-keeps-project-files) |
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

## Model and effort

Every built-in persona has a default model and effort (see the [persona table](personas.md#personas) or
`rein --list`), and rein passes them as `--model` and `--effort`. Each field is resolved on its own, and
the first value set wins:

1. What you chose: `--model`/`--effort` on the command line, the menu, a team's `--model`/`--effort`, a
   member's `model`/`effort` in a team file, or `--recruit-model`/`--recruit-effort`.
2. The persona's `model:`/`effort:` [frontmatter](personas.md#your-own-personas); in a team with a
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

> **Decision personas run on opus.** The deciding personas (lead, architect, security, reviewer, debugger,
> pm, researcher, persona-creator) run on **opus** with medium effort, in single sessions too, and the
> others on sonnet with high effort. That can raise your usage.
>
> - A persona's default is passed as `--model`/`--effort`, so it wins over your Claude Code settings:
>   the `model` in `settings.json` and `ANTHROPIC_MODEL`. If you pinned sonnet there,
>   `rein --architect` now runs on opus, and so does `rein --architect --last`.
> - A model you picked with `/model` inside a session lasts until the session ends. Resuming it with
>   `--last`, `-c` or `--resume` passes the persona's default again; a team's `rein team resume` passes
>   the value recorded in the run.
> - To turn it off, pass `--model`/`--effort` yourself, or write your own copy of the persona in the
>   user or project layer with `model: default` and `effort: default`
>   (see [Your own personas](personas.md#your-own-personas)).

## Cost tiers

A [team](teams.md#teams) runs in one cost tier, `low`, `medium` (the default) or `high`, and each session gets the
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

Set it with `rein team --tier <t>`, in the [team menu](teams.md#teams), or with `"tier"` in a [team file](teams.md#teams)
(`--tier` wins, and `--save` keeps it). It covers the lead, the members and the ones recruited or added later; the run records
it, `rein team status` shows it, and `rein team set --tier <t>` changes it on a [running team](teams.md#teams). A `--model`, `--effort` or other value you chose still wins, field by
field. Anything other than the three names is refused before the team starts. A single session has no tier:
it runs on the `medium` values. A persona of yours without [tier lines](personas.md#your-own-personas) runs on its
`model:`/`effort:` in every tier.

## Remote Control

Every interactive session rein starts has
[Remote Control](https://code.claude.com/docs/en/remote-control) on (`--remote-control`), so you can follow
and steer it from claude.ai or the Claude app. It shows there under the session's name. In a
[team](teams.md#teams), only the lead has it: members start without it, so they do not fill that session list.

- Remote Control needs a claude.ai login (Pro, Max, Ultra, Team or Enterprise; on Team and Enterprise an
  Owner turns it on in the admin settings). With an API key, Bedrock, Vertex or Foundry, Claude Code starts
  the session anyway, with Remote Control off.
- rein leaves it out in print mode (`-p`) and when you pass `--remote-control`/`--rc` yourself.
- Leaving the flag out does not override Claude Code: with **Enable Remote Control for all sessions** on
  in `/config`, team members connect too.
- `REIN_REMOTE_CONTROL=off` turns it off.

## Context window: compaction at 256K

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
  [Compaction window per session](teams.md#compaction-window-per-session).
- Claude Code's own `CLAUDE_CODE_AUTO_COMPACT_WINDOW` variable takes precedence over the flag.

## Interactive mode

`rein` on its own opens a menu. The first step, **Start**, picks what to launch:

- **Persona**: one Claude Code session. The menu then asks for the persona (or **None** for plain
  Claude Code), the language (when the persona has more than one), permissions, model, effort, the
  session and, for a new persona session, its name. For model and effort, `default (persona: opus)`
  keeps the persona's value.
- **Team**: a lead plus members in the background. The menu continues as [`rein team`](teams.md#teams).
- **Project settings**: where rein keeps this project's files, whether git ignores `.rein/` and tracks the
  specs, and whether teams share one board (see
  [Where rein keeps project files](project-files.md#where-rein-keeps-project-files)). When the only rule that ignores `.rein/`
  is on this machine (`.git/info/exclude`, or a global `core.excludesFile`), the item reads `Git ignores
  .rein/: yes (only on this machine)`: other clones would track `.rein/`. Enter explains that and offers to
  write `.rein/.gitignore`, which reaches every clone. Not shown outside a project.

The session step offers a new session, the persona's five most recent saved sessions in this folder
(e.g. `Resume imgx-architect-02`, with when it was last used), continue latest or Claude's own picker.
rein then shows the resulting `claude` command and asks before launching.

### Esc and Ctrl+C

In both menus (this one and `rein team`), Esc goes back one step: on lists, text
fields, the Launch question and the wait for Claude's team name ideas. When you build a session or a
team, a step asked again starts on your earlier answer. On a first screen, with nothing to go back to,
Esc leaves the menu. Ctrl+C leaves it from any step.

### Menu language

Both menus (this one and `rein team`) speak English and Brazilian Portuguese: titles,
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

## Session names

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

## Environment

| Variable | Meaning |
| --- | --- |
| `REIN_LANG` | Default persona and menu language |
| `REIN_CLAUDE_BIN` | `claude` binary to run (default `claude`) |
| `REIN_REMOTE_CONTROL` | `off` to start sessions without Remote Control (on by default; team members never have it) |
| `REIN_AUTOCOMPACT` | Auto-compact window for every session (default `256000`; `off` to leave it to Claude Code); a team's [own windows](teams.md#compaction-window-per-session) win over it |
| `REIN_HUB` | `off` to start a team's lead without the [rein hub](hub.md#watching-the-team-the-rein-hub) pane (on by default) |
