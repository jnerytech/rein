---
id: "0036"
title: "Sessions start without the person's own setup, and each project has a list of what it brings in"
status: proposed
implementation: partial
date: 2026-12-28
related: ["0003", "0012", "0021", "0025", "0026", "0028", "0033"]
supersedes: []
superseded-by: null
refs: ["src/repo-only.ts", "src/start-notice.ts", "src/launch.ts", "src/context.ts", "src/project.ts", "src/solo-command.ts", "src/team/session-args.ts", "src/team/repo-only.ts", "src/interactive.ts", "https://code.claude.com/docs/en/settings-reference", "https://code.claude.com/docs/en/mcp"]
---
# ADR 0036: Sessions start without the person's own setup, and each project has a list of what it brings in

## Context

ADR 0028 gave a team or a session an option, `--repo-only`, to leave the person's own things out: skills, agents, plugins, hooks, connectors, MCP servers and CLAUDE.md files. It is off by default and among the advanced things. The user expected it to be on, and learned only by asking that their team loads all of theirs.

On 2026-12-28 the user decided, through the lead: "it should always be repo only, with migration, always isolated", and then "and the possibility of editing". The lead reads the second as: what a project lets in can be seen and changed later, not only at the setup.

**What it costs today.** In ten sessions of this team, each carried about 16,000 tokens of account skills, plugins and connectors, listed again after each compaction: about 5% of the bill (tech-writer-01, `.rein/research/cost-speed-quality-2026-12-28.md`).

**What ADR 0028 built stays the base:** what Claude Code gets, which settings pass, the approval of the repository's servers (its sections 2, 3, 4 and 6). This ADR changes its sections 1, 5 and 7: who asks for it, what of rein's own comes in, and what the person sees.

**What gets in the way of making it the default:**

- A hook of the person's that stops a dangerous command goes quiet. ADR 0028 names it at the start; as a default, in projects already in use and with members that nobody watches, a line is not enough.
- It refuses to start in three cases that a default cannot refuse: the person's own persona; a repository whose `.claude/` is the person's own folder; a permission rule rein cannot rewrite with certainty.
- `--bg` stops working for whoever has saved permission rules: they go in a private file that rein deletes at the end of the session (`filePrefix` in `src/launch.ts`).
- Theme, status line and keys of the person's settings are lost, though no model reads them.

**In two releases,** decided by the lead with security-01 on 2026-12-29: 0.65.0 has isolation as an option in plain sight, with its guards; the next version has the list, its screens and the default, together. The user confirmed the second on 2026-12-29. A guard that lets everything through in silence is what must not happen, so the default comes last. Until it does, what is below holds where `--repo-only` is on.

## Requirements and quality attributes

1. **Isolated by default,** single sessions and teams, with one way out that only the person takes.
2. **No guard goes quiet unseen.** Until the person has decided, their guards work, and one that cannot work is named as not working.
3. **Nothing hangs** where nobody can answer.
4. **One screen, once for each project,** and none where the person has nothing to bring.
5. **What comes in is a list** the person can read and change at any time.
6. **No key in the repository,** and no file of the person's own changed.
7. What a team or a conversation started with, it keeps. A team from before isolation is the exception: it becomes isolated when
   it is resumed (section 2, "Teams from before").

## Options

1. **Isolated by default, and a list for each project of what comes in (chosen).** Nothing new enters by itself, and what a project needs is written down.
2. **Isolated by default, all or nothing for each project.** Much smaller. But whoever needs one skill brings back all 16,000 tokens, and would turn isolation off.
3. **Not isolated, and the setup suggests it.** The present state with a better sign. It is not what the user decided.

## Decision

### 1. What comes in

**What was made for this project comes in. What was made for every project comes in only when the person brings it.**

| Comes in by itself | Stays out until brought |
|---|---|
| The repository, as in ADR 0028 | Skills, agents and commands of the person's |
| rein's instructions, preferences and facts **of this project,** also those kept outside the repository | Plugins, hooks and MCP servers of the person's |
| A persona of the person's that they name, or that their team names | The personal CLAUDE.md and its rules |
| The login, address, permission rules and what else section 3 of ADR 0028 lets pass | rein's instructions for every project |
| Settings that change only what the person sees (below) | The claude.ai account's skills, plugins and connectors |

