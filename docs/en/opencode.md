# Members on opencode

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/opencode.md)

Advanced: you do not need this page to use a team.

**On this page**

- [Before you start](#before-you-start)
- [Add a member](#add-a-member)
- [Start a team with one](#start-a-team-with-one)
- [What the provider receives](#what-the-provider-receives)
- [What the member can and cannot do](#what-the-member-can-and-cannot-do)
- [Its network](#its-network)
- [Working with it](#working-with-it)
- [Limits](#limits)

A member of a team can run on [opencode](https://opencode.ai), another coding agent, with a model of another
provider. The lead and the other members stay on Claude Code. Use it to have a second model review the work
of the first, or to take work off your Claude quota.

## Before you start

- **opencode 2.6.7 or a later version 2**, on the system rein runs on: `npm install -g @opencode/cli@2`. In
  WSL, install it inside WSL: the Windows one is refused.
- **To add a member: a team that is running,** its lead opened by this version of rein, with the [hub](hub.md) on. For a team
  opened earlier, close the lead, run `rein team resume <run>`, and then `rein team refresh --all`.
- **A key of the provider.** **A trial key is not for private projects:** trial terms often let the company
  keep what you send and train on it.

## Add a member

```sh
rein opencode login nvidia    # once for each project and provider: you type the key into opencode
rein team add reviewer --program opencode --model nvidia/nvidia/nemotron-3-ultra-550b-a55b
```

- `--model` is required, as `provider/model`. `--effort <variant>` picks a variant of the model. The
  persona's model and the cost tier are Claude's and do not apply. Without `--effort`, rein picks no variant: the
  provider's default applies, and for some models it is their highest, most expensive level.
- Any persona but `lead` and `persona-creator`. It is always a new member.
- **The first time for a provider in a project, a person says yes.** rein names the provider and the address
  it sends to, and asks. Run the command yourself, in a terminal outside any session: the lead cannot answer
  for you. After that the lead can add members on that provider. A changed address is asked again. The answer
  is kept in your own state folder, never in the repository.

rein never reads, copies or exports your key. The login goes to a database of this project and this provider
alone, so each project needs its own, and a member on one provider does not see the key of another.

To take a key back:

```sh
rein opencode logout nvidia    # asks, then deletes; where there is no terminal to ask in, add --yes
```

It deletes the saved login and the conversations of this project's members on that provider, removed members
included: `db/nvidia/` and `data/nvidia/` in `~/.local/state/rein/opencode/<key>/` (`<key>` is the project's
folder name and a code). Remove the members on that provider first, or stop their team. Run it yourself, outside
any session. The key itself still works: revoke it at the provider if someone else may have it.

## Start a team with one

A saved team can have members on opencode, so that you do not add them each time. After your first login or yes in
the project, the [team menu](teams.md#the-team-menu) offers it: build a new team, open **Advanced options**, choose
the member, then **opencode** as its program, and type the model and, if you like, a variant.

In a [team file](teams.md#the-team-file), it is written like this:

```json
{
  "members": [
    { "name": "developer-01", "persona": "developer" },
    { "name": "reviewer-01", "persona": "reviewer", "program": "opencode", "model": "nvidia/nvidia/nemotron-3-ultra-550b-a55b" }
  ]
}
```

- **What it can say:** `name`, `persona`, `program`, `model` (required) and `effort`. Any other field stops the start,
  and rein names it. The team's own `model`, `effort`, `tier` and `autocompact` are for its Claude members.
- **The file only asks: you say yes.** Before anything of the team is made, rein says which member the file puts on
  opencode, with its model, and asks about each provider you have not accepted in this project. It is so for a file
  that came with the repository and for one of your own.
- **The model is not asked about.** On a provider you accepted before, somebody who can change the file can choose
  another model, a dearer one too, or more members. The start shows each member's model: read those lines when the file
  is not yours.
- **A no, or a missing login, stops the whole start.** No session, branch or folder is made. A yes that you gave to
  another provider before that no stays.
- **The first yes needs a terminal of yours,** as with `rein team add`: inside a session the start is refused, with the
  command to run.
- The team needs [worktrees](worktrees.md). `rein team <name> --print-cmd` starts no opencode, and says what it did
  not check.

## What the provider receives

The code the member reads, this project's context (your private notes about it included) and the team's
messages. A router can pass them on to other companies. **The provider's terms decide** whether it keeps them
or trains models on them: read them before you say yes. rein does not say what a company does with your text.

Your `CLAUDE.md`, your context for every project and your opencode settings are not loaded. A provider that
opencode does not know, such as a local model, goes in `opencode.json` in `~/.config/rein/opencode/`, in
opencode's format. That folder takes providers only. The question also names every `baseURL` written there for
the provider, one you set for a provider that opencode knows included.

## What the member can and cannot do

![A member on opencode reaches the internet through a proxy of rein, not this computer, your local network or your logins; its work comes back as a branch](../images/opencode-member.en.svg)

**On Linux and WSL the member runs where your logins cannot be seen,** so it cannot push or publish with your
logins. This needs `ip` (from iproute2) and `perl`, on an x86-64 or ARM 64 processor.

- It can still read a password that is inside the project, a `.env` included, and send it anywhere on the
  internet.
- It reaches the internet, but not this computer or your local network: see [its network](#its-network).
- It can read one login of yours: the one you typed into opencode for its provider in this
  project, which opencode needs.
- rein treats only the known publishing files of npm, Yarn, Python and Rust.
- It has no Docker, no `sudo`, and no private repository or package.
- It cannot change its worktree's `.git` file.
- It needs a team with [worktrees](worktrees.md), in a project under git that is not a shallow or partial copy.
- It works in a repository of its own. `git` that you run in its folder says `not a git repository`: see its
  work by its branch, in the project.

**On macOS, native Windows, or a Linux that does not allow the isolation, rein only stops mistakes.** It says
why, and the member joins only after you accept that.

rein tries the isolation at each start. If that trial does not end within 15 seconds, rein does not ask you to
work without it: nothing of opencode starts, and rein says how to try again.

**What it leaves in its work runs with your logins once somebody runs it.** A script, a test, a git hook or an
install step of a package can hold anything, and outside its isolation nothing holds it back. Have a Claude
member read its branch before anybody installs, builds or tests it.

**It asks for no permission, whatever the [permission mode](usage.md#permission-modes) of the team.** `--safe` and
`--mode` are for the Claude Code sessions. This member is held only by what this section says.

**It never pushes, tags, publishes, releases or merges.** A `devops` on opencode builds and runs checks: keep
a Claude member, or yourself, to integrate.

## Its network

On Linux and WSL the member has a network of its own, with one way out: a proxy of rein's.

- **It reaches the whole internet**, on any port. What follows protects your computer and your local network,
  not the content of the project.
- **This computer and your local network are refused:** your router and your other machines too.
- **Only programs that use an HTTP proxy get out.** rein sets it for the member: `git` over HTTPS and `npm`
  use it, `ssh` does not. If you have a proxy of your own, rein's goes through it. rein does not start a member
  when the address of your proxy holds a login.

To let the members use one address, such as a test database, run this in the project, in a terminal outside
any session:

```sh
rein opencode allow 127.0.0.1:5432             # asks, then opens this host and port
rein opencode allow                            # lists what is open
rein opencode allow --remove 127.0.0.1:5432    # closes it
```

- **What it opens:** one host and one port. There are no ranges and no `*`. Write a service of this computer as
  `127.0.0.1:<port>` or `localhost:<port>`: any program of the member reaches it, a database driver too. An
  address elsewhere on your network is reached only over HTTP and HTTPS, or by programs that tunnel through the
  proxy. The member has to use the name or address that you wrote.
- **For whom:** every opencode member of this project, on any provider. Your Claude members are not affected. The
  list is kept in your own state folder, so a project that you download cannot open anything.
- **A model on your computer or network** needs no `allow`: your yes to its provider opens that provider's
  address, to the members on that provider only.
- **When it counts:** when a member starts. A running member keeps what it had, also after `--remove`: to change what
  one reaches, run `rein team refresh <name>`.

What it does not protect:

- **An address that you open answers the member as it answers you.** In a database with no password it can
  read, change and delete.
- **A name that you open is followed wherever it points,** to this computer or your network too. Open only names
  that you trust.
- Link-local and cloud metadata addresses, such as `169.254.169.254`, are never opened.
- Without the isolation (macOS, native Windows, or a Linux that does not allow it) there is no separate network:
  the member reaches what you reach, and `allow` changes nothing.

## Working with it

- The team's Claude sessions write to it with a tool of rein's, `send_message`, or with `rein team tell <name>`, and
  not with `SendMessage`. The hub delivers what it writes, so keep the hub on.
- **Claude Code asks no permission for `send_message`,** in the `default` mode too: a Claude session can send text to
  this member, and so to the provider, without asking you. `rein team tell` is a shell command, and is asked about.
- A session that was open before your first login or yes has only `rein team tell`, until it starts again. So does every
  session where your company manages the MCP servers.
- `rein team attach <name>` shows opencode's screen.
- `rein team status` shows its state, model, context and cost, and the notices that could not be sent to the
  lead.
- `rein team stop` stops it, and `rein team remove <name>` takes it out of the team.
- When closing its session does not end it, because the process that keeps it is stuck, rein ends its opencode server,
  the commands running under it and that process. `stop`, `remove` and the hard brake of [a limit](limits.md) do the
  same. With no isolation, a command that put itself in the background as a daemon can outlive the member.
- When it does not start, the lead is told why in a word: no login, something not allowed, or another error.
  Its screen, `rein team attach <name>`, says the rest.
- `rein team resume` brings it back with its conversation and its work. It checks again what this system can hide
  and where the provider sends, and asks you when that changed. A member that fails a check stays down, with the
  reason, and the others start. Nothing of it is deleted.
- A turn that the stop cut is not run again: the member comes back idle, and the lead is told.
- `rein team refresh <name>` starts it again with the current prompt and its conversation, after the same checks. One
  that could not start again is left running.
- `rein team add <name>` of a removed one brings it back with its conversation, after the same checks.

## Limits

- opencode cannot be the lead.
- Nothing keeps a member on opencode from reading `.env`: it is told to use `rein secret`, and no hook refuses
  ([Passwords of .env](secrets.md)).
- The [quota limit](limits.md#the-quota-limit) measures your Claude account. At its stop level members on
  opencode go on, and their messages to Claude sessions wait. A [limit in dollars](limits.md#a-limit-in-dollars)
  counts what they cost too, and stops them with the rest of the team.
- After a quota limit, the automatic resume brings a member on opencode back only when nothing has to be asked.
  Else it stays down: the lead is told why, `rein team status` shows it, and `rein team resume` asks.
- **Your next `rein opencode login` opens the database a member wrote to.** Rows that a hostile member could leave
  there were tried on Linux with the isolation, and nothing ran. Without the isolation this was not tried, and
  nothing holds a member back there. To start clean, remove the members on that provider and run
  `rein opencode logout <provider>` first; it also deletes the saved login and their conversations.
