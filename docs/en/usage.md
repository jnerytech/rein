# Usage

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/usage.md)

**On this page**

- [Commands](#commands)
- [Options](#options)
- [Permission modes](#permission-modes)
- [Model and effort](#model-and-effort)
- [Cost tiers](#cost-tiers)
- [Remote Control](#remote-control)
- [Accounts and gateways](#accounts-and-gateways)
- [Context window: compaction at 400K](#context-window-compaction-at-400k)
- [Interactive mode](#interactive-mode)
- [Session names](#session-names)
- [Environment](#environment)
- [Remove rein](#remove-rein)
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
rein profile [...]          Keep your gateway profiles (see Gateway profiles)
rein memory [...]           Answer the preferences and facts that wait for your yes (see Team notes)
rein bring [add|remove]     Choose what of your own setup comes into this project (see Isolation)
rein secret [...]           Use the passwords of .env without reading them (see Passwords of .env)
rein note [<subject>]       Inside a session: write a note of the project (see Team notes)
rein log [on|off] [rein|claude]
                            Show the two logs, or turn them off and on (see Logs and bug reports)
rein report [--days <1-14>] [--claude]
                            Write one file for a bug report; nothing is sent (see Logs and bug reports)
rein read [--lang <lang>] [--translate|--no-translate]
                            Write one page with the project's documents, to read and hear (see Read and hear)
rein setup                  Show the setup a Claude session left here, and apply or delete it
rein setup facts|save|show  What a Claude session runs to draft your setup: nothing changes until your yes
```

## Options

| Option | Meaning |
| --- | --- |
| `--persona <name>` | Same as `--<name>` |
| `--lang <tag>`, `--pt` | Your language (default `en`, or `$REIN_LANG`); `--pt` = `--lang pt-BR`. Personas and prompts are English; the language is the one Claude answers in, the menus' and the copies' ([A copy to read](personas.md#a-copy-to-read)). Without it, Claude answers in the language you write in ([Answer language](#answer-language)). With no persona and no other argument, either flag opens the [menu](#interactive-mode) in that language. A tag rein lacks falls back to one with the same language, ignoring case and region (`pt`, `pt_BR`, `pt-PT` → `pt-BR`), then to `en` with a warning |
| `--safe` | Keep Claude's normal permission prompts (same as `--mode default`) |
| `--with-my-setup` | Start a session or team with your own instructions, skills, agents, plugins and MCP servers. Without it, a start is [isolated](isolation.md) |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `auto` \| `plan` ([what each one does](#permission-modes)) |
| `-i`, `--interactive` | Open the menu, even with other arguments |
| `--list` | List personas, with their model and effort in each [cost tier](#cost-tiers) and where a team member with each one works |
| `--last` | Resume this folder's latest saved session of the persona (new one if none) |
| `--print-cmd` | Print the `claude` command instead of running it; it may write [`.rein/.gitignore`](project-files.md#where-rein-keeps-project-files) |
| `-h`, `--help` | Show the basics in one screen, as `rein help` does. `rein help <command>` shows one command (`rein team --help` for teams, `rein team <command> --help` for one of their commands), `rein help all` everything. `help` followed by words that name no command is refused; `rein -- help me` sends them to Claude as the prompt |
| `--version` | Show rein's version; `rein version` too |

rein exits with code 2 when it refuses, with a one-line message and no "rein help all" line. That covers a
busy team lock, a worktree that cannot be made, a project record that cannot be read and an editor that fails.

**The printed commands.** In a terminal of native Windows, the lines of `--print-cmd` are for PowerShell (Windows
PowerShell and PowerShell 7, not `cmd.exe`); in Git Bash, and everywhere else, they are for a Unix shell. A PowerShell
line that starts with `& { $PSNativeCommandArgumentPassing = 'Legacy';` has an argument with quotes of its own: paste the
whole line, so that both versions hand it on the same way. Two arguments of your own do not arrive as you gave them:
PowerShell drops one that is only `--%`, and PowerShell 7 splits one that holds `\"` and a space and is not JSON. A name
in `<…>` stands for a text rein writes or builds when it runs: replace it before you run the line.

Everything else is passed to `claude`, in order. One exception protects you from a typo: a word that is almost a command, alone or before its subcommand
(`rein tem`, `rein tema status`), is refused with the nearest command. `rein -- tem` sends the word as the prompt.
The same holds for a word of `rein team` typed without `team` (`rein status`, `rein attach lead`), for `rein menu` and
for a persona flag with a typo (`--developr`). A sentence that only begins with such a word (`rein add a login page`)
is still the prompt. Such a word alone with a typo is refused too (`rein staus`), when four letters or more are there
and a letter is missing in the middle, typed twice or swapped with its neighbour; a word like `lint` or `step` is not.
Where the line you typed may hold a key, the refusal does not write it again: it says in words how to send it.

A request needs no quotes: `rein fix the login page`. Claude Code takes one argument as the prompt, so rein joins the
words into one. It does so for everything after `--`, and when only words are left once rein's own options are read,
with nothing before them but `-p`/`--print`, `-c`/`--continue`, `--verbose` or `--dangerously-skip-permissions`.
Otherwise the arguments go as you typed them, so quote the request: after any other option
(`rein --model opus "why does it fail?"`), when an option follows the words, and when the first word is a command of
Claude Code (`rein "update the docs"`; after `--` it needs no quotes, though a command word alone still runs:
`rein -- doctor`). Where rein can tell that words would be left behind, as after `--model opus`, it says so, shows the
quoted command and starts the session all the same. Your shell still reads the line first: quote a text that has a
character it reads, such as `'`, `#`, `&`, `(`, `;`, `|`, `?`, `*` or `$`.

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

## Permission modes

rein starts sessions in yolo, with no permission check; only those that write
[project instructions or a persona](project-context.md#edit-and-manage-the-files) start in `default`. Pick another mode with `--mode <mode>`, in the menu of
a session under **Permissions**, or in the menu of a new team under **Advanced options**. A team has one mode for all
its Claude Code sessions, the lead included, and keeps it for as long as the team exists.

When rein has a record of it, a resumed session is not looser than it was opened. With `--last`, `--continue`,
`--resume <id>` or a saved session picked under **Saved sessions here** in the menu, rein takes the mode Claude Code
recorded in the session: the stricter of the one it started with and the one it was left in. A session that `/clear` or a
fork started counts the ones it came from too. With `--continue`, rein picks the conversation Claude would and opens it by
its id. A mode you say (`--safe`, `--mode`, `--permission-mode`, `--dangerously-skip-permissions`, or the one you pick
after **More options**) wins. Where rein does not know the mode, as when you pick the session in Claude's own list, the
session asks before acting, and rein says so.

**A member on opencode does not follow the mode.** It runs without asking, whatever you choose, within the limits rein
sets for it: see [What the member can and cannot do](opencode.md#what-the-member-can-and-cannot-do). rein says so when
such a member joins a team that is not in yolo, and again at every `rein team resume`.

| Mode | What Claude may do |
| --- | --- |
| `yolo` | Everything, without asking |
| `auto` | A classifier, a second model, refuses what looks unsafe; the rest runs |
| `acceptEdits` | Edit files, and run commands such as `rm`, `mv`, `cp` and `sed` in the project's folder, without asking; ask for the rest |
| `default` | Ask before tools that need approval (same as `--safe`) |
| `plan` | Read and plan before the work, until you approve; a command it runs meanwhile can still change files |

**A member in `auto` does not wait for you.** Nobody watches its terminal, so what would wait there for your
approval is refused at once. The member is told to report it to the lead and go on with the rest. rein does this with Claude
Code's setting `permissions.denyInsteadOfPrompting`, which needs Claude Code 2.1.319 or later; with an older one it waits.

- You cannot approve such an action in the member's window. The lead tells you what was refused, and does it
  only after you say yes. Or start a team in another mode.
- To let members run a command, add a rule for it to `permissions.allow` in your own Claude Code settings.
- With `true` for that setting in your own settings, it holds in every mode and for the lead too. `false` there does not
  turn it off for members in `auto`: Claude Code follows any `true`.
- In `acceptEdits`, `default` and `plan` a member does wait, until you answer in its terminal: see
  [When a member waits for an answer](hub.md#when-a-member-waits-for-an-answer).

**`auto`, if you do not want every check off.** A team can do ordinary work in it without questions:

```bash
rein team --members developer,reviewer --mode auto
```

- **What we saw.** Two small teams on a Claude Max account, with Claude Code 2.1.358, Opus and Sonnet, and
  isolated sessions. They wrote code and tests, installed an npm package, deleted a folder, merged, and pushed to a
  repository on the same machine. Nothing asked for permission and nothing was refused.
- **What we did not see.** A refusal and what a team does after one, large work, members on opencode, macOS and
  Windows, and work with `--with-my-setup`, where all your own setup applies too.

From [Claude Code's page on permission modes](https://code.claude.com/docs/en/permission-modes), not from our trials:

- **When it refuses.** Claude gets the reason and goes on. After 3 refusals in a row, or 20 in all, the session asks
  you instead. A member cannot ask: it is refused, and after many refusals in a row Claude
  Code may end its turn.
- **What it does not stop.** It trusts the project's folder and the git remotes set when the session started. It reads
  files outside the folder without a question, and tools of a connector can run even when set to ask for approval.
- **Which models have it.** The page names Claude Opus 4.6 or later, Sonnet 4.6 or later, Haiku 5.5 and the Fable
  models. An organization can turn it off. Where a session cannot have it, Claude Code starts it in its normal mode,
  where a member is refused what needs approval.
- **It is not a guarantee.** The page says so itself: review sensitive work yourself.

**`auto` behind a gateway may not work.** Anthropic's server makes the safety check, inside the session's own requests, so
the gateway has to let it through. We tried Claude Code 2.1.358 with an address that does not: the first command that
needed the check opened "Auto mode can't check actions in this session", and the session waited for a person. The lead
would wait there; a member is refused.

- With a gateway, in your Claude Code folder or in a [profile](profiles.md), rein warns before it starts. It
  cannot tell whether yours lets the check through. To find out, open one session with
  `rein --plain --mode auto --profile <name>` (for the gateway of your folder,
  leave `--profile` out, and add `--no-env` if you have profiles), ask it to run the project's tests, then type `/status`. The check passes when the tests ran and the **Auto mode server** row says
  `Enabled`. With `Disabled`, the check does not pass: Claude Code is using a fallback of its own, which works only until
  February 16, 2027.
- With a profile for a gateway that speaks the OpenAI API, `auto` cannot work, and rein does not start.
- For whoever runs the gateway, Claude Code's page says
  [what it has to pass on](https://code.claude.com/docs/en/auto-mode-classifier-billing#make-the-session-eligible).
- Bedrock, Vertex and Foundry: the same page says that the check may not have reached every platform or region yet. rein does not warn
  about them, and we did not try them.

**Messages between sessions in different modes.** The Claude Code sessions of one team share a mode, so their messages arrive. A
message from a session in yolo to one in `auto` is held: the receiving session shows it, with **Deny** already chosen,
and drops it if nobody answers in 5 minutes. The sender is told, and the team goes on working. To let it in, open that
session and choose **Deliver**, as Claude Code 2.1.358 calls it. A session in yolo also holds what comes from one that
is not, by [Claude Code's page on these messages](https://code.claude.com/docs/en/cross-session-messaging). Inside a team
this happens only when somebody changes the mode in a session's own terminal, to yolo or out of it.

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

rein starts every session with Claude Code's [advisor](https://code.claude.com/docs/en/advisor) off, and leaves a
typed `--advisor` out with a line that says so. Neither `advisorModel` nor `CLAUDE_CODE_ENABLE_DEPRECATED_ADVISOR`
brings it back in rein. Claude Code itself turns the advisor off from 2027-01-05 (2027-01-20 on some accounts).

> **Decision personas run on opus.** The deciding personas (lead, architect, security, reviewer, debugger,
> pm, researcher, persona-creator, game-designer) run on **opus** with medium effort, in single sessions too, and the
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

Set it with `rein team --tier <t>`, in the [team menu](teams.md#the-team-menu), or with `"tier"` in a [team file](teams.md#the-team-file)
(`--tier` wins, and `--save` keeps it). It covers the lead, the members and the ones recruited or added later; the run records
it, `rein team status` shows it, and `rein team set --tier <t>` changes it on a [running team](teams.md#changing-a-team). A `--model`, `--effort` or other value you chose still wins, field by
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

## Accounts and gateways

rein decides where each session sends your work, so a project's own files cannot change it. A team takes its address
and credential only from its Claude Code folder; a solo session takes them from your `--settings`, your Claude Code
folder and your terminal. With no gateway and no key, both use your claude.ai account. The rules, and what rein stops
for, are in [Accounts and gateways](accounts.md). For a company gateway, use [Gateway profiles](profiles.md).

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

**What goes through a compaction.** A single session with a persona, inside a project, and every team session on Claude
Code get two things from rein, [isolated](isolation.md) or not:

- Before it, instructions for the summary: copy paths, commit ids and names exactly, keep your request and approvals in
  your words, and list what was already done outside the folder. What you type after `/compact` comes first. Claude Code
  shows these lines on the screen after a `/compact`.
- After it, the state of git, read again: the branch, the commit, the distance from the base branch and the changed
  files, at most 60.

It helps, and does not guarantee that nothing is lost. The instructions also ask to leave out keys and passwords, but the
model writes the summary: do not paste one in a conversation. Neither part arrives where your settings turn hooks off, in
`rein --plain`, or for a member on opencode, which makes its own summary.

## Interactive mode

`rein` on its own opens a menu. The first step, **Start**, picks what to launch:

- **Go back to team X**: when a [team](teams.md#the-team-menu) of this folder is running, this row comes first and the
  menu starts on it.
- **Set up this project with Claude**: opens Claude Code here with rein's skill `/rein:setup` running. Claude looks at
  the project, asks a few questions and drafts a team or a session, with the project's instructions. It asks before it
  runs a command. What it sets up is [isolated](isolation.md), as every start is, and it can suggest what to bring in from your own setup. When you
  leave it with `/exit`, rein shows the plan: apply it, apply it and [commit what git will see](project-files.md#in-a-setup),
  change it with Claude (the same conversation opens again), delete it or decide later. Nothing is set up before your yes. Claude also asks [where rein's files live](project-files.md#in-a-setup),
  and the plan says it. In a project with no instructions yet this row is the
  first one, and the menu starts on it until you choose another; elsewhere it comes after **Team**. The skill is also
  there in the lead of a team and in a session with a persona: type `/rein:setup`.
- **Add /rein:setup to Claude Code**: the first time the menu opens, rein asks once whether to add its plugin to your
  own Claude Code, so that `/rein:setup` works in every project. A yes runs
  `claude plugin install rein --marketplace jnerytech/rein`, which needs Claude Code 2.1.292 or later. After a no, or once
  you took the plugin out, this row does it. To take the plugin out, see [Remove rein](#remove-rein).
- **Persona**: one Claude Code session. The menu then asks for the persona (or **None** for plain
  Claude Code), [what language Claude answers in](#answer-language), permissions, model, effort, the
  session and, for a new persona session, its name. For model and effort, `default (persona: opus)`
  keeps the persona's value.
- **Project instructions**: Claude writes this project's instructions for a persona (or all of them): it reads the
  project, asks, shows a draft and writes it after you approve. The same as
  [`rein context new`](project-context.md#edit-and-manage-the-files). The persona list marks the personas that have some.
- **New persona**: Claude writes a persona for this project or for you, with the place already chosen. The same as
  [`rein persona new`](personas.md#your-own-personas).
- **Team**: a lead plus members in the background. The menu continues as [`rein team`](teams.md#the-team-menu).
- **Read the documents**: writes the page of [`rein read`](read.md) and starts no session. Not shown outside a
  project.
- **Project settings**: where rein keeps this project's files, whether git ignores `.rein/` and tracks the
  specs, whether teams share one board, whether starts are [isolated](isolation.md) from your own setup and
  [what comes in](isolation.md#bring-your-own-things-in), what the [memory curator](team-notes.md#what-you-type-in-a-session) does, whether
  rein keeps its two [logs](logs.md), the language of rein's screens in every project and, in Portuguese, whether documents
  are [translated for you to read](read.md#read-in-portuguese) (see
  [Where rein keeps project files](project-files.md#where-rein-keeps-project-files)). When the only rule that ignores `.rein/`
  is on this machine (`.git/info/exclude`, or a global `core.excludesFile`), the item reads `Git ignores
  .rein/: yes (only on this machine)`: other clones would track `.rein/`. Enter explains that and offers to
  write `.rein/.gitignore`, which reaches every clone. Not shown outside a project.
- **Profiles**: your [gateway profiles](profiles.md). The item shows once you or the project have a profiles file,
  even one that rein refuses or cannot read; until then it is the last item of **Project settings**.

When the persona has saved sessions in this folder, the menu asks about them right after the persona:
the latest is selected (`Continue imgx-architect-02`, with when it was last used), then the others,
**New session** and **More options...** (the steps below). Picking a saved session skips the settings
steps and goes to the summary, with the permissions of last time, the menu's language and the persona's model
and effort. With no saved sessions, nothing changes.

The session step offers a new session, the persona's five most recent saved sessions in this folder
(e.g. `Resume imgx-architect-02`, with when it was last used), continue latest or Claude's own picker.
rein then sums the session up (session, persona, model, permissions and where it works, or the file it writes) and asks before
launching. **Show the command** prints the `claude` command it runs.

### Esc and Ctrl+C

In both menus (this one and `rein team`), Esc goes back one step: on lists, text
fields, the Launch question and the wait for Claude's team name ideas. When you build a session or a
team, a step asked again starts on your earlier answer. On a first screen, with nothing to go back to,
Esc leaves the menu. Ctrl+C leaves it from any step. So does Ctrl+D (the end of the input), at a yes or no
question too, where it is not a "no": rein says the input ended and exits.

### Menu language

Both menus (this one and `rein team`) speak English and Brazilian Portuguese: titles,
options, key hints, summaries and their own error messages. Names of personas, models, efforts,
permission modes and flags are the same in every language. The menu takes the first of:

1. `--pt` or `--lang <tag>`: with no persona and no other argument, it opens the menu (`rein --pt`,
   `rein -i --pt`, `rein team --pt`). The flag also works before a subcommand: `rein --pt team`,
   `rein --pt project store`, `rein --lang es team list`. It works after the words of a `team`, `memory`, `context`,
   `persona`, `profile`, `project` or `opencode` command too: `rein memory status --pt`. With `context new` it names the
   language of the [copy to read](project-context.md#a-copy-to-read) (`rein context new --pt`);
2. `REIN_LANG`;
3. the language rein keeps for its own screens;
4. `en`.

rein keeps a language after a [setup with Claude](project-files.md#in-a-setup) is applied: the one the plan was shown
in. It is changed, or set without a setup, in **Project settings**, "Language of rein's screens", and a choice made
there is not replaced by a later setup. It is kept in `~/.config/rein/config.json`, never in a repository, and changes
rein's own words alone: not the language sessions answer in, a persona or a team. It counts for a person in a terminal:
a session, a pipe, a file, `--json` and `-p` read what they would with none kept. For one run in English, `--lang en`.

What rein asks and says when it starts or resumes a persona or a team follows it too, unless you chose a language for
that session or team: then it is that one.

A tag the menu lacks shows it in English with a warning, and still applies to what Claude answers in.

### Answer language

The language of the menus and the language Claude answers in are two settings. Both menus ask **What
language should Claude answer in?** when you set up a session or a new team:

- **The one I write in**, the preset answer: Claude answers in the language of your messages.
- **Português (Brasil)** or **English**.
- **Another one**: you type its code, such as `es` or `fr`.

The summary says the answer (`Claude answers in: the language you write in.`), and **Change what language
Claude answers in** changes it before launching, for saved teams too. A new team keeps a chosen language in
its file (`lang`); a team file without one means the language you write in. rein does not remember the
answer for a single session.

A language given by `--pt`, `--lang` or `REIN_LANG` is a choice: it is the preset answer, and outside the
menus it is what Claude answers in, saved teams without a language included. Code, comments, commit messages
and files stay in the language the project already uses.

Outside the menus, what the terminal says about a team or a session you chose a language for is in that language.
The **Which team?** question and the error for an invalid `REIN_AUTOCOMPACT` pick their language as the menu does. Most errors, `rein --help`, `rein team --help`
and most reports are in that language too, and a running team reports in its own. These stay in English: `rein mcp`,
the `Usage:` lines, git's own messages, the state words of `rein team status` in a pipe, the report of
`rein team copy`, and some errors and reasons, such as those of `rein team tell` outside a team.

Your last choices, including Persona or Team at the Start step, are saved in `~/.config/rein/last.json`
(`$XDG_CONFIG_HOME` is respected) and offered as defaults next time (no language is one of them). If `last.json` is a symbolic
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
| `REIN_LOG` | `0`: rein keeps neither of its two [logs](logs.md) for this command |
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

## Remove rein

Take rein out of your projects before you uninstall the package, since the commands below are rein's own.

1. `rein team list` shows the teams that are running, in every folder. End each with `rein team stop <name>`. When a
   member's branch has commits you have not merged, `stop` names it and prints the `git merge` that takes them.
2. In each project where you used rein, run `rein memory uninstall`. It takes out the hook, the two skills and the
   script of [the team notes](team-notes.md#the-memory-files-in-your-repository).
3. If you added a member on [opencode](opencode.md), run `rein opencode logout <provider>` in that project. It deletes
   the saved key and the conversations of those members.
4. If you added rein to [another AI program](mcp.md), take it out there: `claude mcp remove --scope user rein`, or the
   `rein` entry in Claude Desktop's configuration.
5. If you added rein's plugin to Claude Code, run `claude plugin uninstall rein@jnerytech`, then
   `claude plugin marketplace remove jnerytech` to take out its source too.
6. Run `npm uninstall -g @jnerytech/rein`.

These stay. rein does not delete them, so look inside before you delete one by hand:

| What stays | What it holds |
| --- | --- |
| `.rein/` in a project | Team notes, specs, boards, research reports, the context and personas you wrote for it, and the worktrees of members with unmerged work ([project files](project-files.md)) |
| `rein/<run>/<member>` branches and `refs/rein/` in git | Members' commits that are not in your branch, and safe copies of their work |
| `~/.config/rein/` (`$XDG_CONFIG_HOME`) | Your personas, context, preferences and saved teams, and the files of projects that [keep them outside the repository](project-files.md#choosing-the-mode) |
| `~/.local/state/rein/` (`$XDG_STATE_HOME`) | The records of your teams, opencode keys you did not log out, and the pages [`rein read`](read.md) wrote, with your notes |
| Claude Code's folder, `~/.claude` | The conversations, as for any Claude Code session |

The pages of `rein read` hold your project's notes and stay on your disk. To remove them, delete the folder
`~/.local/state/rein/read/` (`$XDG_STATE_HOME/rein/read/`), and any copy you made of a page.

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

### Members on opencode

`rein opencode` logs in a model provider for them and opens addresses of your network: see
[Members on opencode](opencode.md).
