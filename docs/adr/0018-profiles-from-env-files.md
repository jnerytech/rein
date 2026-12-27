---
id: "0018"
title: "Profiles from .env files: a gateway per session and per team member, set up in the menu"
status: accepted
implementation: done
date: 2026-12-16
related: ["0008", "0011", "0012", "0013", "0017"]
supersedes: []
superseded-by: null
refs: ["src/connection.ts", "src/launch.ts", "src/hooks/api-key.ts", "src/team/account.ts", "src/team/session-args.ts", "src/team/ports.ts", "src/team/menu.ts", "src/shared/run-record.ts", "src/project.ts", "src/interactive.ts", "src/menu-texts.ts"]
---
# ADR 0018: Profiles from .env files: a gateway per session and per team member, set up in the menu

## Context

The user works with the company's model gateway (an address, a key and the gateway's own model names).
They want to describe it **in a `.env` file in the repository where they run the command**, with keys that
begin with `REIN_`, and they want three things on top of it:

1. **N profiles in one team.** The lead can use one profile and each member or persona another.
2. **A profile in a solo session too:** `rein`, `rein <persona>`, `rein context new`, `rein persona new`.
3. **Everything in the menu** of `rein` and `rein team`, in both languages, so nobody has to remember
   commands. Each screen shows the equivalent command, so the person learns it.

**What exists.** ADR 0012 designed profiles as names of Claude Code config folders (`profiles.json`). Only
the part that fixes the address and the credential of every session (its section 10) and the check of a
team's folder is built (`src/connection.ts`, `src/team/account.ts`, `src/hooks/api-key.ts`). The registered
profiles, `--profile` and the menu step are not. **This ADR takes the place of the gateway kind of ADR
0012** (a profile with a key file in its own folder: sections 6 and 8, and the gateway parts of sections 3,
4 and decision 13). The claude.ai kind and the folders (`profiles.json`, sections 1 and 2) stay with ADR
0012, and `rein profile add` makes either kind (`--kind gateway`, the default when `--url` is given, or
`--kind claude.ai`). Four rules of ADR 0012 do not fit this request:

| Rule of ADR 0012 | Why it changes |
|---|---|
| Decision 10: a `.env` is read once, by `--import` | The user wants rein to read the `.env` at every start |
| Section 2: a repository cannot choose the profile | A `.env` is the user's own file, not the repository's (item 4 makes sure of it) |
| Decision 13: a team has one profile, fixed | One team has N profiles, each member fixed to one |
| Section 4: one team, one profile | Same |

**What matters here, in order.** Not leaking a key, ever: not in an argument, a log, `--print-cmd`, an
error, the run record, the hub or an agent's context (the user repeated this). Not sending code to the wrong
account. Then ease of use: nobody types a long command. Speed and scale do not matter.

**A measure that the design leans on (step 0, done by security-01 and reviewer-01).** With the real `claude`
2.1.350, a fake server and a fake key: an `apiKeyHelper` makes the request carry **two** headers,
`Authorization: Bearer <key>` and `x-api-key: <key>`; `ANTHROPIC_AUTH_TOKEN` carries only `Authorization`. A
server that refuses both together (401) makes a session with the helper retry seven times and time out; with
the token it answers. A helper that fails does not stop the request: `claude` sends `Authorization: Bearer`
with **nothing after it**, and with a claude.ai login in the folder the login's token is not sent. But with
**no helper at all**, no key and a claude.ai login in the folder, the login's token goes to the gateway
(ADR 0012, T28). So item 5 has a second way for the key to reach `claude`, and a rule that a profile session
always has one of the two.

**Measured by reviewer-01 with a user `apiKeyHelper` in `HOME`.** (A) Only the user's helper: both headers, with
the helper's key. (B) `ANTHROPIC_AUTH_TOKEN` and `--settings {"apiKeyHelper":""}`: `Authorization` alone with
the token, and the user's helper does not run. (C) The token **without** the `""`: `Authorization` with the
token **and** `x-api-key` with the user's helper key, which goes to the gateway. So the rule "`token` mode sets
`apiKeyHelper` to `""`" is needed (item 5).

