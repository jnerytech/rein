---
id: "0033"
title: Claude asks and drafts the setup, and one screen in the person's terminal applies it
status: proposed
implementation: partial
date: 2026-12-28
related: ["0003", "0007", "0011", "0015", "0017", "0025", "0026", "0027", "0036", "0037"]
supersedes: []
superseded-by: null
refs: [src/context-session.ts, src/context-review.ts, src/team/context-offer.ts, src/team/lead-open.ts, src/memory/start.ts, mods/rein-hub, .rein/specs/lead-background.md]
---
# ADR 0033: Claude asks and drafts the setup, and one screen in the person's terminal applies it

## Context

The user said: "rein should come with a setup skill, and Claude Code should help me set it up; opening terminals back and forth is very annoying." And then: "even the installation should be guided by Claude Code at the first moment."

Every moment in which rein sends the person to another terminal, or makes them leave a session:

| # | Moment | How often | What the person does today | Protection, or how it was built |
|---|---|---|---|---|
| 1 | Claude Code was never opened with this folder of settings | once per machine | open `claude`, sign in, exit, run the command again | Signing in is theirs. The loop is how it was built |
| 2 | Nobody accepted Claude Code's warning about skipping permissions | once per machine | `rein --developer`, read, accept, exit, run the command again | Accepting is theirs, and rein never does it. The loop is how it was built |
| 3 | A project with no context (`offerSetup`) | once per project | a yes, a session of its own, `/exit`, a review file by file; then the team starts | The review is a protection (ADR 0015). It is one terminal already, but only context is set up: team, language, tier, folders, limits and the maintainer are asked in menus, or never |
| 4 | Context changed while a team runs | each change | another terminal, `rein context new`, review, `rein team refresh`, then `/exit` in the lead and `rein team resume` | The review is a protection. The other terminal, the refresh and the lead's restart are how it was built |
| 5 | Preferences and facts that wait (`src/memory/start.ts`) | a few a week | answer at the next start, or `rein memory` in another terminal | The yes is a protection (ADR 0026). Waiting for the next start is how it was built |
| 6 | The lead's own tier or instructions changed (`rein team set`, `refresh`) | now and then | `/exit`, `rein team resume` | How it was built: nothing is approved here |
| 7 | More members, a looser quota or call limit | when a limit is hit | the command in another terminal | A protection: a session must not raise its own spending |
| 8 | `rein project store`, folder of the worktrees | once per project | stop the team, another terminal | Letting git see private context is a protection. Choosing it so late is how it was built |
| 9 | A profile, a login of another provider, a new account or gateway | rare | another terminal | A protection: keys, money, who receives the code |
| 10 | Coming back to the lead | daily | `rein team attach lead` | `.rein/specs/lead-background.md` |

So the approvals are few (3, 4, 5, 7, 8, 9). Most of the back and forth is around them.

**What can be trusted inside a session.** security-01 tried it on Claude Code 2.1.358, in bypass mode, one run of each:

- A shell in tmux types in its own pane, and answers a plugin's panel as well as a plugin's question box. Nothing tells the press from a person's.
- A hook of the project, or another plugin, answers a plugin's question box (`$.ui.ask`) with no dialog on the screen. Another plugin that loads first draws its own text inside a plugin's panel, so what the person reads there may not be what rein wrote. It did not change which button ran.
- The model's own question box looks the same as a plugin's.
- A shell that edits a plugin loaded from a folder has its new code running at the end of the turn, with nobody asked.
- Today's protection is no wall either: a shell that removes `CLAUDECODE` and opens a terminal of its own can accept a waiting preference.

**What was tried** on Claude Code 2.1.358 on Linux, with a stand-in model, an empty home and `default` mode, one run each (2026-12-28):

| Question | Answer |
|---|---|
| Does `claude --plugin-dir <folder> "/rein:setup"` start the skill? | Yes |
| Can the skill's `allowed-tools` let `rein setup facts` and `rein setup save` run with no prompt? | Yes, with the plan as plain text in a quoted here-document. As JSON it asks: "a quote after an opening brace can't be checked" |
| Does a script beside the skill run with no prompt? | Yes, with `Bash(bash "${CLAUDE_SKILL_DIR}/scripts/check.sh")` |
| Does any other command still ask? | Yes: `touch`, a second command after the here-document, `rein setup save > file`, and `$(…)` in a here-document with no quotes |
| Are `/restart` and `/leave` free names? | Yes: both are unknown commands without the plugin, and a plugin can register them. `/exit` is refused as built in |
| Can a plugin end its session? | Yes: `$.command.run({ command: 'exit' })` closes it as `/exit` does, with code 0 |
| Does a marketplace entry install from a release tag? | Yes: `git-subdir` with `ref`, from this repository at `v0.63.0`, gave that release's text. With `sha` beside `ref`, the commit wins when the two differ |
| Installed plugin and `--plugin-dir` with the same name? | The folder wins, so a rein that opens the skill uses its own |

## Requirements and quality attributes

- **Few steps.** From nothing to a team at work in one terminal, with no command to look up. For the common case, at most two screens of questions and one yes.
- **One review, and a real one.** No session reads an instruction before the person said yes to its exact text, in a process that is not the session that wrote it. The strength of ADR 0015 is kept or better.
- **Order, not a wall.** The design stops a confused agent. It does not claim to stop a session with a shell that sets out to deceive.
- **Nothing half done.** Until the yes, nothing changes. A failure while applying says what was done and starts nothing.
- **Simple first.** The common case done whole; the rest stays in the menus.
- **Compatible.** The menus and `rein context new` keep working. No run record change.

## Options

**A. Everything inside Claude, with a plugin's panel for the yes.** The least leaving. But the session is still running when the person answers, so it can write after the yes; the panel needs a channel from plugin to rein that a shell can use too; and the plugin's own code can be changed by the session it guards.

**B. Claude drafts, and the command that starts the team shows the review.** The session writes a draft where no session reads. The person leaves Claude once, which they do anyway to get the team, and rein shows one screen. The review is outside the session, after it ended, from text rein holds in memory.

