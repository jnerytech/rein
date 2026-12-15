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

T24 to T27 and T31 to T36 come from the security review of this ADR, T37 and T38 from the code review,
T28 to T30 from this design. They
used fake keys, a local gateway and a local attacker, with no network.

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

- The record gets `options.profile: { name?: string; dir?: string; kind?: string }`, written at the
  start. No `dir` means `default`; no `name` means an unregistered folder.
- A reader that ignores this field starts members in the wrong account, so the schema version goes up,
  and a record below that version is "older", with the rules of ADR 0008 decisions 3 and 4. ADR 0008
  also raises the version. **Each release that changes the record takes its own number:** the first to
  ship is 4 and the second is 5. They share 4 only if they ship in the same release. Otherwise a version
  4 record without `profile` would be read as `default`, and a team of the company's would resume in the
  personal account. Stopped teams on disk have the same problem, so finishing the live ones is not
  enough.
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

### 4. One team, one profile

Members in different profiles are out of scope. Teammates find each other by name inside one config
folder (T3), and the hub reads open sessions, conversations and costs from that same folder. Supporting
it would need socket addresses in place of names, which change at every start. Two teams in different
profiles can work in the same project.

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
  user's. Equal values need nothing. When they differ:
  - **In `settings.local.json`, rein stops.** That file is usually the user's own, so it says which
    account they want for this project. rein names the file and the variables, never the values, and
    says where to move them: the settings of the Claude Code folder for that account, or, for a solo
    session, `--settings <file>`.
  - **In the variable that holds the user's own credential, rein stops,** in either file. Section 10
    cannot fix that variable (T28), so the code would go to the repository's account. rein says to use
    `apiKeyHelper` in its place.
  - **In `settings.json`,** which comes with the repository, rein asks once (decision 9): "This project
    sets its own gateway, which rein does not use. Go on with your claude.ai account?", with "no"
    selected. It names the file, the variables and both hosts, never a key. The repository writes its
    address, so rein shows only the host, without a user, a password or control characters. When the
    repository sets no address, the question says "its own credential" and names one host.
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
12. `add`, `resume` and `refresh` run by the lead start the member in the lead's account, for each origin
    of the address and the credential. `REIN_CONNECTION` has names only.
13. No credential is in the arguments of any process, with each source of section 10. The exception is a
    key the user types in their own `--settings` text: it is in their command already.

### 10. Every session starts with its address and credential fixed

This section does not depend on profiles. It applies to every session rein starts, with none registered
too, and can ship first.

**The rule.** Before it starts `claude`, rein works out which address and which credential the user
chose, outside the repository, and passes them in `--settings`. Claude Code puts `--settings` above the
repository's files, at the start and during the session (T25, T28, T29).

**Where the values come from.** For each variable, the first of these that has it: the `--settings` the
user typed, the `settings.json` of the Claude Code folder, rein's own environment. This is Claude Code's
order without the repository (T10). With registered profiles, "rein's own environment" is what
`profileEnv` returns (section 3), already without the shell's credentials and address. If
`settings.json` is not valid JSON, rein stops with a fixed message (T22).

| | claude.ai account | Gateway in the user's `settings.json` | Gateway in the environment |
|---|---|---|---|
| `ANTHROPIC_BASE_URL` | `""` | the address there | the address there |
| The variable that holds the user's credential | none | left alone | left alone |
| `ANTHROPIC_CUSTOM_HEADERS` | `""`, or left alone if the user has one | the same | the same |
| The others of `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` | `""` | `""` | `""` |
| `apiKeyHelper` | `""` | `""`, or the user's (below) | `""` |

- **A credential is never in the JSON,** because arguments are visible to other processes. That is why
  its variable is left alone. `ANTHROPIC_CUSTOM_HEADERS` counts as one: it can carry a key, and can replace
  the account (T35).
- A key without an address fills the table the same way, with the address as `""`.
- If the user has more than one credential, all of them are left alone and Claude Code chooses, as today.
- **The user's `apiKeyHelper`** may hold the key in its own text. So rein does not copy it. It passes
  `<node> <rein>/dist/hooks/api-key.js <settings.json of the user>`, all absolute paths: a small script
  like the lead's guard, which reads the helper from that file and runs it. A prototype worked, also
  against a repository with its own helper. For a profile this is the line rein wrote.
- An address with a user or password in it is a credential in an argument: rein stops and says to use a
  key variable.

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
- **One function gives the values:** `fixedSettings(env, userSettings)`, which writes nothing.
  - `buildClaudeArgs` receives the result and places the argument before the forwarded ones. It stays
    without side effects, because the menu also calls it to show the command (`src/interactive.ts:567`).
    Solo, lead, member, `add`, `resume` and `refresh` go through it.
  - The name suggestions build their own arguments (`src/team/names.ts:54-58`), so they call
    `fixedSettings` there. They run in the temporary folder, where another user could leave a `.claude/`.
  - Only `launch` writes and deletes the temporary file. It handles SIGHUP too, as it does SIGTERM, or a
    closed terminal would leave the file (`src/launch.ts:43-46`).
