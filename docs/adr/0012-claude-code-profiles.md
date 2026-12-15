---
id: "0012"
title: "Claude Code profiles: a name for a config folder, chosen per project and fixed per team"
status: proposed
implementation: not-started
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
  members (`src/team/session-args.ts:36-51`). The run record does not hold it. So every later command
  on a team looks in the folder of the terminal it runs in.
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

T7 is a bug in rein today, with or without profiles: `forwardedEnv` passes only variables that are set,
so an unset one takes the tmux server's value.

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
| `rein profile add [name] --import <file>` | The same, starting from a JSON file the company gives out |
| `rein profile edit <name>` | Changes one part: key, address, models or options |
| `rein profile use <name>` | Sets this project's profile; `default` is valid |
| `rein profile remove <name>` | Takes the name off the list and asks about the key (section 8) |

- `add` creates a missing folder with mode 700, or reuses one that exists. It copies nothing from
  `~/.claude`. `~/.claude-<name>` is the form Claude Code's docs use, and it works without rein.
- `add` refuses `~/.claude`, a folder inside a git repository, and a folder that another name has
  (compared by real path).

### 2. The account follows the project

The first of these that answers gives the profile:

1. `--profile <name>`, on `rein`, `rein <persona>`, `rein --last` and `rein team <team>`.
2. An exported `CLAUDE_CONFIG_DIR`. An unregistered folder is valid and is shown by its path.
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

### 3. The run keeps its profile

- The record gets `options.profile: { name?: string; dir?: string; kind?: string }`, written at the
  start. No `dir` means `default`; no `name` means an unregistered folder.
- A reader that ignores this field starts members in the wrong account, so the schema version goes up.
  The field joins version 4 of ADR 0008 as a required one. If this ADR is built first, it raises the
  version to 4 with the rules of ADR 0008 decisions 3 and 4, and ADR 0008 then adds its changes to the
  same version. Live teams must be finished before the update, as ADR 0008 already says.
- **One function gives a run its ports:** `portsFor(run, ports)` returns the ports with the Claude
  store and the `env` of the run's profile. Every command that acts on a run uses it: `status`, `resume`, `add`,
  `remove`, `refresh`, `stop`, `attach`, `sweep`, `prune`. `list` and `prune` over several runs read
  the open sessions once per folder. The terminal's profile no longer matters (T6).
- **The member's own process sets the variable.** `rein team member` reads the record and passes
  `CLAUDE_CONFIG_DIR` to `claude`, or removes it, as `MEMBER_ENV` does with `undefined`
  (`src/launch.ts`). The tmux server's value no longer matters (T7).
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

A member runs in the background and cannot answer a first-run question (T4). With registered profiles,
before any session starts, rein checks that:

1. the folder exists (checked first, because `claude auth status` creates it);
2. the first run is done (`hasCompletedOnboarding` in its `.claude.json`) and the project is trusted
   there. For a registered profile a missing or unreadable file means not ready; today it counts as
   trusted (`src/claude-store.ts:330-336`);
3. `claude auth status` says it is signed in;
4. for a yolo team, the user has accepted the bypass warning in this profile
   (`skipDangerousModePermissionPrompt` in its `settings.json`).

When a check fails, rein starts nothing and prints the one command that fixes it:
`rein --profile company`, run in the project. It opens `claude` in front of the user, who answers there.
rein never accepts the bypass warning for the user.

### 6. The key: rein receives it once and writes it in one place

**rein writes the key to `<profile folder>/rein-api-key`, with mode 600, and sets
`"apiKeyHelper": "cat '<that file>'"` in the profile's `settings.json`.** No other file gets it.

| Where to keep the key | For | Against |
|---|---|---|
| **A file with mode 600, read by `apiKeyHelper`** (recommended) | Commands run by the agent do not get it in their environment (T20). Changing it touches one small file, and open sessions read it again within 5 minutes or on a 401 (documented). `settings.json` has no secret, so it can be shown and edited | Plain text on disk, as with the next option |
| `env` of `settings.json`, mode 600 | One file, the form the company's JSON has | Every command and hook of a session sees it. `settings.json` is opened, copied and shared in normal use |
| The system's keychain, read by `apiKeyHelper` | Encrypted at rest | None is installed in the user's WSL (`secret-tool`, `pass` and `keyctl` are missing). It may ask to be unlocked, which a background member cannot do |

