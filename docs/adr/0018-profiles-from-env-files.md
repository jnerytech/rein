---
id: "0018"
title: "Profiles from .env files: a gateway per session and per team member, set up in the menu"
status: proposed
implementation: not-started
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

**A measure that the design leans on.** With the real `claude` 2.1.350 and a fake server (reviewer-01), an
`apiKeyHelper` makes the request carry **two** headers, `Authorization: Bearer <key>` and `x-api-key: <key>`;
`ANTHROPIC_AUTH_TOKEN` carries only `Authorization`. The example file uses the token. Whether the company's
gateway accepts both headers together is not known: step 1 of the plan measures it first.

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
- **Cost.** One new reader, one new helper script, one new record field. No dependency.

## Decision

### 1. Which files, and the syntax

- The folders: the user's own file `~/.config/rein/profiles.env`, and, in the repository root where the
  command runs (the top folder of the git work tree; outside git, the current folder), `.env` and then
  `.env.local`. **A later file wins over an earlier one, for a whole profile:** the last file that sets a
  profile's `GATEWAY_URL` gives all of that profile's keys, the key too. A key of that profile in another
  file is not used, and rein says so with the name. A key in one file and the address in another is "has a
  problem" (a file written by an agent cannot take a key from your user file to its own address).
- rein reads no parent folder, no sibling folder and no other `.env.*` name. A member never reads one: the
  team's profiles are worked out once, in the main checkout, when the team starts, adds or resumes (item 8).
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
| `REIN_GATEWAY_KEY` | The key | Printable ASCII, no space. Never copied (item 5) |
| `REIN_MODEL_OPUS`, `_SONNET`, `_HAIKU`, `_FABLE` | The gateway's name for each family | Empty or missing: the gateway does not offer it |
| `REIN_MODEL_DEFAULT` | The family of the default model | `opus`, `sonnet`, `haiku` or `fable`, one that has a name |
| `REIN_TOOL_SEARCH` | MCP tool search | `on`, `off`; missing means Claude Code's choice |
| `REIN_CONFIG_DIR` | The Claude Code folder of this profile | Optional, for a solo session only (a team has one folder, item 8). An absolute path, outside any repository, owned by the user. Missing: the usual folder |

- `REIN_PROFILE=<name>` (unnamed) names the default profile of the files. Without it, the default is `env`
  when `REIN_GATEWAY_URL` is set, and none otherwise.
- What a profile writes in a session is the table of ADR 0012, section 8, **without a new file on disk**: in
  `--settings`, `env` with `ANTHROPIC_BASE_URL`, the three `ANTHROPIC_DEFAULT_<FAMILY>_MODEL`, and
  `ENABLE_TOOL_SEARCH`; `modelOverrides` from the table in `src/shared/` that each release updates;
  `availableModels` from the families that have a name; `model`; and `apiKeyHelper` (item 5).
- **A file with a bad value stops the session that uses that profile,** naming the file and the key, never
  the value. A profile the session does not use can be broken: it is only listed as "has a problem".

### 3. Why this is dangerous, and what rein checks before it reads a file