- **What is shown.** For a solo session, `--print-cmd` prints the JSON whole, since rein puts no
  credential in it. A credential the user typed in their own `--settings` text is shown as `<hidden>`.
  The menu's preview prints `<rein settings>` in its place. For a team, `--print-cmd` keeps
  `<lead guard>` where the lead's JSON goes, as today.

**Members and tmux.** The member's process works out the values itself, so it must see what the terminal
saw, and tmux gives it the server's environment.

- `ANTHROPIC_BASE_URL` joins `FORWARDED_ENV`, empty when unset, as step 1 does for the others.
- The three credential variables and `ANTHROPIC_CUSTOM_HEADERS` go in **a list of their own,**
  `CREDENTIAL_ENV`. `forwardedEnv` passes the value of everything in its list, and a test forbids keys
  and tokens there (`tests/team/session-args.test.ts:15`). From `CREDENTIAL_ENV` rein passes only the
  unset ones, as empty, and the member's process removes them, as `emptyForwarded` does. A set one is
  never passed with `tmux -e`, which would put the key in an argument.
- When a credential comes from the terminal, rein compares it, in memory, with the one the tmux server
  has. It asks for that variable alone (`tmux show-environment -g <name>`). There are three answers: the
  value, "unset", or no server running, in which case the new server takes the terminal's. If the server
  has another value or none, rein starts nothing: "The key in this terminal does not reach the team's
  members. Put it in `~/.claude/settings.json`". Today such a member uses another account without a word.

**rein run inside a session.** The lead runs `rein team add`, `resume` and `refresh` in its Bash tool,
which does not see what the terminal saw (T38). A missing `CLAUDE_CODE_OAUTH_TOKEN` would be passed as
empty and erase the right one, and an address rein fixed from a file would look like the terminal's.

- So the fixed values include `REIN_CONNECTION`. It says where the address came from (`settings`,
  `shell`, `none`, or `flag` for a `--settings` the user typed), and the **names** of the credentials
  that came from the shell. For example `address=shell credentials=CLAUDE_CODE_OAUTH_TOKEN`. It has no
  value of any of them. A repository cannot change it, since it is in `--settings` too.
- With it, rein takes `ANTHROPIC_BASE_URL` from the environment only if the origin is `shell`.
  Otherwise it reads the files again, so a gateway the user removed is not used. With `flag`, a team
  cannot be started from there: rein says to start it from a terminal.
- A credential named there is never passed as empty. If this process can see it, rein compares it with
  the tmux server's, as above. If not, the server must have it, or rein stops with the same message.
- rein passes the same `REIN_CONNECTION` to the member with `tmux -e`, so the value a tmux server may
  hold does not count.
- **It counts only inside a session:** with `CLAUDECODE` in the environment, or in the `rein team member`
  process. In any other terminal rein ignores it and works the values out again. A window the user opens
  in a member's tmux session has the variable, and would otherwise hide the address they export there.
- When rein calls tmux from inside a session, it takes `REIN_CONNECTION`, `CLAUDECODE` and
  `ANTHROPIC_BASE_URL` out of that process's environment. Otherwise a server started by the lead's
  `rein team add` would give them to every later session. The member gets its own with `tmux -e`.
- **In a session opened without rein** there is none, unless the repository sets one, and the Bash tool
  has the repository's `env` (T36). So whenever `CLAUDECODE` is in the environment, rein ignores a value
  of this section, `REIN_CONNECTION` included, that is equal to the one the repository sets, and says so.

**What changes for the user.** A gateway set in a project's `.claude/settings.json` no longer has effect
in sessions rein starts, and rein says so before the session (section 6). It goes in the settings of a
Claude Code folder, or in `--settings` for a solo session. Until profiles exist, a team uses the
company's gateway from a folder of its own, with `CLAUDE_CONFIG_DIR` exported. A new address in the
user's settings is used from the next session on.

**What it leaves out, and the docs say:**

- **Proxies, certificate checks and cloud providers** (T27). A repository can still use them to divert
  the conversation, and in some cases the key, until step 6 of the plan fixes them the same way:
  `HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY` in both cases of letters, `NODE_TLS_REJECT_UNAUTHORIZED`,
  `NODE_EXTRA_CA_CERTS` and the `CLAUDE_CODE_USE_*` switches. The value is the user's; without one, `1`
  for the certificate check and empty for the rest. They wait because a company network may depend on
  them, and they need a test there.
