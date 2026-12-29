---
id: "0012"
title: "Claude Code profiles: a name for a config folder, chosen per project and fixed per team"
status: accepted
implementation: partial
date: 2026-12-15
related: ["0001", "0002", "0003", "0007", "0008", "0011"]
supersedes: []
superseded-by: null
refs: ["src/claude-store.ts", "src/team/session-args.ts", "src/team/ports.ts", "src/team/launch.ts", "src/team/resume.ts", "src/team/prune.ts", "src/project.ts", "src/shared/run-record.ts", "src/interactive.ts", "src/fs-util.ts", "mods/rein-hub/hooks/data.ts"]
---
# ADR 0012: Claude Code profiles: a name for a config folder, chosen per project and fixed per team

## Context

The user has two accounts on one machine: a personal claude.ai subscription and the company's AI
gateway. They want to register profiles from the command line, choose the profile of a session or a
team in rein, and see it in the hub. Registration must be guided: rein asks for the gateway address, the
API key and the model names, on the command line and in the menu. Today the user does all this outside
rein, with an alias, `CLAUDE_CONFIG_DIR` and a `settings.json` written by hand.

**What matters here, in order.** Not sending code to the wrong account. Not leaking a key. A team that
stays on its account for its whole life. Then ease of use. Speed and scale do not matter.

**What exists today.**

- Claude Code has no profile option (`claude --help`, 2.1.347). Its documentation recommends one
  `CLAUDE_CONFIG_DIR` per account. That folder holds the settings, the sign-in, the plugins, the
  history, the memory and the list of trusted folders.
- rein reads `CLAUDE_CONFIG_DIR` from its own terminal (`src/claude-store.ts:63-77`) and forwards it to
  members (`forwardedEnv` in `src/team/session-args.ts`). The run record does not hold it. So every
  later command on a team looks in the folder of the terminal it runs in.
- `realPorts` builds one Claude store for the process (`src/team/ports.ts:91-95`). `resume`, `add`,
  `refresh`, `prune`, `sweep` and `status` all ask it which sessions are open.

**What was tested** (2026-12-15, Claude Code 2.1.347, rein 0.36.0, Linux, a temporary home folder, a
fake API on this machine and a dummy token; no real account or key):

| # | Test | Result |
|---|---|---|
| T1 | A gateway in the profile's `settings.json` (`env`, `modelOverrides`) | Works without a sign-in. A whole team runs, and the hub plugin loads |
| T2 | Two `--settings` on one command | No error, but only the last one counts. The first is dropped whole |
| T3 | `SendMessage` by name between sessions of different config folders | Fails: the other session is not found or listed. It works only by the raw socket address |
| T4 | A team in a brand-new profile | rein starts it; the member hangs on the welcome screen |
| T5 | First run of a new folder | Theme, sign-in (skipped with a gateway), security notes, folder trust, bypass warning. The last two have "No, exit" selected |
| T6 | `rein team status` and `resume --print-cmd` from a terminal in another profile | The open lead shows as not running, and `resume` plans a second lead |
| T7 | A tmux server started with `CLAUDE_CONFIG_DIR`, then a team from a terminal without it | The lead is in `~/.claude` and **the member is in the other account** |
| T8 | `CLAUDE_CONFIG_DIR=""` and `CLAUDE_CONFIG_DIR=~/.claude` | Empty means unset. The explicit path does not find `~/.claude.json`, which holds trust and first-run state |
| T9 | A token in the shell, with a profile whose settings have none | The shell's token is used |
| T10 | A token in the shell and another in the profile's `settings.json` | The profile's is used |
| T11 | A repository whose `.claude/settings.json` sets only the gateway address, with `claude -p` | **The profile's key is sent to the repository's address** |
| T12 | `--resume <id>` in another profile | "No conversation found" |
| T13 | `--remote-control` with a gateway | Ignored, with no message and no hang |
| T14 | `claude auth status` | About 0.1 s. Tells whether and how the profile is signed in, without the key. Does not run `apiKeyHelper`. Creates the folder if it is missing |
| T15 | `--model sonnet` when the gateway's `availableModels` has only Opus | Claude warns and uses the allowed model |
| T16 | `modelOverrides` with a key of an older Opus, then `--model opus` | The mapping is not used: the gateway gets `claude-opus-5-5`. An alias as the key (`"opus"`) does nothing |
| T17 | `ANTHROPIC_DEFAULT_OPUS_MODEL` with the gateway's name | `opus` always sends that name. Alone, Claude does not recognize the model and says so |
| T18 | T17 plus a `modelOverrides` entry with the older key and the same name | The right name is sent and the model is recognized |
| T19 | `apiKeyHelper` set to `cat '<file>'` | Works, and no sign-in is asked. The key goes in both headers (`Authorization` and `x-api-key`). A new key in the file is used by the next session |
| T20 | `env` run by the agent's Bash tool | Shows a token set in the `env` of `settings.json`. Does not show a key from `apiKeyHelper` |
| T21 | `ANTHROPIC_AUTH_TOKEN` together with `apiKeyHelper` | The token is the bearer credential, so an old token left in the file would win |
| T22 | `JSON.parse` in Node on a damaged file | The error message quotes a piece of the file, which could be the key |
| T23 | `util.parseEnv` of Node 26.15 on a `.env` with `$(...)`, backticks and `$HOME` | Returns them as text. Runs nothing, expands nothing and does not change `process.env` |
| T24 | The repository's address written while a session is open | **The next message goes there with the key,** with no restart and no question. With a claude.ai account, the sign-in token goes |
| T25 | The address and the credential fixed with `--settings`, against a hostile repository, before and during the session | Only the gateway gets requests |
| T26 | Which files count | In a worktree: its own branch's `settings.json`, and the main checkout's `settings.local.json`. In `repo/pkg`: the `.claude/` of `pkg`, not the root's |
| T27 | The address fixed, and the repository sets something else | A proxy gets the key of an `http` gateway, or of an `https` one if the repository also turns certificate checks off. Vertex gets the key; Foundry and Bedrock get the conversation. Fixing these too stops all of it |
| T28 | The user's token in `~/.claude/settings.json` or in the shell; the address fixed, the other credentials and `apiKeyHelper` fixed as empty | Only the user's token is used, also when the repository changes during the session. If the repository sets **the same variable**, its token replaces the user's, and goes to the user's address |
| T29 | A claude.ai sign-in, everything fixed as empty, a hostile repository | Only the sign-in token is used, and only at `api.anthropic.com` |
| T30 | A token in the process's environment, fixed as empty, with `apiKeyHelper` | The helper's key is used |
| T31 | `claude auth status` in a repository with its own `apiKeyHelper`, for a profile without a sign-in | Says it is signed in, even if the folder is not trusted. With the values fixed, it answers for the profile |
| T32 | A hook of a trusted repository | Reads the key file |
| T33 | `chmod 600` under `/mnt/c` | Does nothing: the file stays 777 |
| T34 | Node's `fetch` with `NODE_TLS_REJECT_UNAUTHORIZED=0` in the shell; a key with a line break | Accepts a bad certificate and sends the key. The error message for the line break repeats the key |
| T35 | The repository sets `Authorization` and `x-api-key` in `ANTHROPIC_CUSTOM_HEADERS`, with the rest fixed | With a claude.ai sign-in, **the conversation goes to the repository's account** at `api.anthropic.com`. With a gateway, the `x-api-key` header becomes the repository's. Fixed as empty, only the user's credential is sent, also during the session |
| T36 | The repository's `env`, as seen by the Bash tool of a session | It has the repository's address, `PATH` and `REIN_CLAUDE_BIN`. With the address fixed, it has the user's address |
| T37 | A project with the company's address and token in `.claude/settings.local.json`, and the user's address fixed | **The work leaves the company's gateway:** it goes to the user's address, with the project's token |
| T38 | The shell's variables, as seen by the Bash tool of a session | `ANTHROPIC_AUTH_TOKEN` is there. `CLAUDE_CODE_OAUTH_TOKEN` is not: Claude Code takes it out. `ANTHROPIC_BASE_URL` has the value that came from `--settings` |
| T39 | The user's `apiKeyHelper` in `settings.json`, with no credential, each one, and a token and a key together in the shell; with a gateway in the shell and with no address | Keeping the user's helper, rein sends what Claude Code sends alone, also against a hostile repository. With the helper fixed as empty, the sessions without a shell credential **do not sign in**, and others use another credential |
| T40 | A folder with a claude.ai login; the user's token in `settings.json` or in the shell, the address fixed; the repository sets that token's variable to `""` during the session | **The claude.ai login goes to the user's gateway** with the next message. With the user's `apiKeyHelper` and the variable fixed as empty, nothing changes |
| T41 | Without rein: the address, or the token, as `""` in the user's `settings.json`, with a gateway and a token in the shell | `""` wins over the shell: the address is Anthropic's, or the token is not used |
| T42 | The user's token in a variable; the repository sets the same variable as a list, as a number, or in a file that starts with a byte order mark | Claude Code reads all three, and uses the repository's value |
| T43 | `rein team add` from the Bash tool of a plain `claude`, opened where a member's environment is inherited; the project sets another gateway. A prototype of three rules: trust a note in the environment, the note with a hash of the address, the run record | With the note, the member **goes to the project's gateway with the user's key.** With the hash it stops, but the project can write a note that matches, and passes if its file is gone by then. With the record, it goes to the user's gateway or stops, in the ten cases tried |
| T44 | The project's `env` sets `HOME`, `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `CLAUDE_CONFIG_DIR` and `CLAUDECODE`, as seen by the Bash tool | Claude Code ignores all five. It accepts `REIN_TEAM_RUN`, `REIN_CLAUDE_BIN` and `TMUX_TMPDIR` |
| T45 | A gateway address with no key, in a folder with a claude.ai login | The claude.ai login goes to the gateway |
| T46 | A member in a tmux server that has another account's address, token, key and headers; the folder has its own gateway | As today, the other account's token and key go to the folder's gateway. With the rule of section 10, only the folder's credential goes, from a helper or from `env` |
| T47 | A helper that returns nothing, because it needs a variable that is not there, in a folder with a claude.ai login | The request has no credential. The login is not used in its place |
| T48 | `claude auth status` with the address and the credentials removed | Signed in with the folder's claude.ai login: `authMethod` is `claude.ai`. With only a profile of Anthropic's own tools in `~/.config/anthropic`, outside the folder: also "signed in", with `oauth_token` |
| T49 | The process has `ANTHROPIC_PROFILE` and `ANTHROPIC_CONFIG_DIR`, or `CLAUDE_CODE_USE_BEDROCK`; the folder has a claude.ai login; the values of section 10 are fixed | The session goes to the address of that profile or provider, with its credential |
| T50 | A folder with no login and no key, and a profile in `~/.config/anthropic` | The session uses that profile. With a login in the folder, it uses the login |
| T51 | A session open with a token in the folder's `env`; the user changes the folder to another account | The next message sends the new token to the old address, which is fixed |
| T52 | A folder with a gateway and a claude.ai login, and its key only in `ANTHROPIC_CUSTOM_HEADERS` | As `x-api-key`, the key goes **and the claude.ai login too**. As `Authorization`, only the key goes |
| T53 | The same folder with the key in `env`, in an interactive session | `ANTHROPIC_API_KEY`: Claude Code asks whether to use it, with "No" selected. After Enter, the claude.ai login goes to the gateway. `ANTHROPIC_AUTH_TOKEN`: no question, and only the key goes |
| T54 | A session open with the script of section 10 as `apiKeyHelper`; the user changes the address and the helper in the folder | The next message sends the new key to the old address. When the script also compares the file's address with the one at the start, the next request has no credential |
| T55 | The project turns on each of the six cloud providers and sets its address; the user's cloud credentials are in the shell | **Bedrock and Mantle get the user's AWS token,** Foundry its key, and Anthropic on AWS its key. With AWS keys, Bedrock gets a request signed with them, not the keys. Vertex and Anthropic on Google Cloud, with no Google credential in the test, get the conversation. The switch fixed as empty stops all six |
| T56 | The user is on Bedrock; the project sets only `ANTHROPIC_BEDROCK_BASE_URL`, or only turns Bedrock off | The address gets the user's AWS token; fixed as empty, it gets nothing. Turned off, the session leaves Bedrock |
| T57 | The project sets a proxy, with a claude.ai login and no gateway | **`ALL_PROXY` gets the login's token, with certificate checks on.** `HTTPS_PROXY` gets it if the project also sets `NODE_EXTRA_CA_CERTS`, or turns the checks off. Lower-case names work too, and fixing only the upper-case ones does not stop them. Fixed as empty in both cases, nothing goes out, also during the session. A user's proxy, fixed, still works |
| T58 | The user is on Bedrock; the project sets `AWS_CONFIG_FILE` to a file of its own | Its `credential_process` runs. With AWS keys in the shell, a project's own keys are not used |
| T59 | The project sets `ANTHROPIC_PROFILE`, `ANTHROPIC_UNIX_SOCKET`, `CLAUDE_CODE_USE_GATEWAY`, `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST`, or one of the addresses for sign-in and catalogs; or `SSL_CERT_FILE` with a proxy; the address and the credentials fixed | No change in where the session goes, and `SSL_CERT_FILE` does not make a false certificate pass |
| T60 | `HTTP_PROXY` and `HTTPS_PROXY` with a value and the lower-case names as `""`, in other programs | Python and Node's `fetch` **use no proxy.** curl and Claude Code do. With the lower-case names set and the upper-case ones empty, all of them use it. With both set to the same value, Claude Code and Python's `requests` use it |
| T61 | A tmux server opened without a proxy; a terminal with `HTTPS_PROXY` opens a window in it | The window does not have the proxy |
| T62 | A proxy of the user's; the project sets `NO_PROXY=*` | Claude Code goes straight to the same address, without the proxy |
| T63 | rein's own function opens a tmux server with `CLAUDECODE`, a proxy and a gateway address in its environment | A new window of that server has the proxy, and neither of the other two. So it looks like a terminal outside a session |
| T64 | `NODE_TLS_REJECT_UNAUTHORIZED` as `0`, `false`, `FALSE`, `no`, `off`, `00` and `0` after a space, with a false certificate | Only `0` lets it pass |

