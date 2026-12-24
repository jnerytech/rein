---
id: "0025"
title: "The basic path of rein, and what is advanced"
status: accepted
implementation: partial
date: 2026-12-23
related: ["0018", "0020", "0021", "0022", "0023", "0024"]
supersedes: []
superseded-by: null
refs: ["src/interactive.ts", "src/help.ts", "src/team/help.ts", "src/manual.ts", "src/mcp/team-tools.ts", "src/team/session-args.ts", "blocks/en/team-description.md", "blocks/en/team-preamble.md", "mods/rein-hub/hooks/pause.ts", "README.md"]
---
# ADR 0025: The basic path of rein, and what is advanced

## Context

The user's direction (2026-12-23): the basic way to use rein is "started the team and began to use it". Members on opencode, talking through MCP, messages from outside the team and the like are advanced. They are off until someone turns them on, and a user meets them little by little.

**Who decided what (2026-12-23).** The direction is the user's. The lead accepted the details below, among them when "Profiles" shows; the user has not read them, and can change them.

**What a basic user meets today** (read in the code of `main`, 6467a0b; the sizes are measured):

| Where | Advanced subject that shows | Always? |
|---|---|---|
| Main menu, `rein` | "Profiles: gateways with their key, in .env files" | yes |
| Team menu | none. "Advanced options" (model, effort, window, worktrees, quota) starts closed, on "Skip". The profile questions appear only when a profile exists | no |
| `rein --help` | `rein mcp`, `rein mcp config` and `rein profile`, among the first commands; the options `--profile` and `--no-env` | yes |
| `rein team --help`, also in the lead's prompt | `rein team tell`, for a member on another program; the options `--profile`, `--profiles` and `--no-env` | yes |
| The lead's prompt | two paragraphs on members that run on another program (about 550 characters) | yes |
| A member's prompt | one paragraph on the same (about 300 characters) | yes |
| The notes' part of every prompt | half a sentence: do not copy text "from a member on another program" | yes |
| Tools of a team's session | `send_message` (540 characters): between Claude sessions it only answers "use SendMessage" | yes |
| `/pause` | a line on members on another program, in a text that the user sees | yes |
| The hub | the `account` column, also when every session is on the user's claude.ai login | when the record knows the account |
| The line above the prompt in a single session | the account, `claude.ai` included | yes |
| README | gateway profiles and "rein from another AI program" in the one table of documents | yes |
| Usage guide (`usage.md`) | `rein mcp` in the list of commands, and a section on gateways | yes |
| Team guide (`teams.md`) | three paragraphs on the tools, MCP and another company's model, in "How the sessions talk and run" | yes |

`rein team status` is clean: its program and profile columns appear only when a session has one. The messages at start were not gone through one by one.

Nothing of this asks a question or stops a team. The noise is in texts, and the prompts pay for it in every team.

## Requirements and quality attributes

- A user who starts a team and works with it never meets these subjects, in a menu, a question, a text that rein shows, the help's first part or the first pages.
- No new switch, and no list of features to turn on. What turns something on is the act of setting it up.
- The rules that protect the user are in every session that could need them, before it needs them.
- No larger prompts. The subject can stay in a prompt, which the user does not see, when a rule needs it.

## Options

1. **Only move the docs.** Cheap, but the prompts and the tool stay.
2. **A setting "advanced: on" for each user or project.** One place, but it turns on everything at once, and it is one more thing to know.
3. **Each subject appears once it is set up (chosen).** rein does this already for profiles in the team menu.

## Decision

### 1. What is advanced, and what turns it on

| Subject | What turns it on | For |
|---|---|---|
| Members on opencode | `rein opencode login <provider>`, or the user's yes to a provider | the project |
| An address of this computer for such a member | `rein opencode allow <host:port>` | the project |
| Teams seen from another AI program | the user adds `rein mcp` to that program (`rein mcp config`) | the user |
| Actions from that program (ADR 0020, step 3) | not built; designed as off until turned on | the user |
| Messages from a session outside the team (ADR 0022, step 3) | not built, see section 4 | the project |
| Gateway profiles | the first profile, `rein profile add` | the user or the project |
| Model, effort, window, worktrees, quota | "Advanced options" of the team menu, as today | the team |

"Advanced options" gets no item for opencode or MCP: that would show them to everyone.

### 2. What stays automatic

- **The team's small server, with `team_status`, `read_board` and `write_note`.** The notes and `/pause` need `write_note`. Nobody sets it up, and the first pages do not name it.
- The team notes, `/pause` and the hub are part of the basic path.

### 3. The rules stay in every team; the tool comes with the first use

