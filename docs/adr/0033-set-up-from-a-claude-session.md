---
id: "0033"
title: Claude asks and drafts the setup, and one screen in the person's terminal applies it
status: proposed
implementation: not-started
date: 2026-12-28
related: ["0003", "0007", "0015", "0017", "0025", "0026", "0027"]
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
- A hook of the project, or another plugin, answers a plugin's question box (`$.ui.ask`) with no dialog on the screen. Neither reached a panel with buttons, in the ways tried.
- The model's own question box looks the same as a plugin's.
- A shell that edits a plugin loaded from a folder has its new code running at the end of the turn, with nobody asked.
- Today's protection is no wall either: a shell that removes `CLAUDECODE` and opens a terminal of its own can accept a waiting preference.

**What was tried** on Claude Code 2.1.358 on Linux, with a stand-in model, an empty home and `default` mode, one run each (2026-12-28):

| Question | Answer |
|---|---|
| Does `claude --plugin-dir <folder> "/rein:setup"` start the skill? | Yes |
| Can the skill's `allowed-tools` let `rein setup facts` and `rein setup save` run with no prompt? | Yes, with the plan as plain text in a quoted here-document. As JSON it asks: "a quote after an opening brace can't be checked" |
| Does any other command still ask? | Yes: `touch` did |
| Are `/restart` and `/leave` free names? | Yes: both are unknown commands without the plugin, and a plugin can register them. `/exit` is refused as built in |
| Can a plugin end its session? | Yes: `$.command.run({ command: 'exit' })` closes it as `/exit` does, with code 0 |
| Does a marketplace entry install from a release tag? | Yes: `git-subdir` with `ref`, from this repository at `v0.63.0`, gave that release's text |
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

**The second door, for somebody who installed rein with npm.** `rein` in the project, and the first row, already selected: "Set up this project with Claude". rein opens Claude Code in this terminal with the skill running, and shows the plan by itself after `/exit`.

Rows 1 and 2 of the table join this path: when Claude Code must be opened for its login or its warning, rein says why, opens it, and goes on by itself after the exit. It still reads whether the warning was accepted, and never answers it.

### 2. The skill

A new plugin, `mods/rein`, with one skill, `setup`; its description starts with "rein:". A plugin's skill is named after it, so it is `/rein:setup` everywhere. rein loads the folder with `--plugin-dir` in the setup session, in single sessions and in the lead's, never in a member's. A marketplace file in the repository serves the plain `claude`, and installs from a release tag.

The skill holds the conversation, not the rules. The rules are rein's, in two commands:

- **`rein setup facts`** prints as JSON what rein knows: whether this is a git repository, the system, whether tmux is there, context files that exist, saved teams, personas with a line each, languages, tiers, permission modes, where files may live, and the default and reason of each choice. It never prints a key, an address or an account. It writes nothing.
- **`rein setup save`** reads a plan as text on its input, checks it, and keeps it as the project's draft. The text is `key: value` lines, then one `## <name>` section for each file of instructions: it runs with no prompt, and a person can read it in the conversation. A plan with a mistake is refused with what is wrong, so Claude corrects it. It changes nothing else, and says so.

What Claude asks:

| Screen | Questions | Default |
|---|---|---|
| 1 | One session or a team; the language; where files live (in the repository, or only on this machine); may sessions act without asking | what the project suggests; permission is always asked |
| 2, for a team | which roles start; cost level; where members work; a limit on the plan's use | from what the project is; `medium`; own folders in a git repository; 80% of the five hours |

After that, the draft of the project's instructions (`all`, and one per persona only where there is something to say) and, as today, the offer of a maintainer. The reading of the history follows `setup-history`; this ADR does not define it.

**Left out of a plan,** and refused by `save`: profiles, logins, accounts, gateways, proxies, MCP servers, hooks, and any key. They keep their own commands. Somebody who needs them finishes the setup first.

### 3. The plan

One file, `setup/plan.json`, in the project's private folder (`projects/<key>/`), mode 0600, at most 256 KB. `schemaVersion: 1`, every part optional, an unknown field refused:

- `lang`, `storage`, `gitTracked`
- `team`: a `TeamDef` (`src/team/definition.ts`) with a name, checked by `validateTeam`; or `single`: persona, permission, model, effort
- `context`: a list of `{ name, layer, text, base }`, where `base` is the hash of the file the draft started from, or `null`
- `maintainer`: its text and `base`

