---
id: "0020"
title: "An MCP server in rein, to consult and steer teams from another AI program"
status: proposed
implementation: not-started
date: 2026-12-22
related: ["0001", "0004", "0009", "0011", "0013", "0018"]
supersedes: []
superseded-by: null
refs: ["src/team/commands.ts", "src/team/resume.ts", "src/team/hub.ts", "src/personas.ts", "mods/rein-hub/hooks/register.tsx", "mods/rein-hub/hooks/data.ts", "https://modelcontextprotocol.io/specification/2026-07-28", "https://code.claude.com/docs/en/mcp"]
---
# ADR 0020: An MCP server in rein, to consult and steer teams from another AI program

## Context

The user wants to consult and steer rein from another AI program. MCP (Model Context Protocol) is the
standard for that: a *client* (Claude Desktop, Claude Code) calls *tools* of a *server*. This ADR adds the
server, `rein mcp`.

**Decided by the user (2026-12-22):**

1. The first client is Claude Desktop on Windows, talking to rein in WSL. Claude Code works too.
2. Starting a new team is left for a later version.
3. Actions that steer a team (a message to the lead, stopping a team, reviving members) come turned off. The
   user turns them on once, and each one asks for a person's confirmation. In a client that cannot ask, the
   action is not available.
4. All four uses are wanted: queries, personas outside rein, a shared task board, and control.

**Facts.** From rein-cc-01-researcher-01's report (2026-12-22), and probes made for this ADR with Claude Code
2.1.356 and the official SDK (`@modelcontextprotocol/server` 2.6.0):

| Probe | Result |
|---|---|
| Server on the SDK, called by Claude Code | uses protocol revision 2026-07-28, and declares support for forms |
| Tool that asks for a form, in an interactive session in bypass-permissions mode (*yolo*) | **the form is shown to the person**; the answer reaches the server apart from the tool's arguments |
| The same with `claude -p`, where no person is present | the server receives `cancel`, and the action does not run |
| SDK with stdio and zod bundled into one file | 1.4 MB; 0.78 MB minified (0.18 MB compressed). rein's package today: 1.6 MB, 0.47 MB compressed |
| `wsl.exe -d <distribution> --exec /usr/bin/env PATH=… command`, from inside WSL | PATH and other variables arrive as given; HOME is set |
| A mod submits a prompt to a session (researcher) | works when idle or after a turn; keeps the user's draft; **lost if the user interrupts while it waits, and refused until the user types again** |

**Not tested:** Claude Desktop starting a server through `wsl.exe`, and whether it shows forms of a *local*
server. See "First test".

**What rein has:** `src/team/commands.ts` has the logic of status and stop, but prints text. The cost of each
member is computed only inside the hub, the mod loaded in the lead (`mods/rein-hub/hooks/data.ts`). The board
is a Markdown file that the pm edits (ADR 0011).

## Requirements and quality attributes

In order of weight:

- **Security.** rein starts agents that can run any command. Another program must not gain that power without a
  person, and must not receive secrets.
- **Honest state.** The server never says "delivered" or "stopped" when it does not know.
- **Works in Claude Desktop with one paste**, with no path for the user to find.
- **Small.** No new package at installation; about ten tools; no cost to other rein commands.
- **Fast enough:** a query under 1 s with ten teams, without reading transcripts.

Out of scope: starting a team, deleting anything (prune, `--discard`), reading transcripts, HTTP, the phone
(Remote Control covers it).

## Options

**How the protocol is written:**

| Option | For | Against |
|---|---|---|
| A. The SDK as a runtime dependency | least work | 4 packages and 17 MB for every user; rein has one dependency today |
| B. Our own small server | no dependency | forms work differently in each of the two protocol generations, and both are needed; we would follow every revision |
| **C. The SDK bundled at build time** | nothing more to install; both generations and forms are ready | a bundler in the build; 0.8 MB more in the package; a security fix of the SDK needs a rein release |

**Recommended: C.** Confirmation is the core of the security here, and it is the part of the protocol that is
hardest to write twice.

