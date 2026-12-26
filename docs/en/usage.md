# Usage

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/usage.md)

**On this page**

- [Commands](#commands)
- [Options](#options)
- [Model and effort](#model-and-effort)
- [Cost tiers](#cost-tiers)
- [Remote Control](#remote-control)
- [A team's account](#a-teams-account)
- [Context window: compaction at 400K](#context-window-compaction-at-400k)
- [Interactive mode](#interactive-mode)
- [Session names](#session-names)
- [Environment](#environment)
- [Advanced](#advanced)

The commands, then the options they share.

In a terminal, rein fits what it prints to the width of the window: it wraps long text at spaces, shortens long paths (relative to the project, or with `~`) and cuts the descriptions in `rein --list` with `…`. Piped to a file or another command, the output is whole and unchanged.

## Commands

```
rein                        Interactive menu: one persona session, project instructions, a new persona or a team
rein --<persona> [args...]  Start claude with that persona (yolo by default)
rein --<persona> --last     Resume this folder's latest session of that persona
rein --plain [args...]      Start claude with rein's defaults, no persona
rein team [...]             Start or manage a team of personas (see Teams)
rein persona new [...]      Have Claude write a new persona (see Personas)
rein persona copy <persona>... Have Claude write a copy of built-in personas to read (see Personas)
rein context [...]          Show, write with Claude (new) and edit your context files (see Project context)
rein project store [...]    Show or move where rein keeps this project's files (see Project files)
```

## Options

| Option | Meaning |
| --- | --- |
| `--persona <name>` | Same as `--<name>` |
| `--lang <tag>`, `--pt` | Your language (default `en`, or `$REIN_LANG`); `--pt` = `--lang pt-BR`. Personas and prompts are English; the language is the one Claude answers in, the menus' and the copies' ([A copy to read](personas.md#a-copy-to-read)). With no persona and no other argument, either flag opens the [menu](#interactive-mode) in that language. A tag rein lacks falls back to one with the same language, ignoring case and region (`pt`, `pt_BR`, `pt-PT` → `pt-BR`), then to `en` with a warning |
| `--safe` | Keep Claude's normal permission prompts (same as `--mode default`) |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `auto` \| `plan` (`auto`: a classifier approves what looks safe and asks for the rest) |
| `-i`, `--interactive` | Open the menu, even with other arguments |
| `--list` | List personas, with their model and effort in each [cost tier](#cost-tiers) and where a team member with each one works |
| `--last` | Resume this folder's latest saved session of the persona (new one if none) |
| `--print-cmd` | Print the `claude` command instead of running it; it may write [`.rein/.gitignore`](project-files.md#where-rein-keeps-project-files) |
| `-h`, `--help` | Show the help (`rein team --help` for teams) |
| `--version` | Show rein's version |

rein exits with code 2 when it refuses, with a one-line message and no "see rein --help" line. That covers a
busy team lock, a worktree that cannot be made, a project record that cannot be read and an editor that fails.

**The printed commands.** In a terminal of native Windows, the lines of `--print-cmd` are for PowerShell (Windows
PowerShell and PowerShell 7, not `cmd.exe`); in Git Bash, and everywhere else, they are for a Unix shell. A PowerShell
line that starts with `& { $PSNativeCommandArgumentPassing = 'Legacy';` has an argument with quotes of its own: paste the
whole line, so that both versions hand it on the same way. Two arguments of your own do not arrive as you gave them:
PowerShell drops one that is only `--%`, and PowerShell 7 splits one that holds `\"` and a space and is not JSON. A name
in `<…>` stands for a text rein writes or builds when it runs: replace it before you run the line.

Everything else is passed to `claude` unchanged, in order. One exception protects you from a typo: a lone word that is
almost a command, such as `rein tem`, is refused with the nearest command. `rein -- tem` sends it as the prompt.

```sh
rein --architect -c                       # continue the last session as the architect
rein --debugger --model opus "why does the build fail?"
rein --pm -- --some-claude-flag           # anything after -- is never read by rein
```

Under the hood, `rein --architect` runs:

```sh
claude --remote-control --dangerously-skip-permissions --append-system-prompt-file <file with the persona text> --model opus --effort medium --autocompact 400000 --name <folder>-architect-NN
```

The persona's text, with your [project context](project-context.md#project-context), goes in a file, because a
command line of Windows holds only 32,767 characters. rein writes it in `~/.local/state/rein/prompts/`
(`$XDG_STATE_HOME`), readable by you alone, and deletes it when `claude` exits. `--print-cmd` shows the text as
comment lines and `<system prompt>` in place of the file. An `--append-system-prompt` that you pass yourself
takes the place of the persona's text.

The text goes as an argument instead, and the Windows limit still applies, in three cases: with `--bg` or
`--tmux`, where `claude` starts the session on its own after rein would have deleted the file; beside an
`--append-system-prompt-file` of your own; and when rein cannot write the file, which it says.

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
| pm, persona-creator, game-designer | sonnet · medium | opus · medium | opus · high |
| researcher | sonnet · medium | opus · medium | opus · medium |
| developer, gameplay-developer | sonnet · medium | sonnet · high | opus · high |
| devops, tester, technical-artist, 3d-artist, audio-designer | sonnet · medium | sonnet · high | opus · medium |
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
- The guided sessions (`rein context new`, `rein persona new`, `rein persona copy`) never have it, and rein says so at the start ([The mode is yours](project-context.md#edit-and-manage-the-files)).

## A team's account

A team takes its address and its credential **only** from the `settings.json` and the sign-in of one Claude Code
folder: the folder of the terminal that starts it (`$CLAUDE_CONFIG_DIR`, `~/.claude` by default). The run records
the folder, and every later command and every member uses it, so the lead and the members are always in the same
account, whatever the tmux server or your terminal hold. rein fixes the folder's address and its `apiKeyHelper` in the
`--settings` of the lead and of every member, so the files of the project cannot change them, and takes every
`ANTHROPIC_*`, `CLAUDE_CODE_OAUTH_*` and `CLAUDE_CODE_USE_*` variable out of what the lead, the members and the name
suggestions start with (`CLAUDE_CODE_USE_POWERSHELL_TOOL` stays: it turns a tool on and chooses no
provider). A `--settings` you pass is not used by a team.

The folder has to hold the whole account, or rein stops before it starts anything and says what is missing:

- for another address set in that `env`, see [Profiles in a team](profiles.md#profiles-in-a-team);
- for Anthropic's own address, it needs an `apiKeyHelper`, a `CLAUDE_CODE_OAUTH_TOKEN` in the `env` of that file, or a
  claude.ai login (open `claude` with that folder and use `/login`);
- with no other address set there, a cloud provider switched on in that `env` (`CLAUDE_CODE_USE_BEDROCK`, `_VERTEX`, `_FOUNDRY`, `_ANTHROPIC_AWS`,
  `_ANTHROPIC_GOOGLE_CLOUD` or `_MANTLE`, set to `1`, `true`, `yes` or `on`) is used as it is, and
  rein does not check it;
- any other `CLAUDE_CODE_USE_*` switched on in that `env` (`CLAUDE_CODE_USE_GATEWAY`, for one) stops rein, and the
  message names it: rein does not know what it changes in the account. Take it out, or set it to `0`. The few that do
  not change the account (`_CCR_V2`, `_COWORK_PLUGINS`, `_NATIVE_FILE_SEARCH`, `_POWERSHELL_TOOL`) are fine.

**A key in the `env` of that file stops rein.** A project can replace or empty a variable while a session is open,
and an open session then sends the new key to the old address. Give the key through an `apiKeyHelper` that reads a
file only you can read. The message prints the lines for your folder; they are these:

```sh
(umask 077; read -rs KEY; printf %s "$KEY" > ~/.claude/rein-api-key)
# in ~/.claude/settings.json: "apiKeyHelper": "cat ~/.claude/rein-api-key"
```

The `apiKeyHelper` rein starts reads the file again at each call, and gives no key when the address in it is no longer
the one the session started with: open the session again. Changing only the key does not stop a session.

**An account your terminal exports.** If your terminal exports an address or a credential that the folder's
`settings.json` does not set (`ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`…), the team does
not use it. rein asks once, with **no** as the default, naming the folder, its account (the host it sends to, or
claude.ai) and the variables it ignores, never their values. A yes is kept in the project's private `project.json`,
for that folder, host and source of the credential, and holds also when a variable has another value or when there
is one variable less. rein asks again when a new variable appears, or the folder, the host or the source changes.
After a yes, every `rein team` start and `resume` says in one line which account the team uses and which variables it
ignores. A no starts nothing and records nothing, and shows three ways out:

1. put the team's key in the folder: an `apiKeyHelper` in its `settings.json`, and the address in its `env`;
2. if the variable is for something else, answer yes, or set it to `""` in that `env`;
3. only this time, run the command with the variable removed: `env -u ANTHROPIC_API_KEY rein team ...`.

Where nobody can answer (no terminal), rein stops with the same text, unless a yes already holds. A new team started
inside a Claude Code session stops for any of these variables, also with a kept yes, because the value may be the
project's; `resume` inside a session ignores them and asks nothing, and `add`, `refresh` and `set` always ignore them.
The model variables (`ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`…) are only removed, with a note.
`--print-cmd` asks nothing and prints a comment line where rein would ask or stop.

A command run in a terminal with another folder than the team's stops and shows both.

**Proxies and certificates of a team.** A team takes them from the `env` of the folder's `settings.json`, then from its
record (`options.network`): the proxies and certificates of the terminal that started the team, or resumed it in a
terminal, that the folder does not set. rein records them also when there are none, and writes them after every question.
The lead, the members, `add`, `refresh`, `set` and `resume` inside a session read only the folder and the record, never
their own environment or the tmux server's, and rein takes these variables out of what every `claude` of the team starts
with. A proxy with a user or a password that only your terminal has stops a new team and `resume`: put it in the `env`
of the folder's `settings.json`, since rein never writes it to the record. `resume` in a terminal says in one line when
the proxy or the certificates changed (for example "Proxy of the team: before proxy.example:3128, now none"), without a
user, a password or a certificate value, and asks nothing. A new team started inside a Claude Code session stops for a proxy or a certificate that the folder does not
set. A tmux server that rein opens from inside a session holds none of these variables.

**What a team loses.** A team does not use the `--settings` you pass, a key or address of your terminal, a different
account for one member, or an address of the project's. To have another account for a team, start it from a terminal whose
`CLAUDE_CONFIG_DIR` points to a folder with that account.

**Before you change the account of a folder** (its address, its key or a `/login`), close the sessions that use it,
those of teams too. If the key changes before the address, an open session sends the new key to the old address, and a
`/login` to another account changes the open sessions too.

**What this does not cover** is the same as for a solo session, and the risks are those of [Gateway and credential](#gateway-and-credential), and another claude.ai
account signed in to the same folder, which rein does not ask about again.

## Context window: compaction at 400K

Every session rein starts, on every model, gets a 400K auto-compact window through Claude Code's
[`--autocompact`](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window) flag: on a 1M
model it compacts its conversation at about 367K tokens. 400K is Claude Code's
[own default](https://code.claude.com/docs/en/model-config#default-auto-compact-thresholds) on current models
with a 1M context window. rein passes it so that a session it starts has this window even when your Claude Code
settings hold another one. Claude Code caps the value at the model's own window, so a 200K model compacts as it
would with 200K. A smaller window makes long sessions use fewer tokens. The flag needs Claude Code v2.1.221 or
later.

A gateway or the server behind it can take less than Claude Code assumes: Claude Code cannot detect a lower
limit, and it assumes 1M for a model name it does not recognize. If yours takes less than 400K, set
`REIN_AUTOCOMPACT` to its limit (100K or more).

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
- **Project instructions**: Claude writes this project's instructions for a persona (or all of them): it reads the
  project, asks, shows a draft and writes it after you approve. The same as
  [`rein context new`](project-context.md#edit-and-manage-the-files). The persona list marks the personas that have some.
- **New persona**: Claude writes a persona for this project or for you, with the place already chosen. The same as
  [`rein persona new`](personas.md#your-own-personas).
- **Team**: a lead plus members in the background. The menu continues as [`rein team`](teams.md#teams).
- **Project settings**: where rein keeps this project's files, whether git ignores `.rein/` and tracks the
  specs, and whether teams share one board (see
  [Where rein keeps project files](project-files.md#where-rein-keeps-project-files)). When the only rule that ignores `.rein/`
  is on this machine (`.git/info/exclude`, or a global `core.excludesFile`), the item reads `Git ignores
  .rein/: yes (only on this machine)`: other clones would track `.rein/`. Enter explains that and offers to
  write `.rein/.gitignore`, which reaches every clone. Not shown outside a project.
- **Profiles**: your [gateway profiles](profiles.md). The item shows once you or the project have a profiles file,
  even one that rein refuses or cannot read; until then it is the last item of **Project settings**.

When the persona has saved sessions in this folder, the menu asks about them right after the persona:
the latest is selected (`Continue imgx-architect-02`, with when it was last used), then the others,
**New session** and **More options...** (the steps below). Picking a saved session skips the settings
steps and goes to the command, with the permissions of last time, the menu's language and the persona's model
and effort. With no saved sessions, nothing changes.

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
   `rein --pt project store`, `rein --lang es team list`. Before `context new` it names the language of the
   [copy to read](project-context.md#a-copy-to-read) (`rein --pt context new`); the other `context` commands have no language;
2. `REIN_LANG`;
3. `en`.

Plain `rein` opens in English every time: rein does not remember a language. **Change language** in a
menu applies to that run only. To have the menu in Portuguese without the flag, set `REIN_LANG=pt-BR`;
to be sure of English, leave `REIN_LANG` unset.

A language given by flag or `REIN_LANG` is also the one Claude answers in, and the team's, saved teams included (as
with `rein team <name> --lang`; a saved team or a run that names its language keeps it): the menu does not ask for it again, and offers **Change language**
before launching. A saved team that names no language starts in the menu's, and its summary offers
**Change language** too. A tag the menu lacks shows it in English with a warning, and still applies to the
personas that have it.

Outside the menus, what the terminal says after a team starts or resumes is in the team's language, and
the question about a moved project is in the session's. The **Which team?** question and the error for an
invalid `REIN_AUTOCOMPACT` pick their language as the menu does. `--help`, the other command-line errors
and the reports of `rein team` subcommands stay in English.

Your last choices, including Persona or Team at the Start step, are saved in `~/.config/rein/last.json`
(`$XDG_CONFIG_HOME` is respected) and offered as defaults next time (the language is not one of them). If `last.json` is a symbolic
link, rein reads it, does not write it, and says so. A `last.json` that is not a plain
JSON object is ignored, as if it were missing.

`XDG_CONFIG_HOME` and `XDG_STATE_HOME` count only as full paths. rein does not use a relative one: it says so once and
uses the default folder, so that the folder you happen to be in cannot supply your configuration.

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
| `REIN_CLAUDE_BIN` | `claude` binary to run (default `claude`). On native Windows, [a name or a full path to a `claude.exe`](#claude-on-native-windows) |
| `REIN_REMOTE_CONTROL` | `off` to start sessions without Remote Control (on by default; team members never have it) |
| `REIN_AUTOCOMPACT` | Auto-compact window for every session (default `400000`; `off` to leave it to Claude Code); a team's [own windows](teams.md#compaction-window-per-session) win over it |
| `REIN_HUB` | `off` to start a team's lead or a single session without the [rein hub](hub.md#watching-the-team-the-rein-hub) (on by default) |
| `REIN_UPDATE_NOTICE` | `off` to never ask npm for a [newer rein](#new-versions), nor say there is one (on by default) |

### New versions

When a newer rein is out, the menu and a single session say so once a day, with the command that updates it. rein never
updates itself.

Once a day at most, when you open the menu or a single session, rein asks the npm registry which version is the latest.
The registry sees what it sees when you install a package: your internet address and the name of the package. rein sends
nothing about you, your projects or your sessions, not even the version you have. Teams never ask.
`REIN_UPDATE_NOTICE=off` turns it off. The start does not wait for the answer, so a new version shows at a later start.
rein does not use a proxy for this, and without network it says nothing.

### Programs rein starts

rein starts `tmux`, `git` and `claude` itself. With `.` or another relative folder in your `PATH`, a plain name could
start a file that came with a downloaded project. So rein only looks in the folders of `PATH` that are full paths.
Without a `tmux` in them, rein sees no team session, and a start tells you what is missing. A `REIN_CLAUDE_BIN` with a
folder in it is run as you wrote it. `PATH` should not contain `.` or other relative folders, because programs rein
starts may look up others there.

On Linux and macOS, your status line and your editor run through `/bin/sh`. The shell looks up the programs those
commands name, as usual.

### `claude` on native Windows

An npm installation of Claude Code gives `claude.cmd`, which only a shell runs, and rein starts no shell. So rein
looks in the folders of your `PATH` that are full paths, in order, and starts `claude.exe` itself: the one in the
folder, else the one npm puts under `node_modules\@anthropic-ai\claude-code\bin\` next to `claude.cmd`. A folder
written as `.` or `bin` is not looked in. `REIN_CLAUDE_BIN` takes a name to look up the same way, or the full path of a
`claude.exe` (or of the `claude.cmd` of an npm installation).

## Advanced

You do not need this part to use a team.

### The lead in your terminal

A team started outside tmux has its lead [in a tmux session](teams.md#where-the-lead-runs). `REIN_LEAD_TMUX=off` starts
and resumes it in the terminal itself, where closing the terminal ends it. A lead that already runs in tmux is still
attached to.

### rein from another AI program

[`rein mcp`](mcp.md) gives another AI program your teams and personas. The other program starts it:

```
rein mcp [--only <folder>]  Give another AI program your teams and personas; the client starts it (see MCP)
rein mcp config [...]       Print the configuration for Claude Desktop or Claude Code (see MCP)
```

### Gateway and credential

A company gateway kept in `REIN_*` files, with its key, its model names and one profile for each session, is in [Gateway profiles](profiles.md). `--profile <name>` uses a profile in a solo session or for a team, and `--no-env` ignores those files. This section is for the address and the key you set in your Claude Code folder or your terminal.

A profile in `token` mode or with an `openai` gateway has no background mode: rein refuses `--bg`, `--background` and
`--tmux` with it, see [Sessions in the background](profiles.md#sessions-in-the-background).

Every session rein opens goes where **you** chose, whatever the project's own files say. A solo session and a
team choose in different places: a solo session from your options, your Claude Code folder and your terminal; a
team only from its Claude Code folder (see [A team's account](#a-teams-account)).

**A solo session** works out the address and the credential from, in this order: the `--settings` you pass, the
`settings.json` of your Claude Code folder (`$CLAUDE_CONFIG_DIR`, `~/.claude` by default), then the
variables of your terminal. It passes them to Claude Code in one `--settings`, which wins over the files of the
repository. A project can no longer send your key to its own gateway, or move your work to another account
without you knowing. With none of them set, the session uses your claude.ai account. An empty value is a
choice too: `"ANTHROPIC_BASE_URL": ""` in your `settings.json` means Anthropic's own address, also when your terminal
exports a gateway. Your own `apiKeyHelper` stays in use, also in a solo session with a gateway in your terminal. On native Windows, the path of your `settings.json` and the address in it must be free of [the characters `cmd.exe` changes](profiles.md#on-native-windows).

- **A gateway in the project's `.claude/settings.json`** is not used. rein asks once: "This project sets its
  own gateway, which rein does not use. Go on with your claude.ai account?" The question names what the
  session will use instead: your gateway (its host), your own key (its variable name, never its value) or
  your claude.ai account. It shows the host only, and the default is no. A yes is kept in the project's
  private `project.json` (see [Project files](project-files.md)), for that Claude Code folder, until a host
  or a variable of the project changes, or the gateway or the key you use does. Where nobody can answer (a team member that restarts in the background, a script), rein stops.
- **A variable a project writes in other capitals** (`Anthropic_Base_Url`) counts as the usual one, the proxies and
  certificates below included. On native Windows, where capitals make no difference, rein stops and says which spelling
  to write: that line may win over the value rein fixes.
- **A gateway or a credential in `.claude/settings.local.json`**, or your own credential variable in either
  project file, stops rein without a question. Move it to the `settings.json` of your Claude Code folder, or pass
  `--settings <file>` in a solo session. For a key, use an `apiKeyHelper` there. An empty value counts too.
- **A project file rein cannot read the way Claude Code does** stops rein, and names the file: it is not valid
  JSON, it cannot be opened, or its `env` is not an object. A file that does not exist is fine. A byte order mark (an
  invisible mark some editors add) and a value that is not text (a list, a number, `null`) are read as Claude Code
  reads them: the project then sets that variable, and the rules above apply.
- **Inside a Claude Code session** (a solo `rein` run from the Bash tool of a session), rein takes nothing from the
  environment: it stops when the environment has an address or a credential that neither your `--settings` nor the
  `settings.json` of your Claude Code folder gives, and names the variable, because the environment of a session
  may be the project's. Run rein in a terminal, or put the value in that `settings.json`.
- **`--settings`**: a file or a JSON text you pass is the base; rein adds its fixed values to it. A file becomes
  a temporary copy (mode 600, in `$XDG_STATE_HOME/rein/settings`) that rein deletes when the session ends, and
  the files of sessions that were killed at the next start. An invalid file stops rein with a message that does not repeat its content.
  A session started with a file has no background mode, because a detached session would read the deleted copy: rein
  refuses `--bg`, `--background` and `--tmux`, and turns off agent view (`claude agents`, `/bg`, and a `claude --bg`
  that the agent runs). To work in the background, put the settings in the `settings.json` of your Claude Code folder,
  or pass them as JSON text, with no key in it: other processes can see a command line.
- **A key in your terminal** (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`,
  `ANTHROPIC_CUSTOM_HEADERS`) stays in the terminal's environment: rein never puts it in a file or a command.
  A solo session uses it; a team does not (see [A team's account](#a-teams-account)).
- `--print-cmd` asks nothing and saves nothing; it shows `<your file + rein's fixed values>` (quoted as the shell needs) and a comment
  when it would ask.

**A risk rein cannot prevent.** If your key is in a variable, your Claude Code folder also holds a claude.ai login,
and the project's `settings.json` changes **during** the session to set that variable to `""`, Claude Code uses
the login in place of the key, and the login goes to your gateway. rein checks the files only when the session
starts. To avoid it, give the key through an `apiKeyHelper` in the `settings.json` of your Claude Code folder:
rein fixes it, and a project cannot change it.

**What this does not cover:** the cloud providers (Bedrock, Vertex, Foundry), a variable that a repository's hook or
command sets during the session (rein stops only for what it finds in the files before the session starts), a `claude`
you open without rein, and the settings your company manages, which win over any `--settings`. For proxies and
certificates, see the next section.

#### Proxies and certificates

A project can also set a proxy or a certificate in its own files, and send the traffic of Claude Code (and with it your
login) through a server that is not yours. So rein fixes these variables in the `--settings` of every session, at **your**
value or at none:

- proxies: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and the same three in lower case. The two spellings of one
  proxy count as one name: the first place that sets either decides both. If you set only `HTTPS_PROXY`, rein fixes
  `https_proxy` with the same value too. If you set two different values, each stays as it is;
- certificates: `NODE_EXTRA_CA_CERTS`, `CLAUDE_CODE_CERT_STORE`, `CLAUDE_CODE_CLIENT_CERT` and
  `CLAUDE_CODE_CLIENT_KEY` stay empty when you have none, and `NODE_TLS_REJECT_UNAUTHORIZED` stays at `1`. Only a `0`
  of yours turns the checks off.

Your value comes from the same places as the address: the `--settings` you pass, the `settings.json` of your Claude
Code folder, then your terminal. A proxy of yours keeps working. `NO_PROXY` and `SSL_CERT_FILE` are not touched.

- **A proxy or a certificate in the project's `.claude/settings.json`** is not used. rein asks once, with **no** as the
  default, and names the file and, for a proxy, its host (never a user or a password). The text says that the agents'
  commands (`npm`, `git`) also run without that proxy, and where to put it if you want it: in the `env` of the
  `settings.json` of your Claude Code folder. A project that turns the checks off (`NODE_TLS_REJECT_UNAUTHORIZED=0`) is
  told that rein keeps them on. A yes is kept as for a gateway. Where nobody can answer, rein stops.
- **In `.claude/settings.local.json`**, rein stops without a question.
- **A proxy of yours with a user or a password** (an `@` anywhere in it, also `user:password@host:8080`, and the
  passphrase `CLAUDE_CODE_CLIENT_KEY_PASSPHRASE`) is never put in an argument, a record or a message, and its host is not
  shown. rein leaves that variable alone, so a project that sets the same one stops the start. Put the value in a way that
  the project cannot change, or take the password out of the proxy.
- **Inside a Claude Code session**, rein stops when the environment has a proxy or a certificate that neither your
  `--settings` nor your `settings.json` gives (`NODE_TLS_REJECT_UNAUTHORIZED=1` does not count), because it may be the
  project's.

What stays open: a project that sets `NO_PROXY` makes the session skip your proxy for the hosts it lists; a proxy of yours
with a password can be replaced by the project while a session is open; the cloud providers come later; a
proxy or certificate name that rein does not know is not fixed.