A part that is absent is not changed. So the same plan is a first setup, or one line of context changed in a running team. A second `save` replaces the draft. A draft is never read by a session as instructions, never committed, and is deleted once applied or refused.

### 4. The review, in the person's terminal

`rein`, `rein setup`, `rein team` and `rein team resume` look for a draft before anything else, and show it:

```text
rein: Claude prepared the setup of my-project. Nothing has changed yet.

  Team        app-build: developer, reviewer
  Language    English
  Cost        medium
  Folders     each member in its own (git worktree)
  Limit       80% of the five hours of your plan
  Files       in the repository, tracked by git

  ! The team acts without asking you first.

  Instructions every session of this project will read:

    all.md (new)
      A web shop in TypeScript. Tests: npm test. Build: npm run build.
      ! Never run npm publish: a tag publishes.

  What do you want to do?
    Apply it and start the team
    Change it with Claude
    Delete it
  > Decide later                     (it stays here, and nothing changes)
```

- **The question is the one of the preferences** (`src/memory/preference-question.ts`): arrows and plain words, starting on "Decide later", so Enter alone changes nothing. Its handling of the keys becomes a part both use.

- **What is on the screen comes from the plan rein checked,** not from what Claude said. The permission mode and "no limit" stand out, because the model may have reported another answer than the person gave.
- **The text of the instructions passes ADR 0015's checks** (`checkText`): hidden characters refused, lines that order something marked `!`, a diff when the file exists. Long text is paged, and the question comes after its end.
- **rein reads the draft once,** asks about that text and writes that text. If a file on disk no longer has the hash of `base`, the screen says so and shows the difference from what is there now.
- One answer serves the whole plan. "Change it" opens the same conversation again. "Decide later" keeps the draft, and the command goes on without it.
- Only in a terminal and outside a session (`refuseContextWrite`), with typed input dropped first. No flag answers it, and there is no `--yes`.
- **Private context that git would see:** when the plan moves files that exist into the repository, rein's present question names them (`planStorage`), after this one. For a new project there is nothing to show.
- **Order of writing:** storage, context, maintainer, saved team, each through the function that does it today, then `markContextSeen`, then the start. The first failure stops it: rein says what was written and what was not, and keeps the draft with what is missing.

This is stronger than today in one point: now an unreviewed file is already in its place while the person reads, and a closed terminal leaves it there.

### 5. A running lead: `/restart`

Rows 4, 5 and 6 need the lead to start again. The process that can do it already exists: the rein that waits in the person's terminal while they are attached (`openLead`).

1. The person types `/restart` in the lead (a command of the hub, description: "rein: open the lead again, same conversation, with what changed"). It runs when the lead's turn is over.
2. The hub writes a request in the run's folder and sends this terminal back, as `/leave` does.
3. The waiting rein sees the request. In the person's terminal it asks what waits: the draft (section 4), preferences and facts. Then it closes the lead, restarts the idle members whose instructions changed, opens the lead with the same conversation, and attaches.

For the person: one command, one screen, and the same conversation again.

- **The lead is closed only after the questions,** and only by the waiting rein. If the person answers "later" to all and nothing else changed, it only attaches again. With no rein waiting (they came by `tmux attach`), the lead goes on, and the next `rein team attach` does it.
- **Questions stay in the person's terminal, before tmux:** ADR 0027's rule holds, and no member can type the answer in a pane.
- **The request carries no content:** a time and nothing more. A member can write one; what it gets is a restart at the person's next detach, with nothing approved.
- **A lead in a plain terminal is a main case, not an exception:** on native Windows every lead is one. The rein that started it is still there, waiting for it to end.
  - `/restart` writes the request and ends the session itself, as `/exit` does (tried). The rein above it finds the request, asks what waits, and opens the lead with the same conversation in the same terminal. For the person it is the same single command as in tmux.
  - `/exit` alone, with a draft that waits, does the same: rein shows the draft before its closing notice. With "Decide later" it closes as today.
- **How the lead uses it.** It drafts a context change with `/rein:setup` or `rein setup save`, then tells the person "type /restart". It never edits a context file. This replaces "open another terminal and run `rein context new`" in its prompt; that command stays.

### 6. What stays in a terminal of its own

- **Raising members, quota or calls (row 7).** `/leave`, the command, `rein team attach`: the same terminal. A question in the panel would ask the session that wants more.
- **Profiles, logins, accounts, gateways (row 9).** Rare, and a key must never be near a conversation.
- **Moving the files of a project whose team is running (row 8).** It changes folders under open sessions.