**C. Drafts accepted at the next start, whenever that is.** Like B with no session of its own. For a running team it means "tomorrow", which is today's annoyance.

| | A | B | C |
|---|---|---|---|
| Terminals used for the first setup | 1, but the team still needs one | 1 | 1 |
| The writer is still running at the yes | yes | no | no |
| Stops a confused agent | yes | yes | yes |
| Stops a shell that means to | no | no | no |
| New security surface | panel, channel, plugin code | none | none |
| Context change with a team running | in place | needs section 5 | next start |

## Decision

**B**, with a restart of the lead that carries the review (section 5), so that it also serves a running team.

### 1. The path of a first-time user

**The first door, for somebody who has only Claude Code.** Two lines typed in it:

```text
/plugin install rein --marketplace jnerytech/rein
/rein:setup
```

1. Claude looks at what the machine has, shows one short list, and proposes what is missing (section 8).
2. It reads the project and its history, then asks in its own question box: two screens at most.
3. It shows the draft in the conversation and corrects it until the person is happy. It says: "Type /exit, then rein. It shows you the plan to confirm."
4. `rein` shows the plan on one screen. "Apply and start" applies it and the lead opens.

**The second door, for somebody who installed rein with npm.** `rein` in the project, and the first row, already selected: "Set up this project with Claude". rein opens Claude Code in this terminal with the skill running, and shows the plan by itself after `/exit`. The session is a plain one that asks before it runs a command, whatever mode the person used last: it reads a project nobody has looked at yet. A gateway or a credential of the repository's own stops it, as any single session (ADR 0012), and is looked at again before each "Change it".

The row is first, and selected, in a project with no instructions whose setup the person did not decline. Starting something else (a session, instructions, a persona, a team) is remembered in the project's record (`setupPassed`); reading the documents, the settings and the profiles are not. After it the menu starts on the last choice: a suggestion made once. Elsewhere the row comes after "Team".

Rows 1 and 2 of the table join this path: when Claude Code must be opened for its login or its warning, rein says why, asks, opens it, and goes on by itself after the exit (`src/team/first-answers.ts`). The trust in the folder, which members cannot answer either, is asked in the same session. It still reads whether each was answered, and never answers one. With no `.claude.json` nobody has given trust yet, so it is asked for. A file of the project that would stop the start whatever the person answers is said before rein opens anything, and Esc starts nothing.

- One session for all of them, once: a refusal is not asked again, and the start then stops with what is left.
- It is opened with `--setting-sources user --strict-mcp-config --tools ''`: nothing of the repository runs in it or says where its text goes, and it can do nothing in the mode that skips the checks. An account that the terminal exports is taken out, because a team does not use it. The proxies stay.
- `--dangerously-skip-permissions` is passed only when the acceptance is missing, since that is what shows the warning.
- A new team only, in a terminal. A single session, and the setup's, open in the terminal and are answered there. `add`, `refresh` and `resume` still say what to run.

### 2. The skill

A new plugin, `mods/rein`, with one skill, `setup`; its description starts with "rein:". A plugin's skill is named after it, so it is `/rein:setup` everywhere. rein loads the folder with `--plugin-dir` in the setup session, in single sessions and in the lead's, never in a member's. A marketplace file in the repository serves the plain `claude`, and installs from a release tag.

The skill holds the conversation, not the rules. The rules are rein's, in three commands:

- **`rein setup facts`** prints as JSON what rein knows: whether this is a git repository, the system, whether tmux is there, context files that exist, saved teams, personas with a line each, languages, tiers, permission modes, where files may live, and the default and reason of each choice. It never prints a key, an address or an account. It writes nothing.
- **`rein setup save`** reads a plan as text on its input, checks it, and keeps it as the project's draft. The text is `key: value` lines, then a `=== <name> ===` line before the whole text of each file of instructions: it runs with no prompt, and a person can read it in the conversation. A plan with a mistake is refused with the line and what is wrong, so Claude corrects it. It changes nothing else, and says so. The here-document ends with a tag that `facts` makes new each time: with a fixed one, a line of a project's file that held it would end the text, and what follows would run in the shell (security-01 ran it). Its last line is the next step for the way this session was opened: `/exit`, then `rein`; only `/exit` when rein opened it; `/restart` in a lead.
- **`rein setup show <name>`** prints the present text of one file of instructions, so a change starts from it. It takes the name of a file of this project and never a path, reads through no link, and refuses a file that holds what looks like a key, because it runs with no prompt.

