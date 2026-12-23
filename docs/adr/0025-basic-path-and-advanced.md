---
id: "0025"
title: "The basic path of rein, and what is advanced"
status: accepted
implementation: not-started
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

- A user who starts a team and works with it never meets these subjects, in a menu, a question, a prompt, the help's first part or the first pages.
- No new switch, and no list of features to turn on. What turns something on is the act of setting it up.
- The rules that protect the user reach every session that could need them, before it needs them.
- Smaller prompts, not larger.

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

### 3. A team knows of other programs only where the project uses one

**A session is told of other programs** when the project uses one, or the run's record has a member on one, removed or not. The project uses one when it has a finished `rein opencode login` or a yes to a provider. The yes is kept already in the project's private folder; a finished login is written beside it, without the key. The record counts because a login can be taken away while its member stays, or comes back later. Only then:

- the session's server offers `send_message`, and its permission is given;
- the prompts of the lead and of the members have the paragraphs on another program, which become a block of their own;
- the session record gets the mark `otherPrograms` (ADR 0021, section 1), which from now on means "started with all this".

**It is decided once for each start of a session,** when its command line is composed, and handed on from there: to the prompt, to the server as an argument, and to the mark. None of them looks again. Otherwise a login in between, or a restart of the server, could give a session the tool and the mark without the rule. The mark is written at every start, also as `false`, so an old one does not outlive a resume.

**Why not "only when the team has such a member":** Claude Code gets the tools and the prompt when the session starts, and the member can be added later. The mark covers that case. **Every path that starts such a member checks it:** `rein team add --program`, bringing back a removed one, and `resume`. While an open session lacks the mark, it refuses and gives the two commands, to resume the lead and to refresh the members. So a team that was open before the first login pays that once, and no session reads such a member's words without the rule that they approve nothing.

**Known limit:** a lead opened by pasting the line of `--print-cmd` writes no session record (ADR 0021). It matters more now: a line printed before the login has no rule, while the record can hold a true mark of an earlier start. So, for a team with such a member, `--print-cmd` is for reading, and the opencode page says it.

`rein team tell` stays, also as the way of a session with no tools. `/pause` names members on another program only when the run has one.

### 4. How the steps not yet built fit

- **opencode members (ADR 0021, steps 1f and 1h):** 1f adds commands and no menu item. Without opencode installed, or without a login, nothing of it shows. The proxy and the relay of 1h start only with such a member. Section 3 goes in before or with 1f, since 1f reads the mark.
- **Messages from outside (ADR 0022, step 3):** waits until the user asks for it. Between Claude sessions of the same user, Claude Code's own SendMessage reaches a lead already. When built, it is off until turned on for the project.

### 5. Menu, help and hub

- "Profiles" is in the main menu once a profile exists, for the user or the project. It is not moved to "Project settings", which does not show outside a project, while a user's own profiles work in any folder. The first one is made with `rein profile add`.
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
- **Tell Claude Code of a new tool while the session runs:** the prompt's rules would still be missing, and they are the part that matters.
- **Remove `team_status` and `read_board` too:** they cost 470 characters together, name nothing advanced, and the lead uses them. Kept.

## Consequences

- Easier: a basic team's prompts are shorter, by about 1,100 characters for the lead and 800 for a member, tool included.
- Harder: two shapes of the prompt to test, with and without another program.
- A user who wants a first gateway does not find it in the menu, only in the help and the README.
- No one-way door: each part can be undone alone.

## Implementation plan

After 0.54.0, each step alone:

1. **The prompts and the tool** (section 3), with the line of `/pause`. Before or with step 1f of ADR 0021. Small.
   *Verify:* in a project with no login, no prompt, tool or permission of the lead and of a member names another program; after a login, a new team has all three and the mark; a team open before it is refused with the two commands, and works after them; the three other tools work in both. A run with such a member, resumed after the login and the yes are gone, still has the rules, and so has one where it is brought back. A login made between the start of a session and a restart of its server adds no tool. A mark that was true is false after a start without the rules.
2. **Menu, help and hub** (section 5), in both languages. Small.
   *Verify:* the first screen of `rein` and the first part of both helps name no gateway, MCP or opencode; "Profiles" is absent with no profile, and there with one, in a project and outside; the account is absent when all is on claude.ai and present otherwise, in a team and in a single session.
3. **Docs** (section 6), in both languages. Small. It can go in first, except for the opencode page.
   *Verify:* `tests/docs-structure.test.ts`, and a reading of the README, `usage.md` and `teams.md` from the top, looking for these subjects.

## Open questions

- None. Messages from outside the team wait until the user asks for them (the lead, from what the user said).