What each protects from, said plainly: they stop an agent that is confused or follows a hostile file by the documented way. None stops a shell that sets out to imitate the person.

### 7. Cases it has to pass

From this user's own projects. Each is tried by hand at the end, and has a test where a program can tell.

| Case | What must happen |
|---|---|
| A repository where the team works on `main`, with no worktrees | Asked in one question. The plan says "all members in the project's folder, on main", the saved team has `worktrees: false`, and the instructions agree with it |
| Instructions for the lead | They never give the lead work that rein's own lead persona refuses, such as committing. The skill gets that list from `rein setup facts`, which reads it from the persona. The person is told who does it instead |
| `.rein/personas` and the instructions shared with a colleague by git | Asked as "share with who clones this repository?". The plan names each file git will see. rein commits nothing, and says which files to commit. The colleague's first `rein` finds the project set up |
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

- **The commands are rein's, not the model's.** The plugin holds a table: what is missing, by system and by manager, gives the exact command and one sentence on what it changes. The skill uses only that table. With no row for a system, it gives the page of the maker and waits. It never runs a script piped from the network.
- **One yes for each thing,** in the question box, with the command in it. In `default` mode Claude Code asks again before running it: these commands are not in `allowed-tools`.
- **Nothing with `sudo`.** For what needs it (tmux or git from the distribution) the person gets the line for a terminal of theirs. It is the one case left where another terminal is needed. On a machine with no tmux and no `sudo`, a single session works at once.
- **The Node of other projects is not touched.**

| Found | What it proposes | What changes |
|---|---|---|
| nvm, fnm, asdf | install Node 26 beside the others, and rein in it | not the default version, nor the project's. As these keep global programs per version, a small `rein` in `~/.local/bin` starts it with its own Node |
| volta, mise | rein as a tool with its own Node 26 | nothing else |
| Homebrew, no manager | `brew install node` when there is no Node; else as for no manager | says that it is the Node of the whole machine |
| no manager, Linux or macOS | the official archive, checked against its published SHA-256, in `~/.local/share`, and `rein` in `~/.local/bin` | nothing outside the home folder |
| native Windows | `winget install OpenJS.NodeJS` when there is no Node; with an older one, it says that this replaces it, and asks | the Node of the whole machine |

- **rein:** `npm install -g @jnerytech/rein@<version>`. When the global folder is not the person's, `--prefix ~/.local`, never `sudo` and never a change of npm's settings.
- **An old rein:** it proposes the update. With a team running it says which, and to stop it first.
- **A command not on the path yet:** the last message gives the line that works in a new terminal, and in this one.

**When the plugin and rein have different versions.**

- The plugin's version is the release's, set by the release and checked by a test, because Claude Code updates a plugin by that number.
- The two speak through `rein setup facts` and `save`. `facts` answers with the number of that contract, today 1, and the skill says which it knows. The same number: any two versions work together.
- rein too old to know `setup`, or with a lower number: the skill proposes the update of rein. A higher number: it proposes `claude plugin update rein@jnerytech`. It never goes on by guessing.
- When rein opens the skill, it is always its own.

**From npm to the plugin.** The first time `rein` opens after an install, in a terminal, it offers once: "Have /rein:setup in every Claude Code session?" A yes runs `claude plugin marketplace add` and `claude plugin install`, shown first. Nothing runs in npm's install script. The answer is kept, and the same screen says how to take it back: `claude plugin uninstall rein@jnerytech`.

What this protects from, said plainly: a fixed table and a checksum stop a model that makes up a command, and a page that tells it to run another. They do not stop a session in bypass mode from running anything, as in any other session.

## Alternatives considered

- **A panel for the yes (option A):** worth about as much as a question in the terminal, but with a running writer and more to attack. It can be added later for preferences and facts, where little is lost, if `/restart` proves too much for one line.
- **`$.ui.ask` for the yes:** a project's hook answers it with nothing on the screen. Never for a consent.
- **The skill writes the files, and rein reviews them after, as today:** an unreviewed file is live until the review.
- **`rein setup apply --yes` for the skill:** a documented way for any shell to approve its own instructions.
- **Extend the persona-creator session instead of a skill:** it needs rein to open it, so it does not serve a plain `claude`. Its instructions on how to write context are reused in the skill.
- **The plan as a tool of a server in the plugin** (tried, and it runs with no prompt): it needs rein installed before the session opens, which is not so for a first install.
- **`curl … | sh` for Node or a version manager:** runs text nobody read, and changes the person's shell files.
- **Install a version manager for the person:** one more thing in their shell for every project, to install one program.
- **Skill files copied to `~/.claude/skills`:** they go stale at each release of rein, and rein would write in the person's own folder.

