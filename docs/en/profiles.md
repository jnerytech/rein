# Gateway profiles

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/profiles.md)

Advanced: you do not need this page to use a team.

**On this page**

- [Set up a profile](#set-up-a-profile)
- [Where a profile lives](#where-a-profile-lives)
- [The names a profile can set](#the-names-a-profile-can-set)
- [Which profile a session uses](#which-profile-a-session-uses)
- [Use a gateway that speaks the OpenAI API](#use-a-gateway-that-speaks-the-openai-api)
- [Check that the gateway accepts the models](#check-that-the-gateway-accepts-the-models)
- [Profiles in a team](#profiles-in-a-team)
- [What rein does to keep the key safe](#what-rein-does-to-keep-the-key-safe)
- [Use the menu](#use-the-menu)
- [Commands](#commands)

A **profile** is the address of a model gateway (a server your company runs in front of the models), the key to it, and the names the gateway gives to each model. You write it in a plain file with `REIN_` names. A session started with the profile sends its work to that gateway instead of your claude.ai login.

Use profiles when you work with a company gateway, or with more than one. For one gateway set in your Claude Code folder, see [Accounts and gateways](accounts.md#a-solo-session).

## Set up a profile

You can type the profile in a terminal, write the file yourself, or copy a file you were given.

**With questions.** In a terminal, run:

```sh
rein profile add
```

rein asks for a name, the gateway's address, the model names, the default model, how the key reaches Claude Code and where to save. It asks for the key last, in a field that shows nothing as you type. At the end it prints the equivalent command, without the key, and offers to test the models.

**By hand.** Add the lines to `~/.config/rein/profiles.env`, which only you should be able to read (`chmod 600`; [on native Windows](#on-native-windows) the folder protects it). The key goes in the file and nowhere else:

```sh
REIN_EMPRESA_A_GATEWAY_URL=https://gateway.example.com
REIN_EMPRESA_A_GATEWAY_KEY=sk-FAKE-do-not-use
REIN_EMPRESA_A_MODEL_SONNET=sonnet-of-the-gateway
REIN_EMPRESA_A_MODEL_DEFAULT=sonnet
```

**From a file you were given.** `rein profile import` copies the profiles of a `.env`, or of a Claude Code `settings.json`, into your user file. It shows each profile's address and asks before it copies. For a `.env` it then offers to clean the source: it
deletes the file when all of it was copied, else it takes out only the copied profiles and names what stays:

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
| `~/.config/rein/profiles.env` | You, in every project | Always. It is the default place for `rein profile add` and `import`, with mode 600 (not on native Windows) |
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
| `REIN_KEY_MODE` | `helper` (the default) or `token`: how the key reaches Claude Code, see [below](#what-rein-does-to-keep-the-key-safe). Not used with `openai`: rein refuses it |
| `REIN_GATEWAY_API` | `anthropic` (the default) or `openai`: the API the gateway speaks, see [below](#use-a-gateway-that-speaks-the-openai-api) |
| `REIN_THINKING` | `on` or `off`, only with `openai`: ask the model to reason first, or not to. With no line, rein says nothing about it and the server decides. Reasoning makes the answers slower |
| `REIN_CONFIG_DIR` | The Claude Code folder of the profile, for a solo session. Read only from your user file. Your `~/.claude/CLAUDE.md` is not read there: see [how to keep it](accounts.md#a-teams-account) |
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

## Use a gateway that speaks the OpenAI API

Claude Code talks to a gateway in the Anthropic API (`/v1/messages`). Some gateways, such as NVIDIA NIM and vLLM, speak only the OpenAI API (`/chat/completions`), and Claude Code cannot use them directly. Set `REIN_<NAME>_GATEWAY_API=openai` in the profile and rein translates between the two, on your own machine. Gateways that already speak the Anthropic API stay as they are (`anthropic`, the default). The translator has been tested against a real gateway (NVIDIA NIM, one model) on short tasks. Not tested yet against a real gateway: a whole session with `REIN_<NAME>_THINKING=on`; a pause or reasoning longer than 6 minutes; a long task with many tools; images.

A profile `nim` in your user file:

```sh
REIN_NIM_GATEWAY_URL=https://gateway.example.com/v1
REIN_NIM_GATEWAY_KEY=sk-FAKE-do-not-use
REIN_NIM_GATEWAY_API=openai
REIN_NIM_MODEL_SONNET=vendor/model-x
```

Then check it and use it:

```sh
rein profile test nim
rein --profile nim
```

The address is the base of the gateway, the one that has `/chat/completions` under it (often ending in `/v1`). The model names are the gateway's own, sent as they are. `rein profile add` and `edit` ask "Which API does the gateway speak?" and, for `openai`, "Ask the model to reason?"; the flags are `--api openai` and `--thinking on|off`. The first answer to the second question, "as the server decides", writes no line. rein asks with the field `chat_template_kwargs`: a gateway that refuses it by name while `off` is set gets the request again without it, and rein says so once, when the session ends or in `rein profile test`. A gateway that refuses a request because the model's earlier reasoning is missing gets it once more with the reasoning, and from then on for that model; never while `off` is being sent.

**What the translator is.** A small server inside the `rein` process of the session. It listens only on `127.0.0.1`, on a port the system chooses, and ends when `rein` ends. `claude` talks to it, and it talks to the gateway. It leaves no service, no fixed port and no file behind.

**What happens to the key.** The real key is read once from the file and stays in the memory of `rein`. `claude` and the commands its agent runs never get it: they get a local key, drawn for that session, that works only on this machine and only while the session runs, and only to ask the gateway for answers through the translator. The rules of [the key](#what-rein-does-to-keep-the-key-safe) about the file (a regular file, no link, not tracked by git) hold as before, and an agent that decides to read the profile's file can still read it. The translator sends only to the profile's address, with the key and nothing from the headers of the request, and never follows a redirect. rein refuses to start the translator if `NODE_TLS_REJECT_UNAUTHORIZED=0` is set: the certificate check stays on.

**No proxy for the gateway.** The way from your machine to the gateway never goes through a network proxy (`HTTPS_PROXY`, `HTTP_PROXY`, not even with `NODE_USE_ENV_PROXY=1`), so the real key never goes to a proxy. A gateway that is reachable only through a proxy does not work in this mode: the test says "timed out". rein adds `127.0.0.1` to the `NO_PROXY` of the session, so `claude` reaches the translator even when you have a proxy.

**In a team.** Each process, the lead's and each member's, starts its own translator, on its own port and with its own local key. Of the translator, the team's record keeps only that the profile is `openai` (so the hub can show a dash for its cost), besides the gateway's address as for any profile, and no port and no key; `resume`, `add` and `refresh` need no new step, and a team can mix `openai` and `anthropic` profiles. Each process with a translator typically uses 1 to 4 MB more; after very large answers the use rises to about 20 to 26 MB and settles, with no leak, so seven processes take about 180 MB at most.

**What does not work.**

- Images do not pass: the model gets the text `[an image was omitted]`, so an image read with `Read` is not seen.
- [`auto` mode](usage.md#permission-modes) does not work: the safety check of that mode is made by Anthropic's server. rein does not start it, and says so.
- There is no `count_tokens` (Claude Code estimates) and no prompt cache.
- The model's quality decides. A model that calls tools badly makes Claude Code work badly, and `rein profile test` only says what it saw.
- rein does not know the model's context window, and Claude Code assumes 1M for a name it does not recognize. If the window is smaller than rein's default of 400K, set [`REIN_AUTOCOMPACT`](usage.md#context-window-compaction-at-400k) to it (100K or more).
- The hub does not know what these models cost: it shows `—` for the cost of a session on an `openai` profile and leaves it out of the totals, see [the hub](hub.md).

## Check that the gateway accepts the models

A gateway answers an error to a model it does not list, and Claude Code shows that in the middle of a session. Check first:

```sh
rein profile test empresa-a
```

rein sends one tiny request for each model name of the profile, to the profile's own address, with the key read inside rein. It sends nothing to another address and never follows a redirect. It says in plain words if the key was refused, the model was refused, the access was denied, the gateway redirected, or the wait ran out. It never prints the body of the answer.

The test never uses a network proxy, so a gateway reachable only through one answers "timed out". With an `anthropic` profile, `claude` can still reach it in a session through your proxy. With an `openai` profile it cannot, see [above](#use-a-gateway-that-speaks-the-openai-api).

For an `openai` profile the test goes through the translator, so it checks the translation and the gateway together. After the one tiny request for each model name, it sends one streamed request and one streamed request with a tool, both on the default model, and says whether the model called the tool. Besides the answers above, it can say:

- "the address does not look like an OpenAI gateway";
- "the gateway answered something that is not a chat-completions answer";
- "the address or the name of the model `<name>` is wrong", for a `404`: the gateway answers the same for both, so check the model name too;
- "this model does not seem to call tools: Claude Code will not do much";
- "could not tell whether this model calls tools", when the answer reached the test's limit of 2048 tokens before a call, as a model that reasons for long can.

If the gateway refuses a model, compare `REIN_MODEL_<FAMILY>` with the gateway's own list.

## Profiles in a team

The team has one default profile and each member can have its own. rein works the profiles out once, when the team starts, in your main checkout. Members never read a `.env` of their own worktree.

```sh
rein team --members developer,reviewer --profile empresa-a --profiles reviewer=empresa-b
rein team add developer --profile empresa-b
```

- **A team without a profile** uses the account of [its Claude Code folder](accounts.md#a-teams-account). A gateway set in that folder's `settings.json` needs an `apiKeyHelper` there, which gives the key: then neither a claude.ai login nor a cloud provider switched on there counts.
- **The team's profile** comes from the order above (`--profile`, the saved one, the files).
- **A member's profile** is the first of: `rein team add <persona> --profile <name>`; `--profiles <persona|member>=<name>,...` at the start (a member name wins over a persona name); the team's profile.
- **A member never changes profile.** To change it, remove the member and add another. Each session's code then goes to one account only.
- **The Claude Code folder is one for the team.** Members talk to each other by name, and that works only inside one folder, so a profile with `REIN_CONFIG_DIR` is refused in a team.
- **The team file does not hold a profile name.** `.rein/teams/*.json` goes to git, and a clone could pick which of your accounts a role uses. rein ignores a profile there and says so. Your choices stay in the private `project.json` of the project.
- **A resumed team keeps its accounts.** At `resume`, `refresh` and `add`, rein reads the files again and compares each profile's name and address. If the address changed, it stops, and in a terminal asks once whether it is the same gateway at a new address, showing the whole address and saying the key will go there. If the profile or its key is gone, it stops and names the file. A team that started without a profile never takes the one the files have now.
- **A profile with `openai` works in a team.** Each process starts its own translator, see [above](#use-a-gateway-that-speaks-the-openai-api).
- **The name ideas follow the profile.** The menu asks Claude (haiku) for team names. With a profile, the question goes to its gateway and key, never to your own account, and only when the profile names a model. If the gateway refuses it, or the profile's first-use question is still to come, rein offers its own ideas.
- **See who uses what.** `rein team status` and `rein team list` print the team's profile with its host, and the [hub](hub.md) shows an account column with each session's profile; a session with no profile shows its login instead (`gateway <host>`, `Anthropic API key`), and a solo session shows it beside the model. A claude.ai login is not named, and the column is left out while every session is on it.

## What rein does to keep the key safe

The key lives in the file you chose and nowhere else. This is what rein does, and what it cannot do.

**Before it reads a file**

- A `.env` or `.env.local` that git tracks is refused when it sets a profile name, because the key would go to everyone who clones. rein tells you to run `git rm --cached .env` and to put the profile in `.env.local` or in your user file. If it cannot tell (no `git`, a repository of another owner), it refuses too. Outside a git repository there is no such check, only a warning that nothing ignores the file, so keep the key in your user file.
- A file git does not ignore gets a warning with the safe line, `.git/info/exclude`, which stays on your machine. A file others can read gets a warning with `chmod 600`, and one others can write to is refused ([not on native Windows](#on-native-windows)).
- A file must be a regular file, not a link, owned by you, and at most 64 KB.
- The first time a project's file sets or chooses a profile, rein asks, with "no" selected: "`.env.local` sends this project's code to <address>, not to your claude.ai login. That server sees the code and decides the commands the agent runs. Go on?" A new profile, a new address or a new port asks again. Without a terminal and without that "yes", rein stops. A profile from your user file chosen by you asks nothing.

**How the key reaches Claude Code.** `REIN_KEY_MODE` has two values.

- **`helper` (the default).** rein gives Claude Code a small command that reads the key from the files at each call. The key is in no argument and in no environment variable. The command stops giving a key if the file is gone, is now tracked by git, became a link, or points to another address than the session started with.
- **`token`.** rein puts the key in the environment of Claude Code. Use it only if your gateway refuses the two headers that `helper` sends. The key then shows to every command, hook and tool server that Claude Code starts, it is read once at the start, and the checks above do not repeat. rein does not start the session if your `settings.json` or the project's already sets `ANTHROPIC_AUTH_TOKEN`, because that one would win over the profile's. First ask the gateway's administrator to accept both headers.

**Where the key never goes:** an argument, a log, `--print-cmd` (it shows "key: set, read from <file>"), an error message, the run record, the hub, a prompt, or the environment or command line of a team's tmux session (in `token` mode only Claude Code's own process has it, see above).

**What the agent can still reach.** rein adds rules that stop Claude from reading the files that hold a key, and from editing the profile files and the project's private record. They stop the accident: `cat`, `grep`, `Read`. They do not stop an agent that has decided: `sh -c "cat file"`, a glob, `node -e` and a few other ways get through. An agent can also run `rein profile edit` with flags and change model names, the default model, `--tool-search` and `--key-mode` (which moves the key from `helper` to `token`), or pick another existing profile with `rein profile use`. None of these sends the key to a new address. In `helper` mode, an agent that runs the helper gets the key, as it would with `cat`. In `token` mode the key is also in the environment. Use a key with a limit that the company can revoke.

The commands that write the key (`add`, `key`, `import`) take it only in a hidden field in a terminal. There is no flag, variable or standard input for it. Without a terminal, `add`, `key` and `import` write nothing, and `edit` changes only what its flags name; a new address is refused there, and in a terminal rein asks where the key will go.

### On native Windows

Windows has no Unix file modes, so rein does not check them there, and never asks for `chmod`. What protects a file is the folder it is in: your user folder (`C:\Users\<you>`) is yours, and the administrators of the machine can read it. rein does not read the Windows access list, so outside your user folder it cannot tell who can read or change a file.

- **A `profiles.env` outside your user folder is refused**, to read and to write (for example with `XDG_CONFIG_HOME` on another drive): it says where your key goes.
- **A `.env` or `.env.local` outside your user folder works, with a warning**, when it sets a profile name. Keep the key in your `profiles.env`. `rein profile import` warns the same way about its source.
- **A link is refused**, as on other systems.
- **A change to a profile replaces the file**, so permissions you set by hand on that file are lost and the folder's apply.
- **The command of the key helper runs in `cmd.exe`.** A word with a quote, `%`, `!`, `&`, `|`, `<`, `>`, `^`, a control character or a backslash at its end cannot be written there safely: rein stops and names the path or the setting. This covers your own `apiKeyHelper` too, with the path of your `settings.json` and the address in it.

The other files rein writes (prompts, settings, quota) are protected by their folder as well. The default is under your user folder; if `XDG_STATE_HOME` points outside it, rein adds no protection.

### Sessions in the background

| Profile | `--bg`, `--background`, `--tmux`, `/bg` |
|---|---|
| `helper` mode | Works |
| `token` mode | Not available |
| `openai` gateway | Not available |

In `helper` mode a background session reads the key from your files at each call, like any other. The exception is a
session started with `--settings <file>`, with or without a profile, see [Accounts and gateways](accounts.md#a-solo-session).

In `token` mode the key is only in the environment of the session. Claude Code's background service and a tmux server that is already running have environments of their own. The detached session does not get the key. A token of another gateway that such a tmux server holds would go to the profile's gateway. A background service that the session starts keeps the key and lends it to later sessions. With an `openai` gateway, rein's translator stops when rein ends, so a detached session has no gateway.

So rein refuses `--bg`, `--background` and `--tmux` with such a profile. It also turns off Claude Code's agent view in these sessions, solo or in a team: `claude agents`, `/bg`, and a `claude --bg` that the agent runs. This prevents accidents. It does not stop an agent that removes, on purpose, the variable that turns agent view off, or that runs `claude --tmux` itself, which the variable does not cover. A profile in `helper` mode avoids both: it has a background mode, and its key is not in the environment.

**If you used one of these before.** Older versions of rein let these sessions start in the background. For a `token` profile:

1. Finish your background sessions, then stop Claude Code's background service: `claude daemon stop --any`, which ends the ones still running. If the profile sets `REIN_CONFIG_DIR`, run it with `CLAUDE_CONFIG_DIR` set to that folder.
2. Close the tmux sessions that you opened with `--tmux`.
3. Replace the keys that may have gone to the wrong place. The profile's key, if a background service was started from one of its sessions (`--bg`, `/bg`, agent view, or `claude --bg` run by the agent): replace it even if you are logged in to claude.ai. The service may have sent it to Anthropic when it started, and later sessions without a gateway may have too. The other gateway's token, if you used `--tmux` inside a tmux server that had one: it may have gone to the profile's gateway.

## Use the menu

You can do all of this without remembering a command. Every screen that writes or starts something shows the line "Same on the command line: ...", so you learn the command as you go. Esc goes back one step, and nothing is written before you confirm the last question about saving or copying.

- **Profiles.** Pick "Profiles" in the menu of `rein`. Until there is a profiles file, it is the last item of "Project settings"; outside a project, make the first one with `rein profile add`. The list shows each profile's name, address and file, the reason when one has a problem, why a file is refused, cannot be read or has a broken line, and "used in this project" on the one this project uses. "New profile" asks the same questions as `rein profile add`, with the key in a hidden field, and "Import from a .env" asks which file and which profiles, shows each address and asks before it copies. Pick a profile to edit it, use it in this project, test its models now, or remove it.
- **A solo or guided session.** Before a persona session, and before the guided ones (Project instructions, New persona), a step "Which profile for this session?" starts on the profile the order above gives. "No profile: my own account" uses your own account. The step is skipped when you have no profile, when you gave `--profile`, and when you resume a saved session.
- **A team.** Starting a team asks "Default profile of the team", and, with two or more profiles, "Profiles of the members": one line for each member, starting on "same as the team". Both steps stay in the review, under "Change the profiles". `rein team add` asks "Profile of the new member" only when the team has a profile and you have two or more.

## Commands

| Command | What it does |
| --- | --- |
| `rein profile list` | Profiles, their address, where they are and their API. A profile with a problem shows the reason, and so does a file that rein refuses, cannot read or finds a broken line in |
| `rein profile add [name]` | New profile. The flags answer their question: `--url`, `--opus`, `--sonnet`, `--haiku`, `--fable`, `--default <family>`, `--tool-search on\|off`, `--key-mode helper\|token`, `--api anthropic\|openai`, `--thinking on\|off`, `--in user\|project`. Needs a terminal |
| `rein profile edit <name>` | Changes what the flags name, the same flags as `add` (also `--api` and `--thinking`). With none, in a terminal, it asks |
| `rein profile key <name>` | Replaces the key, in a hidden field |
| `rein profile remove <name>` | Removes the profile's lines, after asking. The rest of the file stays. If projects or teams use the profile, it names them first: they do not start until they have another |
| `rein profile use <name>` | This project's sessions use the profile. Refused inside a session |
| `rein profile use --none` | This project has no saved profile any more. It says the account its sessions go back to, and is refused inside a session |
| `rein profile import <file>` | Copies profiles into your user file. `--name` picks one, `--as` renames it, `--overwrite` replaces one that exists, at the same address. Needs a terminal |
| `rein profile test <name>` | One tiny request for each model name, to learn whether the gateway accepts it. With `openai`, also a streamed request and one with a tool, through the translator |

`add`, `edit` and `import` write only the lines of the profile they change, to a file with mode 600 ([not on native Windows](#on-native-windows)), and keep your other lines and comments. If git does not ignore the project's `.env.local`, `add` offers to add it to `.git/info/exclude`.

`import` copies `REIN_<NAME>_GATEWAY_API` and `REIN_<NAME>_THINKING` with the rest of a `.env`, with the same checks as `add`; a `settings.json` has no such field, so set them with `edit`. `import` takes the unnamed lines of a file and a `settings.json` only with `--as <name>`. It never copies `REIN_PROFILE`: use `rein profile use`. From a `settings.json` it reads the address, the key and the model names, and nothing else, so a helper or a hook in that file never runs. If a profile with that name exists, rein shows the old and the new address and asks before it overwrites. `--overwrite` skips the question only when the address is the same; a new address always asks, because the key and the code of every project go there.
