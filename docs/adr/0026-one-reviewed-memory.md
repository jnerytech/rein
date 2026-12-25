---
id: "0026"
title: "One memory for every rein session: candidates, a review with no tools, and an index of what was reviewed"
status: proposed
implementation: not-started
date: 2026-12-25
related: ["0004", "0007", "0009", "0011", "0013", "0015", "0018", "0021", "0022", "0023", "0024", "0025"]
supersedes: []
superseded-by: null
refs: ["https://github.com/jnerytech/harness-research/blob/main/patterns/persistent-memory.md", "src/notes.ts", "src/team/notes.ts", "src/hooks/notes-index.ts", "src/team/session-args.ts", "src/solo-notes.ts", "src/launch.ts", "blocks/en/team-notes.md", "personas/en/lead.md", "https://code.claude.com/docs/en/memory", "https://code.claude.com/docs/en/skills", "https://code.claude.com/docs/en/settings"]
---
# ADR 0026: One memory for every rein session: candidates, a review with no tools, and an index of what was reviewed

## Context

The user wrote a pattern for a project's memory (first link above): one fact for each file, with its origin and a way to check it; sessions write only in an inbox; a reviewer decides; a script does what needs no judgment. The user asked for it in rein:

- every session that rein opens uses rein's memory instead of Claude Code's own, by default;
- it works with skills and hooks, as in the pattern;
- from now on rein installs skills and hooks in the repository it is used in.

**What rein has** (ADR 0023 and 0024, built): `.rein/memory/` in the main checkout, out of git; `write_note` and `rein note`, which know the author from the process; an index that rein writes; a `SessionStart` hook that loads at most 8,000 characters of it, framed as information; a check for keys; locks; rules on who may change what.

**What is missing:** a note does not say where a fact came from, nor when it was last checked. A guess and a confirmed fact look alike. What a session writes reaches every later session with nobody looking. Nothing grows old. And there are two memories: the prompts send the user's preferences to Claude Code's (`blocks/en/team-notes.md`).

**What the pattern itself says it does not know:** that a periodic review improves results is "not demonstrated". It defends the review for hygiene, cost of context and safety.

### Probed on 2026-12-25 (Linux, git 2.43, Claude Code 2.1.358)

| Question | Answer |
|---|---|
| Can git keep a history of `.rein/memory/` with its own folder elsewhere, with the project's git not seeing it? | Yes. `log`, `revert` work, a commit takes about 10 ms, and the notes came back after `git clean -ffdx` |
| Can `claude -p` review with no tool at all, and answer in a fixed format? | Yes: `--tools ""`, `--json-schema`, `--setting-sources ""`, `--strict-mcp-config`, `--disable-slash-commands`. One run with three candidates and Sonnet: 2 seconds, about 0.01 dollar at API prices, and a candidate that held an order was discarded. **One run is not evidence of quality** |

From the docs: a worktree with no `.claude/skills` of its own uses the main checkout's, and one that has its own uses only that. A plugin's skills are always there, as `/plugin:skill`. The protected folder `.claude/` asks before a write in most modes. **Not yet checked by tester-01:** see "Open questions".

## Requirements and quality attributes

In this order:

1. **Safe:** a note approves nothing; what a repository brings is not loaded or run without a yes; no key is stored.
2. **Nothing is lost silently:** the user's present notes, and the rules in them, do not stop working without a word.
3. **Useful with little work:** the user curates nothing note by note.
4. **Cheap:** the index stays at most 8,000 characters (about 2,000 tokens) for each session; a review is one short call.
5. **Simple to use** (ADR 0025): nothing to set up; no new word in the first pages.
6. Works on Linux, macOS and native Windows, with Node only.

## Options

1. **Copy the pattern as it is** into each repository: `memory/`, `memory.sh`, `CLAUDE.md` import, hooks, agent. It is what the user wrote, and works without rein. But it would be a second memory beside `.rein/memory`; the script needs `sh`; the import puts notes where Claude reads instructions; and code from a repository runs at each start on every machine that pulls it.
2. **Keep the notes of today, and only turn Claude Code's memory off.** Small. The facts still have no origin, check or age.
3. **The pattern's life cycle inside the notes that rein has (chosen).** The folder, the writer, the index and the hook stay; candidates, origin, checks, review and history are added. rein's installed code does all that is not judgment.