- None of the three stops an agent that decides to read the key: a yolo session runs as the user.
  The docs say so, and advise a key with a spending limit that the company can revoke.
- **Input:** a hidden field (`password` of `@clack/prompts`), only in a terminal. Without one, `add`
  and `edit` refuse and change nothing. There is no flag, environment variable or standard input for
  the key. An agent has no terminal, so a key cannot pass through its conversation this way.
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
  the profile's own (T9, T21). With registered profiles, rein removes these variables from the
  sessions it starts, and names the ones it removed, never their values: `ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS`, `ANTHROPIC_PROFILE`,
  `CLAUDE_CODE_OAUTH_TOKEN`, the federation variables, and the `CLAUDE_CODE_USE_*` provider switches.
  A profile that needs one sets it in its own `settings.json`.
- **A repository can take the key.** Its `.claude/settings.json` wins over the profile's, so setting an
  address there is enough to receive the key (T11). Claude Code's folder trust question is the only
  guard. So with a registered profile, before any session, rein looks in the project's
  `.claude/settings.json` and `.claude/settings.local.json` for the variables above and for
  `apiKeyHelper`. If one is there, rein names the file and the variable and asks, with "no" selected.
  Without a terminal it stops. A change made after the start is not caught.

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
4. **Key,** in a hidden field.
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

**Import.** The company gives out a JSON, and `--import <file>` fills the form with it. The file is
somebody else's, and a `settings.json` can run commands (`hooks`, `apiKeyHelper`, `statusLine`). So:

- rein takes only `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, the
  `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` variables, `ENABLE_TOOL_SEARCH`, `modelOverrides`,
  `availableModels` and `model`. It lists the names of everything it left out, never the values.
- A key in the file goes to the hidden field as "found in the file". rein never changes the file, and
  reminds the user to delete it if it holds a key.
- `modelOverrides` fills the Models step: `claude-opus-5-5` gives the name for Opus.
- Then every step is shown, with its value filled in.

**Edit.** `edit` asks what to change: key, address, models, options, or only the test. Changing the key
replaces only the key file.

- The form starts on what `settings.json` has now, so a change made by hand is seen. `add` does the
  same for a folder that exists.
- rein reads the file again right before writing, changes only the keys of the example above, and keeps
  everything else: other `env` variables, other `modelOverrides`, hooks, permissions and the theme that
  Claude Code writes. `modelOverrides` loses only entries whose value is the name being replaced.
- An `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` found there would win over the new key (T21). rein
  moves it to the key file after asking.
- Files are created with mode 600 from the first byte, in a temporary file renamed over the old one.
  `writeJsonAtomic` (`src/fs-util.ts:5`) does not set a mode, so this needs its own function. A
  symbolic link in the place of either file is refused.
- A `settings.json` that is not valid JSON is refused with a fixed message, without the parser's text
  (T22).

**Connection test.** rein asks first: "This sends the key to gateway.example.com. Test now?"

- It makes the requests itself, with `fetch`: `GET /v1/models`, which costs nothing, and then one
  message with one output token for each different model name. That is a few tokens per name.
- 401 or 403 means the key; an unknown model means that name; no connection means the address. Claude
  Code's docs describe the same test. Many gateways lack `/v1/models`, so a 404 there is not a failure.
- Redirects are refused, so the key never goes to a second host. Certificates are always checked. rein
  prints the status code and its own sentence, never the body of the answer, which may repeat the key.
- On failure the user goes back to the step, or saves anyway: the gateway may need the company's VPN.
- A company proxy or certificate (`HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`) may work in Claude Code and not
  in this test. Then the message says so.

**Remove.** rein names the folder and the projects that use the profile, and asks what to do with the
key. The default is to delete the key file rein wrote and its `apiKeyHelper` line. History, memory,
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
6. Import takes only the listed keys; a file with `hooks` or its own `apiKeyHelper` runs nothing.
   Names and addresses from the file are printed without control characters.
7. A repository cannot choose a profile, and one that sets an address or a key is stopped (T11).
8. No path starts a member in another profile: tmux's environment, `resume`, `add`, `refresh`.

## Decisions for the user

Each one is written above as the recommended option. The others change only the section named.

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
9. **A repository that sets its own gateway address or key.** (section 6)
   - a. Ask before starting, with "no" selected. **Recommended:** it would receive the company's key.
   - b. Only warn, and start.
   - c. Nothing in rein: trust Claude Code's folder question, and explain it in the docs.

## Alternatives considered

- **One settings file per profile, passed with `--settings`:** the history and plugins would stay
  shared. But rein already passes `--settings` to the lead, to keep it from editing the project, and
  only the last one counts (T2). One of the two would be lost without a message. It also cannot hold a
  second claude.ai sign-in.
- **rein merges the profile into its own `--settings`:** solves the clash, but puts the gateway's
  configuration on a command line that other processes can list.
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
- **Harder:** every command on a run has to use `portsFor`, and a missed one is a wrong-account bug.
  Tests start each command from a terminal in another profile. Each project gets one more question once
  profiles exist. Plugins, MCP servers and user instructions are separate in each profile, and the user
  sets them up twice.
- **New duty:** rein now receives a secret and writes a file that Claude Code also writes. That needs a
  security review now and at each change there. If `claude` saves a setting in the same instant as
  `edit`, one of the two changes can be lost.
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
    address should apply only after the folder is trusted, as documented.
  - An open session reads a changed key file again. This is documented; T19 tested only new sessions.
  - What an open session does when its profile folder is deleted.

## Implementation plan

Each step goes to production alone, with `npm run typecheck`, `npm test` and `npm run build`. From step
3 on, each one changes the texts in both languages, and `docs/en/` and `docs/pt-BR/` in the same commit.

1. **Fix T7.** `forwardedEnv` always passes `CLAUDE_CONFIG_DIR`, empty when unset (T8). Check: with a
   tmux server that holds the variable, the lead and the member of a new team are in `~/.claude`. This
   does not depend on the decisions above.
2. **The run keeps its folder.** `options.profile`, the schema version, `portsFor`, and the member
   process that sets or removes the variable. The folder still comes from the terminal. Check: each
   command, run from a terminal in another folder, sees the team as it is (T6).
3. **Profiles without a key:** `rein profile list`, `add` for a claude.ai account or an existing folder,
   and `remove`, with a new docs page, `profiles.md`. Check: tests with a temporary home.
4. **The choice:** `--profile`, `rein profile use`, the order of section 2, the stops, the removal of
   shell credentials and the check of the repository's settings. Check: a table test with every pair of
   sources; a repository's `profile` is ignored.
5. **The check before a team starts** (section 5). Check: a new profile starts no session, and the
   printed command makes it ready.
6. **Gateway registration:** the form, the key file, the safe writes, and `edit`. Security reviews it
   with section 9. Check: the dummy key search of section 9; a `settings.json` with hand-made keys keeps
   them after `edit`; a session on the fake gateway sends the right name and key.
7. **Import,** then **the connection test,** in two commits. Security reviews both. Check: a file with
   `hooks` imports none; the test against a fake server for 200, 401, 404, a redirect and an answer that
   repeats the key. `fetch` is passed in, so the tests need no exception to the `https` rule.
8. **Remote Control, the hub header, `status` and `list`.** Check: hub tests for each kind and for a run
   without profiles.
9. **The menu:** the Profile step, and "Profiles" in the settings with the same form. Check: the step is
   absent without registered profiles, and Esc goes back.

At the end the user registers the real gateway once and confirms a session in each account.

## Open questions

- Should `http` be accepted for a gateway on this same machine (`localhost`)? Proposed answer: not now.
  The user's gateway is the company's. A local proxy can still be used through a folder configured by
  hand.
- Should `add` copy plugins and settings from `~/.claude`? Proposed answer: no. The user copies what
  they want; the docs list the files.
- Should this wait for ADR 0008? Proposed answer: no. Build whichever comes first, and share version 4.