What `facts` prints from the repository (file names, a persona's line) goes through `clean`, and is data. The texts of the skill never build a command from it.

What Claude asks:

| Screen | Questions | Default |
|---|---|---|
| 1 | One session or a team; the language; where files live (in the repository, or only on this machine); may sessions act without asking, with what a mode that asks means for a team | what the project suggests; permission is always asked |
| 2, for a team | which roles start; cost level; where members work; a limit on the plan's use | from what the project is; `medium`; own folders in a git repository; 80% of the five hours |

Just before the draft, one more question for a team: whether it is isolated, with what only this repository gives (`--repo-only`, ADR 0036). It says that only what can stop an action stays on of the person's own, and suggests yes. A team saved in the repository does not bring in a persona of the person's own (ADR 0036, section 1), so `save` refuses the two together.

After that, the draft of the project's instructions (`all`, and one per persona only where there is something to say) and, as today, the offer of a maintainer. The reading of the history follows `setup-history`; this ADR does not define it.

**Left out of a plan,** and refused by `save`: profiles, logins, accounts, gateways, proxies, MCP servers, hooks, and any key. They keep their own commands. Somebody who needs them finishes the setup first.

### 3. The plan

One file, `setup/plan.json`, in the project's private folder (`projects/<key>/`), mode 0600, at most 256 KB. The file tools of every session rein starts are denied it (`configDenies`), which stops a mistake and not a shell. `schemaVersion: 1`, every part optional, an unknown field refused:

- `lang`, `storage`, `gitTracked`
- `team`: a `TeamDef` (`src/team/definition.ts`) with a name, checked by `validateTeam`; or `single`: persona, permission, model, effort
- `context`: a list of `{ name, layer, text, base }`, where `base` is the hash of the file at the time of `save`, or `null`. `save` sets both. `layer` is `project` or `repo`, from where the project keeps its files. `global` is refused, by `save` and by the review: a plan of one project never carries instructions for all of them
- `maintainer`: its text and `base`

A part that is absent is not changed. So the same plan is a first setup, or one line of context changed in a running team. What the skill sends is text, and `save` makes this file of it:

```text
plan: 1
conversation: pt-BR
kind: team
name: app-build
language: pt-BR
files: repo
git: yes
members: developer, reviewer
recruit: no
tier: medium
permission: yolo
worktrees: yes
isolated: no
limit: 5h=80

=== all ===
The whole new text of the file.

=== persona maintainer ===
The whole persona file.
```

A section does not start with `##`, because a persona file has headings of its own. `permission` is always there: its default is to act without asking. `language` goes only with a `kind`, because it is the language of the sessions the plan opens. `conversation` is another thing: the language the person and the session spoke, which rein's screens use to show the draft when nobody told rein a language (`--lang`, `REIN_LANG`). Without `kind` a plan has only the place of the files and texts: the tier, the members and the limit of a team that runs keep their own commands.

A second `save` replaces the draft. A draft is never read by a session as instructions, never committed, and is deleted once applied or refused.

### 4. The review, in the person's terminal

`rein`, `rein setup`, `rein team` and `rein team resume` look for a draft before anything else, and show it:

```text
rein: A Claude session left a setup for my-project. Nothing has changed yet.

  Team        app-build: developer, reviewer
  Language    English
  Cost        medium
  Folders     each member in its own (git worktree)
  Isolated    no: your own skills, plugins and CLAUDE.md too
  Limit       80% of the five hours of your plan
  Files       in the repository, tracked by git

  Instructions every session of this project will read:

    all.md (new)
    > A web shop in TypeScript. Tests: npm test. Build: npm run build.
  ! > Never run npm publish: a tag publishes.

  ! The team acts without asking you first.
  ! Git will see 3 files: .rein/config.json, .rein/personas/en/all.md, .rein/teams/app-build.json

  What do you want to do?
    Apply it and start the team
    Change it with Claude
    Delete it
  > Decide later                     (it stays here, and nothing changes)
```

- **"Change it with Claude" stands only where rein opened the conversation,** from the menu's row: there it knows which one to open again. A draft from another session is changed in that session, or by choosing the row again.
- **The question is the one of the preferences** (`src/memory/preference-question.ts`): arrows and plain words, starting on "Decide later", so Enter alone changes nothing. Its handling of the keys becomes a part both use.

- **The draft is hostile input here too.** Any session with a shell can write the file without `save`. So the review reads it once, through no link, and runs the whole check again on those bytes. A plan that fails is not shown: rein says that it is not valid, and offers to delete it. The title does not say who wrote it, because rein cannot know.
- **Every field has a line, or the plan is refused:** for each member permission, model, effort and `repoOnly`, and for the team `modelCalls`, `dynamic.max`, `worktrees` and `gitTracked`. A test fails when `TeamDef` or `MemberDef` gets a field with no line here.
- **The text of the instructions is quoted:** `> ` before each row, wrapped and empty ones too, so no line of it can pass for a line of rein. The code is that of the facts' screen (`src/memory/screen.ts`), once its width fix is in.
- **A yes to an isolated team is the yes that `--repo-only` asks for** (ADR 0028, section 1), for this start: the review says above the answers what stays out, and names each guard that would not work.
- **What raises power or reach is said right above the answers,** below the paged text: acts without asking, no limit, what git will see. The model may have reported another answer than the person gave.
- **The text of the instructions passes ADR 0015's checks** (`checkText`): hidden characters refused, lines that order something marked `!`, a diff when the file exists. Long text is paged, and the question comes after its end.
- **rein reads the draft once,** asks about that text and writes that text. If a file on disk no longer has the hash of `base`, the screen says so and shows the difference from what is there now.
- **What changed while the person read is shown again,** and after three times rein stops and keeps the draft. "Delete it" deletes only the draft that was read, not one a session kept in the meantime.
- **What a plan cannot do:** start `persona-creator`, whose sessions may write instructions without a plan; start or recruit past 30 members, which nobody would read; or keep files in a repository where there is none.
- One answer serves the whole plan. What is lost is keeping one file and refusing another; "Change it" serves that. "Decide later" keeps the draft, and the command goes on without it.
- Only in a terminal and outside a session (`refuseContextWrite`), with typed input dropped first. No flag answers it, and there is no `--yes`.
- **Private context that git would see:** when the plan moves files that exist into the repository, a second question names them (`planStorage`), starting on "leave them private". When the plan rewrites one of them, its new text comes from the private one, so the first screen shows all of it and not only the change, and a "no" is to that text too: nothing is written, and the draft stays. For a new project there is nothing to show.
- **Order of writing:** storage, context, maintainer, saved team, each through the function that does it today, then the start. A text is marked as seen right after it is written, so that a stop in between does not ask about it again. The first failure stops it: rein says what was written and what was not, and keeps the draft with what is missing.

This is stronger than today in one point: now an unreviewed file is already in its place while the person reads, and a closed terminal leaves it there.

**Every file git will see is on the screen.** A trial found four more after the first start: the memory's files in `.claude/`, with a hook that runs `node`, so a plain `claude` showed an error on each machine without it. This changes ADR 0026, section 4: where git would see them, rein writes those files only on `rein memory install`, since its own sessions need none; hidden from git, as before. The hook says and does nothing where there is no `node`.

### 5. A running lead: `/restart`

Rows 4, 5 and 6 need the lead to start again. The process that can do it already exists: the rein that waits in the person's terminal while they are attached (`openLead`).

1. The person types `/restart` in the lead (a command of the hub, description: "rein: open the lead again, same conversation, with what changed"). It runs when the lead's turn is over.
2. The hub writes a request in the run's folder and sends this terminal back, as `/leave` does.
3. The waiting rein sees the request. In the person's terminal it asks what waits: the draft (section 4), preferences and facts, and context files that changed outside a review. Then it closes the lead, restarts the idle members whose instructions changed, opens the lead with the same conversation, and attaches.

For the person: one command, one screen, and the same conversation again.

- **A restart also loads what is on the disk now.** A shell can edit a context file, write the request, and have the file loaded sooner than the next resume, when the person did not ask. So before anything closes, this screen names each context file, and each project persona file, that is not as rein last saw it, with its difference. Without an answer to that, no member restarts for it.
- **The lead is closed only after an answer on this screen,** and only by the waiting rein. When nothing waits it still asks: "Open the lead again?" or "Go on as it is", starting on the second. If the person answers "later" to all, it only attaches again. `rein team attach` asks the same of its own accord, so of the memory it asks only about the preferences that are due: "decide later" would otherwise come back at each attach. With no rein waiting, `/restart` ends nothing and says so (next point).
- **The hub knows whether a rein waits.** Each waiting rein marks itself with a file of its own, `<run>/waiting/<pid>`, so two terminals do not remove each other's; the request is `<run>/restart-request`. In rein's tmux the hub also checks that the terminal that typed is below a waiting rein. For a `tmux attach` of the person's own, and after `switch-client`, it says: "No rein waits in this terminal. Leave with /leave and run rein team attach: it asks there." On native Windows it takes any waiting rein whose process runs; that was not tried.
- **An attach looks for what waits by itself,** the draft and the context files, with no request needed. An old request it only deletes. The memory's questions can join later as one more asker.
- **Questions stay in the person's terminal, before tmux:** ADR 0027's rule holds, and no member can type the answer in a pane.
- **The request carries no content:** a time and nothing more. A member can write one; what it gets is that question at the person's next detach. A request older than this attach is deleted unread, and one through a link is refused.
- **Members load what the screen showed.** Their context and project personas are read from the folder the team was started
  in, not from their worktrees (ADR 0007), so the answer on this screen holds for them too.
- **A lead in a plain terminal is a main case, not an exception:** on native Windows every lead is one. The rein that started it is still there, waiting for it to end.
  - `/restart` writes the request and ends the session itself, as `/exit` does (tried). The rein above it finds the request, asks what waits, and opens the lead with the same conversation in the same terminal. For the person it is the same single command as in tmux.
  - `/exit` alone, with a draft that waits, does the same: rein shows the draft before its closing notice. With "Decide later" it closes as today.
- **How the lead uses it.** It drafts a context change with `/rein:setup` or `rein setup save`, then tells the person "type /restart". It never edits a context file. This replaces "open another terminal and run `rein context new`" in its prompt; that command stays.

### 6. What stays in a terminal of its own

- **Raising members, quota or calls (row 7).** `/leave`, the command, `rein team attach`: the same terminal. A question in the panel would ask the session that wants more.
- **Profiles, logins, accounts, gateways (row 9).** Rare, and a key must never be near a conversation.
- **Moving the files of a project whose team is running (row 8).** The review stops the team first, on the person's yes (section 9); a session never does. It changes folders under open sessions, and the deny rules of a session that is open do not cover the new ones (security-01 ran it: `projects/<key>/memory`, after a move out of the repository).

What each protects from, said plainly: they stop an agent that is confused or follows a hostile file by the documented way. None stops a shell that sets out to imitate the person.

### 7. Cases it has to pass

From this user's own projects. Each is tried by hand at the end, and has a test where a program can tell.

| Case | What must happen |
|---|---|
| A repository where the team works on `main`, with no worktrees | Asked in one question. The plan says "all members in the project's folder, on main", the saved team has `worktrees: false`, and the instructions agree with it |
| Instructions for the lead | They never give the lead work that rein's own lead persona refuses, such as committing. The skill gets that list from `rein setup facts`, which reads it from the persona. The person is told who does it instead |
| `.rein/personas` and the instructions shared with a colleague by git | Asked as "share with who clones this repository?". The plan names each file git will see. rein commits only on a choice of its own on that screen (section 9). The colleague's first `rein` finds the project set up |
| A team already running | The plan holds only what changes. The lead is told to type `/restart`; what needs a stopped team is said apart, with its command |
| The same, on native Windows with the lead in a plain terminal | `/restart`, one screen, the same conversation. `/exit` alone with a draft that waits does the same |
| A machine with only Claude Code | In a clean container: from the two lines to a team at work, counting what is typed. The aim is four things besides the answers: the two lines, `/exit` and `rein` |

### 8. Installing what is missing

The skill's first step needs no rein. It runs one script of its own, `check.sh`, which only reads: the system and distribution, Node and its version, npm, git, tmux, rein, Claude Code, a version manager (nvm, fnm, volta, mise, asdf, Homebrew), and whether the project pins a Node version. Claude shows it as one list:

```text
  Node 20.11     too old: rein needs 26.15 or later. This project uses 20 (.nvmrc)
  git 2.43       ok
  tmux           missing: a team needs it, a single session does not
  rein           missing
```

- **`check.sh` opens nothing.** On a Mac without the developer tools `git` is a stand-in that opens a window, so the script asks `xcode-select -p` first.
- **git's name and e-mail,** without which the first commit fails. The check says only that one is missing, never what is there, and gives the two commands with the values left for the person.
- **`check.sh` starts from the home folder,** because version managers read files of the project they are in. The project's pin (`.nvmrc`) is read as text: only `[0-9A-Za-z.*/-]`, at most 40 characters.
- **The commands are rein's, not the model's.** A second script, `install.sh`, holds the table: what is missing, by system and by manager. `install.sh --show <row>` prints the exact command and one sentence on what it changes, and `install.sh <row>` prints the command again, then runs it, from the home folder. The prompt of Claude Code shows only the name of the row, and the question before it comes through the model, so this line is what the person can trust. A row that is not in the table is refused. So the model gives the name of a row and never writes the command. With no row for a system, it gives the page of the maker and waits. No row runs a script piped from the network.
- **One yes for each thing,** in the question box, with the command in it. In `default` mode Claude Code asks again before running it: these commands are not in `allowed-tools`.
- **Nothing with `sudo`.** For what needs it (tmux or git from the distribution) the person gets the line for a terminal of theirs. It is the one case left where another terminal is needed. On a machine with no tmux and no `sudo`, a single session works at once.
- **The Node of other projects is not touched.**

| Found | What it proposes | What changes |
|---|---|---|
| Linux or macOS with no Node, an older one, or one that a manager gives (nvm, fnm, volta, mise, asdf) | `rein-own-node`: one exact version of the official archive, checked against the SHA-256 in rein's table, in `~/.local/share/rein-node`, with rein in it, and a small `~/.local/bin/rein` that starts it | nothing outside the home folder, and no other Node |
| A Node of the whole machine that is new enough | `rein-npm` | npm's global folder, or `~/.local` when that one is not the person's |
| Native Windows | `winget install OpenJS.NodeJS` when there is no Node; with an older one, it says that this replaces it, and asks | the Node of the whole machine |

- **One way for every manager, and not one for each.** An earlier version of this section used each manager's own command, with a small `rein` that started the right Node anyway. A Node for rein alone gives the same result with one path to test, and a project that asks for Node 20 cannot hide rein. The cost: about 240 MB, and an update of that Node comes with rein's, not with the manager.
- **`libatomic`:** the official Node of Linux needs this small library, and Debian, Ubuntu and Fedora can come without it (seen in containers). `check.sh` looks for it, and it has a row.
- **The Node of rein is last in the path** of what rein starts, so that a hook which runs `node` finds one where there is no other, and never this one in place of the project's.
- **What rein-own-node installed before stays** after an update of Node: a session that is open may be running on it. The person deletes old ones.
- **The checksum is in rein's release, not fetched.** One from the archive's own site finds only a broken download. Whoever changes the version checks the signature of `SHASUMS256.txt` against the release keys that the README of `nodejs/node` lists (done for 26.15.1 by security-01). With the version and the hash of each system in the table, the trust is in rein's release, where it already is, and no signature is needed. The cost: the table is updated by hand at a release.
- The archive is unpacked in a new folder, started once, and renamed when whole. npm installs rein with `--ignore-scripts`. `~/.local/bin/rein` is never written over a file or a link that rein did not make.
- **rein:** `npm install -g @jnerytech/rein@<version>`, the version of the plugin. When the global folder is not the person's, `--prefix ~/.local`, never `sudo` and never a change of npm's settings.
- **An old rein:** it proposes the update. With a team running it says which, and to stop it first.
- **A command not on the path yet:** the last message gives the line that works in a new terminal, and in this one.

**When the plugin and rein have different versions.**

- The plugin's version is the release's, set by the release and checked by a test, because Claude Code updates a plugin by that number.
- The two speak through `rein setup facts` and `save`. `facts` answers with the number of that contract, today 1, and the skill says which it knows. The same number: any two versions work together.
- rein too old to know `setup`, or with a lower number: the skill proposes the update of rein. A higher number: it proposes `claude plugin update rein@jnerytech`. It never goes on by guessing.
- When rein opens the skill, it is always its own.

**From npm to the plugin.** The first time `rein` opens after an install, in a terminal, it offers once: "Have /rein:setup in every Claude Code session?" A yes runs `claude plugin marketplace add` and `claude plugin install`, shown first. Nothing runs in npm's install script. The answer is kept (the menu has a row for it after a no, and once Claude Code's list of installed plugins no longer has it), and the same screen says how to take it back: `claude plugin uninstall rein@jnerytech`, then `claude plugin marketplace remove jnerytech` for its source.

