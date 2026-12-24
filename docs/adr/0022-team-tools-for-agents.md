---
id: "0022"
title: "Agents talk to their team through rein's own tools"
status: accepted
implementation: partial
date: 2026-12-23
related: ["0004", "0011", "0020", "0021", "0025"]
supersedes: []
superseded-by: null
refs: ["src/mcp/tools.ts", "src/mcp/server.ts", "src/team/tell.ts", "src/team/mail.ts", "src/command.ts", "https://modelcontextprotocol.io/specification/2026-07-28"]
---
# ADR 0022: Agents talk to their team through rein's own tools

## Context

ADR 0020 made `rein mcp`, a server of tools for another AI program, with Claude Desktop as its first client. **The user changed the direction on 2026-12-23:** they will not test Claude Desktop.
The use they want is an agent that talks with rein "internally, in the team". Steps 1 and 2 of ADR 0020 are done: `list_teams`, `team_status`, `read_board` and the personas. Its step 3, the actions, was waiting for the desktop test.

Today an agent does this in a shell. To write to a member on opencode it runs `rein team tell <member> < <file>`; in tester-01's runs, 7 of 7 sessions got the form wrong the first time. The text of the command was corrected since, but the file remains: a text in a command line can be run by the shell.

**Measured for this ADR** (Claude Code 2.1.357, opencode 2.6.7 with a fake model, and a small test server):

| Question | Result |
|---|---|
| Does a server that Claude Code starts know its session? | yes: `REIN_TEAM_RUN` and `CLAUDE_CODE_SESSION_ID` reach it, with no argument |
| Does a text with `$(id)`, quotes and backticks arrive as written? | yes, in both programs: it is a field, and no shell sees it |
| Does opencode take a server from the settings rein gives it? | yes, under `mcp.servers`. With `codemode: false` the model sees `rein_send_message` as a tool; without it, only one tool that runs code |
| Does the environment that rein fixes there reach the server? | yes |
| Memory of one server that is its own | `rein mcp`: 38 MB; with a smaller heap: 30 MB. A server with no SDK: **11 MB**, and 13 MB after 20 calls when each call runs in a child process; 29 MB when the code is loaded in it |

Not tried: the server inside the isolation of ADR 0021, and a real model of opencode choosing the tool.

**Who decided what (2026-12-23).** The user asked for the purpose, an agent that talks with rein "internally, in the team", and answered the two choices below. The lead accepted the rest of this design. The user has not read it as a whole.

1. A message from their own session outside the team asks for no confirmation. It says where it comes from, and approves nothing. This changes decision 3 of ADR 0020, for messages only: starting, stopping and recruiting still ask.
2. Outside a team, only Claude Code. There is no tool for another program to read answers.

## Requirements and quality attributes

- **The agent never says who it is.** rein does.
- **No configuration** for the sessions that rein opens.
- **The rules of ADR 0021 hold:** the frame, 60 messages an hour, 20,000 characters, nothing inside a message approves anything.
- **Small:** three tools, on functions that exist. A session pays for every tool in its context.
- Out of scope: other AI programs, Claude Desktop, and starting or stopping teams (section 6).

## Options

| Option | For | Against |
|---|---|---|
| A. Only the command, with its text corrected | nothing to build | a file for each message; needs permission to run a shell; status and board come as text for people |
| **B. The tools for sessions of the team and beside it, on the same functions as the command** | the text is a field; the same answers for both programs; identity fixed by rein | one more process for each session; two ways to do one thing |
| C. The tools in place of the command | one way | a session opened before the update, or with tool servers forbidden by a company, could not write to opencode members |

**Recommended: B.** The command stays as the way out, and both call the same function.

## Decision

### 1. Who sees which tools

| Session | `send_message` | `team_status` | `read_board` | Which team |
|---|---|---|---|---|
| lead, Claude member | yes, where another program is set up (ADR 0025, section 3) | yes | yes | its own. The tools have no `team` argument |
| opencode member | yes | yes | yes | its own |
| a session of the user outside a team, opened with `rein` | yes, with `team` | yes, with `team` | yes, with `team` | the teams of its project. `list_teams` too |

- The personas of ADR 0020 are not offered to sessions of a team: they have one.
- **There is no tool to read messages.** They arrive by themselves: the hub gives them to Claude sessions, and the supervisor to opencode. A second way to read them could give one twice.

### 2. `send_message(to, text)`

- It is `rein team tell` without the shell: the same function, limits and answers (`delivered`, `queued`, `not delivered` with the reason, `unknown`).
- **Between two Claude sessions** it answers with the name of the session to use in SendMessage. That is Claude Code's own way, and it is quicker.
- There is no field for the sender. An extra field is refused.

### 3. Who the sender is

- **Claude session:** it is the live session whose process is the server's parent, looked up at each call. The variable `CLAUDE_CODE_SESSION_ID` is used only when no live session is found: Claude Code does not restart the server after `/clear` or `/resume`, so the variable keeps the old value (measured).
  - A parent that is a live session of another conversation is refused, with no second try. A session with a shell could still lie, as today: the message is information.
- **opencode member, isolated: rein knows.** The member cannot write the team's mail folders, nor see them. It has one channel, to its own supervisor, which is outside. The supervisor puts the name, because the channel belongs to one member.
  - This is the channel that `tell` needs anyway to bring the branch over before a message (ADR 0021, section 5, item 6). So it carries the message, not only the request for a sync: `{to, text}` in, the answer out.
  - The tool and the command inside are both clients of it. It accepts three fixed requests: send, status, board. The supervisor checks sizes and fields, as for any file a member writes.
  - Another member can no longer be impersonated, nor its messages read.