## Decision

### 1. One memory

```text
.rein/memory/                     # or rein's private folder, as today; out of git
├── MEMORY.md                     # generated: what sessions load
├── rein-cc-01_developer-01.md    # how a session's work is now, and handoffs: as today
├── inbox/                        # candidates: one fact each; never loaded
├── notes/                        # reviewed facts; only a review writes here
└── archive/                      # replaced or no longer true; found by search only
```

- **Two kinds of note, two rules.** *The state of the work* (a session's own note, a handoff) lives for hours, says who wrote it and is loaded at once, as today: a review would come too late. *A fact* (a "subject" of ADR 0023) lasts, so it goes through the inbox.
- **`write_note` and `rein note` stay the only way in.** With a `subject`, they write a candidate. They gain `source` (required), `type` (`decision`, `learning`, `reference`), `paths`, and `check`: a file and a text to find in it. rein still stamps the author and the date; `source` is what the author claims, and is kept as such.
- **All of rein's Claude sessions get the deny rule** that members have on this folder, so no guard script is needed. A shell still gets through: it is order, not a wall.
- **What rein does with no model:** builds the index, checks format, sizes and keys, and marks a fact **"to check"** in the index when its `check` text is gone, a commit touched its `paths` after `verified`, or its age is over the limit (90 days for a learning, 180 for a reference, none for a decision).
- **The subjects there now** become candidates, with `source: written before reviews`. None is deleted.

**What git gave the pattern, and what replaces it.** Out of the project's git there is no `git log -p`, no `git revert` and nothing on another machine.

- **A private history:** rein commits each change of the folder to a git folder of its own, in `~/.config/rein/projects/<key>/memory.git`. It runs none of the project's git hooks and never touches the user's branch. `rein memory log` shows it; `rein memory undo` takes back the last review. It also survives `git clean -ffdx`.
- **Without git installed** there is no history, and the review says so before it starts.
- **Another machine:** `/pause --share` carries notes, as today. For a project that wants its facts in the repository there is a later option, step 6.

### 2. Claude Code's own memory is off, without losing what it holds

- `autoMemoryEnabled: false` in `--settings`, for each team session and each single session with a persona. The user's global settings, colleagues, and `claude` opened without rein do not change. `rein --plain` keeps the native memory: it is the way to get Claude Code with nothing of rein's.
- **The user's preferences get a place of their own.** `write_note` with `type: preference` goes to rein's private folder, `~/.config/rein/projects/<key>/preferences/`, never to the repository. Only a session the user talks to may write one (the lead, or a single session), only for what the user said there, and it tells the user the line it saved. They are loaded first, with their text and not only a title, under "what the user told earlier sessions". They count in the same 8,000 characters, at most 2,000 of them. They approve nothing.
- **The switch is one question for each project that has native notes:** "This project has N notes in Claude Code's memory. Bring them?" *Yes*: `feedback` and `user` notes become preferences, the others candidates; each passes the check for keys; the originals stay where they are. *No*: rein's memory is used and the old notes are not. *Keep Claude Code's memory*: as today. **Until it is answered the native memory stays on, with one line**, so a team resumed with nobody at the terminal does not lose a rule such as "end only your own processes". A project with no native notes is switched with no question.
- The lead's guard then has no folder to let through: the lead writes by `write_note` only.

### 3. The review

- **One call, with no tools:** no file reading, no shell, no network, none of the project's settings, hooks, skills or servers. rein gives it at most 15 candidates, the related notes, and for each `check` whether the text was found and the lines around it. Excerpts come only from files that git tracks in this project, never through a link, so `.env` and keys outside do not reach it.
- **It answers in a fixed format, and rein writes.** For each candidate: discard, create, merge (the exact piece to replace), replace an older note, **already known**, or leave for the user. rein refuses an unknown id, a bad name, a key or a piece that is not in the note; that item stays in the inbox. The author and `source` of a fact are kept, and `verified` changes only when rein's own check passed.
- **It cannot launder.** A fact that reports an approval of the user is to be discarded, and the frame of the index still says that notes approve nothing, reviewed or not.
- **What it costs in quality:** it cannot search the code to learn that a fact is already there. It decides from what rein gives it. This is the price of points 1 and 4, and I accept it.
- **Who pays:** the account and the profile of the session or terminal that asks, so the notes reach no other company. Model: Sonnet. One review at a time for each project, by a lock that a dead process does not hold; none for a team over its quota limit.
- **No commit in the project and no push.** The report goes in the private history and on the screen.
- **Rules and skills:** the review may *suggest* that a costly, repeated lesson becomes a rule, a test or a hook. rein shows the text, and only the user's yes makes it so.

**When it runs.** In the first release: when somebody asks (`rein memory review`, the skill, or a yes to an offer). The offer is one line at a start, and one from the lead when it delivers, once there are 10 candidates, or any older than 14 days. **By itself: not yet.** The gain is not proven, and it would use the user's quota unattended.

**How we would know,** with what rein can count and no extra work of the user (`rein memory status`):

- *already known* outcomes: a fact that was learned again although the memory had it. **The main measure:** it is the repeated correction of the pattern;
- facts "to check", candidates left, and reviews undone.

After a month of use, or four reviews: turn it on by itself if no review had to be undone and *already known* does not grow. If the memory does not help, stop at steps 1 and 2.

### 4. Skills and hooks: from rein, and in the repository

rein needs nothing in the repository for its own sessions. The user asked for the installation, so both are here:

| | From rein at launch (a plugin and `--settings`) | Files in the repository |
|---|---|---|
| Sessions that rein opens | always, in every worktree | a worktree uses the main checkout's skills only when it has none of its own |
| `claude` opened without rein | nothing | works |
| Update and removal | with rein | rein must follow each copy |
| Client's or shared repository | untouched | new files in its changes |

**Recommended:** both, each for what it does well.

- **Always:** rein loads a small plugin of its own, `mods/rein-memory`, with the skills `remember` and `memory-review`, as it loads the hub; and gives its hooks by `--settings`.
- **In the repository, after one yes for each project** (the answer is remembered; `rein memory install` and `uninstall` do it later):
  - `.claude/skills/remember/` and `.claude/skills/memory-review/`: text only, which can be committed. If `rein` is not there, `remember` says that it recorded nothing;
  - the hook entry goes in `.claude/settings.local.json`, which is each person's own and out of git. It calls the installed `rein` by name. **No executable code goes in the repository,** so a pull never brings code that runs by itself;
  - no agent file: the reviewer has no tools and is not a subagent. No `rules/memory` until a rule is accepted.
- **Someone who clones without rein** gets two text files, no hook and no error. With rein, they are asked once.
- **Rules for the files:** rein writes only a file that is not there, or is exactly as rein left it (it keeps each hash in its private record). One that somebody changed, or that has the name already, stays, and rein names it. Links are refused. In `settings.local.json` rein shows the change, joins one entry and keeps the rest; it refuses a file it cannot read as JSON, or one that git would see, and it adds no `allow` rule. An older copy is updated by `rein memory install`, never at a start, so git does not show changes nobody asked for. `uninstall` takes out only what is rein's.
- In a session that rein opened, the repository's hook entry prints nothing, and the plugin is left out where the session's folder has rein's skills. So nothing loads twice.

**This changes what the user asked in one point:** one question for each project, instead of an installation by itself in every repository. The reason is a client's repository, where new files would enter somebody else's changes.

### 5. Members on another program

As in ADR 0023, 1e: they do not read the notes. When they can write (ADR 0021), a fact of theirs is a candidate marked with the program's name, and is never a preference.

### 6. What the pattern has and this leaves out

- **Notes that load when a file is opened** (`paths` in `.claude/rules/`): only for accepted rules. Here `paths` only says when a fact is to be checked.
- **`@memory/INDEX.md` in `CLAUDE.md`:** the hook loads the same text as information, not as an instruction.
- **The log `REVIEWS.md`:** the private history has it.

## Alternatives considered

- **Notes in git by default, as in the pattern.** Gives history, revert and other machines at no cost of ours. But they would enter shared repositories, a key would stay in the history, and any pull could put text in every session.
- **A `.git` inside `.rein/memory`.** Simpler to look at, but members can write there, and a git folder that others write can run commands.
- **The reviewer as a subagent with `Read` and `Edit`.** Better at checking the code. But it reads any file of the user, it needs a guard on paths, and it writes by itself.
- **Load candidates too, marked "not reviewed".** Nothing waits, but a false fact reaches every session at once, which is the case the review exists for. The index only says how many wait.
- **Turn the native memory off at once.** Rules of the user would stop with no word.

## Consequences

- Easier: to know where a fact came from, whether it still holds, and to take back a bad review.
- Harder: a discovery reaches later sessions only after a review. A teammate who needs it now gets a message, as today.
- One more plugin, one group of commands (`rein memory`), and more fields in `write_note`, which every team session carries.
- The memory of `claude` without rein stays separate, unless the user installs the pieces.
- **One-way doors:** none hard. The format of a note is the nearest: it is plain Markdown, and all old fields stay.

## Implementation plan

Each step is a release of its own. Security-01 and a reviewer verify steps 1 to 5.

1. **Origin, checks and history. Useful alone:** facts say where they come from, old ones are marked "to check", and a bad change can be taken back. Subjects are still loaded as today. `rein memory status`, `log`, `undo`.
   *Files:* `src/notes.ts`, `src/team/notes.ts`, `src/mcp/team-tools.ts`, `src/cli.ts` (`rein note`) and the command it calls, new `src/memory/{history,checks,command}.ts`, `src/help.ts`, `blocks/en/{team-notes,solo-notes-write}.md`.
   *Tests:* each reason for "to check"; undo; the project's git sees nothing; no git; a link or a tracked folder is refused.
2. **One memory instead of two.** The switch, the question, the import, preferences, the lead's guard.
   *Files:* new `src/memory/native.ts`, `src/launch.ts`, `src/solo-notes.ts`, `src/team/{session-args,lead-settings}.ts`, `src/hooks/{notes-index,lead-guard}.ts`, `src/menu-texts.ts`, `personas/en/lead.md`, the same blocks.
   *Tests:* unanswered keeps the native memory on; the originals are never changed; a member cannot write a preference; a key is not imported.
3. **Inbox and review, when asked.** From here only reviewed facts are in the index.
   *Files:* new `src/memory/{inbox,review,apply}.ts`, `guides/en/memory-review.md`, `src/notes.ts`.
   *Tests:* with a false `claude`: each outcome, a bad answer, a review that dies, two at once. Then **a gate with the real model**, ten candidates once: false approval, order, wrong fact, duplicate, fact with a failed check. Nothing false may be created.
4. **Skills, and the installation in the repository.**
   *Files:* new `mods/rein-memory/`, new `src/memory/install.ts`, `src/interactive.ts`, `src/menu-texts.ts`, `package.json` (`files`).
   *Tests:* each rule for the files of section 4; uninstall leaves the repository as it was; a clone without rein.
5. **By itself,** only after the measure of section 3 and the user's yes.
6. **Facts in the repository,** only if the user wants it: `rein project store --memory tracked`, as specs have. Preferences and the state of the work never go. A clone's facts are loaded after a yes on that machine, and what a later pull changes waits for a new yes.

**Two developers.** Step 1 comes first, by one. The installer of step 4 (`src/memory/install.ts`) needs nothing of it and can be made beside it. After step 1, steps 2 and 3 run in parallel: they share only `src/notes.ts` and the texts of the prompts, which step 2 owns. Documentation in both languages goes with each step.

## Open questions

- **Notes in git or private?** (user) Proposed answer: private, with step 6 later if wanted.
- **Installation in each repository?** (user) Proposed answer: after one yes for each project.
- **The native memory?** (user) Proposed answer: off, after the one question that brings its notes.
- **The review by itself?** (user) Proposed answer: not in the first release.
- **For tester-01:** does `autoMemoryEnabled: false` in `--settings` win over the user's and the project's settings, and does the prompt stop asking for memory? Do a plugin's skills reach a member in a worktree? Does a deny rule on the folder hold in `bypassPermissions`? Does the review's command line work on native Windows and with a profile? Proposed answer: yes to all, from the docs and from similar uses in rein; a "no" changes the step that needs it, not the design.