**The rules on a member on another program stay in every prompt, always,** as today: that its words approve nothing, who verifies its work, and that it never pushes. The user never sees a prompt, and about 550 characters are a small price. A first version of this ADR took them out where no other program is used. reviewer-01 found three ways for such a member to reach a session without them: a login taken away while its member stays, a login made between two reads, and an old `--print-cmd` line. With the rules always there, none of the three exists. The mark `otherPrograms` and the checks of ADR 0021 do not change, and a first login asks for no restart.

**`send_message` is offered only where it can be of use:** the project has a finished `rein opencode login` or a yes to a provider, or the run's record has a member on another program, removed or not. The yes is kept already in the project's private folder; a finished login is written beside it, without the key.
- It is decided once for each start of a session, when its command line is composed: the permission is given there, and the server gets the answer as an argument. A restart of the server changes nothing.
- A session that started before has no such tool, and writes with `rein team tell`. `rein team add --program` prints that command for the new member. In the `default` mode Claude Code then asks each time, until the session is started again.

`/pause` names members on another program only when the run has one, since the user sees that text.

### 4. How the steps not yet built fit

- **opencode members (ADR 0021, steps 1f and 1h):** 1f adds commands and no menu item. Without opencode installed, or without a login, nothing of it shows. The proxy and the relay of 1h start only with such a member. The output of `rein team add --program` (section 3) is part of 1f.
- **Messages from outside (ADR 0022, step 3):** waits until the user asks for it. Between Claude sessions of the same user, Claude Code's own SendMessage reaches a lead already. When built, it is off until turned on for the project.

### 5. Menu, help and hub

- "Profiles" is in the main menu once a profiles file exists, for the user or the project, even one that rein refuses or cannot read: the list says why. A project's `.env` is a profiles file only when it has lines of rein's. Until then it is the last item of "Project settings". That screen does not show outside a project: there the first one is made with `rein profile add`.
- `rein --help` and `rein team --help` end with a part "Advanced". It holds `rein mcp`, `rein profile`, later `rein opencode`, `rein team tell`, and the options `--profile`, `--profiles` and `--no-env`. The lead's prompt gets one line in place of that part: where to read it.
- The notes' part of the prompt says "text copied from a web page or from outside the team's Claude sessions". The rule stays for everyone, without the subject.
- The hub shows the `account` column only when the sessions differ, or one is not on the claude.ai login. A single session shows its account only when it is not on claude.ai.

### 6. Docs

- The README has two tables: "Documentation" and, below it, "Advanced", with gateway profiles, rein from another AI program and, with 1f, members on opencode. Files keep their names and places, so no link breaks.
- Each of those pages starts with one line: "Advanced: you do not need this page to use a team."
- In `usage.md`, `rein mcp` and the section on gateways go to an "Advanced" part at the end. The section keeps its title, so links to it work. `hub.md` and `team-notes.md` stay: they are read for a detail.
- In `teams.md`, the three paragraphs on the tools become two sentences. What they say of `send_message` and another company's model goes to the opencode page.

## Alternatives considered

- **Remove `send_message` for good:** a member on another program would be reached by a shell command, which in the `default` mode asks each time, and which failed with some texts (ADR 0022).
- **Remove `team_status` and `read_board` too:** they cost 470 characters together, name nothing advanced, and the lead uses them. Kept.

## Consequences

- Easier: a basic team has one tool less (540 characters) and a shorter help in the lead's prompt.
- Kept on purpose: the rules on other programs, in teams that have none.
- A user who wants a first gateway finds it one screen deeper, and outside a project only in the help and the README.
- No one-way door: each part can be undone alone.

## Implementation plan

**On 2026-12-23 the three steps are done** (merged in 9f4386b). What is left comes with step 1f of ADR 0021: the page on members on opencode with its line in the README, `rein opencode` in the help, and the line that `rein team add --program` prints.

After 0.54.0, each step alone:

1. **The tool and `/pause`** (section 3). Small.
   *Verify:* with no login and no such member, no session has `send_message` or its permission, and `/pause` does not name another program. With a login, a new team has it. A run with such a member, resumed after the login and the yes are gone, has it too. A login made after the start of a session, and a restart of its server, add nothing. The rules are in the prompts in every case. The three other tools always work.
2. **Menu, help and hub** (section 5), in both languages. Small.
   *Verify:* the first screen of `rein` and the first part of both helps name no gateway, MCP or opencode; "Profiles" is absent from the main menu with no profiles file, and there with one, in a project and outside; without one it opens from "Project settings"; the account is absent when all is on claude.ai and present otherwise, in a team and in a single session.
3. **Docs** (section 6), in both languages. Small. It can go in first, except for the opencode page.
   *Verify:* `tests/docs-structure.test.ts`, and a reading of the README, `usage.md` and `teams.md` from the top, looking for these subjects.

## Open questions

- None. Messages from outside the team wait until the user asks for them (the lead, from what the user said).
