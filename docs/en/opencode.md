# Members on opencode

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/opencode.md)

Advanced: you do not need this page to use a team.

**On this page**

- [Before you start](#before-you-start)
- [Add a member](#add-a-member)
- [What the provider receives](#what-the-provider-receives)
- [What the member can and cannot do](#what-the-member-can-and-cannot-do)
- [Working with it](#working-with-it)
- [Limits](#limits)

A member of a team can run on [opencode](https://opencode.ai), another coding agent, with a model of another
provider. The lead and the other members stay on Claude Code. Use it to have a second model review the work
of the first, or to take work off your Claude quota.

## Before you start

- **opencode 2.6.7 or a later version 2**, on the system rein runs on: `npm install -g @opencode/cli@2`. In
  WSL, install it inside WSL: the Windows one is refused.
- **A team that is running,** its lead opened by this version of rein, with the [hub](hub.md) on. For a team
  opened earlier, close the lead, run `rein team resume <run>`, and then `rein team refresh --all`.
- **A key of the provider.** **A trial key is not for private projects:** trial terms often let the company
  keep what you send and train on it.

## Add a member

```sh
rein opencode login nvidia    # once for each project: you type the key into opencode
rein team add reviewer --program opencode --model nvidia/nvidia/nemotron-3-ultra-550b-a55b
```

- `--model` is required, as `provider/model`. `--effort <variant>` picks a variant of the model. The
  persona's model and the cost tier are Claude's and do not apply.
- Any persona but `lead` and `persona-creator`. It is always a new member.
- **The first time for a provider in a project, a person says yes.** rein names the provider and the address
  it sends to, and asks. Run the command yourself, in a terminal outside any session: the lead cannot answer
  for you. After that the lead can add members on that provider. A changed address is asked again. The answer
  is kept in your own state folder, never in the repository.

rein never reads, copies or exports your key. The login goes to a database of this project alone, so each
project needs its own.

## What the provider receives

The code the member reads, this project's context (your private notes about it included) and the team's
messages. A router can pass them on to other companies. **The provider's terms decide** whether it keeps them
or trains models on them: read them before you say yes. rein does not say what a company does with your text.

Your `CLAUDE.md`, your context for every project and your opencode settings are not loaded. A provider that
opencode does not know, such as a local model, goes in `opencode.json` in `~/.config/rein/opencode/`, in
opencode's format. That folder takes providers only.

## What the member can and cannot do

**On Linux and WSL the member runs where your logins cannot be seen,** so it cannot push or publish with your
logins.

- It can still read a password that is inside the project, a `.env` included, and send it over the network,
  which stays open for the model.
- **It reaches the internet, but not this computer or your local network.** A program that ignores the proxy
  settings has no network. To let it use one address, such as a test database, run
  `rein opencode allow 127.0.0.1:5432` in a terminal outside any session. It counts from the member's next
  start. A local model needs no such step: your yes to the provider opens its address.
- **An address that you open answers the member as it answers you.** In a database with no password it can
  read, change and delete.
- It can read one login of yours: the one you typed into opencode for this project, which opencode needs.
- rein treats only the known publishing files of npm, Yarn, Python and Rust.
- It has no Docker, no `sudo`, and no private repository or package.
- It cannot change its worktree's `.git` file.
- It needs a team with [worktrees](worktrees.md), in a project under git that is not a shallow or partial copy.
- It works in a repository of its own. `git` that you run in its folder says `not a git repository`: see its
  work by its branch, in the project.

**On macOS, native Windows, or a Linux that does not allow the isolation, rein only stops mistakes.** It says
why, and the member joins only after you accept that.

**What it leaves in its work runs with your logins once somebody runs it.** A script, a test, a git hook or an
install step of a package can hold anything, and outside its isolation nothing holds it back. Have a Claude
member read its branch before anybody installs, builds or tests it.

**It never pushes, tags, publishes, releases or merges.** A `devops` on opencode builds and runs checks: keep
a Claude member, or yourself, to integrate.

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
- `rein team resume` leaves it down: remove it and add a new one.

## Limits

- opencode cannot be the lead.
- The [quota limit](teams.md#the-quota-limit) measures your Claude account. At its stop level members on
  opencode go on, and their messages to Claude sessions wait. There is no limit in money: the hub shows the
  cost.
- A member on opencode is not brought back after it stops.
- A team file cannot name a member on opencode: add it to the running team.
