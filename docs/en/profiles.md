# Gateway profiles

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/profiles.md)

**On this page**

- [Set up a profile](#set-up-a-profile)
- [Where a profile lives](#where-a-profile-lives)
- [The names a profile can set](#the-names-a-profile-can-set)
- [Which profile a session uses](#which-profile-a-session-uses)
- [Check that the gateway accepts the models](#check-that-the-gateway-accepts-the-models)
- [Profiles in a team](#profiles-in-a-team)
- [What rein does to keep the key safe](#what-rein-does-to-keep-the-key-safe)
- [Use the menu](#use-the-menu)
- [Commands](#commands)

A **profile** is the address of a model gateway (a server your company runs in front of the models), the key to it, and the names the gateway gives to each model. You write it in a plain file with `REIN_` names. A session started with the profile sends its work to that gateway instead of your claude.ai login.

Use profiles when you work with a company gateway, or with more than one. For one gateway set in your Claude Code folder, see [Gateway and credential](usage.md#gateway-and-credential).

## Set up a profile

You can type the profile in a terminal, write the file yourself, or copy a file you were given.

**With questions.** In a terminal, run:

```sh
rein profile add
```

rein asks for a name, the gateway's address, the model names, the default model, how the key reaches Claude Code and where to save. It asks for the key last, in a field that shows nothing as you type. At the end it prints the equivalent command, without the key, and offers to test the models.

**By hand.** Add the lines to `~/.config/rein/profiles.env`, which only you can read (`chmod 600`). The key goes in the file and nowhere else:

```sh
REIN_EMPRESA_A_GATEWAY_URL=https://gateway.example.com
REIN_EMPRESA_A_GATEWAY_KEY=sk-FAKE-do-not-use
REIN_EMPRESA_A_MODEL_SONNET=sonnet-of-the-gateway
REIN_EMPRESA_A_MODEL_DEFAULT=sonnet
```

**From a file you were given.** `rein profile import` copies the profiles of a `.env`, or of a Claude Code `settings.json`, into your user file. It shows each profile's address and asks before it copies. For a `.env` it then offers to delete the source:

```sh
rein profile import ./gateway.env --as empresa-a
```

Then use it:

```sh
rein --developer --profile empresa-a
```

The first message of the session names the profile and the gateway's host, and says your claude.ai login is not used.

## Where a profile lives

rein reads three files. For one profile name, the last file that sets its `REIN_..._GATEWAY_URL` gives the whole profile, key included. A line of the same name in an earlier file is ignored, and rein says so. A profile never takes its key from another file.

| File | Who it is for | Read when |
| --- | --- | --- |
| `~/.config/rein/profiles.env` | You, in every project | Always. It is the default place for `rein profile add` and `import`, with mode 600 |
| `.env` in the repository root | This project | You run `rein` in that repository |
| `.env.local` in the repository root | You, in this project | Same, and it wins over `.env` |

rein reads no other folder and no other `.env.*` name. The root is the top folder of the git work tree, or the current folder outside git. Names that are not in the next table are never read from a file, so a `.env` of your application is left alone.

Put the profile in your user file when you can. A key that belongs to one project goes in that project's `.env.local`, which git must ignore.

## The names a profile can set

The profile called `empresa-a` uses names that start with `REIN_EMPRESA_A_`. Lines without a name in the middle (`REIN_GATEWAY_URL`) make the profile `env`. A name has lowercase letters, digits and hyphens, written in capitals with underscores in the key. `env`, `default`, `gateway`, `model`, `tool`, `config` and `profile` are taken.

| Name | Meaning |
| --- | --- |
| `REIN_GATEWAY_URL` | The gateway's address. `https`, or `http` only for `localhost`, `127.0.0.1` and `::1`. No user, password, query or fragment |
| `REIN_GATEWAY_KEY` | The key. Printable characters, no space |
| `REIN_MODEL_OPUS`, `_SONNET`, `_HAIKU`, `_FABLE` | The gateway's name for each model family. Empty or missing: the gateway does not offer it |
| `REIN_MODEL_DEFAULT` | The family of the default model: `opus`, `sonnet`, `haiku` or `fable`, one that has a name |
| `REIN_TOOL_SEARCH` | `on` or `off`. Missing: Claude Code's choice |
| `REIN_KEY_MODE` | `helper` (the default) or `token`: how the key reaches Claude Code, see [below](#what-rein-does-to-keep-the-key-safe) |
| `REIN_CONFIG_DIR` | The Claude Code folder of the profile, for a solo session. Read only from your user file |
| `REIN_PROFILE` | The profile the files choose by default. Without it, `env` when the files have `REIN_GATEWAY_URL` |

The terminal's own `REIN_GATEWAY_URL` or `REIN_GATEWAY_KEY` is not a source: rein ignores it and says so. A bad value stops the session that uses that profile and names the file and the line, never the value. A profile that no session uses can be broken: `rein profile list` only shows its problem.

## Which profile a session uses

rein takes the first of these that answers. It holds for a solo session, for the guided `rein context new`, `rein persona new` and `rein persona copy`, and for a team's lead and members.

1. `--profile <name>` on the command.
2. The profile of the project, saved with `rein profile use <name>`.
3. `REIN_PROFILE` in `.env.local`, then `.env`.
4. `REIN_PROFILE` in your user file.
5. The profile `env`, when a file has `REIN_GATEWAY_URL` without a name.
6. None: the session runs as before, in your own account.

A name that no file defines stops the session and lists the names that exist. `--no-env` skips the three files for one command; it cannot be used together with `--profile`.

A profile with a gateway replaces your claude.ai login for that session. If your own `settings.json` already sends sessions to another gateway, rein stops and names both. It does not choose between two gateways: take one out, or start with `--no-env`.

## Check that the gateway accepts the models

A gateway answers an error to a model it does not list, and Claude Code shows that in the middle of a session. Check first:

```sh
rein profile test empresa-a
```

rein sends one tiny request for each model name of the profile, to the profile's own address, with the key read inside rein. It sends nothing to another address and never follows a redirect. It says in plain words if the key was refused, the model was refused, the access was denied, the gateway redirected, or the wait ran out. It never prints the body of the answer. A gateway reachable only through a proxy answers "timed out" in the test and can still work in the session, because the test does not use the proxy variables unless Node is told to.

If the gateway refuses a model, compare `REIN_MODEL_<FAMILY>` with the gateway's own list.

## Profiles in a team

The team has one default profile and each member can have its own. rein works the profiles out once, when the team starts, in your main checkout. Members never read a `.env` of their own worktree.

```sh
rein team --members developer,reviewer --profile empresa-a --profiles reviewer=empresa-b
rein team add developer --profile empresa-b
```

- **The team's profile** comes from the order above (`--profile`, the saved one, the files).
- **A member's profile** is the first of: `rein team add <persona> --profile <name>`; `--profiles <persona|member>=<name>,...` at the start (a member name wins over a persona name); the team's profile.
- **A member never changes profile.** To change it, remove the member and add another. Each session's code then goes to one account only.
- **The Claude Code folder is one for the team.** Members talk to each other by name, and that works only inside one folder, so a profile with `REIN_CONFIG_DIR` is refused in a team.
- **The team file does not hold a profile name.** `.rein/teams/*.json` goes to git, and a clone could pick which of your accounts a role uses. rein ignores a profile there and says so. Your choices stay in the private `project.json` of the project.
- **A resumed team keeps its accounts.** At `resume`, `refresh` and `add`, rein reads the files again and compares each profile's name and address. If the address changed, it stops, and in a terminal asks once whether it is the same gateway at a new address, showing the whole address and saying the key will go there. If the profile or its key is gone, it stops and names the file. A team that started without a profile never takes the one the files have now.
- **The name ideas follow the profile.** The menu asks Claude (haiku) for team names. With a profile, the question goes to its gateway and key, never to your own account, and only when the profile names a model. If the gateway refuses it, or the profile's first-use question is still to come, rein offers its own ideas.
- **See who uses what.** `rein team status` and `rein team list` print the team's profile with its host, and the [hub](hub.md) shows an account column with each session's profile; a session with no profile shows its login instead (`claude.ai`, `gateway <host>`, `Anthropic API key`), and a solo session shows it beside the model.

A team run with profiles has record version 5. An older rein cannot resume it.

## What rein does to keep the key safe

The key lives in the file you chose and nowhere else. This is what rein does, and what it cannot do.

**Before it reads a file**

- A `.env` or `.env.local` that git tracks is refused when it sets a profile name, because the key would go to everyone who clones. rein tells you to run `git rm --cached .env` and to put the profile in `.env.local` or in your user file. If it cannot tell (no `git`, a repository of another owner), it refuses too. Outside a git repository there is no such check, only a warning that nothing ignores the file, so keep the key in your user file.
- A file git does not ignore gets a warning with the safe line, `.git/info/exclude`, which stays on your machine. A file others can read gets a warning with `chmod 600`, and one others can write to is refused.
- A file must be a regular file, not a link, owned by you, and at most 64 KB.
- The first time a project's file sets or chooses a profile, rein asks, with "no" selected: "`.env.local` sends this project's code to <address>, not to your claude.ai login. That server sees the code and decides the commands the agent runs. Go on?" A new profile, a new address or a new port asks again. Without a terminal and without that "yes", rein stops. A profile from your user file chosen by you asks nothing.

**How the key reaches Claude Code.** `REIN_KEY_MODE` has two values.

- **`helper` (the default).** rein gives Claude Code a small command that reads the key from the files at each call. The key is in no argument and in no environment variable. The command stops giving a key if the file is gone, is now tracked by git, became a link, or points to another address than the session started with.
- **`token`.** rein puts the key in the environment of Claude Code. Use it only if your gateway refuses the two headers that `helper` sends. The key then shows to every command, hook and tool server that Claude Code starts, it is read once at the start, and the checks above do not repeat. rein does not start the session if your `settings.json` or the project's already sets `ANTHROPIC_AUTH_TOKEN`, because that one would win over the profile's. First ask the gateway's administrator to accept both headers.

**Where the key never goes:** an argument, a log, `--print-cmd` (it shows "key: set, read from <file>"), an error message, the run record, the hub, a prompt, or the environment or command line of a team's tmux session (in `token` mode only Claude Code's own process has it, see above).

**What the agent can still reach.** rein adds rules that stop Claude from reading the files that hold a key, and from editing the profile files and the project's private record. They stop the accident: `cat`, `grep`, `Read`. They do not stop an agent that has decided: `sh -c "cat file"`, a glob, `node -e` and a few other ways get through. An agent can also run `rein profile edit` with flags and change model names, the default model, `--tool-search` and `--key-mode` (which moves the key from `helper` to `token`), or pick another existing profile with `rein profile use`. None of these sends the key to a new address. In `helper` mode, an agent that runs the helper gets the key, as it would with `cat`. In `token` mode the key is also in the environment. Use a key with a limit that the company can revoke.

The commands that write the key (`add`, `key`, `import`) take it only in a hidden field in a terminal. There is no flag, variable or standard input for it. Without a terminal, `add`, `key` and `import` write nothing, and `edit` changes only what its flags name; a new address is refused there, and in a terminal rein asks where the key will go.

## Use the menu

You can do all of this without remembering a command. Every screen that writes or starts something shows the line "Same on the command line: ...", so you learn the command as you go. Esc goes back one step, and nothing is written before you confirm the last question about saving or copying.

- **Profiles.** Pick "Profiles" in the menu of `rein`. The list shows each profile's name, address and file, the reason when one has a problem, and "used in this project" on the one this project uses. "New profile" asks the same questions as `rein profile add`, with the key in a hidden field, and "Import from a .env" asks which file and which profiles, shows each address and asks before it copies. Pick a profile to edit it, use it in this project, test its models now, or remove it.
- **A solo session.** Before the session, a step "Which profile for this session?" starts on the profile the order above gives. "No profile: my own account" uses your own account. The step is skipped when you have no profile, when you gave `--profile`, and when you resume a saved session.
- **A team.** Starting a team asks "Default profile of the team", and, with two or more profiles, "Profiles of the members": one line for each member, starting on "same as the team". Both steps stay in the review, under "Change the profiles". `rein team add` asks "Profile of the new member" only when the team has a profile and you have two or more.

## Commands

| Command | What it does |
| --- | --- |
| `rein profile list` | Profiles, their address and where they are. A profile with a problem shows the reason |
| `rein profile add [name]` | New profile. The flags answer their question: `--url`, `--opus`, `--sonnet`, `--haiku`, `--fable`, `--default <family>`, `--tool-search on\|off`, `--key-mode helper\|token`, `--in user\|project`. Needs a terminal |
| `rein profile edit <name>` | Changes what the flags name. With none, in a terminal, it asks |
| `rein profile key <name>` | Replaces the key, in a hidden field |
| `rein profile remove <name>` | Removes the profile's lines, after asking. The rest of the file stays |
| `rein profile use <name>` | This project's sessions use the profile |
| `rein profile import <file>` | Copies profiles into your user file. `--name` picks one, `--as` renames it, `--overwrite` replaces one that exists, at the same address. Needs a terminal |
| `rein profile test <name>` | One tiny request for each model name, to learn whether the gateway accepts it |

`add`, `edit` and `import` write only the lines of the profile they change, to a file with mode 600, and keep your other lines and comments. If git does not ignore the project's `.env.local`, `add` offers to add it to `.git/info/exclude`.

`import` takes the unnamed lines of a file and a `settings.json` only with `--as <name>`. It never copies `REIN_PROFILE`: use `rein profile use`. From a `settings.json` it reads the address, the key and the model names, and nothing else, so a helper or a hook in that file never runs. If a profile with that name exists, rein shows the old and the new address and asks before it overwrites. `--overwrite` skips the question only when the address is the same; a new address always asks, because the key and the code of every project go there.