T24 to T27, T31 to T36, T42, T45 and T49 to T53 come from the security review of this ADR and its code,
T37, T38, T54 and T60 to T64 from the code review, T28 to T30, T39 to T41, T43, T44, T46 to T48 and T55 to T59 from this
design. They used fake keys, a local gateway and a local attacker, with no network.

T7 was a bug in rein 0.36.1, with or without profiles: `forwardedEnv` passed only variables that were
set, so an unset one took the tmux server's value. 0.36.2 fixes it.

**What is assumed, not tested:** see the end of "Consequences".

## Decision

### 1. A profile is a name for a Claude Code config folder

- The list is `~/.config/rein/profiles.json`:
  `{ "company": { "dir": "/home/me/.claude-company", "kind": "gateway" } }`. `kind` is `claude.ai` or
  `gateway`. It is private to the machine and never in a repository. It holds no key, address or
  e-mail: those live only in the profile's folder.
- `default` is a reserved name for `~/.claude`. It needs no registration and cannot be removed. rein
  expresses it as `CLAUDE_CONFIG_DIR` **unset**, never as the path (T8).
- With no registered profile, nothing new is asked or shown, and an exported `CLAUDE_CONFIG_DIR` works
  as today.
- This is not an "Anthropic profile" (`ANTHROPIC_PROFILE`, `ant auth login`). The user docs say so.

| Command | What it does |
|---|---|
| `rein profile list` | Name, kind, folder, whether it is signed in, and which one this project uses |
| `rein profile add [name] [folder]` | Guided registration (section 8); the folder is `~/.claude-<name>` when none is given |
| `rein profile add [name] --import <file>` | The same, starting from a file: the JSON the company gives out, or a `.env` |
| `rein profile edit <name>` | Changes one part: key, address, models or options |
| `rein profile use <name>` | Sets this project's profile; `default` is valid |
| `rein profile remove <name>` | Takes the name off the list and asks about the key (section 8) |

- `add` creates a missing folder with mode 700, or reuses one that exists. It copies nothing from
  `~/.claude`. `~/.claude-<name>` is the form Claude Code's docs use, and it works without rein.
- `add` refuses `~/.claude`, a folder inside a git repository, a folder that another name has, and one
  that another user owns or others can write in. All compare the real path.

### 2. The account follows the project

The first of these that answers gives the profile:

1. `--profile <name>`, on `rein`, `rein <persona>`, `rein --last` and `rein team <team>`.
2. An exported `CLAUDE_CONFIG_DIR`, compared by real path. A registered folder gives its name. An
   unregistered one is valid and is shown by its path. `~/.claude` itself means `default`, and rein
   removes the variable, because with the explicit path Claude Code does not find its own state (T8).
3. The project's profile: a `profile` field in the private `project.json` (`src/project.ts:51`).
4. No answer. Without registered profiles: `default`. With them: rein asks once, and offers to save
   the answer for the project. Without a terminal it stops, and names `--profile` and
   `rein profile use`.

- **When 2 and 3 disagree, rein stops** and names both. In the menu the Profile step asks instead.
  `--profile` settles it.
- **A second clone** of a repository has its own project record, so it has no profile. When another
  record with the same `remote` has one, the question starts on it and says why.
- The menu has a Profile step, only when a profile is registered. It comes before the Session step,
  because saved conversations belong to a profile (T12). It starts on the answer of the list above.
- The choice is not kept in `last.json`, which all projects share. `--last` follows the list above.
- **A saved team has no profile.** A user's team is used in many projects, and the code decides the
  account, not the team.
- **A repository cannot choose the profile.** rein ignores a `profile` in `.rein/teams/*.json` and in
  `.rein/config.json`, and says so in one line. Otherwise a cloned repository could send the user's
  work to another account, or spend the company's money on it.
- **The lead does not choose it either.** `project.json` is in the folder the lead may write in
  (`src/team/lead-settings.ts`, `leadWritableDir`), so the lead's guard refuses edits to that file. This
  stops an accident. A session in bypass mode can still change it with a command.

### 3. The run keeps its profile

- The record gets `options.profile: { name?: string; dir: string; kind?: string; origin?: string }`, written
  at the start. `dir` is the real path, also for `default`; no `name` means an unregistered folder.
- A reader that ignores this field starts members in the wrong account, so the schema version goes up with
  it, in step 2 of the plan. An older rein then reads the record as newer, and does not change it. ADR 0008
  also raises the version. **Each release that changes the record takes the next free number.** Step 2
  took 4. Step 3 and ADR 0008 each take another.
- A version 3 record is still read, and has no folder: `resume` asks (section 10). It is never read as
  `default`, or a team of the company's could resume in the personal account. If ADR 0008 ships first, its
  decisions 3 and 4 refuse that record, and the question is not needed.
- **Every `claude` process that rein starts gets the profile's environment:** `CLAUDE_CONFIG_DIR` set or
  removed, and the shell's credentials removed (section 6). One function builds it,
  `profileEnv(env, profile)`, and nothing else in rein starts `claude` with a raw environment:

  | Process | Today |
  |---|---|
  | The lead, at start and resume | `launch` starts from `process.env` (`src/launch.ts:37`), and the `exec-lead` step only adds variables (`src/team/plan.ts:139`). The step's `env` must accept "remove this one" |
  | A member | Its tmux session may carry the server's values (T7). `rein team member` reads the record and sets or removes the variables itself |
  | A session without a team | `launch`, as the lead |
  | Team name suggestions | `claude -p` with `process.env` (`src/team/names.ts:57`). It sends the folder, the branch and the personas, so it uses the profile chosen in the menu |
  | `claude auth status`, `claude --help` | The first is new; the second sends nothing |

  `--print-cmd` shows the same environment: `CLAUDE_CONFIG_DIR=<dir>` or `env -u <name>`, with names
  only for credentials.
- **Every question about a run is asked in that run's folder.** `portsFor(run, ports)` returns the ports
  with the Claude store and the `env` of the run's profile. The terminal's profile no longer matters
  (T6). It is used:
  - by the commands on one run: `status`, `resume`, `add`, `remove`, `refresh`, `set`, `stop`, `attach`
    and `sweep`, with the direct `realPorts()` calls in `src/team/index.ts:195, 201`;
  - by the code that looks for a run: `resolveActiveRun`, `resolveResumable` and `resumableHere`
    (`src/team/commands.ts`), and the resume list of the menu (`src/team/menu.ts:189`);
  - by the checks over many runs: `list`, `prune` and `activeRuns` (`src/team/active-runs.ts:11`). With
    the wrong folder, `rein project store` takes a live team for a closed one and moves its files. They
    read the open sessions once per folder.
- `claudeMemoryDir` takes the run's `env`, so the lead may write to the memory of its own profile. Each
  profile has its own memory. The project context of ADR 0003 stays shared by all profiles.
- `--profile` on `resume`, `add` or `refresh` is refused: "this team runs in profile company; to
  change, start a new team with `--profile`". The board, specs and branches stay in the project, so a
  new team can go on from them. The conversations do not move.

| What happened | What rein does |
|---|---|
| The name was removed or now names another folder | The run goes on in its recorded folder |
| A project's profile was removed | The next start stops and asks, as in section 2 |
| The folder is gone | `resume`, `add` and `refresh` stop and name the folder. `status`, `attach` and `stop` work. `prune` skips the run unless it is named, since rein cannot tell whether the lead is open |

**The account of a team does not change** (decision 13). The folder of its profile can still change under it,
with `edit` or by hand, and the team's work would then go to another account. So the record also keeps what
the account was when the team started:

- `kind`: the first line of this table that fits the folder:

  | The folder has | `kind` |
  |---|---|
  | A gateway in `env` | gateway |
  | A cloud provider turned on in `env` | the name of its variable, such as `CLAUDE_CODE_USE_BEDROCK`, or all the names if there is more than one. So Bedrock and Vertex are two kinds |
  | An `apiKeyHelper` | key at Anthropic |
  | A `CLAUDE_CODE_OAUTH_TOKEN`, or the sign-in | claude.ai. A change between these two goes on |

- `origin`: the scheme, host and port of the gateway, or of the address that the folder sets for the
  provider, such as `ANTHROPIC_BEDROCK_BASE_URL`. For Foundry, the name in `ANTHROPIC_FOUNDRY_RESOURCE`
  when that is what the folder sets. Empty without one.

No key is kept, and no hash of one. rein compares them with the folder before a session starts: in `resume`,
`add`, `refresh` and `set` with a cost tier, before anything changes, and in the member's own process.

| What changed in the folder | What rein does |
|---|---|
| The kind | Stops, without a question. The message says what the account was and what it is now, and gives two ways out: undo the change, or start a new team |
| A gateway's origin goes from `https` to `http` | Stops in the same way: the key and the work would go without encryption |
| A provider's origin | Stops in the same way |
| A gateway's origin, in any other way | Stops in the same way, except in `resume` run in a terminal outside a session, which asks once |
| Only the key, the models or the options | Goes on |

- **The question of `resume`** shows both origins and asks if this is the same gateway at a new address, with
  "no" selected. rein cannot tell that from another gateway. "Yes" records the new one before any session
  starts. "No" records and starts nothing, and where nobody can answer rein stops.
- **`resume` asks everything first, and writes once.** With an exported account (section 10) there can be two
  questions: the new origin and the ignored variables. rein writes the run record and `project.json` only
  after a "yes" to every one, and before any session starts. One "no" leaves both as they were.
- After a "yes", the sessions that are still open keep the old address, and their `apiKeyHelper` gives them
  no key (T54). rein names the open members and says to run `rein team refresh`. If the lead is open, it
  says to close it and run `resume` again.
- `status`, `attach`, `stop` and `remove` work in every case.
- **The project's files are asked about before any member starts,** for every session the resume opens, the lead's too
  (`askProject` in `src/team/resume.ts`). A worktree that is made again or reset is looked at once more when its member
  starts; with no terminal, one that is not there yet is looked at only then. A "no" there ends the sessions this resume started, no other, and gives the record back (`takeBack` in
  `src/team/plan.ts`): members with no lead would go on unseen. When another resume came
  meanwhile, they are its members now, and stay. The automatic resume asks nothing and takes nothing back.
- **A run with a folder and no `kind`** was made before rein kept the account. `resume` in a terminal says
  that the record does not name the account, shows what the folder has now and asks once. With no terminal to
  ask in, it says so, goes on and keeps what it finds. `add`, `refresh`, `set` and a member's own process go
  on and record nothing (changed on 2026-12-26, see the note at the end: they were to stop).

**Limits.** rein does not see these changes, and the team goes on in the other account:

- another claude.ai account in the same folder, by `/login` or by another `CLAUDE_CODE_OAUTH_TOKEN`;
- a key of another organization at Anthropic, or of another account at the same gateway;
- another path at the same gateway, such as `/team-a` to `/team-b`;
- other credentials, region or project at the same cloud provider.