What this protects from, said plainly: rows called by name make it less likely that the model makes up a command, or takes one from a page. In `default` mode the person's prompt stops another command. In bypass mode nothing does, as in any other session.

### 9. The session does the whole setup (2026-12-30)

The user, after using it in a project of theirs: "acho que tudo deveria ser feito por uma sessão se eu quisesse ao digitar rein" (a session should do all of it, if I want, when I type rein) and "eu queria que tudo ficasse salvo no repo" (I wanted everything saved in the repository). Their files went to `~/.config/rein/projects/<key>/`, they did not notice, and they had to be given two `rein project store` commands to type.

**What the code does today:**

| Gap | Where |
|---|---|
| The Files line is on the screen only when the plan names a place, and says "in rein's private folder" with no path | `src/setup/review.ts`, `fieldLines` |
| `files: repo` without `git` passes, and leaves the files hidden from git; nobody is told | `src/setup/plan.ts`, `checkFiles` |
| A project already "in the repository, in git" counts as no change, so private context that stayed outside is never offered again | `src/setup/apply.ts`, `storageOf` |
| Files already in `.rein/` that a `git: yes` makes visible are named only after they are visible; ADRs that move are counted, not named | `src/project-storage.ts`, `showReinDir`; `src/setup/review.ts`, `powerLines` |
| Private context is not checked for a key before it moves where git sees it. A fact is | `src/project-storage.ts`, `placedMoves` |
| rein's next command speaks English after a setup in Portuguese: the language of the conversation goes with the draft | `src/menu-language.ts` |
| The maintainer always gets `workspace: worktree`, `model: opus` and `effort: medium`, unasked. The screen says it in the words of the file, which tell a person nothing | the skill, section 4; `guides/en/maintainer-outline.md`; `personaFields` in `src/texts/context.ts` |
| Specs in git, texts above the project, a commit, and a team that runs: not in the setup at all | |