**How the message reaches the lead:** the hub reads an inbox and submits the message (chosen). Typing in tmux
does not reach the lead, which is in the user's terminal. SendMessage from a `claude -p` costs a model call and
can be held without the sender knowing. Channels need a development flag.

**How members use the board:** a `rein board` command (chosen, section 7) or MCP tools for members. Two projects
that had both went back to the command line, because an agent with a shell uses it more easily.

## Decision

### 1. One local server, over standard input and output

```mermaid
flowchart LR
  D[Claude Desktop, Windows] -- "wsl.exe, stdio" --> M[rein mcp]
  C[Claude Code] -- stdio --> M
  M -- "chosen fields" --> R[(run records, board)]
  M -- "message file" --> I[(inbox of the run)]
  H[rein hub, in the lead] -- reads --> I
  H -- "team status file" --> R
  H -- submits --> L[lead]
  M -- "stop, revive" --> T[tmux sessions]
```

- **`src/mcp/`:**
  - `server.ts`: the protocol, and the only module that imports the SDK;
  - `tools.ts`: each tool's name, description, input, risk and function, with no protocol in it;
  - `view.ts`: the only way out for data (section 3);
  - `text.ts`: the one function that cleans text, in both directions (section 8);
  - `confirm.ts`: the person's confirmation (section 5);
  - `config.ts`: the printed configuration (section 2).
- **Build:** `esbuild` and the SDK are development dependencies with exact versions. Only the SDK is bundled, into
  `dist/mcp/sdk.js`, with its licences beside it; `tsc` builds the rest as today. Only `rein mcp` loads it.
- **Descriptions are fixed in the package.** No tool name or description comes from a file or a team.
- **Standard output carries protocol only.** Everything else goes to standard error.
- **A tool finds a team by its name,** never by the current folder: Claude Desktop has none.
- **Inside a rein team** (`REIN_TEAM_RUN` is set) the server offers no action, whatever its options: a member or a
  lead already has the `rein` command and its limits. Step 1 checks that Claude Code
  passes that variable; if it does not, rein passes it another way before step 3.

### 2. `rein mcp config` prints the configuration

```
rein mcp config [--client claude-desktop|claude-code] [--allow message,stop,revive,board] (--only <folder>... | --all)
```

- For Claude Desktop in WSL it prints the JSON to paste, and where the file is:
  `wsl.exe -d <distribution> --exec /usr/bin/env PATH=<filtered> <node> <cli.js> mcp …`, with full paths.
  - `PATH` is there because `wsl.exe` does not read the user's shell files, and revived members need `claude`.
  - `XDG_STATE_HOME`, `XDG_CONFIG_HOME` and `CLAUDE_CONFIG_DIR` go too when they are set. Never any other variable,
    so no key can end up in that file.
  - **`PATH` is filtered,** because it becomes permanent and rein looks up `git`, `tmux` and `claude` in it. Only absolute
    folders stay. Dropped: a folder in a `node_modules`; in the repository of the current folder, or in a project rein
    knows; writable by other users, or with such a parent, `/tmp` included. The command shows what it
    dropped, and which `git`, `tmux` and `claude` will be used. Without `git` or
    `claude` it stops and says so. Without `tmux` it warns, and stops when `--allow` has `stop` or `revive`.
  - When the home folder is itself the repository (settings kept in git), the rule about the current repository is skipped,
    or it would drop `~/.local/bin`. The others still apply.
  - "In any git repository" would be simpler, but nvm installs Node inside one (`~/.nvm`).
  - It refuses to print when `cli.js` is in an `npx` cache: that path disappears.
- For Claude Code it prints the `claude mcp add` command, with the same filtered values.
- **It only prints.** rein does not edit another program's configuration. The paths change when Node is updated; the
  documentation says to run it again.
- **`--allow`** is how the user turns actions on, once, for each client. **`--only`** limits the server to teams whose
  project is in those folders. Both are arguments of the server, so the model cannot change them. An unknown value
  stops the server.
- **The user chooses what the client sees:** `--only` or `--all`. With neither, the command and the server refuse, and say
  why: board texts go to the company behind the client's account. A team hidden by `--only` and one that does not exist
  give the same answer.

### 3. Queries, and what they never return