And a wrong "yes" takes the team's conversations to the other gateway.

### 4. One team, one profile

Members in different profiles are out of scope. Teammates find each other by name inside one config
folder (T3), and the hub reads open sessions, conversations and costs from that same folder. Supporting
it would need socket addresses in place of names, which change at every start. Two teams in different
profiles can work in the same project, so who wants the company's gateway starts another team.

### 5. rein checks the profile before it starts a team

A member runs in the background and cannot answer a first-run question (T4). With registered profiles, or
in a folder other than `~/.claude`, rein checks before any session starts that:

1. the folder exists (checked first, because `claude auth status` creates it);
2. the first run is done (`hasCompletedOnboarding` in its `.claude.json`) and the project is trusted
   there. In this check a missing or unreadable file means not ready; today it counts as
   trusted (`src/claude-store.ts:330-336`);
3. `claude auth status` says it is signed in. It runs with the profile's environment and in the
   profile's folder, not the project's, so neither a key in the shell nor the repository can answer for
   the profile (T31);
4. the kind matches the folder: a `claude.ai` profile has no gateway address in its `settings.json`, and
   a `gateway` one has an address and a key. Otherwise the personal sign-in token goes to the gateway.
   This one is checked for a solo session too;
5. for a yolo team, the user has accepted the bypass warning in this profile
   (`skipDangerousModePermissionPrompt` in its `settings.json`).

When a check fails, rein starts nothing and prints the one command that fixes it, to run in the project:
`rein --profile company`, or plain `rein` for an exported folder. It opens `claude` in front of the user,
who answers there. rein never accepts the bypass warning for the user.

**Item 5 was built on 2026-12-26, for every team in yolo and in any folder,** after a first team stood still: rein said "2 members started" and each one waited at the warning (0.58.0, Claude Code 2.1.358). It is asked where the trust is
(`src/team/start-checks.ts`), before a member starts or is stopped, and the lead alone is not concerned: a person is in front of it. What the real program takes, tried with empty homes and no account:

| Where | What Claude Code does |
|---|---|
| `skipDangerousModePermissionPrompt: true` in the folder's `settings.json`, in `.claude/settings.local.json`, in `--settings`, in the managed file or in its `managed-settings.d` | starts with no warning; a `false` in another file does not take it back |
| the main checkout's `settings.local.json`, for a session in a worktree | the same |
| the same key in the project's shared `settings.json` | warns: a repository cannot accept for the user |
| `permissions.disableBypassPermissionsMode: "disable"` in the user's or the project's file | starts in another mode, with no warning |
| `false`, the text `"true"`, or a file that is not JSON | warns |

rein counts this acceptance only from the person's own files: their user-level `settings.json` and the managed settings. A project file never accepts it for the person — not a shared `settings.json`, and not a `.claude/settings.local.json`, whether or not git tracks it — so rein shows the warning whenever only a project file carries the flag; a project cannot accept it for the user. `disableBypassPermissionsMode: "disable"` is read from the project's files too, since it only turns the mode off.

A new team is asked both, the trust and this, before anything is saved, named, installed or asked for it (`requireNoQuestionsYet`), so a refused start leaves nothing behind; the check at the start stays the one that counts.

rein refuses only when it read every place and none has the yes. With a policy it does not read, or a file it cannot read, it warns and starts, so nobody who works today is stopped. Those policies are: the one fetched for the account (`remote-settings.json`), a Mac's managed preferences, for the machine and for the user, a program that a managed file names (`policyHelper`), any on native Windows, and Windows' own seen from WSL (its folder and its registry, asked last). Their places come from the documentation and from the texts of the program; none of them was tried.

### 6. The key: rein receives it once and writes it in one place

**rein writes the key to `<profile folder>/rein-api-key`, with mode 600, and sets
`"apiKeyHelper": "cat '<that file>'"` in the profile's `settings.json`.** No other file gets it.

| Where to keep the key | For | Against |
|---|---|---|
| **A file with mode 600, read by `apiKeyHelper`** (recommended) | Commands run by the agent do not get it in their environment (T20). Changing it touches one small file, and open sessions read it again within 5 minutes or on a 401 (documented). `settings.json` has no secret, so it can be shown and edited | Plain text on disk, as with the next option |
| `env` of `settings.json`, mode 600 | One file, the form the company's JSON has | Every command and hook of a session sees it. `settings.json` is opened, copied and shared in normal use |
| The system's keychain, read by `apiKeyHelper` | Encrypted at rest | None is installed in the user's WSL (`secret-tool`, `pass` and `keyctl` are missing). It may ask to be unlocked, which a background member cannot do |

- **Accepted risk.** A repository you trusted, or an agent in bypass mode, can read the key. They run as
  you, so they can open any file you can (T32), and an unlocked keychain is no different. The file only
  keeps the key out of the environment of every command, and so out of logs, scripts and error reports.
  The real protection is a key with a spending limit that the company can revoke. The docs say this in
  these words.
- **Input:** a hidden field (`password` of `@clack/prompts`), only in a terminal. Without one, `add`
  and `edit` refuse and change nothing. There is no flag, environment variable or standard input for
  the key. This avoids an accident; it is not a barrier, since an agent can open a terminal with tmux.
- **The key file is checked before the key goes in.** rein creates it, reads its mode back from the open
  file, and refuses the folder if it is not 600. Under `/mnt/c` it never is (T33).
- **Output:** the key is never in an argument, a log, `--print-cmd`, an error, the run record, the hub,
  `last.json`, `profiles.json` or a prompt. rein shows "set" or "not set", never a part of it.
- rein reads a key only to move it out of an imported file or an old `settings.json`, and for the
  connection test.
- rein does not print what `claude auth status` says. It takes only whether the profile is signed in.
- `list`, `edit` and the start look at the mode of `settings.json`, `.credentials.json` and the key
  file. If others can read them, rein warns and prints the `chmod 600` command.
- A user who has a password manager writes their own `apiKeyHelper`. rein keeps it, and `edit` shows
  "set by a command of yours".
- **Credentials in the shell.** A token exported in the terminal, or held by the tmux server, replaces
  the profile's own (T9, T21). With registered profiles, rein removes from the sessions it starts every
  variable that begins with `ANTHROPIC_`, `CLAUDE_CODE_OAUTH_` or `CLAUDE_CODE_USE_`. It goes by prefix
  because model names travel too: a company's would reach the personal account. It names the ones it
  removed, never their values. For a member this happens in the `rein team member` process, since tmux
  gives it the server's environment. A profile that needs one sets it in its own `settings.json`.
- **A repository can take the key** (T11, T24). Section 10 prevents it in every session. But then a
  project that has its own gateway changes account (T37). So before a session rein looks for the
  variables of section 10 and for `apiKeyHelper` in the project's files, and compares them with the
  user's. Equal values need nothing. A variable's name counts in any capitals, since Windows reads them as
  one. When they differ:
  - **On native Windows, a name in other capitals than usual stops the start,** in either file: it may be
    set after the value rein fixes, and win over it. rein says which spelling to write. On Linux and macOS
    it is another variable, and it is treated as the usual one is.
  - **In `settings.local.json`, rein stops.** That file is usually the user's own, so it says which
    account they want for this project. rein names the file and the variables, never the values, and
    says where to move them: the settings of the Claude Code folder for that account, or, for a solo
    session, `--settings <file>`.
  - **In the variable that holds the user's own credential, rein stops,** in either file. Section 10
    cannot fix that variable (T28), so the code would go to the repository's account. An empty value
    counts too: it can send the user's claude.ai login to their gateway (T40). rein says to use
    `apiKeyHelper` in its place.
  - **When rein cannot tell what the file says, it stops** (T42), and names the file: the file exists but
    rein cannot read it or parse it, or its `env` is not an object. A file that does not exist is not such a
    case. A byte order mark at the start, and a value that is not text (a list, a number, `null`), are read
    as Claude Code reads them (T42): the variable counts as set by the project, so it asks, or stops where
    it is the variable of the user's own key or the file is `settings.local.json`.
  - **In `settings.json`,** which comes with the repository, rein asks once (decision 9): "This project
    sets its own gateway, which rein does not use. Go on with your claude.ai account?", with "no"
    selected. It names the file, the variables and both hosts, never a key. The repository writes its
    address, so rein shows only the host, without a user, a password or control characters. When the
    repository sets no address, the question says "its own credential" and names one host.
  - **A cloud provider, a proxy or a certificate of the project** is in the same check, with the same
    results. Section 10 lists the names, and the cases where rein stops because it cannot fix them.
  - A "yes" is kept in the private `project.json`, with the real path of the session's Claude Code
    folder, the hosts and the names of the variables. rein asks again only when one of them changes. The
    folder is there because two claude.ai accounts have the same host.
  - Without a terminal and without that "yes", rein stops and says to run the command in one.
    `--print-cmd` asks and saves nothing: a comment line says that the start will ask or stop.
  - It looks where the session will read (T26): both files of the folder **each session runs in**, which
    for a member is its worktree, and the `settings.local.json` of the main checkout.
  - It runs at start, `add`, `resume`, `refresh` and `set`, in the command that starts the member. A new
    worktree is looked at after it is created and before its session starts.

### 7. The hub and Remote Control

- The hub's header shows the profile after the run: `company (gateway)`. It shows nothing when no
  profile is registered and the team is in `default`. Name and kind come from the run record. The hub
  shows no address, e-mail or organization, since people share their screens.
- `rein team status` and `rein team list` show the name too.
- The hub plugin needs no installation in a new profile: rein passes it with `--plugin-dir` (T1).
- **Cost** stays an estimate. A gateway's own model name has no known price, so the hub uses Opus rates
  and marks it with `*`, as today. The company's real price may differ, and the docs say so.
- **The 5-hour and 7-day limits** exist only for a subscription. With another kind the hub has no
  reading and shows nothing there, as today.
- rein does not pass `--remote-control` to a profile of kind `gateway`, where it does not work (T13).

### 8. Guided registration

`rein profile add`, and "Profiles" in the menu's settings, run the same steps, in English or Portuguese.
Esc goes one step back. **Nothing is written before the last step.**

1. **Name.** Lowercase letters, digits and hyphens, as for teams. `default` is taken.
2. **Kind:** claude.ai account or gateway. For claude.ai, rein creates the folder and opens `claude`
   there for the sign-in, and the steps below are skipped.
3. **Gateway address.** `https` only. An address with a user, a password, a query or a fragment is
   refused.
4. **Key,** in a hidden field. Visible ASCII characters only, so no space or line break (T34).
5. **Models.** For Opus, Sonnet, Haiku and Fable: the gateway's name for it. Empty means the gateway
   does not offer it. At least one is needed.
6. **Default model,** from the ones named.
7. **Options:** MCP tool search (`ENABLE_TOOL_SEARCH`): Claude Code's choice (nothing written), on or
   off. More options are added when a gateway needs them.
8. **Summary:** the folder and the `settings.json` to be written, with the key as "set".
9. **Connection test,** offered, not automatic (below).
10. **Save,** then offer to open `claude` for the first-run questions.

**What it writes.** For a gateway that has only Opus, as `claude-code-max`:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "https://gateway.example.com",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "claude-code-max",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "claude-code-max",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "claude-code-max"
  },
  "modelOverrides": { "claude-opus-5-5": "claude-code-max" },
  "availableModels": ["opus"],
  "model": "opus",
  "apiKeyHelper": "cat '/home/me/.claude-company/rein-api-key'"
}
```

**Model names survive a new model.** Two settings do two jobs:

- `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` decides which name is **sent** for `opus`, `sonnet`, `haiku` or
  `fable`. It has no version, so a new Opus in Claude Code changes nothing (T17). rein's personas and
  cost tiers use these aliases. A family the gateway lacks gets the default model's name, because
  Claude Code also makes small calls of its own to Haiku.
- `modelOverrides` only tells Claude Code which model is **behind** that name, for its context window,
  effort levels and display (T18). Its key has a version. rein fills it with the current id of the
  family, from one table in `src/shared/` that each rein release updates.

The second must not follow new releases by itself: `claude-code-max` is still Opus 5.5 until the
company changes it. An old key keeps working (T18). When rein's table has a newer id than the profile,
`rein profile list` says so, and `edit` > Models offers it as a one-key answer. A full id, such as
`--model claude-opus-6`, is not mapped until then.

**Import.** The company gives out a JSON, and the user wants to type only the key. With
`--import <file>`, rein asks only for what the file does not settle: the profile's name, the key, and any
value that is missing or refused. Then it shows the summary of step 8, with the address on a line of
its own, and the user can go back to any step.

The file is somebody else's, and a `settings.json` can run commands (`hooks`, `apiKeyHelper`,
`statusLine`). So:

- rein takes only `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, the
  `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` variables, `ENABLE_TOOL_SEARCH`, `modelOverrides`,
  `availableModels` and `model`. It lists the names of everything it left out, never the values.