**Where the files live: three outcomes, in rein's words.** `facts` gives them in `choices.files`, each with what it means and the exact lines for the plan, so the skill copies and does not explain. The first is the suggestion:

| Outcome | Lines | What it says |
|---|---|---|
| In the repository, in git | `files: repo`, `git: yes`, `specs: yes` | the team, instructions, decisions, specs and reviewed facts go with the code: whoever can read the repository reads them |
| In the project's folder, hidden from git | `files: repo`, `git: no` | only on this machine, in `.rein/`; deleted with the folder, and not in a clone |
| Outside the project | `files: private` | only on this machine, in `~/.config/rein/projects/<key>/`; nothing in the project's folder shows it |

- The first is suggested because it is the one that cannot be lost from sight or with the disk. What it exposes is said in the question and again on the screen.
- Outside a git repository only the third is given.
- `git` becomes required with `files: repo` in a git repository. `specs` (`yes` or `no`) goes only with `git: yes`; left out, it changes nothing. It is written by `setSpecsMode`, after the storage.
- **The Files line is always on the screen,** also when the plan changes nothing there, with the outcome in those words and the real path.
- Task boards, session notes and research reports stay out of git in all three, and the first one says so.
- No new contract number: a skill offers only what `choices` has, so an older rein is never sent `specs`.