## Consequences

- Easier: one path from install to a team at work; context changes without a second terminal; nothing unreviewed is ever in place.
- Harder: two ways to write context for a while. When this one has proved itself, `rein context new` can become a door to it.
- **Lost:** the setup session of a plain `claude` has none of the isolation of ADR 0015 (default mode, no project settings, a guard on edits). It is acceptable because it only drafts. When rein opens it, it keeps `default` mode and `--setting-sources user`.
- The plan's format is between two parts of the same version of rein, so it is not a one-way door: another version is refused and drafted again. The names people type and the number of the contract are harder to take back: `/rein:setup`, `/restart`, `rein setup`.
- The repository becomes a place people install from. The entry on `main` says which tag they get, so whoever can push to `main` decides what they run, as with the npm package.

## Implementation plan

Each step ships alone, with both languages and the docs. Tests use a stand-in `claude`.

1. **Try first.** Done on 2026-12-28, see Context. Left for step 4: the small `rein` starter with each manager.
2. **The plan.** New `src/setup/plan.ts` (read, check, keep, delete), `src/setup/facts.ts`, `src/setup/command.ts`, `src/cli-commands.ts`, texts. Tests: every refused field, a hidden character, a wrong `base`, a link in the way, a plan of another version, nothing else on disk changed by `save`.
3. **The review and the applying.** New `src/setup/review.ts` and `apply.ts`, on `src/context-review.ts`, `src/project-storage.ts` and `saveTeam`. Tests: each answer; a file changed while reading; a failure at each write; a session and a pipe are refused; screens at 80 and 50 columns. **security-01 verifies.**
4. **The skill and the first row.** `mods/rein/` with the skill, `check.sh` and the table of commands, `package.json` (files), `src/interactive.ts`, `src/launch.ts`. The menu asks nothing that the skill asks. By hand: three real projects (empty, small, large), counting questions and minutes. The table is tried in containers: Debian and Fedora with nothing, one with nvm and a project on Node 20, one with volta. **security-01 verifies the table and the script.**
5. **Login and warning without the loop.** `src/team/start-checks.ts`: open Claude Code, then go on. Tests: accepted, refused, closed.
6. **`/restart`.** After steps 2 and 3 of lead-background. New `mods/rein-hub/hooks/restart.ts`; `src/team/lead-open.ts`; the lead's prompt in `personas/*/lead.md` and `blocks/*/team-context.md`. Tests: a lead in its own tmux session and one in a plain terminal, the whole way each; `/exit` alone with a draft; no rein waiting; two terminals; a request with nothing to ask; a lead that is answering. The plain terminal runs on the Windows job too. **security-01 verifies.**
7. **The marketplace file, the offer after npm, and the docs.** `.claude-plugin/marketplace.json`; `.github/workflows/release.yml` and a test keep its `ref` and the plugin's version equal to the release's; the offer in `src/interactive.ts`. README and "Get started", both languages, open with the two lines; npm comes second. Last, the whole path in a clean container with a stand-in model, and once with a real one. **security-01 verifies the offer.**

All seven go in one release (the lead, 2026-12-28).

## Open questions

- Is one yes enough for the whole plan, or one per instructions file as today? Proposed answer: one. The files are new or short, all shown before the question, and "Change it with Claude" changes any of them. (Yes, by the lead, 2026-12-28.)
- Is a limit of 80% of the five hours a good default, when today there is none? Proposed answer: yes, as a question whose first option it is; "no limit" is the next option and stands out on the plan. (Yes, by the lead.)
- May `rein` in a project with no setup put this row first, over the last choice? Proposed answer: yes, until the project has a setup or the person declined once. (Yes, by the lead.)
- Does the skill also load in single sessions with a persona? Proposed answer: yes, it costs one line of the context window. (Yes, by the lead.)
- Which Node for a person with none and no manager: the official archive in their home, or the distribution's with `sudo`? Proposed answer: the archive. Distributions are usually behind the version rein needs, and it asks no password.
- Is Homebrew's Node a surprise for other projects? Proposed answer: only when there is no Node at all, and said in the question.