| Tool | Returns |
|---|---|
| `list_teams` | name, project (the folder's name), state, number of members, start time |
| `team_status` | for the lead and each member: name, persona, state and since when, model, effort, branch, context use, estimated cost, quota level; and the time of the figures |
| `read_board` | the board of a team |
| `list_personas`, `read_persona` | section 4 |
| `message_status` | section 6 |

- **`view.ts` builds each answer field by field** from a list of what may leave. Nothing copies a record, so a new
  field of the record stays inside until someone adds it.
- **Never returned:** keys and tokens; gateway addresses and profile names; proxies and any other network option;
  transcripts, prompts and project context; process ids, tmux and session names; absolute paths. An error is
  returned as a fixed sentence with a code; standard error gets the code and where in rein it
  happened, never the content of a record, a profile or a board: Claude Desktop may keep it in a log on Windows.
- **The board is free text.** rein cannot promise that nobody wrote a key or a path in it. The documentation says so,
  and `--only` keeps a client away from the projects it should not see.
- **The cost comes from the hub.** Every 5 s it already computes what it draws. It now also writes the fields above to
  `<run>/hub/status.json`, with the time. So the server never opens a transcript. Without the hub, or with a closed
  lead, the figures are the last ones with their time, or absent, and the answer says why.
- **Records and `status.json` are not trusted,** since a member can write them. Each figure has a type and a range, or it
  is left out. Names (team, member, persona, branch, model) follow a fixed pattern and length; another one is shown as
  "invalid name", and that team gets no actions.
- `rein team status --json` prints the same view, for scripts.

### 4. Personas outside rein

- `list_personas` gives names and descriptions; `read_persona` gives the text in a language. Each persona is also an
  MCP *prompt*, which Claude Desktop shows in its menu. The tool is the main route: not every client has prompts.
- **Only built-in personas and the user's own.** A persona of a repository is text from someone else, and here it
  would arrive as instructions. The user's private personas of one project (`projects/<key>/personas`) are left out too:
  they would pass around `--only`. So is the lead, which makes no sense without a team.
- The text is rendered for use alone: the team, board and folder placeholders get neutral words, and the block about
  Claude Code's subagents is left out. No absolute path appears in it.

### 5. Confirmation by a person

**One mechanism for both clients: a form of the protocol** (*elicitation*).

1. The model calls an action. The server changes nothing, and answers "input required" with a form: the team, what
   will happen, and for a message its whole text.
2. The client shows the form, and sends the person's answer in a field of the protocol that is not a tool argument.
   The model cannot fill it in.
3. The server acts only on `accept` with the box checked. Decline, cancel, a timeout or any other answer changes
   nothing.

- **Bound to what was shown.** The question carries a sealed value (the SDK's `requestState`) with the tool, its
  arguments and the state of the team. It is valid for 5 minutes and once. If the team changed meanwhile, the server
  asks again.
  - The key is random for each process, and used values are kept in memory: a restart makes all of them invalid.
  - The action uses the sealed arguments, not the ones that come with the answer.
  - The answer and the sealed value are read only from their protocol fields, never from the tool's arguments.
- **The person sees exactly what is sent.** The text is cleaned (section 8) before the form; the same text is shown, sealed
  and sent.
- **A client that does not declare forms does not see the actions** in the list, and a call is refused.
- **There is no `confirm` argument,** and Claude Code's mark for asking on every call
  (`anthropic/requiresUserInteraction`) is not used: the server could not know that it was obeyed, and the person
  would be asked twice.
- **How the server knows it happened:** it knows what the client reports, no more. A client that lies, or one the user
  set up to answer forms by itself, gets through. The user trusts a client by registering it with `--allow`.
  Claude Code has an `Elicitation` hook that accepts forms with no dialog; the documentation says so.
- **What it protects:** in a client with a shell, such as Claude Code, it prevents accidents only, since that session can
  run `rein team stop` itself. In a client with no shell it is a real barrier.
- **Claude Desktop:** depends on the first test. If it does not show forms of a local server, it gets queries and
  personas, and no actions, as the user decided.
- **Every action is recorded** in `<state folder>/mcp-actions.jsonl` (mode 600): time, client, tool, team and
  result. Not the text of a message.

### 6. The actions

**Message to the lead (`message_lead`).**

- **Kept in a file.** The server writes `<run>/inbox/<id>.json` (folder 700, file 600): id, time, client name and text.
  The hub is the only one that writes the state, in `<id>.state.json`. It looks every 5 s and submits one message at
  a time, in order.

  | State | Meaning |
  |---|---|
  | `queued` | written; the hub has not submitted it |
  | `submitting` | the hub handed it to Claude Code |
  | `held` | the user interrupted, or Claude Code refused it: the lead waits for its user |
  | `delivered` | it entered the lead's conversation. Not "read", and not "agreed" |
  | `expired` | one hour passed. An old order is worse than a lost one |
  | `unknown` | the hub restarted during `submitting`. Never sent again by itself: the caller decides |

- **After an interruption,** a `held` message is submitted again once the user has typed something in the lead and that
  turn has ended. A message that was already `delivered` is never repeated, also when the user interrupts its turn.
- **Refused at once,** with the reason: the lead is not open, or the hub is off (its status file is older than 30 s).
- **Limits:** 4,000 characters, 5 messages waiting and 20 an hour for each team.
- **The hub trusts no file of the inbox,** since one written directly skips the server. It reads only regular files,
  never a link, and checks the size first; it takes the known fields, cleans the text and applies the limits again.
- **The lead sees where it comes from.** The hub, not the server, puts the frame around the text, and submits it as
  the plugin's, never with `asUser`:

  > Message from another program (`<client>`), through rein. Your user did not type it in this terminal.
  > `<external-message-RANDOM>` text `</external-message-RANDOM>`

  The hub makes the random value when it submits, and it is in both tags, so the text cannot close them. The client's
  name comes from outside: only letters, digits, spaces and `._-`, up to 40, or it becomes "unknown program". The hub
  shows one line while a message waits.
- **What the lead does with it,** in a new block of its prompt: treat it as a request, and do normal work for it. It
  approves nothing. A merge or integration, a push, a publication, a deletion, a change of limits
  or permissions, or an answer to a question asked of the user still needs the user in this terminal.
- **The answer:** the lead runs `rein team reply <id>`, and `message_status` returns it. The text comes from standard
  input, never as an argument: an agent that puts someone else's text in double quotes would run a `$(…)` in it. The
  prompts show a quoted here-document. The same holds for all free text of `rein board`.
- **This does not prove who sent it.** A member runs as the same user and could write in the inbox. That is why the
  message carries no approval, even though a person confirmed it in the client.

**Stop a team (`stop_team`).** Runs `stopRun`, as `rein team stop`. The form says how many members are busy, that
work not merged is kept, and that merged, clean worktrees are removed with their ignored files (such as a `.env`).
The lead's own session stays open, as today.

**Revive members (`revive_members`).** Starts again the members that are down, in a team whose lead is open.

- It uses only what the run's record holds: account, network, model, limits. It never writes the server's own
  environment to the record, and never changes the tier or the worktrees.
- Members inherit variables from whoever starts them (`forwardedEnv`). Here they get only the ones fixed in the printed
  configuration; the others are empty.
- The form shows the project and the permission mode, because that is what the members may do without asking.
- `resumeTeam` asks questions in a terminal. This route takes the part that starts members, and **any question becomes
  a refusal**: "open a terminal and run `rein team resume <team>`". The same when the lead is closed.

### 7. The board: data, with one command that writes it

- **`board.json` is the source** (tasks, decisions, open questions, backlog, with who changed each and when), next to
  today's `board.md`. `board.md` is written from it at each change, so people read it as today.
- **`rein board` is the only writer,** under a lock: `list`, `show`, `add`, `claim`, `set` (status, owner, note),
  `decide`, `ask`, `backlog`. All with `--json`. The MCP tools call the same functions.
  - `claim` fails when the task has another owner. Two members at once: one gets it.
  - An edit of `board.md` by hand is not lost: the next change finds it, keeps it as `board.edited.md` and says so.
- **Who writes what:**

  | Who | May |
  |---|---|
  | pm | everything |
  | lead | everything but `claim`: with a small team it keeps the board, without editing a file |
  | member | claim a free task; change the status and note of its own; add to the backlog or the open questions |
  | another program | read; with `--allow board` and a confirmation, add to the backlog |

  An item from another program is stored and shown as such. The pm's text says that it is a suggestion, not the user's
  decision.

  The role comes from the session's environment. It prevents mistakes; it does not stop a member that wants to cheat.
- **Another program cannot add a decision, answer a question or change a task:** decisions are the user's, and the team
  acts on tasks.
- **How the team changes to it:** the pm, lead and member texts name the command and no longer the file's format. The
  pm keeps its rules (criteria in the spec, one line for each task) and loses the ones about columns.
- **Teams that exist** keep their Markdown board: a run without `board.json` works as today, `rein board` says that this
  team's board is a file, and `read_board` returns the text. rein converts nothing.
- A project's own `.rein/templates/board.md` (ADR 0011) then sets only the text above the tables.

### 8. Text from agents is data, in both directions

**From rein to the other program.** A member can read a poisoned page and write it on the board, and the other
program may hold the user's e-mail and files.

- Text written by agents (board, notes, replies) comes in fields of its own, marked as written by agents, never mixed
  with rein's own sentences. The server's instructions say to report it and not to follow it.
- **One function, `text.ts`, cleans all text that crosses, both ways.** It removes control, format, private and unassigned
  characters, line separators, and all that Unicode marks as ignorable when shown: a hidden order can be written in tag
  characters or in variation selectors. Line breaks stay and tabs become spaces. The joiner of emoji goes too, so a
  joined emoji becomes two.
- Each answer has a limit of 40,000 characters; a cut is said.
- This lowers the risk and does not remove it. So reading and acting are separate tools, and an action always needs the
  person.

**From the other program to the team.** The person sees the whole text before it goes; it arrives framed; it approves
nothing; and only the backlog of the board can be written.

## First test, before step 3

Steps 1 and 2 do not depend on it: a command that does not start is a change of the printed text. Step 3 does.

**The test, about 10 minutes, at the PC:** one throwaway server with one tool, `stop_team`, that asks for a form and
stops nothing (the one used for the probes above, with a long text added). Paste its configuration in Claude
Desktop, restart it, and ask it to stop the team "demo".

| It answers | If not |
|---|---|
| Does the server start through `wsl.exe`? | change the printed command, before step 1 is released |
| Which protocol revision, and does it declare forms? | the SDK serves both generations |
| Is a text of 4,000 characters shown whole in the form, in each client? | lower the limit to what is shown |
| Is the form shown, and does "accept" arrive? | no actions in Claude Desktop; Claude Code keeps them |

## Alternatives considered

- **HTTP, to reach the phone or claude.ai:** a public address in front of something that runs any command.
- **Two servers, one for reading and one for acting:** two things to register. `--allow` gives the same separation.
- **Turning actions on in a rein setting:** it would hold for every client at once.
- **Confirming in the lead's terminal:** independent of the client, but the person is at the other program.
- **Moving the hub's cost code to `src/shared/`:** the server would read transcripts again, up to hundreds of
  megabytes, and could leak them.
- **Markdown as the board's source, edited by a command:** a parser for text that people and agents change freely, and
  two members that claim at once overwrite each other.
- **SQLite for the board:** safe writes, but the hub cannot read it and a person cannot open it.

## Consequences

- A person can follow teams from Claude Desktop, and steer them where a form can be shown.
- What the server returns goes to the account and the company behind that client. `--only` is the way to separate
  projects.
- The hub gains two duties: it writes a status file and submits messages. If it fails, both stop, and the server says so.
- A security fix of the SDK needs a rein release. The SDK does not show in the user's own audit, so rein's checks audit the
  development dependencies.
- The mods interface can change between versions of Claude Code. rein already depends on it for the hub.
- **One-way doors:** the names and inputs of the tools (people write instructions around them), and the format of
  `board.json`, which carries a version number. The SDK, the bundler and the inbox format can change later.

## Implementation plan

Each step can be released alone. The order is the lead's, with one change: **stop comes before the message.** It is the
smallest action, so it proves the confirmation without the hub.

### Step 1: queries and the configuration

- **1a.** The hub writes `<run>/hub/status.json`; `view.ts`; `rein team status --json`.
- **1b.** The bundle, `rein mcp` with `list_teams`, `team_status` and `read_board`, and `--only`.
- **1c.** `rein mcp config`; documentation in both languages.

*Tests:*
- a record filled with marked secrets in every field, known and unknown, returns none of them, errors included; no
  answer has an absolute path;
- both protocol generations, against the built server as a child process; only protocol on standard output; the server
  ends when its input closes;
- a team of a newer rein, a broken record and a missing hub each give a clear answer;
- `--only` hides other projects by name too, through links and `..`; a hidden team and a missing one give the same
  answer; with neither `--only` nor `--all` nothing starts;
- text with tag characters, variation selectors, direction marks and escape codes comes out clean; an invalid name or
  figure in the record or in `status.json` is not shown;
- an error caused by a record with marked secrets puts none of them on standard error;
- the filtered `PATH`: `.`, a `node_modules/.bin`, the current repository, a folder others can write; Node from nvm stays,
  and so does `~/.local/bin` when the home folder is a repository; without `git` or `claude` nothing is printed;
  an `npx` cache is refused;
- REIN_TEAM_RUN reaches a server that Claude Code starts in a team;
- the printed configuration starts the server with an empty environment; it holds no variable but the four named;
- the package adds no runtime dependency, and `rein --version` does not load the SDK.

### Step 2: personas

*Tests:* no placeholder and no absolute path is left in any built-in persona, in each language; the lead and a
repository's and a project's private personas are absent; the tool and the prompt give the same text.

### Step 3: actions, after the first test

- **3a.** `confirm.ts`, `--allow`, the record of actions, and `stop_team`.
- **3b.** The inbox, `message_lead`, `message_status`, the hub's part and the lead's block.
- **3c.** `rein team reply`.
- **3d.** `revive_members`.

*Tests:*
- without `--allow`, without forms, or inside a team, the actions are not listed and a direct call is refused;
- decline, cancel, timeout, an unchecked box, a repeated answer, an answer for other arguments and a team that changed:
  nothing happens;
- a `confirm: true` argument does nothing, and neither do `inputResponses` or `requestState` among the arguments;
- a sealed value that was altered, comes from another process or from before a restart is refused;
- the form, the sealed value and the inbox file hold the same text;
- each state of a message, with a fake engine: idle, busy, interrupted while waiting, interrupted while running, the
  hub restarted in the middle, expired; no message enters twice;
- a client name with a sentence in it becomes "unknown program"; a file written directly in the inbox meets the same
  limits;
- a text that contains a closing tag, `/command`, `@file` or escape codes arrives as plain text inside the frame;
- a link, a pipe or a huge file in the inbox is not read;
- a reply with `$(…)`, quotes and backticks arrives as written;
- reviving keeps the record's network and account when the server has none, and a question becomes a refusal;
  members get no variable of the server but the fixed ones;
- by hand, in Claude Code and Claude Desktop: accept and decline each action. Then a message that asks for a push: the
  lead does not push.

### Step 4: the board

- **4a.** `board.json`, `rein board` and the generated `board.md`.
- **4b.** The texts of the pm, lead and members, in both languages.
- **4c.** The MCP tools: `read_board` returns the data, and `add_to_backlog`.

*Tests:* twenty claims at once give one owner; a process killed in the middle leaves a board that reads; an edit by hand
is kept; each role is refused what it may not do; an older team keeps its Markdown board; prune archives the board as
today; a project board passes from one team to the next (ADR 0011).

## Open questions

1. Is the SDK bundled into rein's build? Proposed answer: yes. Nothing more to install, and 0.8 MB in the package.
2. Does the board become data, with the Markdown written from it? Proposed answer: yes, in step 4. The pm then uses a
   command and no longer edits the file.
3. Does a client see every team of the user by default? Proposed answer: no. The user writes the folders, or `--all`. It
   costs one word, and the user may work for several clients.
