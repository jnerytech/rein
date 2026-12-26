---
id: "0020"
title: "An MCP server in rein, to consult and steer teams from another AI program"
status: accepted
implementation: partial
date: 2026-12-22
related: ["0001", "0004", "0009", "0011", "0013", "0018", "0022"]
supersedes: []
superseded-by: null
refs: ["src/team/commands.ts", "src/team/resume.ts", "src/team/hub.ts", "src/personas.ts", "mods/rein-hub/hooks/register.tsx", "mods/rein-hub/hooks/data.ts", "https://modelcontextprotocol.io/specification/2026-07-28", "https://code.claude.com/docs/en/mcp"]
---
# ADR 0020: An MCP server in rein, to consult and steer teams from another AI program

## Context

> **Amended (2026-12-25), by the user's decision of 2026-12-23:** `rein mcp` is for the user's agents to talk with rein
> inside the team, members on opencode included. Outside the team it is for Claude Code only. Claude Desktop is no longer
> the first client, and nothing waits for a test with it. A message from a session outside the team needs no
> confirmation; starting, stopping and recruiting do. Where the text below speaks of Claude Desktop, it is the older plan.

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
5. The official SDK is bundled into rein's build.
6. The task board becomes data, written by `rein board`, as the last step.
7. The connected program sees every team by default, with an option to limit it to some projects (section 2).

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
| The same two cases, probed again for this ADR | in both the call ends at once, with `drop` and the reason; it does not hang |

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
rein mcp config [--client claude-desktop|claude-code] [--allow message,stop,revive,board] [--only <folder>]...
```

- For Claude Desktop in WSL it prints the JSON to paste, and where the file is:
  `wsl.exe -d <distribution> --exec /usr/bin/env PATH=<filtered> <node> <cli.js> mcp …`, with full paths.
  - `PATH` is there because `wsl.exe` does not read the user's shell files, and revived members need `claude`.
  - These go too when they are set: `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `CLAUDE_CONFIG_DIR`, `TMUX_TMPDIR`,
    `REIN_CLAUDE_BIN`, `REIN_LANG`, `REIN_AUTOCOMPACT` and `CLAUDE_CODE_AUTO_COMPACT_WINDOW`: a member started without them
    would use another `claude` or lose a setting. Without `TMUX_TMPDIR` the server looks for the members in another tmux and
    shows them as stopped. Never any other variable, so no key can end up in that file.
  - `REIN_CLAUDE_BIN` follows the rules of `PATH` below; with it, `claude` need not be in `PATH`.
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
- **Without `--only` the client sees every team** (decided by the user).
  - The trade-off: board texts of every project go to the company behind the client's account, also those of a new project
    that the user did not think of. Security and the architect recommended asking for the folders or an explicit `--all`.
  - So the command says it when `--only` is missing: "this program will see all your teams; use `--only <folder>` to limit
    it". The documentation says it too.
  - A team hidden by `--only` and one that does not exist give the same answer.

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
- **The path of the board comes from the record, so it is checked.** `read_board` accepts only the run's own board, or the
  project's one where `projectPaths` puts it: a regular file, with no link on the way, as `ownBoard`
  (`src/team/prune.ts`) does. Each call reads the team's record once, and uses that one `run.cwd` for `--only` and for
  `projectPaths`: a record changed in between cannot pass with one project and return the board of another.
- **The board is free text.** rein cannot promise that nobody wrote a key or a path in it. The documentation says so,
  and `--only` keeps a client away from the projects it should not see.
- **The cost comes from the hub.** Every 5 s it already computes what it draws. It now also writes the fields above to
  `<run>/hub/status.json`, with the time: to a temporary name first, then `$.fs.rename`, which is one step, so no query
  reads half a file. So the server never opens a transcript. Without the hub, or with a closed
  lead, the figures are the last ones with their time, or absent, and the answer says why.
- **Records and `status.json` are not trusted,** since a member can write them. Each figure has a type and a range, or it
  is left out. Names (team, member, persona, branch) follow a fixed pattern and length; another one is shown as
  "invalid name", and that team gets no actions. A model is shown only in a known form of model name, else it is left
  out: what a record names as one may be an address, a path or an account number.
- `rein team status --json` prints the same view, for scripts.

### 4. Personas outside rein