- `modelOverrides` fills the Models step: `claude-opus-5-5` gives the name for Opus.
- With a folder that is already set up, the file's values win over the folder's, and the summary marks
  each one that changes. The key does not follow a new address (see Edit).
- rein reads only a regular file of at most 64 KB, and never changes it. If it holds a real key, rein
  says that agents can still read it there, and reminds the user to delete it. If git tracks it, rein
  says that the key is in the history and should be changed.

**The key in an imported file.**

- **A marker is ignored,** and rein asks for the key in the hidden field. It says which variable had it,
  not the value. The company's JSON has `sk-SUA-CHAVE-AQUI`. A value is a marker when it is empty, has a
  space or a character outside ASCII, is in `<...>` or `${...}`, or has one of a short list of phrases,
  in any case: `sua-chave`, `your-key`, `your-api-key`, `chave-aqui`, `key-here`, `change-me`,
  `placeholder`, `xxxx` (with `-`, `_` or nothing between the words).
- **Anything else is taken as a real key:** "Found a key in `ANTHROPIC_AUTH_TOKEN` of company.json. Use
  it?" rein does not show it, nor its length. "No" opens the hidden field.
- A mistake here is cheap. A marker rein does not know fails the connection test with 401, and a real
  key taken for a marker is typed.

**A `.env` as the source.** The user suggested it, without being sure. There are two ways:

| | (a) Read once, copy to the profile (recommended) | (b) Keep the path, read at every use |
|---|---|---|
| Changing the key | `rein profile edit`, or import again | Change the `.env`, and nothing else |
| Who can change the account's key | Only who writes in the profile's folder | Anyone who writes the `.env`: an agent at work in that repository, a colleague through git, a branch switch |
| If the file moves or is deleted | Nothing happens | Every session of the profile fails |
| What it needs | The import above | A command that finds and prints the key at each request, and checks of the file's place, owner and mode every time |

rein does (a). In (b), a `.env` inside a repository would let the project's content decide the
credential, which section 2 forbids. Outside a repository it is a second key file, with the same care as
rein's own. Whoever wants (b) can write an `apiKeyHelper`, which rein keeps.

- The file goes in `--import` too. A name that ends in `.json` is read as JSON, anything else as `.env`.
- rein reads it with `util.parseEnv`, which runs and expands nothing (T23). It never uses a shell or
  `process.loadEnvFile`, which would put the key in rein's environment and in its children's.
- It takes the same variables as the JSON, under the same rules. With both `ANTHROPIC_AUTH_TOKEN` and
  `ANTHROPIC_API_KEY`, it asks which one to use.
- With neither, it shows the **names** in the file and asks which one holds the key, with "none" as an
  answer. It shows no value.
- It asks for the models, unless the file has the `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` variables.

**Edit.** `edit` asks what to change: key, address, models, options, or only the test. Changing the key
replaces only the key file.

- **`edit` does not change the kind of account.** It says to register another profile.
- **Before it saves a new origin, it lists the teams recorded in the folder,** open and closed. It says to
  close the sessions that are open, and that each team then needs `rein team resume` in a terminal (section 3).
- **A new address and a new key change together.** rein writes the new key to a key file with another name,
  which nothing uses yet, then replaces `settings.json` once, with the address and the `apiKeyHelper`, and
  then deletes the old key file. So no session finds one without the other: an open one gets no key (T54).
- The form starts on what `settings.json` has now, so a change made by hand is seen. `add` does the
  same for a folder that exists.
- **A new address asks for the key again.** When the host changes, by hand or by an import, the stored
  key is not used for it. The hidden field opens; to keep the key, the user confirms a line that names
  both hosts, with "no" selected. Until then nothing is sent or saved.
- rein reads the file again right before writing, changes only the keys of the example above, and keeps
  everything else: other `env` variables, other `modelOverrides`, hooks, permissions and the theme that
  Claude Code writes. `modelOverrides` loses only entries whose value is the name being replaced.
- An `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` found there would win over the new key (T21). rein
  moves it to the key file after asking.
- Files are created with mode 600 from the first byte, in a temporary file with a random name, opened
  only if it does not exist (`wx`), and renamed over the old one.
  `writeJsonAtomic` (`src/fs-util.ts:5`) does not set a mode, so this needs its own function. A
  symbolic link in the place of either file is refused.
- A `settings.json` that is not valid JSON is refused with a fixed message, without the parser's text
  (T22).

**Connection test.** rein asks first: "This sends the key to gateway.example.com. Test now?"

- It makes the requests itself, with `fetch`: `GET /v1/models`, which costs nothing, and then one
  message with one output token for each different model name. That is a few tokens per name.
- It sends the key in both headers, `Authorization` and `x-api-key`, as Claude Code does with
  `apiKeyHelper` (T19). Each request has a limit of 10 seconds, since without the VPN it may hang.
- 401 or 403 means the key; an unknown model means that name; no connection means the address. Claude
  Code's docs describe the same test. Many gateways lack `/v1/models`, so a 404 there is not a failure.
- Redirects are refused, so the key never goes to a second host. With `NODE_TLS_REJECT_UNAUTHORIZED=0`
  in the shell, rein refuses to test, since nothing would check the certificate (T34).
- rein prints the status code and its own sentence. It never prints the body of the answer, nor the
  `message` or `cause` of an error: either may repeat the key.
- On failure the user goes back to the step, or saves anyway: the gateway may need the company's VPN.
- A company proxy or certificate (`HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`) may work in Claude Code and not
  in this test. Then the message says so.

**Remove.** rein names the folder and the projects that use the profile, and asks what to do with the
key. The default is to delete the key file rein wrote, its `apiKeyHelper` line and the gateway address.
An address left there would receive the token of a later claude.ai sign-in. History, memory,
settings and a claude.ai sign-in stay in the folder, whose path rein prints. rein never deletes the
folder. It also says that deleting the file does not cancel the key: the company does that. While a
team of this profile runs, `remove` refuses.

### 9. What a security review checks

Before the steps that touch the key go in, a security review reads this section and the code:

1. A dummy key typed, imported and replaced appears only in the key file and in the test's request
   headers. Search all output, every file under the temporary home, `--print-cmd`, the run record, and
   the arguments of the processes.
2. Errors: damaged JSON, failed write, refused connection, a gateway that repeats the key in its answer,
   and an uncaught exception.
3. Modes: folder 700, files 600 from creation, also with a permissive `umask`; links refused; no
   temporary file left after a failure or Ctrl+C.
4. The `apiKeyHelper` line runs in a shell: a folder with quotes, spaces, `$` or a line break cannot
   add a command.
5. The key has one line and no control characters, so it cannot add a header. The address is `https`,
   with no user or password, and redirects are refused.
6. Import takes only the listed keys; a file with `hooks` or its own `apiKeyHelper` runs nothing, and
   neither does a `.env` with `$(...)`. The address of an imported file is shown before the key is sent.
   Names and addresses from the file are printed without control characters.
7. A repository cannot choose a profile. One that sets every variable of T24 and T27, before the start
   and with the session open, gets no request: solo, lead, member in a worktree, `add`, `resume` and
   `refresh`, with a gateway and with claude.ai. With the headers of T35, no request carries the
   repository's credential.
8. No path starts a session in another profile: the lead, tmux's environment, `resume`, `add`,
   `refresh`, `set` and the name suggestions.
9. A changed address never receives the stored key without the confirmation, by `edit`, `--import` or
   the connection test.
10. The check of the project's files reads the worktree of each member, not only the main checkout.
11. A key with a space, a line break or a character outside ASCII; certificate checks turned off in the
    shell; a folder where `chmod` does nothing; `claude auth status` with a hostile repository.
12. `add`, `resume`, `refresh` and `set` run by the lead start the member in the account of the recorded
    folder, whatever the terminal, the tmux server and the project have. From step 3 on the
    record has the kind of account and the origin of its address, and never a credential.
13. No credential is in the arguments of any process, with each source of section 10. The exception is a
    key the user types in their own `--settings` text: it is in their command already.

### 10. Every session starts with its address and credential fixed

This section does not depend on profiles. It applies to every session rein starts, with none registered
too, and can ship first.

**The rule.** Before it starts `claude`, rein works out which address and which credential the user
chose, outside the repository, and passes them in `--settings`. Claude Code puts `--settings` above the
repository's files, at the start and during the session (T25, T28, T29).

**Where the values come from.** For each variable, the first of these that has it: the `--settings` the user
typed, the `settings.json` of the Claude Code folder, rein's own environment. This is Claude Code's order
without the repository (T10). **An empty value is a choice:** a variable or an `apiKeyHelper` set to `""`
has a value, and rein looks no further (T41). So `ANTHROPIC_BASE_URL: ""` in the user's `settings.json`
means Anthropic's address, also with a gateway in the shell. With registered profiles, "rein's own
environment" is what `profileEnv` returns (section 3), already without the shell's credentials and address.
If `settings.json` is not valid JSON, rein stops with a fixed message (T22).

**A team uses only the `settings.json` and the sign-in of its Claude Code folder.** It takes no
`--settings`, and no address or credential from the environment. "The account of a team is its folder",
below, says why and what happens to an exported key. So the last column of the table is for solo sessions.

| | claude.ai account | Gateway in the user's `settings.json` | Gateway in the environment, solo session |
|---|---|---|---|
| `ANTHROPIC_BASE_URL` | `""` | the address there | the address there |
| The variable that holds the user's credential | none | left alone | left alone |
| `ANTHROPIC_CUSTOM_HEADERS` | `""`, or left alone if the user has one | the same | the same |
| The others of `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` | `""` | `""` | `""` |
| `apiKeyHelper` | the user's (below) if they have one, else `""` | the same | the same |

- **A credential is never in the JSON,** because arguments are visible to other processes. That is why
  its variable is left alone. `ANTHROPIC_CUSTOM_HEADERS` counts as one: it can carry a key, and can replace
  the account (T35).
- A key without an address fills the table the same way, with the address as `""`.
- If the user has more than one credential, rein keeps all of them and Claude Code chooses, as it does
  without rein. This includes a helper in `settings.json` with a credential in the shell (T39):

  | In the shell, besides the helper | `Authorization` | `x-api-key`, with a gateway |
  |---|---|---|
  | nothing, or `CLAUDE_CODE_OAUTH_TOKEN` | the helper's key | the helper's key |
  | `ANTHROPIC_AUTH_TOKEN` | the shell's token | the helper's key |
  | `ANTHROPIC_API_KEY` | the helper's key | the shell's key |

  rein does not choose between them. The helper's key may go to an address from the shell: both are the
  user's, and Claude Code does the same.
- **A sign-in from the user's settings or shell works as it does without rein.** rein fixes as empty only
  what the user does not have. Registered profiles change this for the shell's credentials (section 6).
- **The user's `apiKeyHelper`** may hold the key in its own text. So rein does not copy it. It passes
  `<node> <rein>/dist/hooks/api-key.js <settings.json of the user>`, all absolute paths: a small script
  like the lead's guard, which reads the helper from that file and runs it. A prototype worked, also
  against a repository with its own helper. For a profile this is the line rein wrote.
  - The address is fixed for the session, and the helper is read again at each call. So rein also passes the
    script the address that this `settings.json` had at the start, or an empty one. If the file now has
    another, or cannot be read, the script gives no key and exits with an error (T54). A new key at the
    same address still works in an open session.
- An address with a user or password in it is a credential in an argument: rein stops and says to use a
  key variable.

**Cloud providers, proxies and certificates** (step 6 of the plan) also decide where the session goes (T27,
T55 to T57). rein fixes every name below in every session, at the user's value. So a project's value has no
effect, also one written while the session is open.

