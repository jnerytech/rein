# Isolation: sessions start with the project's setup

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/isolation.md)

A session or a team that rein starts gets **the project's setup**: what the repository gives, and what you keep in rein
for this project. Your own skills, agents, commands, plugins, MCP servers and `CLAUDE.md` stay out until you bring them
in. This page calls such a session **isolated**.

**It is not a security sandbox.** It does not protect against malicious code: it does not limit what a session can do. Read
[what it does not protect](#what-it-does-not-protect) before you rely on it.

## Find something of yours that is missing

| What you want | Do this |
|---|---|
| See what you have, and what comes in | Run `rein bring` in the project |
| Bring one thing in, for this project | `rein bring add <kind> <name>` ([Bring your own things in](#bring-your-own-things-in)) |
| Use everything of yours, for one start | Add `--with-my-setup` |
| Never isolate this project | In the menu, open **Project settings** and select **Isolated from your own setup: yes**. It changes to **no** |
| Use a connector of claude.ai, or the server of a plugin | [Add it to the project](#use-a-connector-or-the-server-of-a-plugin) |

`rein --plain` is Claude Code as you have it, with nothing of rein's, so it is not isolated.

A conversation that began with your own setup goes on with it. A team from before isolation
[becomes isolated when you resume it](#teams-from-before-isolation). If you used `--repo-only`, leave it out: it is how every
start is now.

## What a session gets

| Comes in by itself | Stays out until you bring it |
|---|---|
| The repository's `CLAUDE.md`, rules, skills, commands, agents, hooks and `.rein/` folder | Your skills, agents and commands |
| The plugins the repository's settings turn on, without their MCP servers | Your plugins, hooks and MCP servers |
| What you keep in rein for this project: context files, preferences, facts, notes, also on your machine only | Your `CLAUDE.md` and rules |
| A persona of yours that you name, or that your team names | Your rein context files for every project |
| Your [guards](#your-guards) | The skills, plugins and connectors of your claude.ai account |
| Your login, and [some of your settings](#what-passes-from-your-settings) | |

A `CLAUDE.md`, an `AGENTS.md` or rules in a folder above the project stay out too, and the start names them.

rein's built-in personas, the hub and the team tools work as usual. So do the project's board, specs, research and decision
records, also when the project keeps them outside the repository.

## What Claude Code adds on its own

The isolation is about your own setup. Claude Code still adds two servers of its own, which are not your connectors or your
plugins, so an isolated session gets them:

| Server | When it comes in | What it can do | Turn it off with |
|---|---|---|---|
| `claude-artifacts` | You are logged in to claude.ai | Read, publish and delete the artifacts of your account | `"enableArtifact": false` in your settings, or `CLAUDE_CODE_DISABLE_ARTIFACT=1` |
| `ide` | You run in the terminal of VS Code or JetBrains | Run code and read diagnostics in the editor | `CLAUDE_CODE_AUTO_CONNECT_IDE=false`, or `"deniedMcpServers": [{ "serverName": "ide" }]` |

- The values above only turn a feature off, so rein passes them from your own settings into an isolated session as it does your
  guards. A value that turns one on is not passed: a repository cannot switch it back on.
- `--strict-mcp-config` does not remove `claude-artifacts`, and `disableClaudeAiConnectors` does not either; the switches above do.

## Answer the first start in a project

The first time you start a session or a team in a project, in a terminal, rein shows one screen: your guards, what the
project's texts name (`CLAUDE.md`, the README, its instructions) and how much stays out. It asks what to bring, for you
alone.

| Answer | What it does |
|---|---|
| **Only my guards** | Your guards come in, and nothing else. Enter alone picks it. With no guard, it reads **Only the project's setup** |
| **The guards and …** | Also brings what the project's texts name |
| **Choose one by one** | You mark what comes in. A guard you unmark stops protecting you in this project |
| **Use all that is mine, not isolated** | Your whole setup, in this project from now on |

- A repository can write any name in its texts, so read the screen before you bring what it names.
- **Esc decides nothing:** your guards stay on and the next start asks again, three times at most.
- With nothing of yours to bring, rein asks nothing. A start with no terminal, with `-p`, or from inside a team asks
  nothing either: your guards come in.
- **With [Set up this project with Claude](usage.md#interactive-mode), or `/rein:setup`,** the screen does not come first.
  The plan lists what of yours comes in, with Claude's reason for each, and your yes to the plan answers it.
- To change the answer later, use `rein bring`.

## Read what a start says

The first start of a project says what stays out, which guards of yours are on, and which do not work:

```
! Your own setup is left out.

  Left out: your skills, commands, agents, plugins, MCP servers and CLAUDE.md
  files, and the skills, plugins and connectors of your claude.ai account.
  Left out of your settings: 1 other hook.
  Yours, and on, since they can stop an action: check.sh (before each command).
  If something you need is missing: rein bring chooses what comes into this
  project, and --with-my-setup starts with all of your setup.
  This does not protect against malicious code: it does not limit what the
  sessions can do.
```

From then on, a start at a terminal says one line for the session, and only what changed:

```
rein: developer, 2 context files, isolated; what stays out: rein bring.
```

- What is new since your last start in this project comes under that line. A guard it named that is gone is said once.
- **A guard of yours that does not work is said at every start**, until you fix it or take it off the list with `rein bring`.
- `rein bring` shows the whole list, with the guards and the reason each one that fails does not work.
- Without a terminal, with `-p` and with `--print-cmd`, a start says all of it, every time.

If you have nothing of your own to leave out, and nothing needs your attention, a start says only its one line.

## Bring your own things in

`rein bring` lists what comes in from your own setup and what stays out. The menu has the same list, as **What comes in from
outside** in the project's settings.

```sh
rein bring                                      # what comes in, and what stays out
rein bring add server postgres                  # bring one in, only for you
rein bring add skill release-notes --everyone   # put a copy in the repository
rein bring edit skill release-notes             # edit the copy
rein bring remove skill release-notes           # take it out
```

| Kind | What it is | Only for you | With `--everyone` |
|---|---|---|---|
| `skill`, `agent`, `command` | One of yours | A copy that rein keeps | A copy in the repository's `.claude/` |
| `account-skill` | A skill of your claude.ai account | A copy that rein keeps | A copy in `.claude/skills/` |
| `claude-md` | Your `CLAUDE.md`, or a file of your `rules/` folder | Added to your [context file](project-context.md) for this project | Added to the repository's `.rein/personas/<lang>/all.md`, only where git keeps `.rein/` |
| `server` | An MCP server of yours | Read from your settings at each start | Written in `.mcp.json` |
| `plugin`, `hook` | One of yours | Read from your settings at each start | Not offered |
| `instructions` | Your rein context files for every project | Read at each start | Not offered |

- **You see what rein writes before it writes it,** and choose **Write it**, **Edit it first** or **Do not write it**. Enter means
  **Do not write it** with `--everyone`, and when writing would delete files you added to your copy. `edit` and **Edit it first** open your editor.
- **For everyone,** commit what rein wrote: a member in its own [worktree](worktrees.md) gets only what is committed. rein
  refuses a file that holds a key or a value of your `.env`, but it does not recognise every password: read what it shows.
- **A `CLAUDE.md` for everyone needs git to keep `.rein/`,** which it does not by default. rein then writes
  nothing and says so. Run `rein project store repo --no-gitignore` ([Where rein keeps project files](project-files.md)),
  then add it again.
- **A copy of yours has its own name:** `/mine:<name>`. `/<name>` works too while nothing else has that name.
- **rein does not update a copy.** When your original changes, the list says so. Run `add` again to see what differs, and which
  files of your copy it deletes. Edit a `claude-md` where it is.
- **`remove` takes out the copy of a skill, an agent or a command that rein keeps for you.** It deletes the copy, unless it
  differs from your original: then rein moves it out of what sessions load and says where it is. Unmarking it on the
  first-start screen does the same.
- **A copy in the repository, or text in a context file, stays** after `remove`: delete it in that file. Until you do,
  sessions still get it, and `rein bring` lists it apart, under **Not on your list, and sessions still get these**, with the
  file or folder to take it out of.
- `add`, `edit` and `remove` work only in a terminal of yours, not from a session.
- A change is for the sessions that start after it. In a team that runs, type `/restart` in the lead, or run
  `rein team refresh` for a member.
- The list is of one project on your machine. Nothing in a repository can add to it. When another repository takes the same
  path, rein starts over and asks again.
- A name with spaces, such as a hook's, goes in quotes.
- With a hook or a plugin of yours, the variables in the `env` of your settings pass too, and any command of the session can
  read them. The list names them.
- **A member on [opencode](opencode.md)** gets the context files of this project and the instructions you bring, so its
  provider reads them. It gets none of your preferences and no MCP server of the repository.

## Your guards

A guard is a hook of yours that can stop or change an action, or a plugin with such a hook. Your guards stay on, and the
start names them.

- **Until you answer for a project, your guards are on.** After that, what you chose decides. A guard you add later comes
  in and is named, until you take it out with `rein bring remove`.
- **How one is named:** by the script or program it runs, with no arguments, and by when it runs. Hooks that run the
  same command share one line. **Choose one by one** and `rein bring`'s menu list each of them.
- **Which hooks count:** those of every event but the ones that only watch, such as `SessionStart` and `Notification`.
  A plugin whose hooks rein cannot read counts too. It comes in whole, skills included, without its MCP servers. The
  start also names your plugins in which rein found no guard, which stay out: look at that list once.
- **What comes with them:** the variables in the `env` of your settings, since a guard may read one. Any command of the
  session can read them too. Not those that start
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

## Use a connector or the server of a plugin

**The connectors of your claude.ai account and the MCP servers inside a plugin never come into an isolated session** (Claude
Code's own `claude-artifacts` and `ide` servers are not these; see [What Claude Code adds on its own](#what-claude-code-adds-on-its-own)). A
plugin you bring keeps its skills, agents and hooks. When a session needs one of these services:

| What you need | What to do |
|---|---|
| A connector of claude.ai, or a plugin's server | Add the same service as an MCP server of the project, in `.mcp.json`, where the service has one. rein [asks you once](#approve-the-repositorys-mcp-servers) |
| The same, only for you | In the project, add the server to your own Claude Code with `claude mcp add`, then run `rein bring add server <name>` |
| Everything, once | Start with `--with-my-setup` |

Write each secret of `.mcp.json` as `${NAME}`, and set that variable in your terminal.

## Start with your own setup

```sh
rein --with-my-setup --developer               # one session
rein team <name> --with-my-setup               # a team
```

- `--with-my-setup` counts for that start. For a team it lasts while the team runs: `resume`, `refresh` and `add` follow it.
- **Isolated from your own setup: no**, in the menu's **Project settings**, is for every start of the project on your
  machine. Select the row to change it, only from your own terminal. A team file cannot turn isolation off.
- **The resume of a single conversation goes on as it began,** with `--last`, `--continue`, `--resume <id>` or the menu. A
  conversation that began isolated cannot be resumed with `--with-my-setup`: start a new one.
- **A conversation you pick in Claude Code's own list** (`rein --resume` with no id) is resumed **with** your setup, since
  rein cannot tell which one you pick. It says so. To resume it as it began, name it: `rein --resume <id>`.
- A `"repoOnly"` field in a [team file](teams.md#the-team-file) does nothing now. With `false`, rein says that it no longer
  brings your setup in.
- **Where isolation cannot be:** in a folder whose `.claude/` is your own Claude Code folder, such as your home folder, the
  session starts with your own setup and says so.

### Teams from before isolation

A team that rein 0.66.0 or older started with your own setup has no answer about it in its record. The first
`rein team resume` of such a team decides for the lead and all members together, and they keep their conversations:

| At the resume | What happens |
|---|---|
| Nobody of the team is up | The whole team becomes isolated. rein says so and, at a terminal, waits for Enter |
| Somebody of it is up | Nothing changes. rein names the two commands that make it isolated |
| With `--with-my-setup` | The team keeps your setup, and rein records it |
| The project is **Isolated from your own setup: no** | The team keeps your setup, and rein records it |
| The folder's `.claude/` is your own Claude Code folder | The team keeps your setup, and rein says why |

**A team that you started with `--with-my-setup` in rein 0.66.0 is converted this way too, once.** To give a converted team
your setup back:

```sh
rein team stop <run>
rein team resume <run> --with-my-setup
```

rein records that answer and does not convert the team again. `--with-my-setup` at a resume works only in a terminal of
yours, not from a session. A team that was isolated from its start cannot take your setup: start a new one.

- **What the sessions read from your setup before stays in their conversations,** and goes to the model with each request
  until Claude Code compacts them. For none of it, start a new team.
- Your own personas that members have stay with the team. A persona of yours that the team may only recruit does not come in
  by itself: run `rein team add <persona>` in your terminal.
- Only `rein team resume`, and **Resume a team** in the menu, decide this. `add`, `refresh`, `set`, `/restart` and the
  automatic resume leave the team as it is.

## What passes from your settings

These pass because a session needs them, or because they only hold something back:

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

## What nothing can keep out

- Your company's policies, with their `CLAUDE.md` and required plugins. Where the company has its own file of MCP servers,
  that file decides which servers start.
- Facts that Claude Code adds by itself, such as your git user name, your account's e-mail and a description of the system.
- A message from another of your Claude sessions.
- **What you type** for the session: `--mcp-config`, `--plugin-dir`, `--plugin-url`, `--add-dir`, `--settings`, `--agents`
  and `--chrome`. The start of a single session lists it.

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
rein --developer --bg --safe
```

A single session started with `--bg` is isolated as any other, with your guards and the check for passwords of `.env`.
Claude Code keeps it running on its own; open it with the `claude attach <id>` line that it prints.

- **The permission checks stay on.** Start with `--safe` or `--mode acceptEdits`. A persona skips the checks by default,
  and Claude Code takes your yes to that only from your own settings, which an isolated session does not read. rein
  refuses the start and shows the commands to use in its place. On native Windows, that refusal is left to Claude Code.
  When such a session asks something, it waits until you open it.
- **The private files stay after the start.** What rein passes of your settings and of the repository's MCP servers is in
  files of rein's state folder (`~/.local/state/rein/background/`), which only you can read and which can hold keys.
  Claude Code reads them each time it starts the session again. A later start of rein deletes them once the session is
  gone from Claude Code, for one after `claude rm <id>`. Until rein runs again, they stay.
- **A session never starts without them.** If a file is gone, Claude Code refuses to start the session again.
- **A resume keeps it.** rein finds the new session in Claude Code and records it as isolated. Where it cannot, it says so.

A session that rein gave such a file, and that did not start with `--bg`, cannot use `--tmux` or be sent to the
background with `/bg`. On native Windows that is every isolated session: start it with `--bg`.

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
- **The repository.** Its instructions, hooks and settings apply in full. Isolation keeps your setup out of a project. It does
  not make a repository that you do not trust safe to open.
- **A link to another file of yours.** A `CLAUDE.md` of the repository that is a link to a file outside it is read. rein
  [refuses](#when-rein-refuses) only a link into your own Claude Code or rein folder, and it does not see one inside a
  git submodule, or one added after the start.

This page was tried on Linux, with Claude Code 2.1.358. macOS, native Windows, company policies and a cloud provider were
not tried.

## When rein refuses

| The message is about | Do this |
|---|---|
| A rule or a path of your settings that rein cannot tell the meaning of | Correct it in the file that rein names, or start with `--with-my-setup` |
| A persona of yours that the repository's team names, or that a session asks for | Start a team of your own with it, or run the `rein team add` line that rein shows. Or copy its file to `.rein/personas/<lang>/` |
| `--interactive` or `--setting-sources` | Leave that flag out |
| A link in the project that leads into your own Claude Code or rein folder, from `.claude/`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` or `.mcp.json` | Take the link away, or start a new session or team with `--with-my-setup` |
| More files than rein can check for such links | Make the folder smaller, or start a new session or team with `--with-my-setup` |
| `--bg` or `--background` with the permission checks off | Start with `--safe` or `--mode acceptEdits`, or add `--with-my-setup`. See [In the background](#in-the-background) |
| `--tmux` | Leave the flag out. It happens when rein passes a server, or any text of your settings, in a temporary file that it deletes when the session ends |

If you keep your own settings as links into a folder of your dotfiles, what they lead to counts as yours too.

Two more cases do not stop the start:

- An `allow` rule that counts from a folder whose path has `[`, `]`, `*` or `?` (or `\` on macOS and Linux) is left out and
  named.
- When a `claudeMdExcludes` of the repository, or of your `--settings`, has a pattern that starts with `!`, no `CLAUDE.md`
  is read at all. The start says so.