- `list_personas` gives names and descriptions; `read_persona` gives the text in a language. Each persona is also an
  MCP *prompt*, which Claude Desktop shows in its menu. The tool is the main route: not every client has prompts.
- **Only built-in personas and the user's own.** A persona of a repository is text from someone else, and here it
  would arrive as instructions. The user's private personas of one project (`projects/<key>/personas`) are left out too:
  they would pass around `--only`. So are the lead, which makes no sense without a team, and persona-creator, whose result
  is a file in a folder that only rein reads: here it can neither find that folder nor say where it is.
- The text is rendered for use alone: the team and board placeholders get neutral words, those of folders and files say
  they are not available here, in words that cannot be taken for a path, and the block about Claude Code's subagents is
  left out. The guide to writing specs goes at the end of a text that asked for it. No absolute path appears in it.

### 5. Confirmation by a person

**One mechanism for both clients: a form of the protocol** (*elicitation*).

1. The model calls an action. The server changes nothing, and answers "input required" with a form: the team, what
   will happen, and for a message its whole text.
2. The client shows the form, and sends the person's answer in a field of the protocol that is not a tool argument.
   The model cannot fill it in.
3. The server acts only on `accept` with the box checked. Decline, cancel, a timeout or any other answer changes
   nothing.

- **Bound to what was shown.** The question carries a sealed value (the SDK's `requestState`) with the tool, its
  arguments and the team: run id, start time, `stoppedAt` and the list of members. Not who is busy, which changes all the
  time. It is valid for 5 minutes and once. If the team changed meanwhile, the server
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
  The hub is the only one that writes the state, in `<id>.state.json`. It looks every 5 s.
- **One message at a time, in order, and only when the lead is idle** (`$.session.info()`). A message handed over during
  a long turn could not be taken back.

  | State | Meaning | Next |
  |---|---|---|
  | `queued` | written; no hub has claimed it | `submitting`, `expired` |
  | `submitting` | a hub claimed it and is handing it to Claude Code | `delivered`, `held`, `unknown` |
  | `held` | Claude Code answered `drop`: the user interrupted, and the lead waits for its user | `submitting`, `expired` |
  | `delivered` | it entered the lead's conversation. Not "read", and not "agreed" | none |
  | `expired` | one hour passed while `queued` or `held`. An old order is worse than a lost one | none |
  | `unknown` | nobody can say whether it entered. Never sent again by itself: the caller decides | `delivered` or `not_delivered`, if the answer comes late |
  | `not_delivered` | a `drop` that came after `unknown`. Final: the caller may already have sent it again | none |

- **A message enters at most once.** Two leads can be open on one run, and a write can be cut in the middle, so:
  - the hub claims a message by creating its state file with `{ ifVersion: 0 }`, and submits only if `isSet`. Every later
    change is conditional on the version it read;
  - if that write fails or misses, it does not submit;
  - a state file that exists and does not parse is `unknown`, never `queued`;
  - after 10 minutes in `submitting`, any hub of the run writes `unknown`, so a call that never ends, or a hub that died,
    does not block the queue. If the call does end later, a success becomes `delivered` and a
    `drop` becomes `not_delivered`, never `held`.
- **`message_status` works out `expired` from the time:** with the lead closed, no hub is there to write it. The hub checks
  the time too before it claims.
- **After an interruption,** a `held` message is submitted again once the user has typed something in the lead and that
  turn has ended. A message that was already `delivered` is never repeated, also when the user interrupts its turn.
- **Refused at once,** with the reason: the lead is not open, or the hub is off (its status file is older than 30 s).
- **Limits:** 4,000 characters, 5 messages waiting and 20 an hour for each team.
- **The hub trusts no file of the inbox,** since one written directly skips the server. It reads only regular files,
  never a link, and checks the size first; it takes the known fields, cleans the text and applies the limits again.
  The server treats the state and reply files the same way when it reads them.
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
  - It is stored in `<run>/inbox/<id>.reply.json`, up to 4,000 characters; a second reply replaces the first.
  - The id must match a fixed pattern and an existing message before it becomes part of a path.
- **This does not prove who sent it.** A member runs as the same user and could write in the inbox. That is why the
  message carries no approval, even though a person confirmed it in the client.

**Stop a team (`stop_team`).** Runs `stopRun`, as `rein team stop`. The form says how many members are busy, that
work not merged is kept, and that merged, clean worktrees are removed with their branches and
their ignored files (such as a `.env`). `stopRun` can leave a member it cannot reach: the answer says how many
stopped and which did not. Its warnings go to standard error, under the rule of section 3. The lead's own session stays open, as today.

**Revive members (`revive_members`).** Starts again the members that are down, in a team whose lead is open.

- It uses only what the run's record holds: account, network, model, limits. It never writes the server's own
  environment to the record, and never changes the tier or the worktrees.
- Members inherit variables from whoever starts them (`forwardedEnv`). Here they get only the ones fixed in the printed
  configuration; the others are empty.
- The form shows the project and the permission mode, because that is what the members may do without asking.
- **`reviveMembers` (`src/team/quota-resume.ts`) already does this** for the quota limit: the steps of `resumeTeam`, where
  a question becomes a refusal, no network is written, and a folder not trusted is refused. For this caller it changes:
  - personas load from `run.cwd`, not from the current folder, which in Claude Desktop is not the project;
  - it returns the reason of a refusal instead of dropping it, as a fixed sentence;
  - the board's holder is cleared once the members are up. It is this process, which lives as long as Claude Desktop and
    would keep a project board taken after the team ended.
- **Refused,** with "open a terminal and run `rein team resume <team>`": any question, and a closed lead. A team held by its
  quota limit is refused too, with the time it resets: the limit is the user's.

### 7. The board: data, with one command that writes it

- **`board.json` is the source** (tasks, decisions, open questions, backlog, with who changed each and when), next to
  today's `board.md`. `board.md` is written from it at each change, so people read it as today.
- **`rein board` is the only writer,** under a lock: `list`, `show`, `add`, `claim`, `set` (status, owner, note),
  `decide`, `ask`, `backlog`. All with `--json`. The MCP tools call the same functions.
  - `claim` fails when the task has another owner. Two members at once: one gets it.
  - An edit of `board.md` by hand is not lost: the next change finds it, keeps it as `board.edited.1.md`, `.2.md` and so on,
    never over another file, and says so.
- **Who writes what:**

  | Who | May |
  |---|---|
  | pm | everything |
  | lead | everything but `claim`: with a small team it keeps the board, without editing a file |
  | member | claim a free task; change the status and note of its own; add to the backlog or the open questions |
  | another program | read; with `--allow board` and a confirmation, add to the backlog |

  An item from another program is stored and shown as such. The pm's text says that it is a suggestion, not the user's
  decision.

  The role comes from the run's record, by the member's name. rein sets that name in a new variable,
  `REIN_TEAM_MEMBER`, beside `REIN_TEAM_RUN`; a session of the team without it is the lead. It prevents mistakes; it does not stop a member that wants to cheat.
- **Another program cannot add a decision, answer a question or change a task:** decisions are the user's, and the team
  acts on tasks.
- **How the team changes to it:** the pm, lead and member texts name the command and no longer the file's format. The
  pm keeps its rules (criteria in the spec, one line for each task) and loses the ones about columns.
- **The format belongs to the board, and the run records it** (`options.boardFormat`: `data`; absent means Markdown). With
  `data`, a missing or broken `board.json` is an error that names the file, never a silent return to Markdown.
  - **A team's own board:** `createRun` makes `board.json` and `board.md` together, for every new team.
  - **A team that exists** keeps its Markdown board. `rein board` says that this board is a file, and `read_board` returns
    the text.
  - **A project's shared board** (ADR 0011) outlives its teams. A new one starts as data. One that exists as Markdown stays
    so, for new teams too, until a person runs `rein board convert` in a terminal. That needs the project's lock and no
    team using the board. It moves the file to `.rein/boards/`, never over another, and starts an empty data board that
    names it. rein does not turn the old text into data.
  - A run that takes or resumes a shared board reads its format inside the project's lock, in the step that records the
    board (`takeBoard`): a person may have converted it since `createRun` chose it.
- **The places that move a board handle both files:**

  | Place | With a data board |
  |---|---|
  | `copyAdoption` (`src/team/adopt-repo.ts`) | copies both and reads both back, `board.json` first; if either exists at the destination, neither is copied |
  | `archiveBoard` (`src/team/prune.ts`) | archives both under one name; a board is unchanged when its data has no task, decision, question or backlog item |
  | `followMoves` (`src/team/resume.ts`) | the board has moved when `board.json` is not there; a missing `board.md` is written again |

- A project's own `.rein/templates/board.md` then sets only the text above the tables.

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
- **1b.** The bundle, `rein mcp` with `list_teams`, `team_status` and `read_board`, and `--only`. The checks audit the
  development dependencies.
- **1c.** `rein mcp config`; documentation in both languages.

*Tests:*
- a record filled with marked secrets in every field, known and unknown, returns none of them, errors included; no
  answer has an absolute path;
- both protocol generations, against the built server as a child process; only protocol on standard output; the server
  ends when its input closes;
- a team of a newer rein, a broken record and a missing hub each give a clear answer;
- a record whose board points to a profile file, a link or another project's board returns nothing; a record
  that changes during the call does not pass `--only` with one project and return the board of another;
- `--only` hides other projects by name too, through links and `..`; a hidden team and a missing one give the same
  answer; without it all teams are seen, and `rein mcp config` prints the warning;
- text with tag characters, variation selectors, direction marks and escape codes comes out clean; an invalid name or
  figure in the record or in `status.json` is not shown;
- an error caused by a record with marked secrets puts none of them on standard error;
- the filtered `PATH`: `.`, a `node_modules/.bin`, the current repository, a folder others can write; Node from nvm stays,
  and so does `~/.local/bin` when the home folder is a repository; without `git` or `claude` nothing is printed;
  an `npx` cache is refused;
- REIN_TEAM_RUN reaches a server that Claude Code starts in a team;
- the printed configuration starts the server with an empty environment; it holds no variable but the ones named;
- the package adds no runtime dependency, and `rein --version` does not load the SDK.

### Step 2: personas

*Tests:* no placeholder and no absolute path is left in any built-in persona, in each language; the lead,
persona-creator and a repository's and a project's private personas are absent; the tool and the prompt give the same
text.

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
- two hubs on one run submit a message once; a cut or empty state file is `unknown`; a write that fails submits nothing; a
  busy lead gets nothing; a closed lead gives `expired` after an hour; a call that never ends frees the queue;
  a `drop` after `unknown` is `not_delivered` and nothing is submitted again;
- a client name with a sentence in it becomes "unknown program"; a file written directly in the inbox meets the same
  limits;
- a text that contains a closing tag, `/command`, `@file` or escape codes arrives as plain text inside the frame;
- a link, a pipe or a huge file in the inbox is not read, by the hub or by the server;
- a reply with `$(…)`, quotes and backticks arrives as written;
- reviving from another folder finds the project's personas, leaves no board holder, and refuses a team at its quota limit;
- reviving keeps the record's network and account when the server has none, and a question becomes a refusal;
  members get no variable of the server but the fixed ones;
- by hand, in Claude Code and Claude Desktop: accept and decline each action. Then a message that asks for a push: the
  lead does not push.

### Step 4: the board

- **4a.** `board.json`, `options.boardFormat`, `REIN_TEAM_MEMBER`, `rein board` and the generated `board.md`, with the three
  places that move a board. New teams stay on Markdown until 4b.
- **4b.** The texts of the pm, lead and members, in both languages; new teams get a data board of their own.
- **4c.** Shared boards as data, and `rein board convert`. Until then they stay Markdown.
- **4d.** The MCP tools: `read_board` returns the data, and `add_to_backlog`.

*Tests:* twenty claims at once give one owner; a process killed in the middle leaves a board that reads; an edit by hand
is kept; each role is refused what it may not do; an older team keeps its Markdown board; prune archives the board as
today; a project board passes from one team to the next (ADR 0011); adoption, prune and a moved project keep both files; a data
board without `board.json` is an error; a new team on an old Markdown project board changes nothing in it; `convert` is
refused while a team uses the board, a conversion between `createRun` and `takeBoard` is seen, and it keeps the old file;
two edits by hand keep two copies.

## Open questions

- Does Claude Desktop start the server and show the form? Proposed answer: assume nothing, and run the first test before
  step 3. Without the form, Claude Desktop gets queries and personas only.

## Note (2026-12-26)

A session whose turn ended while a command of its own still runs (`shell`, in Claude Code) is shown as `idle` by `rein team
status` too, as by the hub and `team_status`. Only what a person reads changes: rein decides by the state as it is
(`shownState`, `src/team/run-state.ts`). The user's choice.