**Everything git will see is named before the yes.** That is what the plan writes, what it moves, and what is in `.rein/` already and becomes visible. Two checks run on the content of all of it:

- **A key, or a value of the project's `.env` or `.env.local`** (`heldKey`; `holdsEnvValue` over `envSecretValues`). The rule: rein never makes such a file visible to git, not only never commits it, because the person's next `git add` would take it (security-01). A file that is outside the repository stays outside, as a fact does today, and is named. One that is in `.rein/` already stops the change: the screen says the file and the line, never the value, and that the plan can be applied once it is taken out. The same holds for `rein project store`, for `--no-gitignore` and for `--specs tracked`. What git sees already is not touched.
- **`save` looks for keys only, and the values of `.env` are looked for on the screen,** where a person answers. A session is kept from `.env` (ADR 0037), and a refusal by `save`, which runs with no prompt, would tell it whether a guess is right. A `rein project store` that a session runs looks for keys only too, for the same reason.
- **Something personal** (`personalLines`): the file, the line and what it is, above the answers. Said, not refused.

**Texts above the project.** An isolated session does not read a `CLAUDE.md`, an `AGENTS.md` or rules in a folder above (ADR 0036). `facts` names them in `isolation.above`, from the list that a start already says (`textsAbove`), names only. The skill reads them, for which Claude Code asks the person, and puts what holds for this project in `all`. In the conversation it says which lines came from which file. It leaves out what is about other projects or about the person. rein does not copy such a file by itself, because what is above may belong to another client or employer.

**The screen says what came from outside the project,** in rein's words and not in the session's, since the session is what may be confused (security-01). For each planned text that git will see, rein reads the files above the project and the person's own `CLAUDE.md` and rules itself, isolated or not, through no link and up to 64 KB each. It compares lines without their list marks, capitals and repeated spaces, from 20 characters:

- Above the answers: "! all.md, lines 3 and 5: the same as in ~/work/CLAUDE.md, outside this project."
- When there is such a file, with or without equal lines: "Claude may also have put it in other words, which rein cannot see." A file rein could not read is named.
- It is said and not refused: bringing them in is what the person asked for.

**The commit is a choice on rein's screen, not a part of the plan.** So the model neither asks about it nor decides it:

```text
  ! Git will see 4 files: .rein/config.json, .rein/personas/en/all.md, ...

  What do you want to do?
    Apply it and start the team
    Apply it, commit these 4 files on main, and start the team
    Change it with Claude
    Delete it
  > Decide later
```

- **What goes in:** the files named above it, by name (`git add -- <files>`, then `git commit --only -- <files>`, with `--literal-pathspecs` and no `-f`). What the person has staged stays staged and out of the commit (tried with git 2.43, also as the first commit of a repository).
- **What stays out, and is said:** a file that got a key or a value of `.env` after the screen; one that is a link, not plain text, or too long to check; one that git tracks and that had uncommitted changes before the plan, since those are not on this screen. With a `.env` that rein cannot read, there is no commit. The content is checked again right before `git add`.
- **A file of instructions that git does not have yet and that the plan rewrites is shown whole,** not as a difference.
- **When the row is not there,** a line says why: no branch checked out, a merge or a rebase under way, no name or e-mail for git, or a session in a worktree, whose files are in two folders.
- **It is an ordinary commit of the person's:** their hooks and their signature run, with `--no-verify` never passed, because a hook may be what looks for keys. Message: "Set up rein for this project". rein never pushes.
- **Two minutes at most, then git is asked to end (SIGTERM), and killed only if it does not.** `runGit` kills at once, and tried here that leaves `.git/index.lock`, which stops every later git command of the person's; with SIGTERM git removes it. If a lock of this commit is still there, as may happen on Windows, the screen names the file.
- A hook can add files to the commit (tried). So rein reads the names that went in, and says any that is not on its list.
- It comes after everything is written and before the team starts, because the members' worktrees are made from the last commit. If git refuses, the files stay written, what rein added is taken out of the index, git's reason is shown, and the start goes on.
- After a "no" to moving private files, only the others are committed.

**Changing a project that is set up.** "Move everything into the repository" is the three lines of the first outcome, saved by the session, and one screen.

- The private context does not go with that yes alone. The second question of section 4 stays, starting on "leave them private": it may be private on purpose, and the model may have misunderstood. It now comes also where the project is already in git and private files are left outside.
- A saved team in the person's own folder does not move, because it may serve other projects. `facts` says where each team is saved and gives its lines for a plan, so the session drafts it again and it is saved in the repository. The old one stays, and the screen says so.
- What the person brings for themselves alone (`for: me`), preferences and records never move.
- **With a team running,** the screen shows the whole plan and says "Stops app-build first. Its conversations stay; to go on: rein team resume app-build". The team is stopped only after the yes, by the function of `rein team stop`. Then the plan is read again: if something changed meanwhile, the screen comes back. "Decide later" stops nothing. After a stop, the line to resume that team is always said: also when a step fails, when git refuses the commit or takes too long, and when the yes starts another team.
- That is only for `rein` and `rein setup`. In a `/restart` and in `rein team resume`, a team that stands in the way is said, as today: a restart cannot stop the team it is about to open.

