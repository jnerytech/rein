# Isolated: use only what the repository gives

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/repo-only.md)

`--repo-only` makes a session, or a team, **isolated**: it takes the context of one repository. Your own instructions,
skills, agents, plugins and MCP servers stay out. Use it when sessions have to behave the same for everyone who works on the repository,
or when your own setup gets in the way of the project.

What you keep in rein for this project comes in, also when it is only on your machine: its context files, its accepted
preferences and its personas. So does a persona of yours that you name.

**It is not a security sandbox.** It does not protect against malicious code: it does not limit what a session can do. Read
[what it does not protect](#what-it-does-not-protect) before you rely on it.

## Start a session or a team

```sh
rein --repo-only --developer                           # one session, with a persona
rein --repo-only --plain                               # one session, without a persona
rein team --members developer,reviewer --repo-only     # a new team
rein team <name> --repo-only                           # a saved team
```

- **A team:** every session of the team has it, and `resume`, `refresh` and `add` follow it. You cannot change it after
  the start. `rein team status` says that your own setup is left out; in a pipe, `context: this repository only (--repo-only)`. A session of the lead or of a
  member that you resume on its own, outside the team, keeps it as a single session does (below).
- **In the team menu:** **Isolated**, in the summary of a new team and on a saved team's screen, on or off. The
  summary says what is left out either way. Turning it on there counts as typing the option.
- **With `/rein:setup`:** Claude suggests it for a new team. rein's plan has a line,
  **Isolated**, and says above the answers what stays out. Applying the plan starts the team with no other question; the
  next starts ask, as [below](#from-a-saved-team).
- **A single session** has no menu item: type `--repo-only`. A resume keeps it: rein records, outside the repository, which
  sessions were opened with it, and `--last`, `--continue`, `--resume <id>` and the menu turn it on again and say so. A
  session that `/clear` or a fork started from one of them keeps it too. To work without it, start a new session.
- **Where rein cannot know**, type `--repo-only` again: when you pick the session in Claude's own list, when rein says it
  could not record or read it, and for a session opened before rein kept this record. Either way, what came into the
  conversation from outside in an earlier session is still in it.

### From a saved team

A [team file](teams.md#the-team-file) can ask for it with `"repoOnly": true`.

When the file is the repository's, in `.rein/teams`, rein asks you at each start, because the option also leaves
your own setup out:

```
! The repository asks to start this team without your own setup (--repo-only, in
  /home/ana/code/my-shop/.rein/teams/t.json).

  Your own hooks, plugins and skills are left out. What you have that can stop
  an action stays on.
  Of yours, this does NOT work there: PreToolUse (Bash), policy.
Start the team that way?
  Type y and press Enter. Enter alone means no.
```

Enter alone is a no, and then nothing starts. With no terminal to ask in, rein refuses. To start without the question, type
the option yourself: `rein team <name> --repo-only`.

## Read what was left out

At the start, and when you resume a team, rein says what stays out:

```
! Your own setup is left out (--repo-only).

  Left out: your skills, commands, agents, plugins, MCP servers and CLAUDE.md
  files, and the skills, plugins and connectors of your claude.ai account.
  Left out of your settings: outputStyle, permissions.additionalDirectories,
  2 other hooks.
  Yours, and on, since they can stop an action: PreToolUse (Write),
  guard@market.
  Guards of yours that do NOT work here: PreToolUse (Bash), policy. The reason:
  the MCP server it calls stays out.
  MCP servers of the repository that start, as you approved them: "repo-server".
  This does not protect against malicious code: it does not limit what the
  sessions can do.
```

## What stays out

| From | Left out |
|---|---|
| Your Claude Code folder | `CLAUDE.md`, rules, skills, commands, agents, plugins, output style, hooks, Claude Code's own memory. Your [guards](#your-guards) stay |
| `~/.claude.json` | Your MCP servers |
| Folders above the repository | `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, rules, `.mcp.json` |
| The local files of the repository folder | `CLAUDE.local.md`, and `.claude/settings.local.json` except as below |
| Files outside the repository that its `CLAUDE.md` imports | The imported text, also when you approved the import before |
| Your claude.ai account | Skills, plugins and connectors, and Claude in Chrome |
| What you keep in rein for every project | Your [context files](project-context.md) for all projects, and the personas of yours that you did not name |

## Your guards

A guard is a hook of yours that can stop or change an action, or a plugin with such a hook. Your guards stay on, and the
start names them.

- **Which hooks count:** those of every event but the ones that only watch, such as `SessionStart` and `Notification`.
  A plugin whose hooks rein cannot read counts too. It comes in whole, skills included, without its MCP servers. The
  start also names your plugins in which rein found no guard, which stay out: look at that list once.
- **What comes with them:** the variables in the `env` of your settings, since a guard may read one. Not those that start
  with `CLAUDE_`, `ANTHROPIC_` or `REIN_`, and not one that the repository sets too: its value stands, and the start says so.
- **A guard that cannot work is named, with the reason:** it calls an MCP server of yours, its program is not there, it is a
  plugin of your skills folder with options, or rein cannot tell that the plugin comes from the source you trusted.
  For the last, run `claude plugin marketplace add <address>` with your own address, outside the project, and start
  again.
- **A repository cannot turn them off** with `disableAllHooks` or `enabledPlugins`. You can, in your own settings files.
  Where the repository's file turns hooks off and a guard of yours is on, the repository's own hooks run too.
- **What rein cannot see:** a guard that relies on something a `SessionStart` hook of yours did, and a hook in a
  `settings.local.json` that rein cannot tell is yours. Those stay out, and the start counts them. Where your settings
  do not say where a marketplace comes from, rein takes the source Claude Code has for it; `claude plugin marketplace
  add <address>` sets it to yours.

## Use one of your own things in a project

`rein bring` lists what you have outside the project, and what its isolated sessions get:

```sh
rein bring                           # the list: what comes in and what stays out
rein bring add server postgres       # one in, by name
rein bring remove server postgres    # out again
```

The menu has the same list in **Project settings**, under **What comes in from outside**.

- **By name:** a hook, a plugin, an MCP server of yours, and a file of your instructions to rein for every project. rein
  reads yours at each start, so an update is not missed.
- **The connectors of your claude.ai account** are named in the list and stay out. A session started without
  `--repo-only` has them; or add the same service as an MCP server, where it has one.
- **A change is for the sessions that start after it.** A guard you have not decided about is in already.
- **With a hook or a plugin** the variables in the `env` of your settings pass too, as with a guard. The list names them.
- **A member on [opencode](opencode.md)** gets your instructions too, and so does its provider. Where the project has one,
  the list says so.
- **Only you change it,** at your own terminal. A session can read the list.

A text is not brought by name yet. Put it in the project:

| What you need | What to do |
|---|---|
| A skill, an agent or a command | Copy it into `.claude/skills/`, `.claude/agents/` or `.claude/commands/` of the repository |
| Instructions from your `CLAUDE.md` | Copy the part you need into the project's [context files](project-context.md), which can stay on your machine only |

- **Commit what you put in the repository** when a team works there: members in their own [worktrees](worktrees.md) get
  only what is committed. Everyone who uses the repository then has it, so look for keys and personal data first.
- **An MCP server for everyone** goes in the `.mcp.json` at the repository's root, with each secret as `${NAME}`. rein
  [asks each person once](#approve-the-repositorys-mcp-servers).

## What still gets in

**From the repository:** its `CLAUDE.md`, rules, skills, commands, agents, hooks and `.rein/` folder, and the plugins its
settings turn on, without their MCP servers. rein's built-in personas, the hub and the team tools work as usual. So do the
project's board, specs, notes, facts, research and decision records, also when the project keeps them outside the
repository.

**From you,** because a session needs it, or because it only holds something back:

| What | From |
|---|---|
| Your login | as always |
| The address, keys, key helper, cloud provider, proxies and certificates | your `settings.json` |
| The model names in `env` | your `settings.json`, when the repository sets none |
| `model`, `cleanupPeriodDays` | your `settings.json`, when the repository sets none, and your `settings.local.json`. A `model` there stays out when such a file sets an account or a key |
| `allow`, `deny` and `ask` permission rules | your two settings files |
| `sandbox` | your two settings files. A single value of your `settings.json` does not loosen one of the repository's |
| Settings that only restrict, such as `deniedMcpServers` or `disableBypassPermissionsMode` | your two settings files |
| What only you see, such as `theme`, `statusLine`, `editorMode` and the notifications, and `attribution` | your `settings.json`, when the repository sets none |
| Your [guards](#your-guards), with the `env` they may read | your two settings files and your plugins |
| Your answer to the warning about skipped permission checks | your two settings files. rein repeats it and never gives it |
| Variables that only stop Claude Code from sending data, such as `DISABLE_TELEMETRY` | your two settings files |

The two files are the `settings.json` of your Claude Code folder and the `.claude/settings.local.json` of the project.
Nothing else of your settings passes, `additionalDirectories` and your other hooks included. Your key bindings work: Claude
Code reads them by itself.

rein takes a `settings.local.json` as yours when the folder is in a git repository, git does not track the file, and no
link leads to it. Otherwise it takes only what restricts from it: no `allow` rule and no answer to the warning. An account
or a key in that file is never used: the session uses your own account, and the start says so.

A member on [opencode](opencode.md) gets the context files of this project, none of your preferences and none of the
repository's MCP servers.

**What you type** for the session passes, and the start of a single session lists it: `--mcp-config`, `--plugin-dir`,
`--plugin-url`, `--add-dir`, `--settings`, `--agents` and `--chrome`.

**What nothing can stop:**

- Your company's policies, with their `CLAUDE.md` and required plugins. Where the company has its own file of MCP servers,
  that file decides which servers start.
- Facts that Claude Code adds by itself, such as your git user name, your account's e-mail and a description of the system.
- A message from another of your Claude sessions.

## Approve the repository's MCP servers

No server of the repository's `.mcp.json` starts until you say yes to it in rein. An approval you gave in Claude Code, or
one in the repository's settings, does not count.

rein asks when you start a session or a team, or run `rein team resume`, `add` or `refresh`, at a terminal and outside any
Claude Code session. It shows each server's whole definition:

```
rein: the repository's .mcp.json has an MCP server you have not said yes to: "repo-server". Its definition, 7
      lines:
  {
    "command": "/opt/node/bin/node",
    "args": [
      "./tools/server.mjs",
      "repo-server"
    ]
  }
rein: What it runs can read what the session can, your account's key or token included.
rein: A yes covers this definition, not what its command runs or what its address answers: a change there asks
      nothing.
Let the sessions of this project start "repo-server" (the 7 lines above)?
  Type y and press Enter. Enter alone means no.
```

1. Read the definition. It says what runs. For a server at an address, rein also names the variables that it sends there,
   and it points out values that look like secrets.
2. Read the script or package that the command runs. The question does not show it.
3. Type `y` to start it, or press Enter to leave it out.

- rein keeps only a yes, for that exact definition in that project. It asks again when the definition changes, and after a
  no. A definition that goes back to one you approved before asks nothing.
- To refuse a server for good, or to take a yes back, list its name in `disabledMcpjsonServers` in your settings. The
  name as Claude Code writes it in tool names counts too: `my_server` also refuses `my server`.
- With nobody to ask, such as for a member that the lead adds, a server with no yes stays out, and the start names it.
- rein asks about the `.mcp.json` of the folder you start in, and of the folders above it up to the repository's root.
  The nearest one wins. Each session then checks the files of its own folder against your yes. A
  definition that a member's branch changed or added is left out and named, and the member starts.
- rein asks about at most 20 servers at a start. The others stay out.
- These stay out without a question: a definition that names a variable of your account or model, one too long to show
  whole (over 100 lines or 8 KB), and a server named like rein's own.
- `--print-cmd` shows the names of the servers only.

## In the background

```sh
rein --repo-only --developer --bg --safe
```

A single session started with `--bg` is isolated as any other, with your guards and the check for passwords of `.env`.
Claude Code keeps it running on its own; open it with the `claude attach <id>` line that it prints.

- **The permission checks stay on.** Start with `--safe` or `--mode acceptEdits`. A persona skips the checks by default,
  and Claude Code takes your yes to that only from your own settings, which an isolated session does not read. rein
  refuses the start and shows the commands to use in its place. When such a session asks something, it waits until you
  open it.
- **The private files stay after the start.** What rein passes of your settings and of the repository's MCP servers is in
  files of rein's state folder (`~/.local/state/rein/background/`), which only you can read and which can hold keys.
  Claude Code reads them each time it starts the session again. A later start of rein deletes them once the session is
  gone from Claude Code, for one after `claude rm <id>`. Until rein runs again, they stay.
- **A session never starts without them.** If a file is gone, Claude Code refuses to start the session again.
- **A resume keeps it.** rein finds the new session in Claude Code and records it as isolated. Where it cannot, it says so.

`--tmux` and `/bg` do not work with those files.

## What it does not protect

- **The script behind a server you approved.** A yes covers the definition, such as `node ./tools/server.mjs`, not what is
  in the file. Change the file, and the next start runs the new text with no question. This is so in the permission modes
  that ask before a command runs too: a member that can edit the script can get it run at its next start, with no prompt
  for the command.
- **Each member's own copy.** A relative path in a definition counts from the session's folder. A member in its own
  [worktree](worktrees.md) runs the file that its branch has there.
- **A guard of yours that the start names as not working.** See [Your guards](#your-guards). Your `deny` and `ask` rules
  apply all the same. A hook the project needs belongs in the repository.
- **The session itself.** It can read any file, run programs and reach the network, as its permissions allow. Your
  `~/.claude/CLAUDE.md` is not loaded, but the session can still read the file.
- **The repository.** Its instructions, hooks and settings apply in full. Use this option to keep your setup out of a
  project, not to open a repository that you do not trust.
- **A link in the repository.** A `CLAUDE.md` that is a link to a file outside is read.

This page was tried on Linux, with Claude Code 2.1.358. macOS, native Windows, company policies and a cloud provider were
not tried.

## When rein refuses

| The message is about | Do this |
|---|---|
| Your own Claude Code folder (you are in your home folder) | Start in a repository |
| A rule or a path of your settings that rein cannot tell the meaning of | Correct it in the file that rein names |
| A persona of yours that the repository's team names, or that a session asks for | Start a team of your own with it, or run the `rein team add` line that rein shows. Or copy its file to `.rein/personas/<lang>/` |
| `--interactive` or `--setting-sources` | Leave that flag out |
| `--bg` or `--background` with the permission checks off | Start with `--safe` or `--mode acceptEdits`, or leave `--repo-only` out. See [In the background](#in-the-background) |
| `--tmux` | Leave the flag out. It happens when rein passes a server, or any text of your settings, in a temporary file that it deletes when the session ends |

Two more cases do not stop the start:

- An `allow` rule that counts from a folder whose path has `[`, `]`, `*` or `?` (or `\` on macOS and Linux) is left out and
  named.
- When a `claudeMdExcludes` of the repository, or of your `--settings`, has a pattern that starts with `!`, no `CLAUDE.md`
  is read at all. The start says so.