A `.env` is a file in the project. A repository can carry one, and a program or an agent can write one. A
`.env` that sets `REIN_GATEWAY_URL` sends all the code to that address. So, for `.env` and `.env.local`
(the user's file in `~/.config/rein` is outside the repository and has only the file checks).
**The checks below run only for a file that sets a key on the list of item 2.** A file with none (most
projects have a `.env`, tracked or not) is read only to look for those keys: rein says nothing, asks nothing
and keeps nothing. A link, or a file over 64 KB, is skipped the same way and shown only by `rein profile list`
as "not read: <why>".

- **Tracked by git: refused.** `git ls-files --error-unmatch` finds it. It came with the repository, or
  somebody committed it. rein says: "`.env` is in git. A key there goes to everybody who clones. Run
  `git rm --cached .env`, put the profile in `.env.local` or in your user file". It starts nothing with it.
- **Not ignored by git: a warning, and it goes on.** The message gives the safe line: `.git/info/exclude`
  (stays on the user's machine, touches no tracked file). The menu offers to add it (item 11).
- **File checks.** `lstat` says a regular file, not a link; the user owns it; no other user can write it.
  If others can read it and it holds a key, rein warns and prints `chmod 600 <file>`.
- **First use of a host in a project: one question,** with "no" selected: "`.env.local` sends this project's
  code to <host>, not to your claude.ai login. Go on?" The "yes" is kept in the private `project.json`
  (`src/project.ts`, `AcceptedConnection`), with the host and the key names, never a key. A new host asks
  again. A new key at the same host does not (a rotated key is normal). Without a terminal and without that
  "yes", rein stops and says to run the command in one. The user's own file in `~/.config/rein` asks nothing.
- **Outside git,** the file checks hold, and the message says there is no git to ignore the file.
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

- **rein does not copy the key.** `--settings` carries the address, the models and
  `apiKeyHelper: node <rein>/dist/hooks/env-key.js <the files> <host> <profile>`, all absolute paths. The
  helper reads the key from those files **at each call** (Claude Code calls it again after 5 minutes and on
  a 401), prints it to standard output and nothing else. The key is changed in one place.
- The helper gives **no key** when the file is gone, is now tracked by git, was replaced by a link, or sets
  another host than the one the session started with. It says why on standard error, in plain words, with no
  value. A changed address is refused as in `src/hooks/api-key.ts` for the user's own helper; the other
  three are new.
- The key is **not** in the environment of `claude`: rein sets no `ANTHROPIC_AUTH_TOKEN`, and removes every
  `REIN_*_GATEWAY_KEY` and the other profile names that the terminal exports from the child's environment.
  A command run by the agent does not get the key through its environment (ADR 0012, T20).
- Where it is never: the arguments (only the helper's command, which names files), a log, `--print-cmd`
  (it shows "key: set, read from <file>"), an error, the run record, the hub, `last.json`, a prompt.
- **The profile's helper wins** over an `apiKeyHelper` in the user's `settings.json` for that session. A
  `--settings` that the user types cannot change `env.ANTHROPIC_BASE_URL`, the helper or the profile's deny
  rules: `fixedSettings` and `joinSettings` (`src/connection.ts`) already put the fixed values above it.
- A terminal's `REIN_GATEWAY_*` is not a source: the files are. rein ignores it and says so in one line.
- **Accepted risk,** as in ADR 0012, section 6: whatever runs as the user can open the file. The real
  protection is a key with a limit that the company can revoke.

### 6. What an agent can reach

- For every file that holds a key, rein adds `deny` rules for `Read` of that exact file in `--settings`
  (`permissions.deny` is above the repository's settings). An ordinary read of `.env.local` does not put the
  key into the model's context. A repository that needs to read its own `.env` keeps its keys apart: `REIN_`
  profiles go in `.env.local` or in the user's file.
- The lead's guard (`src/hooks/lead-guard.ts`) opens only the memory folder, so it already refuses `Write` and
  `Edit` of these files. What this adds is `Edit(<file>)` deny rules in `--settings`, which also cover the
  sessions with no guard (solo, members) and some writes by a Bash redirection. A write could change the
  account or the key under a running team.
- **The limit, said plainly:** `cat .env.local` through Bash still works, and a session in a permissive mode
  can write the file with a redirection. The deny rules stop the accident, not a determined agent.

### 7. Where the menu writes

- The default is the user's own file `~/.config/rein/profiles.env`, created with mode 600 in a folder with
  mode 700: the key stays out of every repository, and the profile works in all of them. The other choice is
  `.env.local` of this project, for a key that belongs to one project only.
- It writes by `writeFileAtomic` (`src/fs-util.ts`) to a file of mode 600, **only the lines of that profile**
  (it keeps the other lines and the comments), and reads the mode back from the open file. Under `/mnt/c`
  the mode is never 600: it refuses and says why.
- The key goes in only from a hidden field (`password` of `@clack/prompts`), in a terminal. There is no flag,
  environment variable or standard input for the key. Without a terminal `add` and `edit` change no key.
- The key is typed once. `edit` shows "set" and offers "keep" or "replace", never part of the value.
- If git does not ignore the project's `.env.local`, the menu asks: "Add `.env.local` to `.git/info/exclude`?"
  with "yes" selected. It never edits `.gitignore` without being asked (ADR 0011 keeps those files).

### 8. Teams: one profile for the team, and a profile for each member

- **The team's default profile** comes from item 4, once, when the team starts. **A member's profile** is the
  first of: `rein team add <persona> --profile <name>`; the team's `--profiles <persona|member>=<name>,...`
  (or the menu's step); the team's default. A member name beats a persona name.
- **Not from the team file.** `.rein/teams/*.json` is committed, so a profile name in it would let a clone
  pick which of the user's accounts a role uses (ADR 0012, section 2). rein still ignores a `profile` there
  and says so. The user's choices are in the private `project.json`, per team name, and the menu fills them.
- **One Claude Code folder for the whole team.** ADR 0012 measured that `SendMessage` by name between sessions
  of different folders fails (T3), and the hub reads sessions and costs from one folder. So **a team has the
  folder it has today** (ADR 0012: `--profile` of a folder, an exported `CLAUDE_CONFIG_DIR`, or `~/.claude`),
  and no profile changes it. A profile that sets `REIN_CONFIG_DIR` is refused in a team, at start, `add`,
  `resume` and `refresh` (a profile can gain it later), with one line that names the profile and the key.
  `REIN_CONFIG_DIR` is for a solo session. The step has no path to compare, and `ports.ts` keeps one
  `claude` store.
- **The run record keeps only names and hosts.** `options.profile` stays as it is: the folder, with its `dir`
  (ADR 0012). New fields: `options.gateway` (the team's profile name), `lead.gateway` and `members[].gateway`
  (the name each uses) and `options.gateways: { <name>: { host } }`. They hold no key and no path. `profile`
  stays the folder and `gateway` is the profile of this ADR, so the record has no field with two meanings.
  This is **record version 5** (as ADR 0008 did for version 4): an older rein would ignore `gateway` and
  start a member in the lead's account. `options.profile.dir`, `members[].session` and `members[].tmux` stay as
  they are, so a version 4 reader still shows and uses what it did (ADR 0008).
- **A member never changes profile.** `add` without one gives the team's. To change it the user removes the
  member and adds another. This protects the rule that each session's code goes to one account.
- At `resume`, `refresh` and `add` rein reads the files again and checks each profile **by name and host**:
  - the same host: it goes on (the key may be new);
  - another host: it stops, and in a terminal asks once, with "no" selected, if it is the same gateway at a new
    address (ADR 0012, decision 13, option a); it never moves a member alone;
  - the profile or its key is gone: it stops, and names the file;
  - a team started **without** a profile whose files now have one: the files are ignored for that team, with
    one line. A `.env` never moves a team to another account.
- `prune`, `sweep`, `status`, `resume` and `refresh` need no new store: the folder is one, so
  `src/team/ports.ts` keeps building one `claude` store, as today.
- The tmux session of a member starts the member's process, which works out its own `--settings` from the
  record's profile name and the files' paths. It does not read any file in its worktree.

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
| New profile 1 | "Name of the profile" (lowercase, digits, hyphens) | `rein profile add <name>` |
| 2 | "Gateway address" (`https` only) | `--url https://gateway.example.com` |
| 3 | "Gateway's name for each model" (one line per family; empty means none) | `--opus <name> --sonnet <name> --haiku <name>` |
| 4 | "Default model", from those named | `--default sonnet` |
| 5 | "MCP tool search": Claude Code's choice, on, off | `--tool-search on` |
| 6 | "Where to save": your user file (recommended), or `.env.local` of this project | `--in user` or `--in project` |
| 7 | "Key" in a hidden field; "keep" or "replace" in `edit`. Nothing is shown of it | `rein profile key <name>` (hidden field) |
| 8 | If git does not ignore the file: "Add `.env.local` to `.git/info/exclude`?" | The line is printed, to copy: `echo .env.local >> .git/info/exclude` |
| 9 | "Summary": the lines to be written, the key as "set", the file and its mode. "Save?" | none |
| Edit | The same steps, starting on the current values; the key step is "keep" | `rein profile edit <name>` |
| Remove | "Remove `<name>` and its key from `<file>`?" with "no" selected | `rein profile remove <name>` |
| Solo session, a Profile step before Session | "Which profile for this session?" Starts on the answer of item 4; shows what it uses in the first message | `rein --profile <name>` |
| Team start, step "Team profile" | "Default profile of the team" | `rein team start <team> --profile <name>` |
| Team start, step "Profiles of the members" | One line per member: persona, then a profile, starting on "same as the team" | `--profiles developer=a,reviewer=b` |
| `rein team add`, step "Profile" | "Profile of the new member", starting on the team's | `rein team add <persona> --profile <name>` |
| `rein team status` | A column "Profile" with the name and host | `rein team status` |

The screens show a profile with a problem in red text and the reason. A profile with `http` outside the
machine, or a key in a file git tracks, cannot be saved from the menu.

## Alternatives considered

- **Keep ADR 0012's registered profiles (`profiles.json` and a key file in each folder) and read a `.env` only
  by `--import`.** The safest, and it is what ADR 0012 recommended. It does not give the user what they
  asked for: a file in the project that they edit, N profiles per team and a path to nothing to type.
- **Read any `REIN_` name from the files.** It would let a file set `REIN_CLAUDE_BIN` and run a program.
  The allow-list costs a table and avoids that class of bug.
- **Pass the key in `ANTHROPIC_AUTH_TOKEN` in the environment.** Simple, and it is the gateway's own form.
  Every command the agent runs would get it, and a project could replace it (ADR 0012, T20, T28). Rejected.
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

0. **A measure, before any code:** security-01 runs the real `claude` against a fake gateway on `127.0.0.1`
   that refuses a request with both `Authorization` and `x-api-key`, with a fake key, in a temporary folder
   with no `~/.claude`. If it refuses, item 5 changes first (the fallback is `ANTHROPIC_AUTH_TOKEN` in the
   child's environment only, with the exposure said plainly, ADR 0012 T20) in a note on this ADR. The
   company's own gateway is tried only by the user, by hand.
1. **The reader** (`src/shared/dotenv.ts`, `src/env-profile.ts`): files, syntax, the name list, whole
   profiles, the checks of item 3 (without the question). Pure; tests with temporary folders and a
   repository made in `/tmp`, among them a tracked `.env` with no `REIN_` key, which changes nothing and
   prints nothing. [developer-02]; verified by security-01 and reviewer-01.
2. **The helper and the solo session** (`src/hooks/env-key.ts`, `src/launch.ts`): `--settings` from a
   profile, `--profile`, `--no-env`, item 4, the first-use question, the `Read` deny rules, the removal of
   `REIN_*` keys from the child's environment, `--print-cmd`. Guided sessions with it. `rein team` ignores
   the files with one line ("`.env` profiles are for solo sessions so far"), refuses `--profile` the same
   way, and writes no new field: a team with a profile in `.env.local` gets the record of today (a test).
   [developer-01]; security-01 and reviewer-01.
3. **N profiles in a team:** record version 5, `--profiles`, `add --profile`, the one-folder check, the checks
   at `resume`, `refresh` and `add`, the `Edit` deny rules, the hub and `status`, the quota rule. This step
   turns the team on. [developer-01 after 2, with developer-02 on the hub]; security-01 and reviewer-01.
4. **The commands** `rein profile list|add|edit|key|remove|use` and the safe writing of item 7. [developer-02]
5. **The menu:** the screens of item 11, in both languages, each with its command. [developer-01 or -02]
6. **Documentation** in both languages, and dated notes on ADR 0012. [tech-writer-01]

Order: 0, 1, 2, then 3 and 4 in parallel, 5, 6.

## Open questions

For the user (at most three):

- **Where does the profile live by default?** Proposed answer: in the user's own file
  `~/.config/rein/profiles.env`, mode 600, outside every repository (the key never meets git), and
  `.env.local` of the project when the person chooses it. The request says "in the repository"; the
  repository's `.env.local` works from the first day, and the menu only suggests the user file.
- **A `.env` that git tracks, with `REIN_` keys: refuse or warn?** Proposed answer: refuse. A tracked file
  comes with the repository, and it could send the work to another address.
- **The question at the first use of a host in a project's file: ask or only warn?** Proposed answer: ask,
  with "no" selected. It is one question per host and project. ADR 0017 chose to only warn for permission
  modes, and this one decides where the whole code goes.

For the team, with a proposed answer:

- **A terminal's `REIN_GATEWAY_*` as a source?** Proposed answer: no. rein ignores it with one line. Files
  only, so the key never rides in an environment that the agent's commands can read.
- **`.env.<name>` files chosen with `--env <name>`?** Proposed answer: not now. N named profiles in one file
  already cover it.
- **`http` to a gateway on another machine?** Proposed answer: refused. Only `localhost` is plain.