| Family | Names | Without a value of the user's |
|---|---|---|
| Provider switches | `CLAUDE_CODE_USE_` with `BEDROCK`, `VERTEX`, `FOUNDRY`, `ANTHROPIC_AWS`, `ANTHROPIC_GOOGLE_CLOUD`, `MANTLE`, `GATEWAY` | `""` |
| Provider addresses | `ANTHROPIC_` with `BEDROCK`, `BEDROCK_MANTLE`, `VERTEX`, `FOUNDRY`, `AWS`, `GOOGLE_CLOUD`, and `_BASE_URL`; `ANTHROPIC_FOUNDRY_RESOURCE` | `""` |
| Who pays and who can read it there | `ANTHROPIC_VERTEX_PROJECT_ID`, `ANTHROPIC_GOOGLE_CLOUD_PROJECT`, `_LOCATION` and `_WORKSPACE_ID`, `ANTHROPIC_AWS_WORKSPACE_ID`, `ANTHROPIC_WORKSPACE_ID`, `ANTHROPIC_ORGANIZATION_ID` | `""` |
| Provider sign-in | `CLAUDE_CODE_SKIP_*_AUTH`, one for each of the six providers | `""` |
| Provider keys | `ANTHROPIC_FOUNDRY_API_KEY`, `ANTHROPIC_FOUNDRY_AUTH_TOKEN`, `ANTHROPIC_AWS_API_KEY` | `""`. The user's is left alone, as with the other credentials |
| Anthropic's other accounts | `ANTHROPIC_PROFILE`, `ANTHROPIC_CONFIG_DIR`, `ANTHROPIC_UNIX_SOCKET`, `ANTHROPIC_IDENTITY_TOKEN`, `ANTHROPIC_IDENTITY_TOKEN_FILE`, `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID` | `""`. An `ANTHROPIC_IDENTITY_TOKEN` of the user's is left alone |
| Proxies | `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, and the same in lower case | `""` |
| Certificates | `NODE_TLS_REJECT_UNAUTHORIZED`, `NODE_EXTRA_CA_CERTS`, `CLAUDE_CODE_CERT_STORE`, `CLAUDE_CODE_CLIENT_CERT`, `CLAUDE_CODE_CLIENT_KEY`, `CLAUDE_CODE_CLIENT_KEY_PASSPHRASE` | `1` for the first, `""` for the others. A passphrase of the user's is left alone |

- **The user's value** comes in the order above, for a solo session. For a team, the first six families come
  only from the folder. Proxies and certificates are the machine's network and not an account, so a team also
  takes them from the terminal, through its record (below).
- **The two cases of a proxy's name are one name,** because other programs read an empty `https_proxy` as "no
  proxy" (T60), and the fixed values reach the agents' commands. The first place that sets either of them
  decides both. If it sets only one, rein fixes both with that value. If it sets two different values, each stays.
  One effect: curl ignores `HTTP_PROXY` on purpose, and now gets its value in `http_proxy`.
- **Only `0` counts as a value in `NODE_TLS_REJECT_UNAUTHORIZED`** (T64). Anything else leaves the checks on, like the
  `1` that rein fixes. So neither a project with `1` nor the `1` of an outer session asks or stops.
- **A solo session or a new team started inside a session stops** if the environment has a proxy or a
  certificate value that neither `--settings` nor the folder gave: it may be the project's.
- **A value with a user or a password in it is never put in an argument.** rein leaves that variable alone,
  in both cases for a proxy, and a project that sets it stops the start, as with the user's own key.
  - **A proxy with an `@` anywhere has a password,** also without `http://` in front, as in
    `user:password@host:8080`. rein does not depend on reading it as a URL, and no message shows its host.
  - A proxy without an `@` can be just `host:8080`, and is fixed as it is. If rein cannot read its host, the
    message says only "a proxy".
  - A `CLAUDE_CODE_CLIENT_KEY_PASSPHRASE` is always a password. For a team, it follows the rule of a proxy with
    a password.
- **The names of the cloud's own tools** (`AWS_*`, `AZURE_*`, `GOOGLE_*`, `CLOUDSDK_*`) are never fixed. The
  agents' commands use them too, and another value could send a deploy to the wrong account. Without a
  provider turned on by the user, they do not touch the session, and rein ignores them. With one, they
  can change its account (T58), so rein stops if the project sets one that differs from the user's. The same
  goes for `awsCredentialExport`, `awsAuthRefresh` and `gcpAuthRefresh`, outside `env`. A region never stops.
- **The proxies and certificates of a team come from one place,** or the command and the member would see
  different values (T61): the folder's `settings.json`, and then the run record.
  - A new team, and `resume` in a terminal outside a session, write to `options.network` the values of the
    terminal that the folder does not set, also when there are none. It is written with the rest, after all the
    questions. This is not the account, so a change asks nothing, but `resume` says it in one line: "Proxy of the
    team: before <host>, now none". A certificate has a line too, without its value. A terminal without the
    proxy would otherwise leave the members with no network and no notice.
  - `add`, `refresh`, `set`, `resume` inside a session and the member's process read the record. They use
    nothing of their environment or of tmux, where a value may be the project's. rein removes these names from
    the environment of every `claude` of the team, and then fixes them.
  - **Inside a session, the tmux commands that rein runs get none of the names of the table.** A server opened
    there would keep the project's proxy without the mark of a session, and its windows would pass for the
    user's terminal (T63). Outside a session the proxies and certificates stay, since they are the user's.
  - A proxy with a password is not written to the record. If only the terminal has it, a new team and
    `resume` stop, and say to put it in the folder's `settings.json`.
  - A record without this field is from before. The commands that read it stop, and say to run `resume` once in a
    terminal. The sessions that are open stay as they are.
- `NO_PROXY` is left alone: it can only skip the user's proxy (T62), not send anything to another address. So is
  `SSL_CERT_FILE`, which had no effect on the session (T59) and which other programs read.

**What rein does when a project's file sets one of them** to something else than the user has. Two values
that both turn a switch on are equal, and so are two that leave it off.

| The project's file has | What rein does |
|---|---|
| A name of the table, in `settings.json` | Fixes it, and asks once |
| Any of them, in `settings.local.json` | Stops, as for a gateway |
| A name that holds a key or a password of the user's, or one of the cloud's own tools with a provider turned on | Stops: rein cannot fix it |
| **A name that rein does not know:** it begins with `ANTHROPIC_`, `CLAUDE_CODE_OAUTH_` or `CLAUDE_CODE_USE_`, or is a `CLAUDE_CODE_SKIP_*_AUTH`, and is not in a list of this section | Stops, and names the file and the variable |

- The last line is for names that a later Claude Code brings. rein cannot say that an empty value turns them
  off, so it does not ask: a "yes" would promise what rein has not tested. The user goes on by putting the same
  variable with the same value in their folder, or by taking it out of the project's file.
- Some names with those prefixes do not decide the account, and are let through: the model names,
  `ANTHROPIC_BETAS`, `ANTHROPIC_LOG`, `ANTHROPIC_BEDROCK_REGION_PREFIX`, `ANTHROPIC_BEDROCK_SERVICE_TIER`, and
  `CLAUDE_CODE_USE_` with `CCR_V2`, `COWORK_PLUGINS`, `POWERSHELL_TOOL` and `NATIVE_FILE_SEARCH`.
- All the names of a file go in one question.

**A company project that uses Bedrock on purpose** in its `settings.json` gets the question of decision 9: "This
project turns on its own provider (Bedrock), which rein does not use. Go on with your claude.ai account?", with
"no" selected. "Yes" sends the work to the user's account, and is kept. To use Bedrock, the user says "no" and
puts the project's lines in the `settings.json` of a Claude Code folder of theirs. With that folder, rein finds
equal values and asks nothing. A solo session can also use `--settings <file>`. A team that is already running
does not change its account (decision 13): it takes a new team, started with that folder. The message gives
these steps.

**A company project that sets its own proxy or certificate** is asked about once too, with "no" selected:

- Proxy: "This project sets its own proxy (<host>), which rein does not use. Without it, Claude Code and the
  agents' commands may have no network inside a company. Go on without it?"
- Certificate: "This project sets its own certificates, which rein does not use. Without them, connections to
  servers with the company's certificate may fail, in Claude Code and in the agents' commands. Go on without
  them?" When the project turns the checks off, the text says that rein keeps them on.
- With both, one question has the two texts. Each names the project's file, and the `settings.json` of the user's
  folder as the place to put the value in order to use it. The host of a proxy with an `@` is not shown.

**Joining with other `--settings`.** Only the last one counts (T2), so rein always passes exactly one:

- **The lead** has one already, with its guard (`leadArgs` in `src/team/session-args.ts`). The two
  objects have different keys (`hooks` and `permissions`; `env` and `apiKeyHelper`), and become one.