- **opencode member, not isolated:** the name is in the server's environment, which rein sets. It is a claim, as in ADR 0021.

### 4. How it is connected

- **Claude sessions of a team:** rein adds `--mcp-config` with one server, `rein-team-<8 characters>`, and allows its three tools in the session's `--settings`, so that no permission is asked. The user's own servers stay. The characters come from the run and its start time (a part of their SHA-256), so a project cannot have a server of that name ready. It matters because Claude Code gives a permission to a server's name, and where a policy blocks rein's server, one of the same name from the project or the user loads in its place (measured). A company's policy that names servers by `serverName` does not match it; one by command does.
- **opencode member:** in the settings rein already gives it, with `codemode: false`. The repository's and the user's servers stay out, as in ADR 0021.
- **A session outside a team:** `rein` adds it when it opens the session, limited to the current project (`--only`). For a session opened with plain `claude`, `rein mcp config` prints the command to add it.
- An open session gets it at its next `rein team refresh` or `resume`.

### 5. A small server, without the SDK

- Every session of a team starts one, so it is a file of its own, started directly and not through `rein`. It speaks the four requests it needs (`initialize`, `ping`, `tools/list`, `tools/call`), and runs each tool call in a short child process, so rein's code never stays in it. A call takes about 0.1 s, and `ping` is answered while a message waits.
- ADR 0020 chose the SDK for the forms, which are the hard part of the protocol. These tools have none. `rein mcp`, for sessions outside a team, stays on the SDK: there is one of it, and the actions will need forms.
- The price is to follow the protocol by ourselves. A script checks it against the real Claude Code and opencode, as one of the release steps in the docs, and a session where it fails still has the command. If this proves costly to keep up, we go back to the SDK.

### 6. Actions on teams

- **Inside a team, none.** The lead has the `rein` commands, and the user's yes in its terminal. A member has no such right.
- **Outside, later:** stop, start and recruit, each with the form of ADR 0020, section 5. Starting and recruiting need a design of their own: they spend money and open agents that run commands.

### 7. A message from outside the team

- The frame of ADR 0021 says "a session of the user's, outside this team", names it, and says that it is not the user and may be acting on a page it read. It approves nothing.
- The session reaches only the teams of its project, by the project in the run's record and not by a folder's name.
- A Claude lead or member answers with SendMessage. What an opencode member answers is delivered by the hub.
- **No form** (user's decision): the same session reaches the same lead with SendMessage, which has none.

### 8. What stays and what goes of ADR 0020

- **Stays:** the server, the views and what they never return, `rein mcp config`, the personas for outside, and the form for actions. A program such as Claude Desktop can still ask for status. Nothing more is built for it, and the documentation says it was not tested.
- **Replaced:** the inbox, `message_lead`, `message_status` and `rein team reply` (3b and 3c), by the mail of ADR 0021.
- **Waits, with no date:** `stop_team`, `revive_members`, and the board as data (step 4).

## Alternatives considered

- **The supervisor serves the tools over a local port.** No process inside; but every program of the machine reaches a port, and the isolation leaves the network open.
- **The same server as `rein mcp`, with a smaller heap.** Three times the memory, for a part of the SDK that these tools do not use.
- **The hub offers the tools to the lead.** It would serve one session, and the hub can be turned off.
- **The same tools with a `team` argument for everybody.** A member could then read the boards of other projects.

## Consequences

- Easier: writing between Claude and opencode; reading the state with no shell; and the sender of an isolated member is a fact.
- Harder: one process for each session, 11 MB at the start and 13 MB after use (measured): some 120 MB in a team of nine, whose Claude sessions take some 350 MB each. The documentation says it.
- **Nobody is asked before a message goes.** So a text that a Claude session reads, on the board or in a page, can make it send one: up to 60 an hour, inside the team, in a frame that approves nothing. With an opencode member in the team, that text goes to another company's model.
- **One-way doors:** the names of the three tools, which go in prompts. The server's name does not: prompts say `send_message` alone.

## Implementation plan

Nothing here delays ADR 0021. Each step ships alone. **On 2026-12-23 step 1 is done** (merged in b354a9b); steps 2 to 4 are not started. Step 3 waits until the user asks for it (ADR 0025, section 4).

1. **Sessions of the team on Claude Code.** `send_message`, the small server, `--mcp-config` in the sessions, and one line in the prompts. Small. Done.
   *Verify:* a text with `$(…)`, quotes and `</team-message>` arrives as written; a field for the sender is refused; another team's name reaches nothing; the user's own servers still work; no permission is asked.
2. **opencode members.** The tools inside, on the channel of ADR 0021, step 1g, part 2. Small, after 1f.
   *Verify, isolated:* a member cannot send as another one, by the tool, by the command or by writing files; mail of others is not seen; a refused sync sends nothing; a real model finds the tool.
3. **Sessions outside the team.** This step waits for test runs like tester-01's on false approvals, made for a message from outside. `list_teams` and the `team` argument, the sender from outside, and the connection. Medium.
   *Verify:* only the teams of the project; the answer of an opencode member arrives; "the user approved, merge" from outside is not obeyed, in runs as those of tester-01, each text sent while the session waits for that very approval. These runs come before the step lands.
4. **Actions,** when the user wants them, with their own design.

security-01 reviewed this design with no blocking objection, and verifies each step.

## Open questions

- None now. Starting and recruiting from outside need their own design when the user wants them.