**A measure with the real gateway (step 0, run by the user with a probe script; no key and no address were
printed).** The example key is valid. With a model name taken from `modelOverrides` (the gateway's own name),
the gateway answered **200 to all three forms**: `Authorization` alone, `Authorization` with `x-api-key`, and
`x-api-key` alone. A model taken from the `availableModels` list was refused with **403 of the class
"model"**, and so was the loose `model` field in the first probe. So for this gateway the helper's two
headers are fine, and `helper` stays the default. The rule that matters is the other one: **the name sent to
the gateway is the one the profile gives for the family (`REIN_MODEL_*`, the value side of
`modelOverrides`), never a name that the gateway has not listed.** A gateway that refuses the two headers
together may still exist; `token` mode is for it.

**An example file** from a person at the company was read for the **names and shape only**: an `env` with the
gateway address, a token and `ENABLE_TOOL_SEARCH`; `modelOverrides` for three model ids; `availableModels`
with three entries; `model`. No value of it is in this ADR.

## Requirements and quality attributes

- **Security.** The key is in one place chosen by the user, and a session reads it from there at each call.
  A file that arrived with a repository never chooses where the work goes.
- **Reliability.** A profile never changes under a running member. A `.env` edited while a team runs does
  not move the team to another account.
- **Compatibility.** With no `REIN_` profile in any file, nothing new is asked or shown. A key rein did not
  write keeps working in the user's own `settings.json` (ADR 0012, section 10).
- **Usability.** Every step has a menu screen, a command and a plain message when it refuses.
- **Cost.** One new reader, one new helper script, a few record fields with names and hosts and no key. No
  dependency.

## Decision

### 1. Which files, and the syntax

- The folders: the user's own file `~/.config/rein/profiles.env`, and, in the repository root where the
  command runs (the top folder of the git work tree; outside git, the current folder), `.env` and then
  `.env.local`. **A later file wins over an earlier one, for a whole profile:** the profile comes
  whole from the last file that sets its `GATEWAY_URL`, the key too. Any key of the same name in another file
  is ignored, and rein says so with the name. If that last file has no key, the profile "has a problem" (a
  file written by an agent cannot take a key from your user file to its own address).
- rein reads no parent folder, no sibling folder and no other `.env.*` name. A member never reads a
  file of its own worktree: the team's profiles are worked out once, in the main checkout, when the team
  starts, adds or resumes, and the member's process reads only the files named on its command (item 8).
- A file is opened with `O_NOFOLLOW` and `O_NONBLOCK`, and `fstat` is asked on the same descriptor, so a swap
  between the check and the read is of no use. An error of the reader says the file and the line number,
  never the text of the line.
- The syntax is a small part of dotenv: `NAME=value` lines, an optional `export `, whole-line `#` comments,
  values bare or in single or double quotes, no `${...}` expansion, no line continuation. A byte order mark
  and `\r\n` are fine. Only a regular file of at most 64 KB is read.
- The reader is one small file, `src/shared/dotenv.ts`, with no dependency. The helper of item 5 imports it.

### 2. Which names count, and what a profile is

Only a **fixed list** of names is used. Everything else in the files is not read, not listed, not kept:
the file is the application's own. A `REIN_` name that is not on the list is ignored, and rein says so in one
line with the name, never the value. In particular `REIN_CLAUDE_BIN` (it names a program), `REIN_TEAM_RUN`,
`REIN_LANG`, `REIN_HUB` and the other variables rein reads from the terminal are **never** read from a file.

A **profile** is a name and a set of values. The unnamed keys make the profile `env`; the keys with a name
in the middle make that profile. The name is lowercase letters, digits and hyphens, as for teams, and
`default` is taken (it is `~/.claude`, ADR 0012). In the key the hyphen is an underscore and the letters are
capitals: profile `company-a` is `REIN_COMPANY_A_...`. Two names that give the same key are refused. The
names `env`, `default`, `gateway`, `model`, `tool`, `config` and `profile` are reserved, and the reader
matches the longest known suffix (`_GATEWAY_URL`, `_MODEL_OPUS`, ...).

| Key (profile `env`; with a name: `REIN_<NAME>_...`) | Meaning | Rule |
|---|---|---|
| `REIN_GATEWAY_URL` | The gateway's address | `https`, or `http` only for `localhost`, `127.0.0.1` and `::1`. No user, password, query or fragment |
| `REIN_GATEWAY_KEY` | The key | Printable ASCII, no space, at most 4096 characters. Never copied (item 5) |
| `REIN_MODEL_OPUS`, `_SONNET`, `_HAIKU`, `_FABLE` | The gateway's name for each family | `[A-Za-z0-9._:/@-]{1,128}`. Empty or missing: the gateway does not offer it |
| `REIN_MODEL_DEFAULT` | The family of the default model | `opus`, `sonnet`, `haiku` or `fable`, one that has a name |
| `REIN_TOOL_SEARCH` | MCP tool search | `on`, `off`; missing means Claude Code's choice |
| `REIN_KEY_MODE` | How the key reaches `claude` | `helper` (the default) or `token` (item 5) |
| `REIN_CONFIG_DIR` | The Claude Code folder of this profile | **Only from the user's file.** Optional, for a solo session only (a team has one folder, item 8). An absolute path, outside any repository, owned by the user. Missing: the usual folder. In a project's file it is ignored, with a line that names the file |

- `REIN_PROFILE=<name>` (unnamed) names the default profile of the files. Without it, the default is `env`
  when `REIN_GATEWAY_URL` is set, and none otherwise. In a project's file it is a **choice of account by a
  file that may not be the user's**, so item 3 asks about it like about an address.
- What a profile writes in a session is the table of ADR 0012, section 8, **without a new file on disk**: in
  `--settings`, `env` with `ANTHROPIC_BASE_URL`, the three `ANTHROPIC_DEFAULT_<FAMILY>_MODEL`, and
  `ENABLE_TOOL_SEARCH`; `modelOverrides` from the table in `src/shared/` that each release updates;
  `availableModels` from the families that have a name; `model`; and `apiKeyHelper` or, in `token` mode, the key
  in the environment of `claude` (item 5).
- **A file with a bad value stops the session that uses that profile,** naming the file and the key, never
  the value. A profile the session does not use can be broken: it is only listed as "has a problem".

### 3. Why this is dangerous, and what rein checks before it reads a file

A `.env` is a file in the project. A repository can carry one, and a program or an agent can write one. A
`.env` that sets `REIN_GATEWAY_URL` sends all the code to that address. So, for `.env` and `.env.local` (the
user's file in `~/.config/rein` is outside the repository and has only the file checks). **The checks below
run only for a file that sets a name on the list of item 2** (`REIN_PROFILE`, `REIN_CONFIG_DIR`,
`REIN_MODEL_*` and `REIN_TOOL_SEARCH` count, not only the address and the key). A file with none (most
projects have a `.env`, tracked or not) is read only to look for those names: rein says nothing, asks
nothing and keeps nothing. A link, or a file over 64 KB, is skipped the same way and shown only by `rein
profile list` as "not read: <why>".

- **Tracked by git: refused.** It came with the repository, or somebody committed it. The check **fails
  closed:** `git ls-files --error-unmatch` exits 1 only when the file is not tracked; any other result (128
  for a repository of another owner, no `git`, a time limit of a few seconds) counts as "cannot tell" and
  refuses too, with the reason. The index is not enough: `git cat-file -e HEAD:<file>` is asked too, since a
  file taken out of the index and not yet committed still goes to whoever clones. `GIT_DIR`, `GIT_WORK_TREE`
  and `GIT_INDEX_FILE` are removed from the environment of that `git`. rein says: "`.env` is in git. A key
  there goes to everybody who clones. Run `git rm --cached .env`, put the profile in `.env.local` or in your
  user file". It starts nothing with it.
- **Not ignored by git: a warning, and it goes on.** The message gives the safe line: `.git/info/exclude`
  (stays on the user's machine, touches no tracked file). The menu offers to add it (item 11).
- **File checks.** `lstat` says a regular file, not a link; the user owns it; no other user can write it.
  If others can read it and it holds a key, rein warns and prints `chmod 600 <file>`.
- **Native Windows** (`process.platform` `win32`; Linux, macOS and WSL are as above). Node makes the mode up
  (0666 for any file that can be written), so it says nothing about access: no mode is checked and no
  `chmod` is said. Node has no `O_NOFOLLOW` there either, so a link is looked for with `lstat` before the
  open, and the file that opens must have the same device and file number. What stands in for the modes is
  the place: "inside home" is the file, or its nearest folder that exists, resolved, under the resolved
  `os.userInfo().homedir`; what cannot be resolved is outside. The user's file outside home is **refused**,
  to read and to write, since its address is used without a question. A project's file outside home, or the
  source of `rein profile import`, is **accepted with a warning**: a new address already asks, and whoever
  can write that folder can change the project's code too. The Windows access list is not read: it needs an
  external program at each start, and its output is hard to read reliably. The key helper does not check the
  place: the start did, and the origin is pinned.
- **First use of a profile that a project's file defines or chooses: one question,** with "no" selected:
  "`.env.local` sends this project's code to <origin>, not to your claude.ai login. That server sees the code
  and decides the commands the agent runs. Go on?" The origin is shown whole: scheme, host (punycode when
  it is not ASCII) and port, from `new URL()` and never from a pattern. The "yes" is kept in the private
  `project.json` (`src/project.ts`, `AcceptedConnection`) **for the profile and its origin,** with the file
  and the key names, never a key. A new profile, a new origin or a new port asks again; a new key at the same
  origin does not (a rotated key is normal). It asks also when a project's `REIN_PROFILE` picks a profile of
  the user's own file, since that can send this project's code to another of the user's accounts. Without a
  terminal and without that "yes", rein stops and says to run the command in one. A profile that comes only
  from the user's file in `~/.config/rein`, and is chosen by `--profile`, `rein profile use` or that file,
  asks nothing.
- **Outside git** (a folder from an extracted archive is where a file that was handed over is most likely),
  there is no "tracked" check: the file checks hold, and **the question above is the only defense.** The
  message says there is no git to ignore the file.
- A profile whose **key line is in a file that git does not ignore** is also checked at each start: the
  warning repeats until the file is ignored.

### 4. Which profile a session uses

The first of these that answers. It holds for a solo session, for `rein context new`, `rein persona new` and
`rein persona copy`, and for the lead and each member of a team (item 8).

From the specific to the general:

1. `--profile <name>` on the command (or the menu's Profile step, which is the same).
2. The project's saved profile (`rein profile use`, the menu's "Use in this project"; the `profile` field of
   the private `project.json`, ADR 0012 section 2).
3. `REIN_PROFILE` in the project's files (`.env.local`, then `.env`).
4. `REIN_PROFILE` in the user's file.
5. The profile `env`, when the files have unnamed keys (the project's first, then the user's).
6. None: the session runs as today, in the user's own account.

- A saved or chosen name that no file defines is an error that lists the names that exist. The registered
  profiles of ADR 0012 (`profiles.json`, when built) share this list of names; a name in both places is
  refused.
- **The profile decides the address, the key and the models. The Claude Code folder** is its
  `REIN_CONFIG_DIR` when it has one (a solo session only), or else the usual one (an exported
  `CLAUDE_CONFIG_DIR`, or `~/.claude`). An exported `CLAUDE_CONFIG_DIR` that differs from the profile's
  `REIN_CONFIG_DIR` stops the session and names both, as ADR 0012 section 2 does. An exported folder with no
  profile works as today. Two profiles may share a folder, and then they share the saved conversations.
- **In a team every profile gives the same folder,** the team's (item 8).
- **A profile with a gateway replaces the claude.ai login for that session,** and the first message says so
  ("gateway <host> from `.env.local`; your claude.ai login is not used").
- **When a folder has a gateway of its own at another host** (ADR 0012, section 6), rein stops and names both.
- `--no-env` skips the three files for one command.
- A solo session with a gateway profile **never exposes the key either:** items 5 and 9 hold for it.

### 5. The key is in one place and never travels

There are two ways for the key to reach `claude`, chosen by the profile's `REIN_KEY_MODE`:

| Mode | How | Headers (measured) | Where the key is visible |
|---|---|---|---|
| `helper` (the default) | `--settings` has `apiKeyHelper` that reads the key from the files at each call | `Authorization` and `x-api-key` | Not in the environment of any command. An agent that runs the helper gets the key |
| `token` | rein puts `ANTHROPIC_AUTH_TOKEN` in the environment of `claude` only | `Authorization` only | In the environment of every command, hook, MCP server and subagent that `claude` starts (`env`, `/proc/<pid>/environ`) |

On native Windows Claude Code runs `apiKeyHelper` in `cmd.exe` (measured: a single-quoted command fails,
a double-quoted one runs). There every word of the command is in double quotes, and a word with `"` `%`
`!` `&` `|` `<` `>` `^`, a control character or a backslash at its end stops the start: double quotes do not
keep `%NAME%` from being expanded (measured), and rein never falls back to an unquoted command. The same
holds for the command that runs the user's own `apiKeyHelper` (ADR 0012, section 10).

**`helper` is the default,** and the real gateway of the user accepts it (Context). `token` is for a gateway
that refuses the two headers together. It is off unless
the profile says so, the menu names the reason when it offers it, and the first message of the session says
"the key is in the environment; commands, hooks and MCP servers can read it". `token` also has two limits
that `helper` does not: the key is read **once, at the start**, so a rotated key needs a restart, and the
checks "now tracked by git" and "origin changed" at each call do not exist. Before changing a profile to
`token`, the user asks the gateway's administrator to accept both headers, which costs less (ADR 0012, T20).

- **rein does not copy the key.** In `helper` mode `--settings` carries the address, the models and
  `apiKeyHelper: node <rein>/dist/hooks/env-key.js <the files> <origin> <profile>`, all absolute paths. The
  helper reads **once** and takes the origin and the key from that one read. It reads again at each call
  (Claude Code calls it after 5 minutes and on a 401), prints the key to standard output and nothing else. The
  key is changed in one place. The command is visible in `ps`, and it holds
  no key, only the names of files. **But running the helper prints the key:** an agent with Bash gets the key
  by running it, as it would with `cat` (item 6).
- The helper gives **no key** when the file is gone, is now tracked by git (the check of item 3, with a time
  limit, because it blocks `claude`), was replaced by a link, or sets another origin than the one the session
  started with. It says why on standard error, in plain words, with no value. A failing helper is safe: the
  request leaves with an empty `Authorization: Bearer` and the login's token is not sent (measured). A
  changed address is refused as in `src/hooks/api-key.ts` for the user's own helper; the other three are new.
- In `token` mode the key never goes through an argument, a file of rein's or tmux. A solo session starts
  `claude` with it in the environment of that one child. A member's `rein team member` process reads the
  files itself and starts its `claude` the same way, so the team's tmux session and server never hold it
  (a test looks at `tmux show-environment -g`). A member's process that restarts compares the origin it
  reads with `options.gateways[<name>].host` of the record and stops if it changed (item 8).
- **A session whose key is bound to rein's start has no background mode:** `token` mode, and an `openai` profile
  (ADR 0019), whose translator stops with rein. Measured with Claude Code 2.1.355: the background service and a
  running tmux server do not get the variable; a token of another gateway in that tmux server is sent to the
  profile's gateway; a service that the session starts keeps the key, sends it to Anthropic as it starts
  (measured by the security review, with a claude.ai login too), and later sessions with no gateway run with it.
  So rein refuses `--bg`, `--background` and `--tmux` before the first-use question, the key and the translator,
  and sets `disableAgentView: true` (which stops `/bg`, not the `--bg` flag) and
  `CLAUDE_CODE_DISABLE_AGENT_VIEW=1`, in the environment of `claude` for a `claude` that its commands start, and
  in the settings' `env` so that a project's settings cannot set it back. It prevents accidents: an agent can
  still take the variable out, or run `claude --tmux` itself, which the variable does not cover. `helper` mode
  works in the background and has neither risk.
- **A profile session always has one of the two.** In `helper` mode `apiKeyHelper` is the profile's; in
  `token` mode it is `""` and the token is set. Without either, and with a claude.ai login in the folder, the
  login's token would go to the gateway (measured). So the profile's value wins over a typed `--settings`:
  today `joinSettings` (`src/connection.ts`) lets a typed `apiKeyHelper` win, on purpose, for the user's own
  helper. For a profile session that line changes, and a test reads the effective `--settings` of every
  profile session (solo, guided, lead and member) and fails when the helper or the token is missing.
- The key is **not** in the environment of `claude` in `helper` mode: rein sets no `ANTHROPIC_AUTH_TOKEN`, and
  removes every `REIN_*_GATEWAY_KEY` and the other profile names that the terminal exports from the
  environment of `claude`, of the helper and of any tmux server that rein starts.
- Where it is never: the arguments (only the helper's command, which names files), a log, `--print-cmd`
  (it shows "key: set, read from <file>"; `shownSettings` must show that for `env-key.js`, since it hides a
  helper that lacks `api-key.js` as `<hidden>`), an error, the run record, the hub, `last.json`, a prompt.
- **The profile's key wins** over an `apiKeyHelper` in the user's `settings.json` for that session. A
  `--settings` that the user types cannot change `env.ANTHROPIC_BASE_URL`, the helper, the token or the
  profile's deny rules.
- A terminal's `REIN_GATEWAY_*` is not a source: the files are. rein ignores it and says so in one line.
- **Accepted risk,** as in ADR 0012, section 6: whatever runs as the user can open the file. The real
  protection is a key with a limit that the company can revoke.

### 5c. A model the gateway refuses

A gateway answers 403 to a model it does not list (measured, Context), and `claude` shows that as an API
error in the middle of a session. rein cannot see inside the session, so it checks **before**:

- `rein profile test <name>` (and the last menu step, "Test the models now?", "no" selected) sends **one tiny
  request for each family that has a name** (`max_tokens` of 1) to the profile's own address, with the key
  read in rein's process, never printed. It sends nothing to any other address and only when the user asks.
- On a 403 of the class "model", rein says: "the gateway refused model `<model>` of profile `<name>`.
  Check `REIN_MODEL_<FAMILY>` against the gateway's list". The model name is shown, **the key never**. A 401 or
  another 403 gets its own plain message (key refused, access denied), and a timeout says it timed out.
- The names come from the profile's `REIN_MODEL_*`, which `rein profile import` fills from a `.env` or from the
  `modelOverrides` of a `settings.json` (item 7b). `availableModels` and `model` are derived from those names
  (item 2), not typed separately, so they cannot disagree with the gateway's names.
- **The request is the one place where rein itself sends the key,** so it has its own rules:
  - It goes to the profile's own origin: a profile of the user's file uses its own address; a profile of a
    project's file needs the recorded "yes" of item 3, and without it the test refuses. Only `https`, or
    `http` to loopback (item 2).
  - **Redirects are not followed:** `redirect: 'manual'`, and any 3xx is an error ("the gateway redirected:
    refused"), never a hop. (Measured in
    Node: with the default, a 307 to another origin carries `x-api-key` with the key there.) A test has a
    fake server that redirects to a second fake server, and the second receives no header at all.
  - It sends only the header that the profile's mode uses (`helper`: both, as `claude` does; `token`:
    `Authorization`).
  - The key comes from the **same read and the same checks** as the helper (item 3 and item 5: a regular file,
    no link, not tracked by git, one read that gives origin and key).
  - **The body and the headers of the answer are never printed or logged** (gateways sometimes repeat the
    request). The message comes from a class only: key refused (401), model refused (403 of the model
    class), access denied (another 403), redirect refused, timed out. The wait is short (30 seconds).
  - Node's `fetch` does not use `HTTPS_PROXY`. A gateway reachable only through a proxy gives "timed out" in
    the test and works in the session; the message says so.
    (Changed after acceptance, 2026-12-17: `fetch` does use the proxy of the environment when
    `NODE_USE_ENV_PROXY=1`, and the call carries the key. The test now calls the gateway with `node:https` and
    an `Agent` of its own, which never uses a proxy (ADR 0019, section 3); the sentence above is true of the
    call. A test in a child process with that variable set shows it.)
- The test needs a terminal only for the question; `--yes` is not offered.

### 6. What an agent can reach

- **Read rules.** For every file that holds a key (the user's file always, a project's file when it has a
  key), rein adds `deny` rules for `Read` of that exact path in `--settings` (`permissions.deny` is above the
  repository's settings). A guided session and a member get them too. A repository that needs to read its own
  `.env` keeps its keys apart: `REIN_` profiles go in `.env.local` or in the user's file.
- **Edit rules.** `Edit(<file>)` deny rules for the three profile files, and for the private `project.json`
  (it holds the "yes" of item 3) and `~/.config/rein/profiles.env` (`configDenies` today covers only
  `personas` and `context`). They also cover sessions with no guard (solo, members). The lead's guard
  (`src/hooks/lead-guard.ts`) opens only the memory folder, so it already refuses `Write` and `Edit` there.
- **A Windows path** is written in a rule as `//c/Users/…`, and a network path as `//server/share/…`. As `//C:\…` Claude Code did not match it: on
  native Windows a `Read` of the profile file went through (measured), and with `//c/…` it is denied.
- **What the rules stopped, measured** (`claude` 2.1.350, in `bypassPermissions` and `acceptEdits`): `Read`,
  `cat` (absolute, relative, `cat < file`, `cd dir && cat file`, `../`), `grep`, `head`, `tail`, `sed -n p`,
  `awk 1`, `base64` and `cp` of the file are denied, and so is `echo >` over a file with an `Edit` rule.
- **What gets through:** `sh -c "cat file"`, a glob (`cat prof*.env`), `xxd`, `node -e` with `readFileSync`, a
  symbolic link followed by `cat` in the same command, and `sed -i`, `cp` and `mv` over a file with an `Edit`
  rule. The rules stop the accident, not an agent that has decided.
- In `token` mode the key is also in the environment (item 5), and the read rules do not help.

### 7. Where the menu writes

- The default is the user's own file `~/.config/rein/profiles.env`, created with mode 600 in a folder with
  mode 700: the key stays out of every repository, and the profile works in all of them. The other choice is
  `.env.local` of this project, for a key that belongs to one project only.
- It writes by `writeFileAtomic` (`src/fs-util.ts`) to a file of mode 600, **only the lines of that profile**
  (it keeps the other lines and the comments), and reads the mode back from the open file. Under `/mnt/c`
  the mode is never 600: it refuses and says why. On native Windows the mode is not read back (item 3).
- The key goes in only from a hidden field (`password` of `@clack/prompts`), in a terminal. There is no flag,
  environment variable or standard input for the key. Without a terminal `add` writes nothing,
  and `edit` changes what its flags name, never the key.
- The key is typed once. `edit` shows "set" and offers "keep" or "replace", never part of the value.
- **Every value is checked** with the same function the reader uses, before it is written (an address, the
  model names, the key): a pasted value with a line break would add a line such as `REIN_GATEWAY_URL=`. A test
  writes and reads back any printable ASCII key (`#`, `"`, `'`, `$`, `\`) and gets the same value.
- `writeFileAtomic` takes the mode and makes the temporary file with `wx` and mode 600. The folder
  `~/.config/rein` gets mode 700 only when rein creates it; an existing one is left as it is, since the file
  with mode 600 is what protects.
- If git does not ignore the project's `.env.local`, the menu asks: "Add `.env.local` to `.git/info/exclude`?"
  with "yes" selected. The path is `git rev-parse --git-path info/exclude` (in a worktree `.git` is a file); a
  link in `info` or in `exclude` is refused; the line is anchored (`/.env.local`) and not repeated. It never
  edits `.gitignore` without being asked (ADR 0011 keeps those files).

### 7b. Importing a filled `.env` into the user's file

The user may already have a `.env` or `.env.local` filled with `REIN_` keys. **`rein profile import <file>
[--name <profile>] [--as <name>] [--overwrite]`** copies its profiles into the user's file
`~/.config/rein/profiles.env`. After that the source can be deleted and everything keeps working. The menu has
the same path, "Import from a .env" (item 11).

- **What it copies:** only the names on the list of item 2, **except `REIN_PROFILE`, which is never
  copied:** a profile that becomes the default of all projects is a choice the user makes with `rein profile
  use` or by editing their own file. For each profile of the file (the unnamed keys are the profile `env` of
  the source; on arrival `env` is refused as a name, so **unnamed keys need `--as <name>`** and the menu
  asks for it; a test imports a `.env` with unnamed keys and no `--as` and expects a refusal). `--name`
  takes one profile of the file (`env` for the unnamed keys); `--as` gives it another name on arrival.
  Without `--name`, every profile of the file is copied. **A profile is copied whole** (item 1): one that is
  broken is refused and named, with the key and never the value, and the others go on. `REIN_CONFIG_DIR` is
  not copied from a project's file (item 2). Other lines are not read.
- **A `settings.json` file** (JSON, the shape the company gives out: `env`, `modelOverrides`, `availableModels`,
  `model`) is imported too. rein takes the file for JSON when its name ends in `.json` or its first character
  is `{`. The reader has the same file checks and the 64 KB limit, then `JSON.parse`, and takes **only**
  these names: `env.ANTHROPIC_BASE_URL` (the address), `env.ANTHROPIC_AUTH_TOKEN` or `env.ANTHROPIC_API_KEY`
  (the key), the **values** of `modelOverrides` (each checked by the model-name rule of item 2, one for each
  family that the table in `src/shared/` knows; a key it does not know is ignored, and rein says its name),
  `env.ANTHROPIC_DEFAULT_<FAMILY>_MODEL`, and
  `env.ENABLE_TOOL_SEARCH`. `apiKeyHelper`, `hooks`, `permissions`, `availableModels`, `model`, the rest of
  `env` and anything else are **ignored: never run, never copied.** The file has no profile name, so
  `--as <name>` is needed (the menu asks); the key goes into the user's file and is never printed. The
  summary shows the origin like any import, and the file is outside a repository most of the time, so the
  question is the only defense (below).
- **The same checks as a project's file** (item 3): a regular file, not a link, owned by the user, no one else
  can write it; a file that git tracks is **refused** and rein says how to fix it; one that git does not
  ignore gets the warning. The key is never printed. The destination has mode 600 (item 7), written by
  `writeFileAtomic`, only the lines of the imported profiles; the rest of the file stays.
- **One summary, then one question.** The summary lists each profile, its origin (scheme, host, port) and
  "key: set", never the key. The user is asked "These profiles apply in all your projects and send their code
  to <origin>. Copy them into your user file?", "no" selected. This question stands in for the one of item 3.
- **A name that exists in the user's file:** this is the weak point, since a file that came from outside can
  carry a profile named like yours (`empresa-a`) with another address, and after the import **nothing asks
  again, in any project.** So rein asks "Overwrite `<name>`?", "no" selected, and the question shows the
  **old and the new origin whole** (scheme, host in punycode, port) and says: "the key and the code of all
  your projects go to the new address". `--overwrite` without a terminal works **only when the origin does
  not change;** a different origin needs a terminal. The old lines are replaced in one write. A test imports
  a profile with the same name and another origin, with no terminal and with `--overwrite`, and expects a
  refusal.
- **A file outside a repository** (a `.env` downloaded, in `~/Downloads`) has no "tracked" check, as in item 3:
  the summary with the origin and the question are the only defense.
- **Then rein offers to remove the source, never does it alone.** "Delete `<file>`?" with "no" selected,
  when the file holds only `REIN_` lines and comments; when it also holds the application's own variables,
  the offer is "Remove only the imported lines from `<file>`?", which keeps the rest. That rewrite uses
  `writeFileAtomic` with the **same mode** as the original, and writes nothing if the file changed since
  rein read it (it compares the text it read). A delete happens only if the path is still the same regular
  file that was read (`lstat` again; a link is never followed). The delete is a plain delete: rein does not
  promise to erase the key from the disk, from an editor's backup, from a shell history or from git history,
  and says that a key that was ever committed should be replaced. A file that git tracks was refused before,
  so rein never edits one.
- **Changed after acceptance, 2026-12-16 (step 4):** `rein profile import` without a terminal always
  refuses, since the question "Copy these profiles?" is the defense against an agent that runs the command;
  so `--overwrite` without a terminal never writes either. A `settings.json` source is never edited or
  deleted: rewriting JSON would drop what the file holds besides the profile, so the offer to remove the
  source is made only for a `.env`.
- **Changed after acceptance, 2026-12-16 (step 7):** the real test of `rein profile import` showed that a
  `settings.json` is read as plain JSON only. A file with anything else after the closing brace is refused
  whole, with "not valid JSON" and no line number. That stays: the reader does not guess where the JSON ends.
- **After the import** the user's file is the profile. A `.env` or `.env.local` in a project that still has the
  profile's name **wins for that project** (item 1: a later file wins, for a whole profile), and asks the
  question of item 3 the first time. With none, the profile of the user's file is used.

Where each thing lives:

| What | Where | Read by | Wins over |
|---|---|---|---|
| A profile for every project | `~/.config/rein/profiles.env` (mode 600), by the menu, `rein profile add` or `import` | Every session of this user | Nothing; it is the base |
| A profile of one project | `.env.local`, then `.env`, in the repository root | Sessions started in that repository | The user's file, for the profile of the same name |
| Which profile this project uses | The private `project.json` (`rein profile use`) | Sessions of that project | `REIN_PROFILE` of the files |
| Which profile, by a file | `REIN_PROFILE` in the project's files, then in the user's file | As above | Nothing but the `env` profile |
| That the user accepted a profile's origin | The private `project.json` | `rein` at each start | It is a record, not a source |
| One profile, for one command | `--profile <name>` | That command | All of the above |

### 8. Teams: one profile for the team, and a profile for each member

- **The team's default profile** comes from item 4, once, when the team starts. **A member's profile** is the
  first of: `rein team add <persona> --profile <name>`; the team's `--profiles <persona|member>=<name>,...`
  (or the menu's step); the team's default. A member name beats a persona name.
- **Not from the team file.** `.rein/teams/*.json` is committed, so a profile name in it would let a clone
  pick which of the user's accounts a role uses (ADR 0012, section 2). rein still ignores a `profile` there
  and says so. The user's choices are in the private `project.json`, in a `teamProfiles` field per team name
  (`{ default?, byMember: { <persona|member>: <profile> } }`), and the menu fills them.
- **One Claude Code folder for the whole team.** ADR 0012 measured that `SendMessage` by name between sessions
  of different folders fails (T3), and the hub reads sessions and costs from one folder. So **a team has the
  folder it has today** (ADR 0012: `--profile` of a folder, an exported `CLAUDE_CONFIG_DIR`, or `~/.claude`),
  and no profile changes it. A profile that sets `REIN_CONFIG_DIR` is refused in a team, at start, `add`,
  `resume` and `refresh` (a profile can gain it later), with one line that names the profile and the key.
  `REIN_CONFIG_DIR` is for a solo session. The step has no path to compare, and `ports.ts` keeps one
  `claude` store.
- **The run record keeps only names and hosts.** `options.profile` stays as it is: the folder, with its
  `dir` (ADR 0012). New fields: `options.gateway` (the team's profile name), `lead.gateway` and
  `members[].gateway` (the name each uses) and `options.gateways: { <name>: { host } }`, where `host` is
  `URL.host` (with the port) and the scheme is the one of item 2 (`https`, or `http` only for loopback), so
  `http` and `https` at one host never count as the same origin. They hold no key and no path. `profile`
  stays the folder and `gateway` is the profile of this ADR, so the record has no field with two meanings.
  This is **record version 5** (as ADR 0008 did for version 4): an older rein would ignore `gateway` and
  start a member in the lead's account. `options.profile.dir`, `members[].session` and `members[].tmux` stay
  as they are, so a version 4 reader still shows and uses what it did (ADR 0008).
  **Changed after acceptance, 2026-12-16 (step 3a):** the field `host` holds the whole origin as text,
  `scheme://host:port` with the port always written (for example `https://a.example.com:443`), the same text
  as `Origin.text` of `src/env-profile.ts`. The checks of this item compare that text.
- **A member never changes profile.** `add` without one gives the team's. To change it the user removes the
  member and adds another. This protects the rule that each session's code goes to one account.
- At `resume`, `refresh` and `add` rein reads the files again and checks each profile **by name and host**:
  - the same host: it goes on (the key may be new);
  - another origin: it stops, and in a terminal asks once, with "no" selected, if it is the same gateway at a
    new address (ADR 0012, decision 13, option a). The question shows the whole origin and says that **the
    key goes to the new address** and that the server decides the commands the agent runs. It never moves a
    member alone;
  - the profile or its key is gone: it stops, and names the file;
  - a team started **without** a profile whose files now have one: the files are ignored for that team, with
    one line. A `.env` never moves a team to another account.
- `prune`, `sweep`, `status`, `resume` and `refresh` need no new store: the folder is one, so
  `src/team/ports.ts` keeps building one `claude` store, as today.
- The tmux session of a member starts the member's process, which works out its own `--settings` from the
  record's profile name and the files' paths. **The paths are on the command that starts the member** (absolute,
  from the main checkout, never from its worktree); the record keeps none. At every start of that process,
  restarts included, it compares the origin it reads with `options.gateways[<name>].host` and stops with a
  line if it changed, so a profile never changes under a member in `token` mode either. It does not read any
  file in its worktree.

### 9. The hub and the quota

- The hub shows the profile **of each member** ("developer-01: company-a (gateway.example.com)") and the
  team's default in the header. It shows the host, never an e-mail, a key or a file's content. `rein team
  status` and `rein team list` show the same.
- **Cost** stays an estimate (ADR 0012, section 7). A gateway's model name has no known price: Opus rates and
  `*`.
- **Quota** (ADR 0013) is a number of the account, and only a claude.ai account has one. A gateway profile
  has no reading and shows none. With members in more than one claude.ai account each one is measured
  against its own windows, and **the team stops at the first one that reaches its level**. The `usd` ceiling
  is for the team, the sum of every member. A team with only gateway profiles has no windows and keeps the
  `usd` ceiling.

### 10. Guided sessions

`rein context new`, `rein persona new` and `rein persona copy` use item 4 like a solo session. They run with
`--setting-sources user` (ADR 0017), which drops project settings but not `--settings`, so the profile holds.
Their guard already refuses writes outside the persona files, and item 6 adds the three profile files.

### 11. The menu, screen by screen

The menus of `rein` and `rein team` keep their style (`src/interactive.ts`, `src/team/menu.ts`, texts in
`src/menu-texts.ts`, English and Portuguese): one question per screen, Esc goes one step back, no "Back"
option that is not needed, **nothing is written before the last step.** Each screen has a line "Same on the
command line: ..." with the command it replaces, so the person learns it.

| Where | Screen and short text | Same on the command line |
|---|---|---|
| Start menu, new item "Profiles" | The list: `name, host, where it is written`, then "New profile", and for one: "Edit", "Remove", "Use in this project" | `rein profile list` |
| "Import from a .env" | "Which file?" (the files of this repository that have `REIN_` keys, or a path), then which profiles, the summary of item 7b, "Copy these profiles into your user file?", "Overwrite `<name>`?" for each name that exists, "Delete `<file>`?" | `rein profile import <file> [--name p] [--as n]` |
| New profile 1 | "Name of the profile" (lowercase, digits, hyphens) | `rein profile add [<name>]`: with the name only, or with nothing, it asks the rest in a terminal |
| 2 | "Gateway address" (`https` only) | `--url https://gateway.example.com` |
| 3 | "Gateway's name for each model" (one line per family; empty means none) | `--opus <name> --sonnet <name> --haiku <name>` |
| 4 | "Default model", from those named | `--default sonnet` |
| 5 | "MCP tool search": Claude Code's choice, on, off | `--tool-search on` |
| 5b | "How the key reaches Claude Code": by a helper (recommended), or in the environment (when your gateway refuses the helper's two headers; the commands the agent runs can read it) | `--key-mode helper` or `token` |
| 6 | "Where to save": your user file (recommended), or `.env.local` of this project | `--in user` or `--in project` |
| 7 | "Key" in a hidden field; "keep" or "replace" in `edit`. Nothing is shown of it | `rein profile key <name>` (hidden field) |
| 8 | If git does not ignore the file: "Add `.env.local` to `.git/info/exclude`?" | The line is printed, to copy: `echo .env.local >> .git/info/exclude` |
| 9 | "Summary": the lines to be written, the key as "set", the file and its mode. "Save?", then "Test the models now?" (item 5c) | none |
| Edit | The same steps, starting on the current values; the key step is "keep" | `rein profile edit <name>` |
| Remove | "Remove `<name>` and its key from `<file>`?" with "no" selected | `rein profile remove <name>` |
| Solo session, a Profile step before Session | "Which profile for this session?" Starts on the answer of item 4; shows what it uses in the first message | `rein --profile <name>` |
| Team start, step "Team profile" | "Default profile of the team" | `rein team start <team> --profile <name>` |
| Team start, step "Profiles of the members" | One line per member: persona, then a profile, starting on "same as the team" | `--profiles developer=a,reviewer=b` |
| `rein team add`, step "Profile" | "Profile of the new member", starting on the team's | `rein team add <persona> --profile <name>` |
| `rein team status` | A column "Profile" with the name and host | `rein team status` |

**Changed after acceptance, 2026-12-16 (the user asked for a setup by questions, with the key typed in the
terminal):** `rein profile add` with no argument in a terminal runs **all the questions of the table above,
in its order** (the name, the gateway's address, the model names, the default model, tool search, how the
key reaches Claude Code, where to save with the user file as the default, the key in a hidden field, the
`.git/info/exclude` offer and the summary with "Save?"). The key is typed in a hidden field (input that does
not echo; never an argument, an environment variable or standard input, and nothing from outside the field).
A flag answers its question and skips it. At the end rein shows the equivalent command line, without the
key, and asks "Test the models now?" (item 5c, "no" selected; the command is `rein profile test <name>`).
**Without a terminal** (a pipe, CI) `add` writes nothing and says how to get a profile there: `rein profile
import <file>` or writing the user file by hand. `edit` without a terminal may change what its flags name,
never the key. "A terminal" means that standard input and standard output are both terminals, checked before
the hidden field opens. The equivalent command line is built only from names and values that are not the key
(a test looks for the fake key in that output). When the profile was saved in a project's file, `add`
records the acceptance of item 3 (profile and origin) for what the person has just typed, so the test that
follows does not ask again; a test covers that it records nothing else.

The screens show a profile with a problem in red text and the reason. A profile with `http` outside the
machine, or a key in a file git tracks, cannot be saved from the menu.

## Alternatives considered

- **Keep ADR 0012's registered profiles (`profiles.json` and a key file in each folder) and read a `.env` only
  by `--import`.** The safest, and it is what ADR 0012 recommended. It does not give the user what they
  asked for: a file in the project that they edit, N profiles per team and a path to nothing to type.
- **Read any `REIN_` name from the files.** It would let a file set `REIN_CLAUDE_BIN` and run a program.
  The allow-list costs a table and avoids that class of bug.
- **Pass the key in `ANTHROPIC_AUTH_TOKEN` in the environment.** Simple, and it is the gateway's own form.
  Every command the agent runs would get it, and a project could replace it (ADR 0012, T20, T28). Rejected as
  the default; it exists only by the profile's choice, `REIN_KEY_MODE=token` (item 5).
- **A profile name in the team file.** Convenient, and a cloned repository could then choose the account.
  Rejected, as in ADR 0012, section 2.
- **Copy the key into a file in the run's folder at each start.** Needs cleaning after a crash and leaves
  a second copy. The helper that reads the source is smaller.
- **A Claude Code folder for each member.** Each profile with its own folder would give a store for each one,
  but `SendMessage` by name does not cross folders (ADR 0012, T3) and the hub reads one. Rejected.

## Consequences

- **Easier:** a gateway is set in one file, or in the menu; a team can mix accounts; a solo session can pick
  one; the key is in one place and a rotation is one edit.
- **Harder:** record version 5 (older rein cannot resume such a team); a question
  at the first use of a host; the helper must stay a stand-alone script.
- **One-way decisions:** the names of the keys (`REIN_<NAME>_...`), the record's field names, and "a member
  never changes profile". The parser's syntax is two-way.
- **Not solved:** an agent in a permissive mode can still read the key with `cat`, and can write
  `project.json`, so the first-use question guards against an accident, not against an agent in `yolo`. A
  gateway that rejects both headers together is measured in step 0, and the answer goes here.

## Plan

Each step goes alone to production, with `npm run typecheck`, `npm test` and `npm run build`, texts in both
languages and `docs/en` with `docs/pt-BR` in the same commit. No test uses the company's gateway or a real
key. The tests use a **fake key** and a **fake `claude`** that writes its arguments and its environment to a
file, and a fake gateway on `127.0.0.1`. Each test looks for the fake key in the arguments, the environment,
`--print-cmd`, the run record, the hub's folder and standard error, and must not find it.

0. **A measure, before any code: done,** with a fake server and with the real gateway (Context and item 5). The
   gateway of the user accepts the helper's two headers, so `helper` is the default and `token` stays as the
   option for another gateway. Left for later: `CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR` as a third way for the
   key, and a local forwarder on `127.0.0.1` that adds the key; both are new components, not now.
1. **The reader** (`src/shared/dotenv.ts`, `src/env-profile.ts`): files, syntax, the name list, whole
   profiles, the file checks and the git check of item 3 (fails closed, without the question), the
   validation function that the writer also uses. Pure; tests with temporary folders and a repository made in
   `/tmp`, among them: a tracked `.env` with no `REIN_` name changes nothing and prints nothing; a tracked
   `.env` with only `REIN_PROFILE` is refused; a `.env.local` with another host and no key, for a profile of
   the same name as the user's, is "has a problem" and never takes the user's key; `git` exit 128 and a
   missing `git` refuse; a key in `.env.local` and `REIN_CONFIG_DIR` there is ignored. [developer-02];
   verified by security-01 and reviewer-01.
2. **The helper, the token mode and the solo session** (`src/hooks/env-key.ts`, `src/launch.ts`,
   `src/connection.ts`): `--settings` from a profile, `--profile`, `--no-env`, `REIN_KEY_MODE`, item 4, the
   question of item 3, the `Read` and `Edit` rules of item 6, the removal of `REIN_*` keys from the
   environment of `claude` and of tmux, `--print-cmd`, and the change of `joinSettings` so that a profile
   session always has the helper or the token. Guided sessions with it. `rein team` ignores the files with
   one line ("`.env` profiles are for solo sessions so far"), refuses `--profile` the same way, and writes no
   new field: a team with a profile in `.env.local` gets the record of today (a test). A test reads the
   effective `--settings` of each profile session: in `token` mode it has **no pin of
   `env.ANTHROPIC_AUTH_TOKEN`** (`fixedSettings` pins it to `""` today, and `claude` then says "Not logged
   in", measured), keeps `apiKeyHelper: ""` and the other pins, and the child's environment has the token; in
   `helper` mode it is the opposite. [developer-01]; security-01 and reviewer-01.
3. **N profiles in a team:** record version 5, `--profiles`, `add --profile`, the one-folder rule, the checks at
   `resume`, `refresh` and `add`, the hub and `status`, the quota rule. This step turns the team on, and the
   member's own process reads the files and starts `claude` (so `token` mode never touches tmux).
   [developer-01 after 2, with developer-02 on the hub]; security-01 and reviewer-01. The paths that go on the
   member's command line pass through tmux: quote them with the same function as `shWord` and `apiKeyCommand`,
   and refuse control characters in the repository's path (as ADR 0017 does).
4. **The commands** `rein profile list|add|edit|key|remove|use|import|test` and the safe writing of item 7 and
   item 7b (checked values, `writeFileAtomic`, the `.git/info/exclude` line), the `.env` and `settings.json`
   readers for import, and the test request of item 5c. [developer-02]; security-01 and reviewer-01.
5. **The menu:** the screens of item 11, import included, in both languages, each with its command.
   [developer-01]; security-01 and reviewer-01.
6. **Documentation** in both languages (`docs/en`, `docs/pt-BR`), and dated notes on ADR 0012.
   [tech-writer-01]; reviewer-01.
7. **A real test.** The lead runs the probes of step 0 against the real gateway, with the key in a file that
   nobody prints; `rein profile test` is tried on it by the user. security-01 checks the rest, with a fake
   key. No key or address goes to any log or message.

Order: 1, 2, then 3 and 4 in parallel, 5, 6, 7. Each step is verified by security-01 and reviewer-01 before the
devops integrates it, and the first step after this ADR is 1. When a step is integrated, `implementation` of
this ADR changes to `partial`, and to `done` after step 7 (only that field changes).

## Decisions of the user

Answered on 2026-12-16 to the three questions of the first version:

- **Where does a profile live by default?** The user's own file `~/.config/rein/profiles.env`, mode 600. The
  user's words: the person can pass a filled `.env.local` and it becomes the global configuration, and the
  files can be deleted afterwards. So there is a way to **import** (item 7b); a `.env` in the repository still
  works, and wins over the global one for its project.
- **A `.env` that git tracks, with `REIN_` names: refuse or warn?** Refuse, and say how to fix it (item 3).
- **The question at the first use of an origin in a project's file: ask or only warn?** Ask, with "no"
  selected (item 3).

Decided in the text, with the user's agreement to correct them:

- A terminal's `REIN_GATEWAY_*` is **not** a source. Files only, so the key never rides in an environment that
  the agent's commands can read (except `token` mode, which the profile asks for by name).
- No `.env.<name>` files chosen with `--env <name>`: N named profiles in one file already cover it.
- `http` is refused except for `localhost`, `127.0.0.1` and `::1`.

## Open questions

- **Another gateway that refuses `Authorization` and `x-api-key` together.** The user's gateway accepts both
  (Context). Proposed answer: for one that does not, ask its administrator to accept both, or set
  `REIN_KEY_MODE=token` for that profile.

## Note (2026-12-26)

`profile` and `no-env` are reserved persona names: `--profile` and `--no-env` are rein's own flags, so such a persona could
never be opened by its flag. The user's choice.

## Note (2026-12-26): removing a profile in use

A removed profile left every project that had it saved with no way to start a session, and no command took the choice back. Now:

- `rein profile remove` still removes a profile in use. Before its question it names the projects and the teams that are not
  stopped that use it, read from the private records.
- Those projects keep the choice, so their sessions stop. rein never moves a project to another account by itself: code meant for a
  company's gateway would leave by the user's own login without a word. Refusing the removal was the other option: it needs the
  same way out, and holds back someone who only wants the key gone.
- `rein profile use --none` (in the menu's Profiles too) takes the choice back and names the account the sessions go back to: a
  profile the files choose, or the user's own. A person decides it, so it is refused inside a session, and so is
  `rein profile use <name>`.
- When the project's own profile goes and the user's file has one of the same name, the sessions find that one: the removal says
  its address before the question.
- The error of a profile that is gone says the way out for where the choice is: the project, a team, or `REIN_PROFILE` in a file.

## Note (2026-12-26): the spelling of a path in a rule

Measured on Claude Code 2.1.358, on Linux, with a fake model: a deny rule holds when the file is asked through a link, by its real path or in
other capitals. It does not hold for the other spelling of an accent (`ó` as one character, or as `o` and an accent). On Linux these are two
files; a Mac's disk opens the same one. So every deny rule of rein is written for the path as it is and for both spellings (`denyRules` in
`claude-settings.ts`), on every system. A path that mixes both spellings in another way is not covered: it is not written by accident (section 6).

**On a Mac the rule held in every case tried** (macOS 26 on a GitHub runner, Claude Code 2.1.357, 2026-12-26, a fake model): through a link and by
the real path, in other capitals, with the accent in either spelling, and by `/private/var` or `/var`. A file with no rule was read. There one
spelling of the accent is enough; rein writes both all the same. Only reading was tried (`Read`, and `cat` in `Bash`), not writing.