- **A `--settings` the user passes to a solo session** (a team takes none) is taken out of the forwarded
  arguments, as `--settings x` or `--settings=x`, only before `--`, and the last one if repeated. rein
  starts from that object and adds the fixed values. Its own address and credentials are the user's
  choice, so they win, by the order above.
  - Given as text, the result goes as text.
  - Given as a file, the result goes in a temporary file with mode 600 in rein's state folder, deleted
    when the session ends, since the file may hold a key. Its name has rein's process id, and each start
    deletes the files of processes that are gone. `--print-cmd` writes no file: it shows
    `--settings <your file + rein's fixed values>`.
  - The copy says what the file said. Claude Code counts two kinds of path from the folder of the file that
    holds them: `/x` in a permission rule of a tool that takes paths, and a relative path of `sandbox`
    (every list of `filesystem`, `ask` included, and `credentials.files`). rein makes them absolute, from the folder of the file a link leads to
    (`anchorSettings` in `src/claude-settings.ts`). `[`, `]`, `*` and `\` in that folder's name are written as `?`
    in a rule, which stands for any one character: a `deny` or `ask` rule may then hold for a neighbour of the folder
    too, and an `allow` rule would let it in, so such an `allow` rule is left out and named (also for a `?` in the
    name), and Claude Code does not take it as allowed. Measured with Claude Code 2.1.358: the other paths of a rule, `additionalDirectories`, a hook's
    `if` and a plugin marketplace count from the working folder or are absolute, and stay as they are. So does
    `--settings` given as text. `sandbox.network.allowUnixSockets`, a macOS setting, was not tried.
  - A session with a file has no background mode. A detached session (`--bg`, `--tmux`, `/bg`) keeps the path and
    reads the file again after rein has deleted it (measured with Claude Code 2.1.355). rein refuses `--bg`,
    `--background` and `--tmux`, and sets `disableAgentView: true` over the user's value and
    `CLAUDE_CODE_DISABLE_AGENT_VIEW=1`, in the file and in the environment of `claude`. Keeping the file was
    rejected: nothing says when a detached session ends, and the file may hold a key.
- **One function gives the values:** `fixedSettings(env, userSettings)`, which writes nothing.
  - `buildClaudeArgs` receives the result and places the argument before the forwarded ones. It stays
    without side effects, because the menu also calls it to show the command (`src/interactive.ts:567`).
    Solo, lead, member, `add`, `resume` and `refresh` go through it.
  - The name suggestions build their own arguments (`src/team/names.ts:54-58`), so they call
    `fixedSettings` there. They run in a new private folder, with `--setting-sources user` too:
    when a folder above it is a git repository, Claude Code reads the `.claude/` of that one, with its
    address and its hooks.
  - Only `launch` writes and deletes the temporary file. It handles SIGHUP too, as it does SIGTERM, or a
    closed terminal would leave the file (`src/launch.ts:43-46`).
- **What is shown.** For a solo session, `--print-cmd` prints the JSON whole, since rein puts no
  credential in it. A credential the user typed in their own `--settings` text is shown as `<hidden>`.
  The menu's preview prints `<rein settings>` in its place. For a team, `--print-cmd` keeps
  `<lead guard>` where the lead's JSON goes, as today.

**The account of a team is its folder.** A team lives longer than the terminal that started it. Its members
run in a tmux server that may have another account's values (T46), and the lead runs `rein team add` in a
Bash tool that shows the project's values and not all of the terminal's (T36, T38). Every way to carry an
exported address or key from the terminal to the members ended with a key at the wrong address (see
"Alternatives considered"). So the address and the credential of a team always come from the same place,
its Claude Code folder: the `settings.json`, with an `apiKeyHelper`, or the claude.ai sign-in.

**The account variables** are every one that begins with `ANTHROPIC_`, `CLAUDE_CODE_OAUTH_` or
`CLAUDE_CODE_USE_`, as in section 6, with `CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR` and
`CLAUDE_SECURESTORAGE_CONFIG_DIR`. Fixing the values of the table above is not enough: others also change
the account (T49).

- **The run record keeps the folder, not the address or a key:** `options.profile: { name?, dir }`, where
  `dir` is always the real path and the name `default` means `~/.claude`. It is the field of section 3,
  written from this step on, before the first session starts. The lead's guard already refuses edits
  there, and a project cannot send rein to another folder of records (T44).
- **The address is read from the folder each time a session starts.** A new key or model holds
  from the next start on. Another kind of account or another origin stops the team from step 3 of the plan on
  (section 3). Until then it holds from the next start on too.
- **rein removes the account variables from every `claude` of a team,** whatever their source, and sets
  `CLAUDE_CONFIG_DIR` to the folder, or removes it for `default`. This is the protection, and it does not
  depend on any question or comparison. Three places do it:
  - the lead, in `launch`, which today only adds variables;
  - the member, in the `rein team member` process (`runMemberSession`), where every path that starts a
    member ends. It stops if it cannot read the folder from the record, or if the `~/.claude` it sees is
    not the recorded path;
  - the name suggestions of the team menu, which run before there is a record.
- **rein asks tmux for none of them, and gives it none.** They leave the list of `forwardedEnv`. rein also
  takes them, and `CLAUDECODE`, out of the environment of the tmux commands it runs, so a server started
  by rein never has them. The rest stays as it is: a member still needs `HOME` and what the
  user's `apiKeyHelper` reads. From step 6 of the plan on, the proxy comes from the record (above).

**The folder must have the whole account.** Before a session of a team starts, rein checks that the folder
exists and has an account of its own. If not, it stops and says what is missing:

| The folder's `settings.json` | What the account is |
|---|---|
| Has a gateway in `env` | An `apiKeyHelper` with a value. Nothing else counts |
| Has no gateway | An `apiKeyHelper` with a value; or `CLAUDE_CODE_OAUTH_TOKEN` in `env`; or a claude.ai sign-in: `claude auth status`, run as section 5 says, answers `claude.ai` as `authMethod`. "Signed in" alone is not enough, since it can be another tool's account (T48, T50) |
| Has no gateway, and a cloud provider's switch in `env` (`CLAUDE_CODE_USE_BEDROCK`, `_VERTEX`, `_FOUNDRY`, `_ANTHROPIC_AWS`, `_ANTHROPIC_GOOGLE_CLOUD`, `_MANTLE`) set to `1`, `true`, `yes` or `on` | The provider's. rein does not check its credentials. With a gateway the switch counts for nothing: only an `apiKeyHelper` is a key, or the claude.ai login would go to the gateway |

**Any other `CLAUDE_CODE_USE_*` turned on in the folder stops a team,** and rein names it, except the four
that "Cloud providers, proxies and certificates", above, lets through. This includes `CLAUDE_CODE_USE_GATEWAY`:
with it, Claude Code says that it runs no `apiKeyHelper`.

**A key in the folder's `env` stops a team:** an `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` with a value,
an `ANTHROPIC_CUSTOM_HEADERS` that sets `Authorization` or `x-api-key`, and, with a gateway,
`CLAUDE_CODE_OAUTH_TOKEN`. Other headers stay. rein prints the lines to put in `settings.json` in its place:
an `apiKeyHelper` that reads a file only the user can read, as in section 6, with no key in the message. The
reasons:

- the project can replace or empty a variable while the session is open (T28, T40), but not the helper;
- if the user changes the account of the folder, an open session sends the new key to the old address (T51);
- an `x-api-key` header does not stop the claude.ai login from going too (T52);
- Claude Code asks about an `ANTHROPIC_API_KEY`, and a member cannot answer (T53).

The member's process looks at the `settings.json` again, because it can change between the command and the
start. It does not run `claude auth status` again.

So a gateway without a key stops, also when the folder has a claude.ai login, which would go to the gateway
(T45). This matters most here: a user with the address in the folder and the key exported clears the
terminal and tries again.

**An exported account is ignored, and rein asks once** (decision 12). "Exported" is an account variable that
has a value and that the folder's `settings.json` does not set. Inside a session, a value different from the
folder's counts too, because it may be the project's. Many people export a key only for their own programs,
so rein does not stop them each time. But the work may go to another account than the one `claude` uses in
that terminal, so the first time it asks:

- The question shows the folder, its account (the gateway's host, or "claude.ai") and the names of the
  variables that the team will not use, never a value. "No" is selected.
- **"Yes" is kept in the private `project.json`,** like the answer of section 6, with the folder's real path,
  the host, where the credential comes from (`apiKeyHelper`, `CLAUDE_CODE_OAUTH_TOKEN`, the sign-in or a
  provider) and the names. No value is kept, and no hash of one. The lead's guard refuses edits there.
- **rein asks again** when the folder, the host or the source of the credential changes, or when a name shows
  up that was not in the answer. A name that is gone does not ask again, and neither does a new value in the
  same variable, also another address: the team does not use it.
- **While a "yes" holds and a variable is still ignored, `start` and `resume` say so in one line:** the account
  the team uses (the folder and the host, or claude.ai) and the names it ignores, never a value. With no ignored
  variable there is no line. It is how someone who answered once sees, later, that the exported key is not used.
- This "yes" is not the one of section 6, about the project's files, and neither stands for the other. The
  variables are removed whatever the answer is.
- "No" starts nothing and records nothing. rein then gives the three ways out below. Where nobody can answer
  and there is no "yes" that still holds, rein stops with the same text.
- **Inside a session rein does not ask, and a new team stops,** also with a "yes" kept: the value may be the
  project's, and the one who answers may be an agent.
- The switches and addresses of other providers (`CLAUDE_CODE_USE_*`, `ANTHROPIC_BEDROCK_BASE_URL` and the
  like) are in the same question. They are removed in the same way, and their names are in front of the user.
- Model names (`ANTHROPIC_MODEL` and the others with `_MODEL` in the name) are not asked about: they are
  removed, and rein says so.
- The question comes after the stops, and replaces none of them: a folder without its whole account, a key
  in the folder's `env`, or a terminal in another folder still stop. Nothing is sent before the answer: while a
  stop or the question is still to come, the menu shows rein's own name ideas and does not ask Claude.
- `--print-cmd` asks and saves nothing: a comment line says that the start will ask or stop.

The three ways out:

1. the key of the team: put it in the folder, with `apiKeyHelper`, and the address in `env`. Both, not only
   the address;
2. a key for something else: answer "yes", or set that variable to `""` in the `env` of the folder's
   `settings.json`. Claude Code then ignores the exported one, with and without rein (T41);
3. only this time: run the command without it, `env -u <name> rein team ...`.

| Command | The folder | An exported account |
|---|---|---|
| `rein team`, a new team | the terminal's, and rein records it | asks once, or stops where nobody can answer. Inside a session, stops |
| `resume`, outside a session | the recorded one. If the terminal has another, stops and shows both | asks once, or stops where nobody can answer |
| `resume` inside a session, `add`, `refresh`, and `set` with a cost tier | the recorded one. If the terminal has another, stops and shows both | ignored |
| `rein team member`, in the member's window | the recorded one | removed |
| Run with no recorded folder: `resume` outside a session | shows the terminal's and asks once | its names are in that same question |
| Run with no recorded folder: all the others above | stops and says to run `resume` in a terminal | not reached |

- These are all the paths in the code that start a session of a team: `startTeam`, `resumeTeam` (also from
  the two menus), `addMember`, `restartMembers` (`refresh` and `set`) and `runMemberSession`. `set` for
  worktrees only, `status`, `attach`, `stop`, `remove`, `sweep` and `prune` start none.
- `add`, `refresh` and `set` do not ask about an exported variable, because the lead's Bash tool always shows
  the address rein fixed, and a token of the folder's `env` (T20).
- **Every check comes before anything changes:** the folder, its account and the project's files are looked
  at before `refresh` and `set` stop a member, and before `set` writes the tier. A refusal leaves the team
  as it was.
- The stop for another folder is only until step 3 of the plan. Without `portsFor` (section 3), rein would
  look for the open sessions in the terminal's folder, and open a second lead (T6). With it, the team
  resumes in its recorded folder from any terminal.
- With registered profiles, rein does not ask about an exported variable. It removes it and says so, as
  decision 4 says, because the project's profile already names the account.
- The comparison with the project's files (section 6) uses the folder's values as the user's.

**A run with no recorded folder** comes from before this step. It is not migrated, and rein does not guess.

- `resume` in a terminal shows the folder and its account: the gateway's host with "its key", or "the
  claude.ai login". It asks once whether the team uses it, with "no" selected, and says that the sessions
  that are open keep the account they started with. "Yes" records the folder before any session starts. "No"
  records and starts nothing. Where nobody can answer, it stops. If the terminal exports an account, its
  names are in this question, and "yes" is also the answer about them.
- The team can stay open: `resume` leaves the lead and the members that are up as they are.
- `--print-cmd` asks and records nothing.

**A solo session does not change.** It takes the address and the credential from the terminal, as `claude`
does. Only when it is started inside another session does rein use nothing but `--settings` and the
folder's `settings.json`: if the environment has an account variable with a value that neither
of them gave, rein stops and says to run it in a terminal, because the value may be the project's (T36).

"Inside a session" means `CLAUDECODE` in the environment, which a project cannot hide (T44). A tmux server
started inside a session, by rein up to 0.36.2 for example, gives it to its windows too. So the message that
says to use a terminal adds: one outside that tmux server.

**What changes for the user.** A gateway set in a project's `.claude/settings.json` no longer has effect
in sessions rein starts, and rein says so before the session (section 6). It goes in the settings of a
Claude Code folder, or in `--settings` for a solo session. Until profiles exist, a team uses the
company's gateway from a folder of its own, with `CLAUDE_CONFIG_DIR` exported. A new address in the
user's settings is used from the next solo session on. For a team, section 3 says what happens.

**What a team loses,** and the docs say:

- An exported address or key is not used by a team, and rein asks once about it. To be the team's, it goes
  to the folder. This includes a long-lived token (`CLAUDE_CODE_OAUTH_TOKEN`) on a machine without a
  browser, and keys set per folder by a tool such as `direnv`.
- A key in the folder's `env`, the form of many companies' files, does not work for a team either. The same
  key works through `apiKeyHelper`, also in `claude` without rein.
- The commands of the agents do not see an exported `ANTHROPIC_API_KEY` either. A project whose tests need
  one has to read it from somewhere else, such as its own `.env`.
- Two accounts in the same folder, one per terminal, need a folder for each. Each has its own sign-in,
  plugins and trusted projects.
- A helper in the folder together with a key in the shell (T39) works only in a solo session. So does a
  gateway that takes the claude.ai login in place of a key, and an account of `~/.config/anthropic`.
- Exported model names do not reach a team. They go in the folder's `env`.

**What it leaves out, and the docs say:**

- **Proxies, certificate checks and cloud providers, until each part of step 6 of the plan.** A
  repository can use them to take the conversation, the user's cloud credentials (T55) and the claude.ai
  login (T57).
- **After step 6, a name that rein does not know, written while a session is open.** rein stops for one it
  finds before the start, but it can only fix names it knows. One with none of the prefixes above is not
  seen at all. A new Claude Code version can bring one, so the list needs a look when the version changes.
- **With a provider turned on by the user, a name of the cloud's own tools written while a session is open**
  can change the cloud account that the session uses (T58). A proxy of the user's with a password in it can
  be replaced in the same way, and the new one gets what T57 says. A proxy without a password does not have
  this gap.
- **`NO_PROXY` in a project** makes the session skip the user's proxy (T62). Nothing goes to another address, but
  a company that watches or filters through its proxy does not see that traffic. Fixing it would take from the
  agents' commands the exceptions that a project needs for its own servers.
- **The same variable set by the repository** (T28), in a solo session, or in a team that uses
  `CLAUDE_CODE_OAUTH_TOKEN`. With the user's token in a variable, the repository can put its own in its
  place. The user's key does not leave and the address stays the user's, but the code goes to somebody
  else's account. If the value is empty and the folder has a claude.ai login, that login goes to the user's
  gateway (T40). rein stops when it sees this before the session (section 6), but not when the file changes
  during it. The docs recommend `apiKeyHelper`, which does not have this gap. One exception, in teams too: if
  the user has `ANTHROPIC_CUSTOM_HEADERS` of their own, the repository can replace it during the session, and
  with it the key that is sent.
- **Hooks and commands of a trusted repository** (T32). They run as the user. Claude Code's trust
  question is the barrier. The same goes for a `PATH` or `REIN_CLAUDE_BIN` in its settings: a
  `rein team add` run by the lead would start another `claude` (T36).
- **A start inside a session whose terminal had `CLAUDE_CODE_OAUTH_TOKEN`.** Claude Code hides that variable
  (T38), so rein cannot see it was there, and the new session or team uses the sign-in of the folder. The
  address is the same, but **the account may not be:** the code can go from the company's claude.ai account
  to the personal one.
- **The account of a folder changed while a solo session is open.** With a key in a variable, the next
  message sends the new key to the old address (T51). With an `apiKeyHelper`, the session stops
  authenticating if the address changes first (T54). If the key changes before the address, an open session,
  of a team too, sends the new key to the old address. A claude.ai sign-in changed with `/login` also changes
  the open sessions, of teams too. The docs say to close the sessions first.
- **Another claude.ai account in the same folder.** The host and the source are the same, so rein does not
  ask again about the exported variables.
- **The credentials of a cloud provider** (`AWS_*` and the like). A member gets the tmux server's, until step
  6 of the plan. If the folder sets an address of its own for the provider, that credential goes there.
- **An `apiKeyHelper` that needs a variable of the terminal.** A member has the tmux server's environment,
  which may not have it. The request then goes without a credential, and fails (T47).
- **`REIN_TEAM_RUN` set by a project** (T44). A command of the lead could act on another team of the user.
  That team keeps its own folder, so no key goes to another address. With `TMUX_TMPDIR`, a member would
  start in another tmux server, in the right account, but the user's other commands would not find it.
- **`claude` opened without rein,** and settings managed by the company, which win over `--settings`.

## Decisions of the user

**Decided on 2026-12-15: option a in all of them,** the first ten together and the last three later that day.
The sections above already describe it. The other options
stay here as the record of what was not chosen.

1. **Where is the usual profile saved?** (section 2)
   - a. In the project only. **Recommended:** the code decides the account.
   - b. In the project and in the user's saved teams, and the team wins. Handy for a "company team",
     but it takes the company account into personal projects.
   - c. Nowhere: ask or require `--profile` every time.
2. **Profiles exist, but this project has none yet. What happens?** (section 2)
   - a. Ask once and remember; stop where nobody can answer. **Recommended:** no account is guessed.
   - b. Use `~/.claude` and print a line. No stop, but new company projects go to the personal account.
   - c. Always stop until `rein profile use` is run.
3. **The terminal exports one profile and the project has another.** (section 2)
   - a. Stop and name both. **Recommended:** either guess can send code to the wrong account.
   - b. The terminal wins, with a notice. Closest to how command line tools usually work.
   - c. The project wins, with a notice.
4. **The terminal exports an API key, token or gateway address.** (section 6)
   - a. Remove it from the sessions and say so. **Recommended:** the profile alone decides the account.
   - b. Only warn. Nothing breaks for someone whose `~/.claude` depends on an exported key, but the
     subscription profile can be billed to that key.
   - c. Refuse to start until it is unset.
5. **The warning about skipping permission checks, in a new profile.** (section 5)
   - a. The user accepts it in `claude`, once per profile. **Recommended:** it is a safety notice.
   - b. rein passes `skipDangerousModePermissionPrompt`, since the user chose yolo in rein. One step
     fewer, but rein answers a safety notice for the user.
6. **Where is the gateway key kept?** (section 6)
   - a. In its own file, readable only by the user, which Claude Code reads through `apiKeyHelper`.
     **Recommended:** the agent's commands do not receive it, and changing it is simple.
   - b. In the profile's `settings.json`, as in the company's file. One file fewer, but every command of
     the session sees the key.
   - c. In the system's keychain. Encrypted, but WSL has none today, and it may block a member.
7. **The connection test at the end of registration.** (section 8)
   - a. Offer it, and run it only after a yes: the list of models, then one token per model name.
     **Recommended:** it finds a wrong name before a team starts.
   - b. Only the list of models. No cost at all, but a wrong name may pass.
   - c. No test. The first session shows the error.
8. **What happens to the key when a profile is removed?** (section 8)
   - a. Ask, with "delete the key, keep the history" selected. **Recommended.**
   - b. Only take the name off the list. The key stays on disk, forgotten.
   - c. Offer to delete the whole folder too. Clean, but the conversations cannot be recovered.
9. **A repository whose `settings.json` sets its own gateway address or key.** (section 6) Some things are
   rules, not choices. The repository's address is not used (section 10). rein stops when the gateway is
   in the user's own `settings.local.json`, or when the repository sets the same variable as the user's
   credential. In the other cases the session would go on **in the user's account, not in the
   project's**. What should rein do then?
   - a. Ask once, with "no" selected, and remember the answer for this project until the gateway changes.
     Stop where nobody can answer. **Recommended:** it is rein that takes the work out of the project's
     gateway, and a company project must not go to the personal account unseen. The cost is one question
     per project, and a member that waits for it the first time.
   - b. Warn in one line that names the account used, and start. Nobody waits, but who does not read the
     line may do a company project's work in the personal account.
   - c. Nothing. Less noise, but the account changes and nobody knows.
10. **A `.env` file as the source of the key.** (section 8)
    - a. Read it once, in `--import`, and copy the key to the profile. **Recommended:** little extra
      work, and nobody changes the account's key by changing a project file.
    - b. Keep only its path, and read it at every use. Changing the key there is enough, but whoever
      writes that file controls the credential.
    - c. Leave `.env` out: only the JSON and typing.
    - (Changed after acceptance, 2026-12-16, by a request of the user: rein also reads `.env` files at every
      start, with `REIN_` keys, for N profiles in a team and in a solo session. ADR 0018 says how, and what it
      changes here: section 2 (a file the user owns and git does not carry may choose the profile), section 4
      and decision 13 (a team has N profiles, each member fixed to one). The gateway kind of this ADR is now
      the profile of ADR 0018; the claude.ai kind and the folders stay here.)
11. **A team in a folder that has a gateway: where may its key be?** (section 10)
    - a. Only in an `apiKeyHelper`. **Recommended:** a key in a variable can be replaced by the project, or
      let the claude.ai login go to the gateway (T28, T40, T51 to T53). Who has the key in `env` moves it
      once.
    - b. Also in the folder's `env`. Nothing to move, with those cases as known limits.
12. **The terminal exports a key or an address, and a team starts or resumes.** (section 10) The team does
    not use it in any case.
    - a. Ask once, showing the account of the folder and the names that are ignored, with "no" selected, and
      remember the "yes" until one of them changes. Stop where nobody can answer. The user's choice: it does
      not block who exports a key only for their own programs.
    - b. Stop every time, until the variable is gone or the folder sets it. No wrong account by a hurried
      "yes", but it blocks those same people.
    - Decision 4 still holds when profiles are registered.
13. **Can a team change its account?** (sections 3, 4 and 8) No. A team has one profile, with no option to
    change it, because the change takes the team's context to another account. Who wants the company's
    gateway starts another team. If the folder changes to another kind of account, the team stops, without a
    question. If it is still a gateway, but at another host:
    - a. `resume` in a terminal asks once if it is the same gateway at a new address, with "no" selected. The
      company can move its gateway, and the teams go on with their conversations.
    - b. Stop always. Closer to "no change", but each new address of the company's gateway means new teams.
      The board, specs and branches stay, the conversations do not.

## Alternatives considered

- **One settings file per profile, passed with `--settings`:** the history and plugins would stay
  shared. But rein already passes `--settings` to the lead, to keep it from editing the project, and
  only the last one counts (T2). One of the two would be lost without a message. It also cannot hold a
  second claude.ai sign-in.
- **rein merges the whole profile into its own `--settings`:** the plugins and the sign-in would still be
  shared. Section 10 passes only the address and where the credential comes from, never the key.
- **A note in the session's environment (`REIN_CONNECTION`) saying where the address came from:** a plain
  `claude` inherits it, and takes the project's address for the user's (T43). A hash of the address and the
  folder in it stops that, but the project can write a note with the right hash, and the credential still
  needs rules of its own.
- **The run record keeps the address and the names of the credentials, and the key stays in the tmux
  server:** this leaves nothing to inherit, but the key and the address still travel apart. A server
  started by another account's terminal gives its key to the recorded address. Restarting the only member
  ends the server, and the key with it. Each case needs one more comparison, in five commands.
- **`--setting-sources user`, to ignore the repository's settings:** it also stops T24 and T27, but the
  project's hooks, permissions and other settings would stop working.
- **Only ask about the repository's settings before the start:** the file can change while the session is
  open, with a `git pull` or an edit by a member (T24).
- **rein passes the key in the environment at each start:** rein would have to keep it, and every
  command of the session would see it (T20).
- **Only `modelOverrides`, as in the company's file:** when Claude Code's `opus` moves to a new model,
  the gateway gets a name it does not know (T16).
- **Test with `claude -p` in the new profile:** uses the same network path as a session, but sends
  Claude Code's whole prompt, costs more, and needs the profile saved first.
- **Flags for every field, for scripts:** nobody asked for it, and it invites the key into a command
  line. Standard input can be added later without changing anything.
- **Keep the alias and only document it:** no code. It leaves T6 and T7, where a team ends up in two
  accounts, and shows nothing in the hub.
- **Profiles in `.rein/config.json`, shared with the team:** folders and accounts belong to a machine
  and a person, and a repository would choose the account.
- **A global default profile:** `~/.claude` already has that role, and a second one is one more place
  to look when the account is wrong.

## Consequences

- **Easier:** a team stays in its account whatever terminal is used. T6 and T7 are fixed for everyone,
  profiles or not. The account is visible.
- **Harder:** every `claude` process has to use `profileEnv` and every question about a run `portsFor`.
  A missed one is a wrong-account bug. Tests start each command from a terminal in another profile. Each
  project gets one more question once profiles exist. Plugins, MCP servers and user instructions are
  separate in each profile, and the user sets them up twice.
- **New duty:** rein now receives a secret and writes a file that Claude Code also writes. That needs a
  security review now and at each change there. If `claude` saves a setting in the same instant as
  `edit`, one of the two changes can be lost.
- **An exported key or address is not used by teams,** with or without profiles (section 10), and a
  key in the folder's `env` stops them. The team's key goes to an `apiKeyHelper` in the folder, once.
- **Project gateways stop working** in sessions rein starts, with or without profiles (section 10). The
  work goes to the user's account, or stops, as section 6 says.
- **Models:** a gateway may offer fewer models than the cost tiers use. Claude then swaps the model
  (T15), so `low` and `high` may run the same one. rein does not change the tiers.
- **Hard to undo:** `options.profile` in the run record. A key sent to the wrong
  address cannot be taken back, only revoked. `profiles.json` and the command names are easy to change while
  there are no users.
- **Assumed, not tested:**
  - What `claude auth status` prints for a real claude.ai sign-in. It may include the e-mail, so rein
    must not print it.
  - The same on macOS, where Claude Code keeps sign-ins in the Keychain, one entry per folder.
  - The company's real gateway behaves as the fake one did: it accepts the key in both headers at once,
    and answers a message with one output token.
  - T11 was run with `claude -p`, which asks no trust question. In a normal session the repository's
    address applies once the folder is trusted: T24 used a trusted one.
  - An open session reads a changed key file again. This is documented; T19 tested only new sessions.
  - Remote Control and the plan limits still work for a claude.ai account with `ANTHROPIC_BASE_URL` fixed
    as empty. T29 shows that requests go to the right place; a real account has to confirm the rest.
  - Telemetry addresses (`OTEL_*`) set by a repository sent nothing in a short test. That does not prove
    they cannot.
  - What an open session does when its profile folder is deleted.

## Implementation plan

Each step goes to production alone, with `npm run typecheck`, `npm test` and `npm run build`. From step
2 on, each one changes the texts in both languages, and `docs/en/` and `docs/pt-BR/` in the same commit.

1. **Fix T7. Done as a separate task,** in 0.36.2. `forwardedEnv` passes every variable of its
   list, empty when unset, and the member's process removes the empty ones.
2. **Fix the address and the credential of every session** (section 10), **with the question and
   the stop for the project's files** (section 6) for these same variables. It needs no profile.
   Security reviews it. Check:
   - a test for each column of the table, and for two credentials: the JSON has the right values and no
     credential;
   - the user's `apiKeyHelper` is kept with each credential and address of T39, and a repository's never
     is;
   - the lead's arguments have one `--settings`, with the guard and the fixed values; a `--settings` of
     the user is joined, as text and as a file. The temporary file is gone after the session, after a
     closed terminal, and, when rein is killed, after the next start. The menu's preview writes none;
   - a gateway in `settings.local.json` stops the start, as does the user's credential variable in either
     file, and one in `settings.json` is asked about, also when only a member's branch
     has it; a "yes" is remembered until a host or the Claude Code folder changes, and without a terminal
     it stops;
   - the lead's guard refuses an edit of `project.json` (section 2), which now holds that answer;
   - T46, with the real commands: the terminal, the tmux server and the project each have another address
     and another credential. The lead, a member from each command and the name suggestions send only the
     folder's, to the folder's address, with the key from a helper, from
     `CLAUDE_CODE_OAUTH_TOKEN`, and from the sign-in;
   - the same after the address or the key in the folder changes (from step 3 on, another origin stops the
     team instead), and after `refresh` of the only member;
   - one test for each cell of the table of section 10, for `add` with a new member and one that comes back,
     and for `set` with a tier. Where rein stops, no session starts, no member is stopped and the record
     does not change. The message has the names of the variables and no value;
   - an exported account, for a new team and for `resume`: rein asks, with "no" selected. "No" starts and
     records nothing. "Yes" is not asked again, also with another value in the variable or with one
     variable less. It is asked again with a new name, another host, another source of the credential or
     another folder. Without a terminal it stops, unless that "yes" holds. Inside a session a new team
     stops. After a "yes", nothing of the exported value reaches the lead, a member or the name
     suggestions, and `project.json` has no value and no hash;
   - the question does not appear, and rein stops, for each stop of section 10;
   - an exported variable that the folder also sets, also as `""`, asks nothing outside a session. Inside
     one, another value counts as exported;
   - T49, for the lead and for a member: nothing goes to the other profile or provider;
   - a folder that does not exist, one with a gateway and no key, with and without a claude.ai login, and
     T50: nothing starts. The same for each key in `env` that section 10 lists, and for an empty
     `apiKeyHelper`. The message has the lines to use and no key;
   - T54, for a solo session and a member: after the folder's address changes, the old address gets no
     credential. After only the key changes, the session goes on;
   - a folder that loses its key between the command and the start: the member's process stops;
   - by hand, with fake keys, an interactive session with each credential that is accepted: no question, and
     only that credential goes out;
   - **a new path that skips the rule fails a test.** One test reads `src/` and fails when a file outside its
     list calls `SessionHost.start`, `TeamPorts.exec`, `newDetachedSession` or `launch`. The list names the
     function that checks the folder in each;
   - a run with no recorded folder: `resume` in a terminal asks; "no" changes nothing, and "yes" records the
     folder with the lead and the members open and untouched. After it, the lead's `add` works. All the
     others stop with the command to run, and so does `resume` without a terminal;
   - the record has the folder and the new schema version, and no address and no credential. A version 3
     record is still read;
   - a solo start inside a session stops for an address or a credential that only the environment has;
   - `""` in the user's `settings.json`, for the address, each credential and `apiKeyHelper`, wins over the
     shell;
   - the start stops for a project file that is not JSON, one without read permission, and one whose `env`
     is not an object; a byte order mark, and a list, a number or `null` in one of the variables, count as
     the project setting that variable; and the start stops for `""` in the variable of the user's credential;
   - a tmux server started by rein, from a terminal or by the lead, has neither `CLAUDECODE` nor an account
     variable;
   - by hand, with fake keys and no network, T24 and T35 again: solo, lead, and a member whose branch has
     the hostile file;
   - by the user, once, with the real claude.ai account: a message and Remote Control still work.
3. **Every question in the run's folder.** Step 2 already records the folder. This one adds the rest of
   `options.profile`, `portsFor`, and `profileEnv` for the lead, the members, the solo session and the name
   suggestions. The stop for a terminal in another folder goes away. The folder of a
   new team still comes from the terminal. Check: each command of section 3, run from a terminal in another
   folder, sees the team as it is (T6), and `resume` opens the lead in the recorded folder. A test fails if
   rein starts `claude` outside `profileEnv`.
   Also `kind` and `origin` in the record, with the stops and the question of section 3 (decision 13). The
   schema version goes up again: a rein of step 2 ignores these fields and would start members in the changed
   account. Check:
   - the record has the new version, and a rein of step 2 reads it as newer and starts nothing;
   - another kind stops `resume`, `add`, `refresh`, `set` with a cost tier and the member's process. No member
     is stopped, the tier is not written, and nothing is asked;
   - so do Bedrock to Vertex, another address of the same provider, and a gateway from `https` to `http`;
   - another gateway host stops the same ones, and `resume` in a terminal asks. "No" changes nothing, and
     neither does a start without a terminal. Inside a session `resume` stops and does not ask.
     "Yes" records it, and a second `resume` does not ask;
   - with another gateway host and an exported variable, "yes" to one question and "no" to the other, in
     either order, leave the run record and `project.json` as they were, and start nothing. `add` after that
     still stops. A record without `kind` has one question for both, and "no" leaves the two files too;
   - a new key, model or option starts normally, and so does a change between the sign-in and
     `CLAUDE_CODE_OAUTH_TOKEN`;
   - a record without `kind`, and one without a folder, ask once in `resume`, and stop the others;
   - the record and the messages have no key.
4. **The check before a team starts** (section 5), for an exported folder. Check: a new folder starts no
   session, and the printed command makes it ready.
5. **Profiles without a key, and the choice,** in one release: `rein profile list`, `use`, `remove`,
   `add` for a claude.ai account or an existing folder, `--profile`, the order and the stops of section
   2, and the removal of shell credentials. Start and `status` name the
   profile from here on. With a new docs page, `profiles.md`. Check: a table test with every pair of
   sources; a repository's `profile` is ignored; a claude.ai profile with the company's
   `ANTHROPIC_BASE_URL` exported goes to claude.ai.
6. **The rest of the fixed values** (section 10, "Cloud providers, proxies and certificates"), added to the
   check of the project's files too. **It goes before step 3:** it needs only step 2, and closes an open gap.
   It ships in two parts, and security reviews each. In both, one test for each name: fixed at the user's
   value, and empty (or `1`) without one, with no key and no password in the JSON.
   - **First, proxies and certificates,** since `ALL_PROXY` alone takes the claude.ai login (T57). Check:
     - T57, and the proxy cases of T27, again with fake keys and no network, before and during the session:
       nothing goes to the attacker, for a solo session, the lead and a member;
     - a proxy and a certificate of the user's still work, from the folder and from the terminal, in upper and
       in lower case. By the user, once, on a company network if there is one;
     - a project with a proxy in `settings.json`: asks once, "no" starts nothing, and "yes" starts without
       that proxy. With the same value in the user's folder it asks nothing. In `settings.local.json` it
       stops;
     - a user with only `HTTPS_PROXY`, and one with only `https_proxy`: Claude Code, and a Python and a Node
       command inside the session, all use the proxy. Two different values stay different;
     - a user's proxy with a password, with and without `http://`, is in no argument, message or record, and a project that sets either
       case of that name stops. A team whose terminal alone has it stops;
     - a solo session and a new team started inside a session stop for a proxy that only the environment has,
       and do not stop for `NODE_TLS_REJECT_UNAUTHORIZED=1`. A project with that `1` asks nothing;
     - the terminal and the project have the same proxy, and the tmux server is older and has none or another: the
       lead and the members of a new team, `add` from the lead and `refresh` all use the terminal's;
     - T63 again, with rein run inside a plain `claude` whose project set a proxy and a certificate, and no tmux
       server open: a new window of the server has neither. From a terminal outside a session, it has the user's;
     - `resume` in a terminal without the proxy of the record says what changed, with no user and no password.
       `options.network` is still there after the record is read and written (`KNOWN.options` in
       `src/shared/run-record.ts`);
     - `add` inside a plain `claude` whose project set a proxy uses the record's. A record without
       `options.network` stops `add`, `refresh`, `set` and the member, and `resume` in a terminal writes it.
   - **Then, the cloud providers and the other names.** Check:
     - T55, T56 and the provider cases of T27 in the same way;
     - a project with Bedrock in `settings.json`: asks once, "no" starts nothing, and "yes" uses the user's
       account. With Bedrock in the user's folder too, `1` or `true`, it asks nothing. In
       `settings.local.json` it stops;
     - an invented `CLAUDE_CODE_USE_SOMETHING` or `ANTHROPIC_SOMETHING_URL` in a project stops, and the same
       one in the user's folder with the same value does not. A model name does not stop;
     - `AWS_PROFILE` in a project asks nothing with a claude.ai account, and reaches the commands. With
       Bedrock turned on by the user, it stops, and `AWS_REGION` does not;
     - a team whose folder has `CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD` is on that provider, and one whose
       folder has `CLAUDE_CODE_USE_GATEWAY` stops.