- **The same variable set by the repository** (T28). With the user's token in a variable, the repository
  can put its own in its place. The user's key does not leave and the address stays the user's, but the
  code goes to somebody else's account. rein stops when it sees this before the session (section 6), but
  not when the file changes during it. The docs recommend `apiKeyHelper`, which does not have this gap,
  and profiles use it. One exception: if the user has `ANTHROPIC_CUSTOM_HEADERS` of their own, the
  repository can replace it during the session, and with it the key that is sent.
- **Hooks and commands of a trusted repository** (T32). They run as the user. Claude Code's trust
  question is the barrier. The same goes for a `PATH` or `REIN_CLAUDE_BIN` in its settings: a
  `rein team add` run by the lead would start another `claude` (T36).
- **`claude` opened without rein,** and settings managed by the company, which win over `--settings`.

## Decisions of the user

**Decided on 2026-12-15: option a in all ten.** The sections above already describe it. The other options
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

## Alternatives considered

- **One settings file per profile, passed with `--settings`:** the history and plugins would stay
  shared. But rein already passes `--settings` to the lead, to keep it from editing the project, and
  only the last one counts (T2). One of the two would be lost without a message. It also cannot hold a
  second claude.ai sign-in.
- **rein merges the whole profile into its own `--settings`:** the plugins and the sign-in would still be
  shared. Section 10 passes only the address and where the credential comes from, never the key.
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
- **Project gateways stop working** in sessions rein starts, with or without profiles (section 10). The
  work goes to the user's account, or stops, as section 6 says.
- **Models:** a gateway may offer fewer models than the cost tiers use. Claude then swaps the model
  (T15), so `low` and `high` may run the same one. rein does not change the tiers.
- **Hard to undo:** `options.profile` in the run record. A key sent to the wrong address cannot be taken
  back, only revoked. `profiles.json` and the command names are easy to change while there are no users.
- **Assumed, not tested:**
  - What `claude auth status` prints for a real claude.ai sign-in. It may include the e-mail, so rein
    must not print it.
  - The same on macOS, where Claude Code keeps sign-ins in the Keychain, one entry per folder.
  - `ANTHROPIC_*` held by the tmux server reaches members. It follows from T7 and T9.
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
   - the lead's arguments have one `--settings`, with the guard and the fixed values; a `--settings` of
     the user is joined, as text and as a file. The temporary file is gone after the session, after a
     closed terminal, and, when rein is killed, after the next start. The menu's preview writes none;
   - a gateway in `settings.local.json` stops the start, as does the user's credential variable in either
     file, and one in `settings.json` is asked about, also when only a member's branch
     has it; a "yes" is remembered until a host or the Claude Code folder changes, and without a terminal
     it stops;
   - a member's tmux command has no credential, and a key that differs from the tmux server's stops the
     start;
   - the lead's guard refuses an edit of `project.json` (section 2), which now holds that answer;
   - `rein team add` run by the lead, for each origin: the address from the settings, from the shell, and
     removed from the settings meanwhile; each credential from the shell;
   - `REIN_CONNECTION` is ignored in a window opened in a member's tmux session, and a tmux server started
     by the lead has neither it, nor `CLAUDECODE`, nor the address;
   - by hand, with fake keys and no network, T24 and T35 again: solo, lead, and a member whose branch has
     the hostile file;
   - by the user, once, with the real claude.ai account: a message and Remote Control still work.
3. **The run keeps its folder.** `options.profile`, the schema version, `portsFor`, and `profileEnv` for
   the lead, the members, the solo session and the name suggestions. The folder still comes from the
   terminal. Check: each command of section 3, run from a terminal in another folder, sees the team as it
   is (T6), and `resume` opens the lead in the recorded folder. A test fails if rein starts `claude`
   outside `profileEnv`.
4. **The check before a team starts** (section 5), for an exported folder. Check: a new folder starts no
   session, and the printed command makes it ready.
5. **Profiles without a key, and the choice,** in one release: `rein profile list`, `use`, `remove`,
   `add` for a claude.ai account or an existing folder, `--profile`, the order and the stops of section
   2, and the removal of shell credentials. Start and `status` name the
   profile from here on. With a new docs page, `profiles.md`. Check: a table test with every pair of
   sources; a repository's `profile` is ignored; a claude.ai profile with the company's
   `ANTHROPIC_BASE_URL` exported goes to claude.ai.
6. **The rest of the fixed values** (section 10), added to the check of the project's files too. Check:
   T27 again with no request to the attacker; a proxy of the user's still works.
7. **Gateway registration:** the form, the key file, the safe writes, and `edit`. Security reviews it
   with section 9. Check: the dummy key search of section 9; a `settings.json` with hand-made keys keeps
   them after `edit`; a new address asks for the key; a folder under `/mnt/c` is refused; a session on
   the fake gateway sends the right name and key.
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