- The second row changes ADR 0028, section 5. rein keeps a project's files outside the repository by default (ADR 0007), so leaving them out would take away the instructions the person wrote for this very project.
- A persona by its name is a choice already made. A persona of the person's that only a repository's team names is still refused: a repository does not choose what of the person's comes in. The run's record keeps the names that came in (`options.ownPersonas`). Once a team runs, only the person's own terminal brings another: a session that asks for one is refused, with the line to give them.
- **Only what the person sees:** `theme`, `statusLine`, `editorMode`, `viewMode`, `verbose`, `prefersReducedMotion`, `spinnerTipsEnabled`, `spinnerVerbs`, `preferredNotifChannel`, `inputNeededNotifEnabled`, `agentPushNotifEnabled`, `awaySummaryEnabled`, from the person's `settings.json` alone, never over a value of the repository's. rein's own status line in a team with a limit stays first. `attribution` passes too: it says what the person signs. `keybindings.json` is not a setting, and Claude Code loads it by itself. `statusLine` runs a command, but it is the person's, from their own file, as today. `language` and `outputStyle` stay out, since a model reads them; rein gives the language.
- A setting that is not on a list stays out, as in ADR 0028.
- **Note (2026-12-30): Claude Code's own servers, and the switches that turn them off.** The account's skills, plugins and connectors stay out, but Claude Code adds two servers of its own that the list above does not cover: `claude-artifacts` (with a claude.ai login; it reads, publishes and deletes the account's artifacts) and `ide` (in the terminal of VS Code or JetBrains; it runs code and reads diagnostics). `--strict-mcp-config` and `disableClaudeAiConnectors` do not remove them (the first is documented not to). They are not turned off by default: that would be a one-way door, since a `true` in the repository would not turn them back on, so rein would need an option of its own, and these are Claude Code's features, not the person's setup the isolation promises to leave out. Instead the switches that only turn them off pass from the person's own settings, as a guard does: `enableArtifact: false` and `disableArtifact: true` (keys), `CLAUDE_CODE_DISABLE_ARTIFACT` when on and `CLAUDE_CODE_AUTO_CONNECT_IDE` when off (env). A value that turns a feature on is never passed, so a repository cannot switch one back on. In `src/repo-only.ts`: the keys in `RESTRICTS`, the variables in `TURNS_OFF`. The account's `deniedMcpServers` already passes and removes either server by name.

### 2. The way out

- **`--with-my-setup`** for one start, and **"Not isolated"** in the project's settings in the menu, kept beside the list of section 3, so that another repository cloned to the same place does not inherit it. `src/isolation.ts` decides, once, for every kind of start. That choice is changed only from the person's terminal, with no session around it. It is the behaviour before this ADR. `--repo-only` and `repoOnly` in a team's file end, with no other name for them. A file from before that has the field still starts, with no question: `true` is what it gets anyway, and with `false` a line says that it no longer brings the person's setup in, since the setup wrote `false` for people who were never asked. A file cannot turn isolation off, whoever wrote it.
- **`rein --plain` is not isolated.** It is Claude Code as the person has it, with nothing of rein's.
- **It is fixed at the start.** The run's record keeps it (`options.repoOnly`, whose name stays inside the code), and resume, add, restart and the automatic resume follow it. A team's record without it is from before, and section "Teams from before" below says what a resume does with it. `--with-my-setup` at the resume of an isolated conversation is refused. A conversation that rein did not record as isolated is resumed as it began too, and one line says so: what came from outside is in it already. Where rein cannot tell how it was opened, as for one picked in Claude Code's own list, it is resumed with the person's setup, and a line says so: a conversation from before this version must not lose its tools half way. `--last`, `--continue`, `--resume <id>` and rein's menu do know.
- **Where isolation cannot be:** in a folder whose `.claude/` is the person's own Claude Code folder, the session starts not isolated and says why. Where `.claude` is a link that leads there, the start is refused, with `--with-my-setup` as the way on: a repository can hold such a link, and does not decide.
- **No link into the person's folders:** the same refusal, naming the file, where something the session loads from its project (`.claude` with all in it, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.mcp.json`, also in a folder below that git tracks) leads by a link into the person's Claude Code or rein folders (`src/project-links.ts`). Tried with Claude Code 2.1.358: it follows one for `settings.json`, a skill, an agent, a command, `CLAUDE.md` and `AGENTS.md`, and rein said that the setup stayed out. The person's own files may be links too, as to a folder of dotfiles: what they lead to counts as theirs, and so does a link that only passes through their folders. A link inside the repository, or to another folder of the person's, goes on as before. Not seen: a link inside a submodule, which a new worktree does not check out but a person or a member can; one that comes after the start; and one in a folder below when git takes over five seconds.
- **A permission rule that rein cannot rewrite** still stops the start and names the rule, with `--with-my-setup` as the way on. It is rare, and the other choice is a protection that matches nothing.
- **On Windows the settings of every isolated session go in a private file,** as those with a guard do everywhere. A command line takes 32,767 characters there, and the rules, each with a path, took a member to 35,044 with long folders and an accent in one (`tests/team/windows-length.test.ts`). The price is that such a session cannot be sent to the background once it runs, since rein deletes the file when it ends; `--bg` at the start works.
- **`--bg` works in an isolated session** (step 7; trials below). What is a string of the person's still goes in a private file. For a `--bg` start the file stays, in rein's state folder with mode 0600, while a job of Claude Code names it: Claude Code reads it again each time it starts the session over, and does not start the session where it is gone. A later start of rein deletes the files that no job names (`src/background-files.ts`). The job also tells the conversation's id, which is recorded as isolated. One thing stays refused: a start with the permission checks off, which is a persona's default. Claude Code takes the yes to its warning from the settings it reads, and an isolated session reads none of the person's. rein never changes a permission mode on its own (the lead, 2026-12-29), so the refusal gives each way on as a whole command built from what was typed: with `--safe`, with `--mode acceptEdits`, and without `--repo-only` (`--with-my-setup` from step 8). It says that in the background a question waits until the person opens the session. No command is shown where the line typed may hold a key or has `--settings`. Two limits: no deny rule keeps a session from reading rein's state folder, and a session started over after rein or Node moved has hooks that point where nothing is, which Claude Code lets pass. `--tmux` stays refused, and `/bg` stays off in a session whose files rein deletes.

#### Teams from before

On 2026-12-29 the user asked that a team they already have comes back isolated after the update. So `rein team resume` decides for a team whose record holds no decision, **once and for the whole team**. The conversations go on.

**What the record says.** Up to 0.66.0, rein wrote `options.repoOnly` only when it was `true`. A team of 0.65.0 that was never asked, one whose setup or menu had the option off, and one of 0.66.0 started with `--with-my-setup` have the same record, and nothing kept beside it tells them apart for certain. So:

- Every start now writes the field: `true` when isolated, `false` when not, whatever the reason. **No field means that nobody decided.** An older rein reads `false` as it reads no field, so the record's version stays.
- A team of 0.66.0 started with `--with-my-setup` is taken as undecided too. The choice could be made only by typing the option in that one version, and the way back below returns it. The lead accepted this on 2026-12-29, and the docs say plainly that such a team is converted once. Going by the date of the start was looked at: it would leave out every team that somebody starts with 0.65.0 from now on and updates later, which are the teams this is for.

| The record | `rein team resume` | With `--with-my-setup` |
|---|---|---|
| No field, nobody of the team up | Isolated, unless the project is set to "Not isolated" or its `.claude/` is the person's own folder. Writes the answer | The person's setup, written as `false` |
| No field, somebody up | As it began, nothing written. One line says how to isolate it: `rein team stop <run>`, then `rein team resume <run>` | Written as `false`; no session changes |
| `false` | The person's setup | The same |
| `true`, and it began isolated | Isolated | Refused, as today |
| `true`, and it became so at a resume (`options.isolatedLater`) | Isolated | With nobody up, back to the person's setup: `false`, and `isolatedLater` goes. With somebody up, refused, with `rein team stop` as the way |

- **Never half.** A member's process reads the record when it starts, so a changed record with a member still up would give a team of two kinds, and the next `add` or `/restart` would mix it further. "Up" is what `isRunActive` looks at (Claude Code's sessions, also in the team's own folder, and the hosts), with two differences: a team recorded as stopped can have a member that goes on, so the record's stop is not believed; and a session whose program ended while its pane is still there is down, since the resume starts it again. A host that cannot be asked counts as up.
- **Only `rein team resume` and the menu's "Resume a team" decide.** `add`, `refresh`, `set`, `/restart`, `attach` and the automatic resume follow the record and change nothing in it: with no field, the person's setup, as the rest of the team has. The automatic resume runs inside the lead, so somebody is up by definition.
- **With nobody at a terminal,** a resume decides the same, as a start does: guards on, nothing asked, the lines printed. The first resume at a terminal shows the screen of section 5. `--with-my-setup` at a resume is the person's: inside a session (`insideSession`) it is refused. As elsewhere, that is order and no wall.
- **The order.** The decision is made in memory before the screen, and written with the resume's other changes, after the last question and after `requireCanStart` looked at the project's folder and each member's. So a no, Ctrl+C at the screen, a rule that cannot be rewritten, a link into the person's folders, or a warning nobody accepted leaves the team as it was, with `--with-my-setup` as the way on. Under the record's lock, a decision that another resume wrote meanwhile stands. `--print-cmd` says what it would decide and writes nothing.
- **The personas in a conversation go on, and no others.** The person's own that a member or a removed member has are kept in `options.ownPersonas`: their text is in that conversation already. One that the team may only recruit (`dynamic.allow`) is not kept: a repository's team file may have named it, the record does not tell, and in no conversation is its text yet (security-01). It then follows section 1: refused to a session, with the line for the person, whose own `rein team add` in a terminal brings it. Where the person has their own version of one of rein's personas, or of the project's, the session gets rein's or the project's, as at any isolated start, and the start counts it.
- **What it says,** once, before any session starts, under the usual lines on what stays out, so that those lines, however
  long, do not push it off the screen. At a terminal rein waits for Enter after it, since the lead may take the whole screen
  next. The menu's "Resume a team" says beforehand that such a team becomes isolated at this resume:

  > This team began before rein kept your own setup out. From now on all its sessions, with the same conversations, start with the project's setup only. What they read from your setup before is still in those conversations. To go back: `rein team stop <run>`, then `rein team resume <run> --with-my-setup`.

- **What is still in the conversation.** Isolation decides what a session loads from here on. It takes nothing out of a history: the list of the person's skills and agents, their CLAUDE.md, and what a skill or a server answered stay in it, and go to the model with each request, until Claude Code compacts the conversation. The docs say so, and that a new team is the way for whoever wants none of it. The saving of section "Context" comes for such a team only after a compaction too.
- **A member on opencode** (ADR 0021) goes on with its conversation. It never had the person's Claude Code setup, nor rein's instructions for every project, so nothing is taken from it. From then on it gets those instructions where the person brought them, as in section 3, and the screen says so before the answer.
- **Where isolation does not fit:** in a folder whose `.claude/` is the person's own, the resume says so as a start does, writes `false` and goes on.
- **The way back is kept.** It writes `false`, a decision as any other: no later resume converts the team again or asks.
- **It leaves one trace.** The team's conversations were noted as isolated, so one resumed later on its own, with `rein --resume <id>`, is isolated. The team itself goes by its record.
- **Single conversations stay as they began** (`--last`, `--continue`, `--resume <id>`). The user asked about teams. A team is one thing with a record and a stop, where the change can be said, made whole and taken back; of a conversation from before, rein has no record that tells it from one of Claude Code's own, and the person who goes on with yesterday's work would lose a tool in the middle of it. Every new one is isolated anyway.

**Note (2026-12-30): at a terminal, a later start says only what changed.** The user found some twenty-five lines at every
start too much. It narrows what section 4 says, "every start names them", for guards that are on: without a terminal it
stays as written; at a terminal they are named when they are new.

- **Where:** stdin and stderr are terminals, with no `-p` and no `--print-cmd` (`src/start-notice.ts`). Everywhere else a
  start says all of it, every time, and keeps nothing.
- **What it says:** one line for the session; then what the last start of the project did not say, and once each guard it
  named that no longer comes in. A project's first start says all of it.
- **What never goes quiet:** a guard of the person's that does not work, or a hook or plugin in doubt, in one line at every
  start.
- **What it compares with:** hashes of the lines, in `bring/said.json` of the project's private folder, where no session's
  file tool writes. They are written once claude runs, so a start that is refused or cancelled says it all again, and so
  does a file that cannot be believed. A change to one of the values behind a line that reads the same is not seen.
- **The rest is read in `rein bring`,** which shows the whole list, the guards with their reason and the note that this is
  no protection against malicious code.
- The new or changed context and personas are one line, said once, and a repository's persona seen for the first time is
  one of them.

### 3. The list: `rein bring`

For each project rein keeps, in its private folder (mode 0600), a list of what comes in: kind, name, where it came from, for whom, when, and a hash of the original. Nothing in the repository can add to it. The file has the checks of the approvals' store (ADR 0028, section 4), in `src/own-file.ts`: the person's own, no link in its place, not under the checkout. A session's file tools may not write there. Where one fails, the list counts as not answered.

**The list is of one project, not of a path.** A project's key follows its path, so another repository cloned later in the same place would get the old one's things. The list keeps the project's remote and the hash of its first commit, and where one of them differs, or is there and was not, it counts as not answered: guards on, nothing else, and the screen comes again. It is read at each start, so a team that is resumed gets a guard added since.

| Kind | Only me, in this project | Everyone, in the repository |
|---|---|---|
| Skill, agent, command | **a copy** in rein's private folder, given to each session as a plugin folder (`--plugin-dir`) | **a copy** in `.claude/skills`, `agents` or `commands` |
| Personal CLAUDE.md, or a part of it | added to the project's private instructions (`all`) | added to the repository's instructions (`all`) |
| MCP server | **by name:** rein reads the person's own definition at each start and passes it | a definition in `.mcp.json`, each secret as `${NAME}` |
| Plugin, hook | **by name,** read at each start; a plugin as in section 4 | not in this version |
| rein's instructions for every project (a preference is always of one project) | **by name** | not in this version |
| A skill of the claude.ai account | **a copy,** as any skill: Claude Code keeps them on disk, in `skills/synced` of its folder | **a copy,** as any skill |
| The account's plugins | not in this version | not possible |
| The account's connectors | not in this version | not possible |

- **A hook is known by its event and its program,** never by its arguments, where a key can be: `PreToolUse (Bash): ~/bin/check.sh`. That name is the list's; a person reads the script or program and when it runs, with no name of an event (`src/guard-names.ts`). A guard left out that changes afterwards is a new one, and comes in. A skill of the account is a kind of its own, `account-skill`, since the person may have one of the same name.
- **Text is copied, programs are named.** A text often needs a cut to fit the project, and is the project's from then on. A program, its address and its secrets stay in one place, so an update or a new key is not missed, and rein holds no second copy of a secret.
- **Before a copy is written, it can be edited** in the person's editor (`src/editor-command.ts`), and later too. rein shows what it would write, looks for a key, and refuses one for the repository. A folder is copied with its regular files only, 5 MB at most; a link inside it is left out and named.
- **A copy is refused, and nothing written,** for the repository where a file has a key, a name such as `.env`, or a value of the project's `.env`; and for either where something that rein did not bring is in its place, a link is on the way, git leaves the place out, the folder has over 5 MB or 500 files, or the project's instructions would grow past the 64 KB that a session loads. It is checked again after an edit. A key in a copy for the person alone is shown, not refused. The code is `src/bring-copy.ts`, and `src/server-values.ts` for a server.
- **The place is looked at again when it writes.** What somebody wrote there while the draft was open stays, and the copy is refused; a copy of rein's that was changed since goes only as the draft showed it. A copy for everyone takes the place of the person's private one, which is deleted, and no private one is made beside it.
- **rein cannot tell every password of a server.** It knows a value by the name beside it or by its form. A short word with neither, as in `-p word`, stays in the text, so the screen says to check the arguments before it writes.
- **A private copy that the person changed** goes with their changes when it is brought for everyone. The draft names those files.
- **Taking a copy out** deletes it when it is for the person alone. In the repository, or in the project's instructions, it stays, and rein says so.
- **When the original changed,** the list says so, and a start says it once. rein changes nothing by itself: "bring it again" shows the difference.
- **A copied skill has another name for the person:** `/mine:<name>`, as every plugin's. Claude finds it by its description, as before, and `/<name>` alone works too while no other has it.
- **For everyone means published.** No check by looks finds every secret, so rein does not count on one. Of an MCP server, **every** value in `env` and `headers` becomes `${NAME}`; in the arguments and the address, those that look like a secret do. The person sees the whole definition as it will be written, and which variables to set, before a yes. Of a folder: the list of its files, a key check in each, and each line with something personal (ADR 0026, section 3). A key refuses it. The repository's approval question of ADR 0028 then holds for it, for them too.
- **A server of the person's passed by name asks nothing:** it is theirs and they chose it. Where the repository has one of the same name, theirs is used and the other is named.
- **The MCP servers of a plugin stay out** when the plugin comes in, by the same option as the connectors below. The start and the list say so: its skills and hooks come in, its servers do not.
- **An agent copied for the person alone loses three fields,** `hooks`, `mcpServers` and `permissionMode`: Claude Code ignores them in an agent of a plugin. The draft names those it has.
- **The account's skills cannot come in all at once.** They stay out because the session reads no settings of the person's (ADR 0028), and no setting brings them back alone. One by one is also what keeps the 16,000 tokens out.
- **The account's connectors stay out.** `--strict-mcp-config` keeps them out whatever the settings say (tester-01 tried it with a real account: no connector tool with it, 209 without), and it is also what keeps out every server that nobody chose. They cannot be copied. The list says so, with the advice to add the same service as an MCP server of the project.
- **Members get what the project brings,** as the lead does. A member on opencode gets the texts of instructions only, those for every project among them when they were brought.
- **Commands:** `rein bring` shows the list; `rein bring add <kind> <name>` with `--everyone`, `edit`, `remove`. The menu has it as "What comes in from outside" in the project's settings, with the same words. A change is for the sessions that start after it; the list says so, and names `/restart` when a team runs.
- **From a session** the commands that change the list are refused, as for a context file (`refuseContextWrite`). It is order and no wall.

### 4. Guards

**What a guard is.** Every hook of the person's, except on the events that Claude Code documents as having no say: `SessionStart`, `SubagentStart`, `Setup`, `Notification`, `SessionEnd`, `PostCompact`, `PostModelSwitch`, `InstructionsLoaded`, `StopFailure`, `Interrupt`, `CwdChanged`, `DirectoryAdded`, `FileChanged`, `MessageDisplay` and `PermissionDenied`. The other events can block or change something: `PreToolUse` and `PermissionRequest`, but also `UserPromptSubmit`, which can stop a prompt with a password in it, and `PostToolUse`, which can take a secret out of an output. An event rein does not know counts as a guard. So does a plugin that has such a hook, in its own files or in its marketplace's, or whose hooks rein cannot read. Each plugin of the person's in which rein finds none is named as left out, so that a miss is seen. rein's own plugin, `rein@jnerytech`, is not one of them: rein gives `/rein:setup` to single sessions and leads by itself. It is never named, listed or offered. The code is `src/guards.ts`.

- **Until the person has answered for a project, their guards come in,** and every start names them. This holds with a terminal and without: a member, a script and `-p` start with the guards on and wait for nobody. After the answer the list decides, and leaving a guard out is a choice made on a screen that names it.
- **A guard comes with what it needs.** The person's `env` passes too while a guard is in. Three kinds of it do not: the account's variables, which ADR 0028 section 3 handles; every other `CLAUDE_*`, `ANTHROPIC_*` and `REIN_*`, since `CLAUDE_CODE_PLUGIN_DIRS`, for one, brings plugins back; and a name that the repository's settings set too, because what rein passes wins over the repository's, and a value of the person's never loosens one of the repository's (ADR 0028). For the last the start says: "This repository sets NAME, which a guard of yours may read". A guard that says "if the variable is there, check" would else let everything through (security-01 tried one). After the answer the list names the variables that were there, and only those pass; the start names one added since. `--print-cmd`, the log and the run's record show names or a number, never a value.
- **A guard that cannot work is named as not working, and never counted as on:** a hook that calls an MCP server which does not come in (security-01 tried it: the command ran, with no word), a plugin's guard that needs the plugin's own server, a command whose program is not there. The start says: "This guard of yours does NOT work here: <name>, because <reason>". The screen shows it apart, with "bring its server too" where that is what is missing. **A guard that calls a server counts as on only when that server is the person's own, came in by name for them, and can start:** it is not turned off in Claude Code, its program is found, and no list in the settings that hold in the session may stop it. A server of the repository with the same name never decides for a guard of theirs, approved or not, and neither does one they brought for everyone. A guard at an address needs the lists of allowed addresses and variables to let it through. Those lists are in the repository's settings too, and Claude Code then skips the guard with no word (tried). What rein cannot see, such as a server that starts and then fails, or a guard that relies on something a `SessionStart` hook did, is written in the docs.
- **`disableAllHooks: false` passes with the guards,** or a repository with `true` would silence them, as it can today. Where the person's own file has it `true`, they turned their hooks off: no guard passes. With no guard in, this ADR changes nothing about that key: what rein does for its own hook is the same in every session (ADR 0037).
- **Only guards that are surely the person's:** from their `settings.json`, or a `settings.local.json` that passes the check of ADR 0028, section 3. A repository could have written the others: they are named and not run. A `settings.json` that does not parse stops the start, as today.
- **A new guard,** added after the answer, comes in and is named, until the person takes it out of the list. The answer covers what was on the screen.
- A guard may also give text to the model, and ADR 0028 left it out for that. A protection lost weighs more than a text too many.
- **A plugin with a guard comes in whole,** skills included, without its MCP servers. rein passes it as `enabledPlugins` with its `pluginConfigs`, not as a folder: so it keeps its options, its secret ones and its saved data (tried). A plugin from the person's skills folder has no such entry and goes as a folder, `--plugin-dir`; if it declares options, it is named as not working.
- **A plugin is pinned to the source the person trusted.** Its entry goes with the person's own marketplace. Where rein cannot tell that the source is theirs, it passes no such plugin and names it as not working.
- `MessageDisplay` changes only the screen, so its hooks pass as section 1's settings do, for whoever hides a key while sharing the screen. It is not named as a guard.

### 5. The one screen

At the first start of a single session or a team in a project, in a terminal, when the person has something to bring. It serves a new project and the first start after the update alike.

```text
This session starts with the project's setup only.

  Does not work here
      hook  policy-check                the server it uses does not start here

  Comes in, since it protects you
      hook  ~/bin/no-force-push.sh      before each command
  With it, 1 variable of yours passes; see which in "Choose one by one".

  The project names it, but it is out
      server  postgres                  a program with your access

  Stays out
      3 skills, your CLAUDE.md, your instructions to rein
      claude.ai connectors (they do not come into an isolated session)

  What do you bring into this project? It is for you alone.
  To change it later: rein bring
  > Only my guard
    The guard and postgres
    Choose one by one
    Use all that is mine, not isolated
  Esc: decide next time
```

- **Few lines, one question** (the user's taste, the lead's shape of 2026-12-29). Groups apart by a blank line, their titles bold, and a group with nothing is not shown. Each thing on the screen is listed by name; what stays out is counted. Kinds are in the person's language; `hook`, `skill` and `plugin` stay.
- **Enter brings the guards and nothing else.** A repository can write any name in its texts. With the named ones in the first answer, it could have Enter bring a server of the person's, and with it a way from a session that reads this repository to their database. With no guard, the first answer is "Only the project's setup".
- **"The project names it"** comes from rein, with no model: the exact names of the person's servers and plugins in `CLAUDE.md`, the README and the project's instructions.
- **The variables that pass** with a guard, or with a hook or plugin brought before, are counted under its group: any command of the session can read them, and no answer may accept what was not shown. Where only a plugin that the project names would let them pass, the line says so under that group. Their names are in "Choose one by one" and in `rein bring`.
- **With no guard and something brought before,** the first answer is "Only what I brought".
- **"Choose one by one"** is one list to mark, with no confirmation after it, and Esc goes back to the screen. A text marked there is copied for the person alone with no other question, and one unmarked goes with its copy. On a guard it says that unmarked, it stops protecting in this project. It is the only way to bring nothing where there is a guard. The person's instructions to rein for every project are there by persona; file names are only in `rein bring`.
- **With a member on opencode** (ADR 0021), the instructions say that they go to it too, so to its provider.
- **The connectors and a plugin's own servers** do not come into an isolated session, and the screen says so only to a person who has them. Where the connectors are all there is, one line says it once, with no question.
- **The last answer is kept for the project,** as the setting of section 2 is: the next starts there have the whole setup and show no screen. `rein bring` says so, and where to change it. A resume does not offer it: how a conversation started holds, and a team from before has `--with-my-setup`.
- **Esc decides nothing:** guards stay on, the rest stays out, and the next start asks again. Three times at most; then a line names `rein bring`.
- **A terminal too low for it** gets the longest groups printed above the question, whole, and the question says how many are there.
- **With the setup by Claude** (ADR 0033) the screen does not come first. `rein setup facts` gives the names and one line of each thing, never a definition or a secret. The draft has a part `bring`, with the name, the kind and for whom, and why the project needs it, from its texts and its history (`setup-history`). The review shows each as a line, with the guards apart: what it is and where it is from in rein's words, and the reason as "Claude says", since a model wrote it after reading the repository. The plan carries names and no text: a copy is edited after, with `rein bring edit`. The yes to that plan answers this screen.
- **Its place among the questions of a start:** after what Claude Code asks (login, trust, the warning; `src/team/first-answers.ts`), and before a team is saved, the memory's question and the one about the repository's servers. A resume shows it only for an isolated team or conversation, a team that becomes isolated at that resume among them.
- **It adds no question to a start that had the setup.** The whole setup took the person 16 to 30 actions in tester-01's trials of 2026-12-29, so the plan's yes has to answer it.
- No line of the screen or of the plan names an option the person did not type.

### 6. What each start says, and the rest of rein

- **A start says that the person's setup stays out,** and the two ways on, `rein bring` and `--with-my-setup`: whoever comes from an earlier version would miss something and not know why. It says so only to a person who has something of their own, or where a line needs them, as about a guard not brought, a rule or a server. A `CLAUDE.md`, an `AGENTS.md` or rules in a folder above the project are named, since only that folder tells whose they are. The list by name is in `rein bring`.
- `rein team status` and the hub say it only for a team that is **not** isolated.
- **The setup's session** opens as any session of the project, isolated, with its guards.
- **`rein context` and the persona creator** stay as they are. They read the person's settings and none of the repository's (`--setting-sources user`, ADR 0017), so that no permission rule, hook or variable of a repository reaches a session that writes instructions. Isolation reads the repository's, which is the opposite. What they still take from the person is for later.
- **The memory's curator and review, the translations and the notes** already start with no settings of the person's, and do not change.
- **The docs:** `repo-only.md` becomes `isolation.md`, still starting with "not a security sandbox".

### 7. One-way doors

None that cannot be undone. The list is a file of its own that rein can stop reading. Copies in the repository are plain files of Claude Code's. The default itself is hard to flip back once people count on it. A team from before that became isolated has a way back.

## Alternatives considered

- **Guards out, and a line that says so (ADR 0028):** right for an option one asks for, not for a default.
- **Refusing to start until the person has answered about the guards:** a member and a script would stop.
- **Copying MCP servers and hooks too:** a second place with secrets, and a copy that misses updates.
- **Links to the originals in place of copies:** nothing to edit for this project, links need rights on Windows, and an edit would change the person's own file.
- **A file of the list in the repository:** a repository could then ask for things of the person's by name. What everyone needs is written in the repository itself.
- **Looking through the history for the first screen:** hundreds of megabytes at a start. The setup's session does it.
- **A start without `--strict-mcp-config` for whoever brings the connectors or a plugin with servers:** both would come in, and rein could hold the others back with an `allowedMcpServers` of its own. But that list is added to the repository's. When a server and an `allowedMcpServers` that has it were written into the repository during an interactive session, the server started at once, with no question (tried on 2026-12-29 with Claude Code 2.1.358; in `-p` it did not). A session could so give itself a server nobody saw. Who needs them starts that session with `--with-my-setup`.
- **For teams from before: isolate each session as it restarts.** No stop is needed, but for days one team has two kinds of sessions, and what a member can do depends on when it last started.
- **For teams from before: stop the members that are up and start them again at the resume.** It cuts work in progress for a change that can wait for the next stop.
- **For teams from before: ask.** One more question for something the user already answered, and a script has nobody to answer it.
- **Isolation as strict as ADR 0028, with a second, looser level:** two levels to explain, and nobody asked for the strict one since.

## Consequences

- Easier: sessions of a project are alike, cheaper by about 16,000 tokens each here, and what they get from outside can be read in one place.
- Harder: whoever is used to their skills everywhere brings each one, project by project. The screen and the list are what makes that bearable.
- A person with servers in `.mcp.json` answers rein's question about them once more, even when Claude Code's was answered.
- rein now has to keep up with what Claude Code adds to a person's settings. Something new stays out until it is on a list.
- A guard in a form rein does not know, in a place a later Claude Code adds, goes quiet. The check with the real program before each release (ADR 0028, step 6) gets a marked guard of each kind.

## Implementation plan

Each step has both languages, ships alone (8 and 9 go together) and changes nothing for whoever does not turn isolation on, until step 8. security-01 reads the steps marked with *(security)*.

**In 0.65.0:** the trials (table below); the guards, the settings of section 1, and this project's private instructions, preferences and personas; the option in the team's menu, in `/rein:setup` and in the docs.

**The next version:**

1. **rein's own plugin is not named as the person's,** neither as a plugin left out nor by the settings that turn it on. `src/guards.ts`, `src/repo-only.ts`. *Verify:* it alone, and beside another plugin.
2. **The list and what there is to bring** *(security)*. New `src/bring.ts`, the list's file with its checks, and `src/bring-found.ts` with `foundFor(cwd, env)`, which gives each thing of the person's as kind, name, where it is from, one line about it, whether it works here and why not, and whether the original changed. No definition, value or secret is in it, so that the screens and `rein setup facts` can show all of it. *Verify:* a list behind a link, under the checkout, of another user, and one of another repository at the same path; 300 skills add under 100 ms.
3. **The list decides what a session gets** *(security)*. Guards, plugins, servers and rein's instructions by name; the copies as one plugin folder, `mine`, so that a command line on Windows grows by one path however many there are. `src/repo-only.ts`, `src/guards.ts`, `src/launch.ts`, `src/context.ts`, `src/team/session-args.ts`. *Verify:* each kind reaches a lead, a member and a single session; a guard with no answer, with a yes, taken out, added later, with a variable missing, with one the repository sets too, with a `CLAUDE_*` one, with its server brought, from a file in doubt; a list changed before `/restart`; the original gone.
4. **Copies** *(security)*. For the person and for everyone: `src/bring-copy.ts`. One check for keys, `keyLine` of `src/notes.ts`, and for everyone also the values of the project's `.env` (ADR 0037). *Verify:* a key in a copy; every value of `env` and `headers` turned into a variable; a link in a folder; over 5 MB; a file that is there already.
5. **`rein bring` and the menu's list.** `src/bring-command.ts`, `src/args.ts`, `src/interactive.ts`, `src/texts/bring.ts`, help, docs. The list alone needs step 2; `add`, `edit` and `remove` need step 4. *Verify:* the editor closed with no change; refused inside a session; 80 and 50 columns.
6. **The one screen.** `src/bring-screen.ts`, `src/session-project.ts`, `src/team/index.ts`. Needs steps 2 to 5: its rows bring copies, and it names `rein bring`. *Verify:* each answer; Enter alone; Esc three times; nothing to bring; a member, a script and `-p`; a name written by the repository; the order of the questions of a first start.
7. **`--bg`** *(security)*, as section 2 says. Done: the trial held, so it is not refused, but for the permission checks off.
8. **The default** *(security)*, once 1 to 7 are in: `--with-my-setup`, the project's choice, the end of `--repo-only`. The setup's session becomes isolated too (today it is not). `src/args.ts`, `src/solo-command.ts`, `src/menu-command.ts`, `src/setup-command.ts`, `src/team/{repo-only,definition,refresh,resume,menu}.ts`, `mods/rein-hub/`; `rein --plain` stays out by one condition in one place, so that it can change. The docs, `isolation.md` in place of `repo-only.md`, go with it. *Verify:* a team and a conversation from before go on as they were (for a team, until step 10); a folder that is the person's own; the check before a release, with a marked guard of each kind.
9. **The setup's part `bring`.** Needs steps 2, 4 and 6. `src/setup/{facts,plan,plan-text,review,apply}.ts`, the skill. *Verify:* a plan that names what does not exist, or a thing of the repository's; a guard left out is a line above the answers; the screen does not come after the plan's yes.

10. **Teams from before** *(security)*, after 0.66.0, as section 2 says. One commit, or two in this order:
    - **a. Every start writes its decision.** `src/shared/run-record.ts` (`repoOnly?: boolean`, `isolatedLater?: true`), `src/team/run-factory.ts` (`accessOf`), `src/team/repo-only.ts` (`isolatedDef` sets `false` where it deletes the field today). *Verify:* the record of a start that is isolated, with `--with-my-setup`, in a project set to "Not isolated", in the person's own folder, and after "Use all that is mine"; every reader takes `false` as no field; `saveTeam` still leaves it out of a team file.
    - **b. The resume decides.** `decideAtResume(run, withMySetup, catalog, ports)` in `src/team/resume-isolation.ts` gives the run as it goes on and the line to say; it asks `whyNotIsolated` with the run's folder and profile, not the terminal's. `isAnyoneUp`, beside `isRunActive`, in `src/team/run-state.ts`. Called in `src/team/index.ts` before the screen, in `resumeCommand` and in the `resume` of `carryOutChoice`; written by `writeResume` in `src/team/resume.ts`. `--with-my-setup` in `parseResume` (`src/team/args.ts`) and its help (`src/texts/team-help.ts`). Texts in `src/texts/launch.ts`, both languages; those of a start that cannot be isolated say "start a new session or team with --with-my-setup" today, and for such a resume name `rein team resume <run> --with-my-setup`.
    - *Verify*, in `tests/team/repo-only.test.ts`, `resume.test.ts`, `args.test.ts`, `run-state.test.ts` and `quota-resume.test.ts`: each cell of the table; a team that went back is not converted by the next resume; the line has the run's own two commands; a member up with the team recorded as stopped; a member whose pane exited, which does not count as up; the lead open in the team's own Claude Code folder; Ctrl+C at the screen, a no and a refused rule leave the record byte for byte; a member's worktree with a link into the person's folders stops it before anything is written; the persona of a member and of a removed one is kept, and one that only `--allow` names is refused to a session and comes in by the person's own `add`; a team with a member on opencode; `add`, `refresh`, `/restart` and the automatic resume leave a record with no field as it is; `--print-cmd` writes nothing; no terminal; inside a session. By hand, the trial below with the built rein and no edit of the record.
    - **Docs,** same commit, `docs/en` and `docs/pt-BR`: `isolation.md` (the line "A team or a conversation that began with your own setup goes on with it", and "Start with your own setup", with a plain sentence that a team of 0.66.0 started with `--with-my-setup` is converted once, and how to go back), `team-lifecycle.md` ("Resuming a team", its options, and "Updating rein").

Steps 8 and 9 go together because a default without the setup's part asks twice.

**Later:** hooks and plugins for everyone, the account's plugins, a single connector, an edited text inside the plan.

### Trials of step 1

2026-12-29, Claude Code 2.1.358 on Linux, a throwaway home, a fake model, always with `--setting-sources project --no-chrome --strict-mcp-config`. One run each. The guards of `UserPromptSubmit` and `PostToolBatch`, and the repository's `disableAllHooks`, were seen by security-01 too.

| Tried | Result |
|---|---|
| A folder with a skill, an agent and a command, by `--plugin-dir` | All three listed; the skill and the agent run, `/mine:<command>` and `/<skill>` alone too |
| The person's hooks in `--settings` | They run; exit code 2 stops a tool (`PreToolUse`) and a prompt (`UserPromptSubmit`) |
| Exit code 2 on the 15 events of section 4 | Nothing is stopped. Only `SessionStart`, `SessionEnd`, `InstructionsLoaded` and `MessageDisplay` fired; for the other 11 there are the docs |
| A guard that reads a variable of the person's `env` | Empty without the `env`, there with it |
| A guard whose MCP server, or whose program, is not there | The command runs, and nothing is said |
| `disableAllHooks: true` in the repository | The guard is silent; with `false` passed beside it, it stops the command |
| `CLAUDE_CODE_PLUGIN_DIRS` in the `env` passed | Its plugins load |
| An installed plugin's guard, by `--plugin-dir` | Runs, with its options, secret and saved data empty |
| The same by `enabledPlugins` alone | The secret and the data are there, the plain options are not |
| The same with `pluginConfigs` | All there, also where the repository's settings turn the plugin off |
| An MCP server the person signed in to, in `--mcp-config` under its own name | Works with the sign-in Claude Code keeps. Under another name it does not |
| `theme`, `statusLine`, `editorMode` in `--settings` | Applied |
| `keybindings.json` of the person's | Loads with nothing passed |

Not tried: macOS, Windows, a real account; `viewMode`, `verbose` and the other settings of section 1 one by one; a guard in a plugin of the skills folder.

### Trials of step 3

2026-12-29, the built rein with Claude Code 2.1.358 on Linux, a throwaway home, a fake model, `rein --developer --repo-only -p`. The person had a guard, a guard that calls an MCP server (`mcp_tool`), that server, a `SessionStart` hook and a skill. One run each.

| The list | Result |
|---|---|
| No answer | The guard stops the command; nothing else of theirs is there |
| An answer that brings nothing | The command runs |
| The guard | It stops the command |
| The server and the guard that calls it | The server starts, is called, and its answer stops the command |
| The `SessionStart` hook and a copy of the skill | The hook ran, and the skill is listed |

The server's guard again, with the server turned off in Claude Code, denied by the repository's `deniedMcpServers`, or left out of its `allowedMcpServers`; and a guard at an address that the repository's `allowedHttpHookUrls` does not have: each time the command ran, so rein names those guards as not working.

Not tried: an installed plugin by the list; a team.

### Trials of step 4

2026-12-29, as for step 3. The person had a skill, a skill of the account in `skills/synced`, an agent and a command. One run each.

| Copied | What the model was given |
|---|---|
| Nothing | None of the four |
| For the person alone | All four, as `mine:<name>` |
| For everyone | All four, under their own names |

Not tried: an account skill from a real account, a copied server, macOS, Windows.

### Trials of step 7

2026-12-29, Claude Code 2.1.358 on Linux, a throwaway home, a fake model. The session got what rein passes to an isolated one of a persona. The person had a guard (`PreToolUse`), a skill, a `CLAUDE.md` and an MCP server; the repository had `disableAllHooks: true` and a `.env`. One run each.

| Tried | Result |
|---|---|
| `claude --bg` with `--setting-sources project --no-chrome --strict-mcp-config`, `--settings`, `--mcp-config` and `--plugin-dir` | In the first turn, and after `claude stop` and `claude respawn`: the person's guard and rein's password hook both stopped their tool; no skill, `CLAUDE.md` or MCP server of the person's |
| The job's state file | Keeps the flags, the paths of the two files among them |
| The settings file, or the MCP file, deleted before a restart | The session does not start ("Settings file not found"), and sends no request; with the file back it starts |
| `--dangerously-skip-permissions`, with the yes in the person's settings and passed in `--settings` | `--bg` is refused: "requires accepting the disclaimer first". Without `--setting-sources project` it runs |
| The same with `bypassPermissionsModeAccepted` in `.claude.json`, as older Claude Code kept it | Started once; after a restart the mode is ignored and the session asks |
| `--permission-mode acceptEdits` | Runs, and waits at a permission prompt for who attaches |

Not tried: macOS, Windows, a real account, `--mode auto`, a restart by Claude Code's own idle timer.

### Trial for step 10

2026-12-29, Claude Code 2.1.358 on Linux, a throwaway home, a fake model, tool search on. A team of 0.65.0, a lead and a developer, whose conversations used a skill, a plugin's skill, an agent and an MCP server of the person's, the server's tool found by tool search. Then `rein team stop`, `repoOnly: true` written into the record by hand, and `rein team resume` with the build of 23b80850. One run; the lead and the member did the same.

| After the resume | Result |
|---|---|
| The conversations | Both go on, with the whole history, and answer |
| The screen of section 5 | Came first, with the guard and what stays out |
| A call of the server's tool | "No such tool available", and the turn goes on. Claude Code had told the model that the tool is gone. It still sends the tool's definition while the history names it |
| The skill, the agent | "Unknown skill", "Agent type not found", and the turn goes on |
| The person's CLAUDE.md | Its text is still in the history. Claude Code adds "Instructions no longer present", with its path |
| The lists of skills and agents from before | Still in the history |
| The person's guard (`PreToolUse`) | Stops the command, in both sessions |

Not tried: a real model or account, a conversation that was compacted, a member on opencode, a project already answered, macOS, Windows.

### Accepted by the lead

On 2026-12-29, under the user's delegation: the rule of section 1, with the instructions for every project out and named on the screen; `rein --plain` as Claude Code is, for now; guards on with no answer; two releases. The user said "always isolated" and has not seen these four points.

## Open questions

- Does `rein --plain`, and "None" in the menu, stay as Claude Code is? The user said "always". Proposed answer: yes, since it is the name for Claude Code with nothing of rein's. (the user; the lead keeps it as it is until they answer)