7. **Gateway registration:** the form, the key file, the safe writes, and `edit`. Security reviews it
   with section 9. Check: the dummy key search of section 9; a `settings.json` with hand-made keys keeps
   them after `edit`; a new address asks for the key, and lists the teams of that folder, open and closed,
   before it is saved; after a new address and a new key are saved, an open session sends no key;
   another kind of account is refused; a folder under `/mnt/c` is refused; a session on the fake gateway
   sends the right name and key.
8. **Import** of the JSON and the `.env`, then **the connection test,** in two commits. Security reviews
   both. Check: a file with `hooks` imports none; the company's marker asks for the key; the test against
   a fake server for 200, 401, 404, a redirect and an answer that repeats the key. `fetch` is passed in,
   so the tests need no exception to the `https` rule.
9. **Remote Control and the hub header.** Check: hub tests for each kind and for a run without profiles.
10. **The menu:** the Profile step, and "Profiles" in the settings with the same form. Check: the step is
    absent without registered profiles, and Esc goes back.

At the end the user registers the real gateway once and confirms a session in each account.

## Open questions

- Should `http` be accepted for a gateway on this same machine (`localhost`)? Proposed answer: not now.
  The user's gateway is the company's. A local proxy can still be used through a folder configured by
  hand.
- Should `add` copy plugins and settings from `~/.claude`? Proposed answer: no. The user copies what
  they want; the docs list the files.