**The maintainer's file says nothing the person was not told.** The user saw `worktree` in theirs, beside "commit straight on main", and had not chosen it.

- **Where it works in a team follows how the project uses git,** as its text does: `workspace: main` where it commits on the main branch, `worktree` where it works by branch and pull request. With `main` it shares the person's folder with whoever else works there; that is what committing on main means. Alone it is always in the person's folder.
- **The question about a maintainer says it in half a line,** with the model and the effort, for example: "In a team it would work in your folder; it uses opus at medium effort". No question more: the person can answer with another value.
- **The screen says it in plain words,** in place of the list of fields: "In a team, it works in your folder. Alone, always there. Model opus, effort medium." or "in a folder of its own (git worktree)". A cost level of its own (`tier-…`) is said too. The review of `rein context new` and `rein persona new` uses the same text for every persona file, with "the default" where the file names none.
- **The screen also says what it asks first,** as that review does (`askBeforeSection`): a file with no `## Ask the user before` gets the same warning. The setup's screen lacks it today.
- `rein context new` and `rein persona new` follow the guide, so the rule and the half line go there, and "write `workspace: worktree` without asking" and "do not present it" leave it. ADR 0015, section 7, has a note.
- A maintainer that exists is not changed by an update of rein. A setup that rewrites it applies the rule.

**rein goes on in the language of the setup.** When a plan is applied, rein keeps its `conversation` as the language of its own screens for this person. ADR 0009, note of 2026-12-30, has the rule and how to change it.

**Not done:** a file by file choice of what to commit; a commit of files that a plan did not touch; a push; moving out of git with a commit of the removal.

## Alternatives considered

- **A panel for the yes (option A):** worth about as much as a question in the terminal, but with a running writer and more to attack. It can be added later for preferences and facts, where little is lost, if `/restart` proves too much for one line.
- **`$.ui.ask` for the yes:** a project's hook answers it with nothing on the screen. Never for a consent.
- **The skill writes the files, and rein reviews them after, as today:** an unreviewed file is live until the review.
- **`rein setup apply --yes` for the skill:** a documented way for any shell to approve its own instructions.
- **Extend the persona-creator session instead of a skill:** it needs rein to open it, so it does not serve a plain `claude`. Its instructions on how to write context are reused in the skill.
- **The plan as a tool of a server in the plugin** (tried, and it runs with no prompt): it needs rein installed before the session opens, which is not so for a first install.
- **`commit: yes` as a line of the plan** (section 9): the model would ask, and could write it unasked. A row on the screen is the person's own key press, and adds nothing to the skill.
- **rein asks where the files live on its own screen, and the skill does not:** the answer changes what the session drafts and where, so it would come too late.
- **A temporary index and `git commit-tree`:** never touches the person's index, but skips their hooks and signature.
- **`curl … | sh` for Node or a version manager:** runs text nobody read, and changes the person's shell files.
- **Install a version manager for the person:** one more thing in their shell for every project, to install one program.
- **Skill files copied to `~/.claude/skills`:** they go stale at each release of rein, and rein would write in the person's own folder.

## Consequences

- Easier: one path from install to a team at work; context changes without a second terminal; nothing unreviewed is ever in place.
- Harder: two ways to write context for a while. When this one has proved itself, `rein context new` can become a door to it.
- **Lost:** the setup session of a plain `claude` has none of the isolation of ADR 0015 (default mode, no project settings, a guard on edits). A plain `claude` also loads the hooks and settings of the project, and they can change the draft. It is acceptable because it only drafts: the review is what stands. When rein opens it, it keeps `default` mode and `--setting-sources user`.
- **One-way door:** a commit that is pushed later cannot be taken back from who read it. That is why the names, the keys and what looks personal come before the yes, and rein does not push.
- The plan's format is between two parts of the same version of rein, so it is not a one-way door: another version is refused and drafted again. The names people type and the number of the contract are harder to take back: `/rein:setup`, `/restart`, `rein setup`.
- The repository becomes a place people install from. The entry on `main` says which tag they get, so whoever can push to `main` decides what they run. This is weaker than the npm package, which needs a tag, a commit on `main` and the checks of the release workflow: the entry works at the push, with no check. So the entry pins the commit (`sha`) as well as the tag, since a tag can be moved.

## Implementation plan

Each step ships alone, with both languages and the docs. Tests use a stand-in `claude`.

1. **Try first.** Done on 2026-12-28, see Context.
2. **The plan.** New `src/setup/plan.ts` (check, keep, read, delete), `src/setup/plan-text.ts` (the text a session writes), `src/setup/facts.ts`, `src/setup/command.ts`, `src/cli-commands.ts`, texts. Tests: every refused field, `layer: global`, a hidden character, a link in the way, a plan of another version, nothing else on disk changed by `save`.
3. **The review and the applying.** New `src/setup/review.ts` and `apply.ts`, on `src/context-review.ts`, `src/project-storage.ts` and `saveTeam`. Tests: each answer; a draft written without `save`; a text that imitates a line of rein; a field with no line; a file changed while reading; a failure at each write; a session and a pipe are refused; screens at 80 and 50 columns. **security-01 verifies.**
4. **The skill and the first row.** `mods/rein/` with the skill, `scripts/check.sh` and `scripts/install.sh`, `package.json` (files), `src/interactive.ts`, `src/launch.ts`. The menu asks nothing that the skill asks. By hand: three real projects (empty, small, large), counting questions and minutes. The table was tried in containers on arm64 with rein 0.64.0: Debian and Fedora with nothing, and Debian with nvm and a project on Node 20. Alpine on arm64 has no official archive: it says so and gives the page. Not tried: macOS, Windows, an x64 machine. A test holds that allowing `--show` does not let a run through. **security-01 verifies the table and the script.**
5. **Login and warning without the loop.** `src/team/first-answers.ts`: open Claude Code, then go on. Tests: accepted, refused, closed. Done on 2026-12-29.
6. **`/restart`.** After steps 2 and 3 of lead-background. New `mods/rein-hub/hooks/restart.ts`; `src/team/lead-open.ts`; the lead's prompt in `personas/*/lead.md` and `blocks/*/team-context.md`. Tests: a lead in its own tmux session and one in a plain terminal, the whole way each; `/exit` alone with a draft; no rein waiting; two terminals; a request with nothing to ask, an old one and one through a link; a context file edited outside a review; a lead that is answering. The plain terminal runs on the Windows job too. **security-01 verifies.**
7. **The marketplace file, the offer after npm, and the docs.** `.claude-plugin/marketplace.json`; `.github/workflows/release.yml` and a test keep the plugin's version and `ref` equal to the release's. The `sha` of a release exists only after its commit, so a second commit on `main`, after the tag, moves the entry (devops-01 says how); the offer in `src/interactive.ts`. README and "Get started", both languages, open with the two lines; npm comes second. Last, the whole path in a clean container with a stand-in model, and once with a real one. **security-01 verifies the offer.**