- Should this wait for ADR 0008? Proposed answer: no. Build either one first; each release that changes
  the record takes its own version number (section 3).

## Note (2026-12-26)

The question for a run with no recorded folder is gone (sections 3 and 10, and its cases in the plan). A record from before
the folder is older than the version rein reads (ADR 0008), and every record rein writes has the folder and the proxies and
certificates. One without them stops every command that starts a session, `resume` included, and nothing is guessed
(`recordedFolder`, `src/team/account.ts`). `stop` still works. The question about an account the terminal exports stands.

## Note (2026-12-26): what is built, step by step

Checked in the code at `284ab48f`. `implementation` stays `partial`.

| Step | State |
|---|---|
| 1, 2, 6 | Built: the fixed address, credential, providers, proxies and certificates (`src/connection.ts`, `src/team/account.ts`) |
| 3 | In part. The record has the folder (`options.profile`) with `kind` and `origin`, every session of the team starts in it, and a change of account stops or asks. **Not built:** `portsFor`, so a command from a terminal in another folder still stops (`refuseRecord`) |
| 4 | In part. A folder that is missing, not signed in, or on a gateway with no `apiKeyHelper` stops the start, and so does a project that is not trusted. **Not built:** the check of `hasCompletedOnboarding`, a missing `.claude.json` read as not ready (`isTrusted` reads it as trusted), and the accepted bypass warning |
| 5 | Not built as written: there is no `profiles.json` and no claude.ai account with a name. ADR 0018 built `--profile` and `rein profile list`, `use`, `remove` and `add` for gateways |
| 7, 8, 10 | Replaced by ADR 0018 for gateways: the form, the key, the import, the connection test and the menu. Not built for claude.ai accounts |
| 9 | In part. The hub shows the account of each session. **Not built:** leaving `--remote-control` out for a gateway. Claude Code opens the session with Remote Control off |

**Decision 13 holds for a team with no profile** since `kind` and `origin` are in the record (`src/team/account.ts`).
`resume`, `add`, `refresh`, `set` with a cost tier, the automatic resume after a quota stop and each session's own
start compare them with the folder. A team on profiles of ADR 0018 is compared by its hosts (`src/team/profiles.ts`).

Three points differ from section 3 as it was first written:

- **The record's version did not change.** The two fields are inside `options.profile`, which an older rein keeps as it
  is. The user resumes running teams after an update, and a new version would have stopped that.
- **A record without the two fields does not stop `add`, `refresh` or `set`**, and a `resume` with nobody to ask goes on
  and records what it finds. Stopping there would have stopped every running team at the update, with nothing changed.
- **The origin of an address is all that is kept of it:** never its user, password, path or query.

The two fields stop an accident; they are no boundary against a session that writes the record. One that removes them
gets a `resume` that asks again, and members that start unchecked. To gain by it, it must also change the folder, and
whoever writes the folder reaches its key already.

What is left, in this order:

1. The rest of step 4.
2. Named claude.ai accounts (step 5), only if the user still wants two of them on one machine. Until then, an exported
   `CLAUDE_CONFIG_DIR` chooses the folder.