The first seven go in one release (the lead, 2026-12-28).

Section 9, in three commits, after the change of `rein project store` that also moves the project's own personas and returns parts of a message in place of lines (developer-02's; the personas come into the second question as private context does). Each with both languages, `docs/{en,pt-BR}/usage.md` and `project-files.md`:

8. **Where the files live, said and complete.** `src/setup/{plan,plan-text,facts,apply,review}.ts`, `src/project-storage.ts` (the key check on private context; the names of what becomes visible), `src/repo-only.ts` (`textsAbove` exported), `src/texts/setup.ts`, `mods/rein/skills/setup/SKILL.md`. The skill does not grow: `choices.files` takes the place of its text on `files`, `git` and the place question. Tests, in `tests/setup/` and the storage's:
   - each outcome on the screen, in both languages, also when nothing changes there; `files: repo` with no `git` refused; `specs` without `git: yes` refused
   - from outside to git, and from hidden to git: every file that git then sees was named (compare with `git status --porcelain --untracked-files=all`)
   - a project already in git with private context left outside: asked again; a plan that changes nothing there does not stop for a running team
   - a key and a value of `.env` in a planned text, in private context, in a file of `.rein/` that is hidden and in a spec: afterwards `git status --untracked-files=all` shows none of them; the file and line named, the value in no output; `save` says nothing of a value of `.env`
   - a text with a line of a file above, with its marks or capitals changed, and one with none: what the screen says; a file above that is a link
   - `isolation.above` has names and no text, and is empty when the project is not isolated
   - the maintainer (also `guides/en/maintainer-outline.md`, `src/context-review.ts`, `src/texts/context.ts`, `docs/{en,pt-BR}/personas.md`): both places of work, a file that names none, a tier of its own and a file with no list of what it asks first, on the setup's screen and in the other review, in both languages; the word `workspace` is on neither outside the quoted file
   - a team saved outside, drafted again from its lines in `facts`, passes `save`
9. **The commit, and the team that runs.** New `src/setup/commit.ts`; `apply.ts`, `review.ts`, `src/setup-command.ts` (passes the stop), `src/texts/setup.ts`. Tests, on real repositories in a temporary folder:
   - the commit has the named files and no other, with something else staged, which stays staged; as the first commit; a name with a space, an accent and `*`
   - nothing pushed, with a remote that would take it; no `--no-verify`
   - a hook that fails, that hangs (no commit, no lock left, the index as before) and that adds a file; each reason why the row is not there
   - a tracked file with changes of the person's stays out; a file that gets a key between the screen and the commit stays out
   - "later" and "delete" stop no team; a yes stops it once; a team that does not stop leaves the draft whole; `/restart` offers no stop

10. **The language of rein's screens** (ADR 0009, note of 2026-12-30). `src/menu-language.ts`, `src/worktrees-choice.ts` (rein's `config.json`), `src/setup/review.ts` (keeps it after the yes), `src/interactive.ts` (the row in **Project settings**), the team screens that take `run.options.lang`, and the lines of `usage.md` that say rein does not remember a language. Tests: the order; kept only after a yes, and only when the screen was shown in it; not used inside a session, with no terminal, or with `--json`; the first message, the prompt and the launch arguments of a session and of a member are the same with it and without it; a choice in the menu is not replaced by a later setup; nothing in the repository changes.

**security-01 verifies 8 and 9** (what goes into git, the checks, the commit). reviewer-01 reads the code. tester-01 does the user's case by hand on step 9, in an empty home and a scratch project: files outside, a team saved outside and one running, a `CLAUDE.md` above, then `rein`, one session and one screen, with no other command typed.

## Open questions

- Is one yes enough for the whole plan, or one per instructions file as today? Proposed answer: one. The files are new or short, all shown before the question, and "Change it with Claude" changes any of them. (Yes, by the lead, 2026-12-28.)
- Is a limit of 80% of the five hours a good default, when today there is none? Proposed answer: yes, as a question whose first option it is; "no limit" is the next option and stands out on the plan. (Yes, by the lead.)
- May `rein` in a project with no setup put this row first, over the last choice? Proposed answer: yes, until the project has a setup or the person declined once. (Yes, by the lead.)
- Does the skill also load in single sessions with a persona? Proposed answer: yes, it costs one line of the context window. (Yes, by the lead.)
- Which Node for a person with none that serves? Answer: the official archive, for rein alone. Distributions are usually behind the version rein needs, it asks no password, and nobody's Node changes, Homebrew's included.
- Which rules on GitHub protect `main` and the `v*` tags, now that a push reaches people? For the user, through devops-01, who looks at what exists. Proposed answer: no force push on `main`, and nobody moves or deletes a `v*` tag.
- Do the specs go into git with the first outcome? For the user. Proposed answer: yes, it is what "everything" means to who asks for it, and the question says so. In a public repository everybody then reads them.
- Do session notes, research reports and task boards go into git too? For the user. Proposed answer: no. They change all the time, hold drafts and names nobody reviewed, and rein stops using notes that a repository tracks (ADR 0026). What a review kept does go.
