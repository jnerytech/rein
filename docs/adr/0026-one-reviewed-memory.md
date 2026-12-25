---
id: "0026"
title: "One memory for every rein session: candidates, a review with no tools, and an index of what was reviewed"
status: accepted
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

**Decided by the user on 2026-12-25,** knowing the costs, and relayed by the lead:

- the notes are versioned in git, and the hooks in the repository may carry code;
- rein installs by itself, with no question, in every repository it is used in, those of clients included;
- the native notes are not migrated: Claude Code's memory goes off in rein's sessions, and its files stay;
- the review runs by itself from the first release.

In the last three I had proposed a question for each project, a list to choose from, and a month of reviews on request.

**What rein has** (ADR 0023 and 0024, built): `.rein/memory/` in the main checkout, out of git; `write_note` and `rein note`, which know the author from the process; an index that rein writes; a `SessionStart` hook that loads at most 8,000 characters of it, framed as information; a check for keys; locks; rules on who may change what.

**What is missing:** a note does not say where a fact came from, nor when it was last checked. A guess and a confirmed fact look alike. What a session writes reaches every later session with nobody looking. Nothing grows old. And there are two memories: the prompts send the user's preferences to Claude Code's (`blocks/en/team-notes.md`).

**What the pattern itself says it does not know:** that a periodic review improves results is "not demonstrated". It defends the review for hygiene, cost of context and safety.

### Probed on 2026-12-25 (Linux, git 2.43, Claude Code 2.1.358)

| Question | Answer |
|---|---|
| Can git see only the reviewed facts, in a `.rein/` it otherwise ignores? | Yes, by the `.gitignore` files of section 1: the inbox, the notes of sessions and `.rein/runs/` stay out |
| Can rein commit only them while the user has other files changed and staged? | Yes, `git commit -- <paths>`: the other files stayed as they were |
| Can `claude -p` review with no tool at all, and answer in a fixed format? | Yes: `--tools ""`, `--json-schema`, `--setting-sources ""`, `--strict-mcp-config`, `--disable-slash-commands`. One run with three candidates and Sonnet: 2 seconds, about 0.01 dollar at API prices, and a candidate that held an order was discarded. **One run is not evidence of quality** |

From the docs: a worktree with no `.claude/skills` of its own uses the main checkout's, and one that has its own uses only that. A plugin's skills are always there, as `/plugin:skill`. The protected folder `.claude/` asks before a write in most modes. **Not yet checked by tester-01:** see "Open questions".

## Requirements and quality attributes

In this order:

1. **Safe:** a note approves nothing; what a repository brings is not loaded or run without a yes; no key is stored.
2. **Nothing is lost silently:** the user's present notes, and the rules in them, do not stop working without a word.
3. **Useful with little work:** the user curates nothing note by note.
4. **Few questions:** the table of section 6. A question that nobody can answer never stops a start.
5. **Cheap:** the index stays at most 8,000 characters (about 2,000 tokens) for each session; a review is one short call.
6. Works on Linux, macOS and native Windows, with Node only.

## Options

1. **Copy the pattern as it is** into each repository: `memory/`, `memory.sh`, `CLAUDE.md` import, hooks, agent. It is what the user wrote, and works without rein. But it would be a second memory beside `.rein/memory`; the script needs `sh`; the import puts notes where Claude reads instructions; and code from a repository runs at each start on every machine that pulls it.
2. **Keep the notes of today, and only turn Claude Code's memory off.** Small. The facts still have no origin, check or age.
3. **The pattern's life cycle inside the notes that rein has (chosen).** The folder, the writer, the index and the hook stay; candidates, origin, checks and review are added, and the reviewed facts go into git. rein's installed code does all that is not judgment.

## Decision

### 1. One memory, and what of it is in git

```text
.rein/memory/                     # in the main checkout
├── INDEX.md                      # git: generated, one line for each fact
├── facts/                        # git: reviewed facts; only a review writes here
├── archive/                      # git: replaced, or no longer true; found by search only
├── .gitignore, .gitattributes    # git: lets only these in; INDEX.md merges by union
├── inbox/                        # local: candidates, one fact each; never loaded
├── MEMORY.md                     # local: index of the notes below
└── rein-cc-01_developer-01.md    # local: how a session's work is now, and handoffs, as today
```

- **Two kinds of note.** *The state of the work* (a session's own note, a handoff) lives for hours and is loaded at once, as today. It stays out of git: it changes all the time and means nothing elsewhere. *A fact* (a "subject" of ADR 0023) lasts, so it goes through the inbox.
- **The inbox stays out of git too:** nobody has looked at it, and a key or a false fact committed there would stay in the history. The price is that candidates do not follow the user to another machine before a review.
- **`write_note` and `rein note` stay the only way in.** With a `subject`, they write a candidate. They gain `source` (required), `type` (`decision`, `learning`, `reference`), `paths`, and `check`: a file and a plain text to find in it. rein stamps the author and the date; `source` is only what the author claims.
- **What rein does with no model:** builds the index, checks format, sizes and keys, and marks a fact **"to check"** when its `check` text is gone, a commit touched its `paths` after `verified`, or its age is over the limit (90 days for a learning, 180 for a reference, none for a decision). Each line of the index shows the author and the claimed source, and says when a fact has no check. "Reviewed" does not mean true.
- **The subjects there now** become candidates, with `source: written before reviews`. None is deleted.

**With `.rein/` ignored by git.** As for tracked specs (ADR 0011, section 3): rein's own `.rein/.gitignore` gets `!memory/` and `!memory/**`, and `.rein/memory/.gitignore` lets in only the four entries above. When a rule of the user hides `.rein/`, rein changes nothing and names the rule; the memory then stays local. **Easy to miss:** `trackedReinFiles` must leave these paths out, as it does the specs. Otherwise the first committed fact makes rein think that the project tracks its context and ADRs.

**Worktrees.** Every session reads and writes the memory of the **main checkout**, by its full path, as today. A member's worktree also holds the committed facts, as they were in its base: nobody reads that copy. Every Claude session of rein gets a deny rule for its file tools on the main folder, and a member also on its own copy, so a branch does not bring facts that no review saw. A shell still gets through: it is order, not a wall. What came that way does not load (section 5).

**Who commits.** rein, at the end of a review, in the main checkout: only `.rein/memory/`, with the report as the message, and **never a push**. No question: the user decided it.

- What the user has changed or staged is not touched. The project's own git hooks run, so its scan for secrets counts.
- The key check runs on every file before the commit, those edited by hand included.
- During a merge, or when a hook or a signature refuses, the files stay uncommitted and rein says so.
- It commits on the project's **main branch** (what `origin/HEAD` names, else the only one of `main` and `master`) or on the base of the running team. On another branch a review by itself does not start; one that the user asks for says which branch it is and asks.
- When `.rein/memory/` has changes that nobody committed, a review by itself does not start either, so rein never commits what the user was editing.
- `rein memory undo [<commit>]` reverts the commit of a review, the last one when none is named, and refuses a commit that is not a review of rein's. `git log -p -- .rein/memory` shows everything.

**A project where the installation is off, that keeps rein's files outside, or that has no git,** has the same memory, all local. There `rein memory undo` can take back only the last review, from a copy that rein keeps.

### 2. Claude Code's own memory

- `autoMemoryEnabled: false` in `--settings`, for each team session and each single session with a persona. The user's global settings, colleagues, and `claude` opened without rein do not change. `rein --plain` keeps the native memory.
- **The user's preferences get a place of their own,** rein's private folder `~/.config/rein/projects/<key>/preferences/`, never git. The lead or a single session may *propose* one, by `write_note` with `type: preference`. **It does not load until the user says yes to its exact text, in a question that rein draws in a terminal** (the next start, or `rein memory`), as ADR 0015 does for context. No session and no `-p` run can give that yes; until then one line says how many wait. The accepted ones load first, as short rules of at most 150 characters each, 3,000 in all.
- **Nothing is migrated.** In a project with native notes rein says once, in one line: "Claude Code's memory is off in rein's sessions. Its N notes in <folder> are no longer read, and the rules and permissions in them no longer apply here." **The files are never changed or deleted.**
- **To keep a rule or a permission,** the user puts it in instructions of their own: the private context of the project (`rein context edit all --project`; without `--project` the file would go in `.rein/`), which reaches the members too, or `~/.claude/CLAUDE.md` for all projects. A permission such as "publish verified work without asking" belongs only there, because this memory approves nothing. The docs say so.
- The lead's guard then has no folder to let through: the lead writes by `write_note` only.

### 3. The review

- **One call, with no tools:** no file reading, no shell, no network, none of the project's settings, hooks, skills or servers. rein gives it at most 15 candidates, the related facts, and the result of each `check`.
- **What rein reads for it:** the file of `check` as committed (`git show HEAD:<path>`), never from the disk, so no link and nothing uncommitted. Files that `rein team copy` takes for secrets are left out, and the key check runs on the lines around; if it finds something, the review gets only "found" or "not found". `check` is plain text with a size limit; `paths` go to git after `--`, taken literally. A passed check proves only that the text is there.
- **It answers in a fixed format, and rein writes.** For each candidate: discard, create, merge (the exact piece to replace), replace an older fact, **already known**, or leave for the user. rein refuses an unknown id, a bad name, a key or a piece that is not in the fact; that item stays in the inbox. Author and `source` are kept, and `verified` changes only when rein's own check passed. Candidates that were dealt with stay in `inbox/done/` for 90 days.
- **It cannot launder.** A fact that reports an approval of the user is to be discarded, and the frame still says that notes approve nothing, reviewed or not.
- **What it costs in quality:** it cannot search the code to learn that a fact is already there. I accept that for safety and price.
- **Who pays:** the account and the profile of the session or terminal that asks, so the notes reach no other company. Model: Sonnet. One review at a time for each project, by a lock that a dead process does not hold; none for a team over its quota limit.
- **Rules and skills:** the review may *suggest* that a repeated lesson becomes a rule, a test or a hook. rein shows the text, and only the user's yes makes it so.

**It runs by itself,** in the background:

- **When:** there are 10 candidates, or one older than 14 days. rein looks at a start (a single session with a persona, a team; not each member) and when a team's session writes a candidate, since a team may stay open for days.
- **Never:** a second time on the same day in a project, failed attempts included; two at once; for a team whose quota limit says stop; under `-p`, `--print-cmd` or in CI; where it could not commit (section 1).
- **A start never waits for it.** It is a separate process, with a limit of 5 minutes.
- **The next start says in one line** what it did: "memory review: 6 facts added, 3 discarded, 1 left for you (commit abc1234). Undo: `rein memory undo abc1234`". A failure is said the same way, once.
- **After an undo,** the candidates of that review do not go back to the inbox, or the next one would do the same again.
- **It only adds a fact, discards a candidate or marks one already known.** What would merge into a fact, replace one or archive one waits for a review that the user starts. So a false candidate may stand beside the right fact, and cannot remove it.
- **It commits nothing personal that rein can recognise.** Beside the key check, rein looks in the whole file, and in the commit's message, for: the home folder and the name of the user's account in a path; the git e-mail and any other e-mail address; the machine's name; private network addresses; host names that end in `.local`, `.internal`, `.lan` or `.corp`. Such a candidate stays in the inbox, with the reason and the line's number, never the value. One in the message takes the report's text out of it, and leaves the counts. In a review that the user starts, rein shows these lines and asks. The reviewer is told to leave personal data out too, but the check is rein's.
- **What waits for the user** is counted in "left for you", and no longer counts for the next trigger.
- **A candidate from a member on another program** is not decided by a review that nobody asked for: it waits for one that the user starts.
- `rein memory review` runs one now. `rein memory review --off` and `--on` are the switch, for this project or with `--all-projects`.

**What nobody checks:** a false candidate can become a fact with no person in between. The user accepted this. What limits it: the reviewer has no tools, rein writes only what fits the format, a fact approves nothing, and each review is one commit with one line that says how to undo it.

**Does it stay on?** `rein memory status` shows what rein counts: *already known* outcomes, which are facts learned again although the memory had them (**the main measure**, the repeated correction of the pattern); facts "to check"; reviews undone. After a month, or four reviews, the user decides with these numbers. After two undone reviews the line at the start also names the switch.

### 4. Skills and hooks

**rein's own sessions need nothing in the repository.** They get the hooks by `--settings`, and the skills from a small plugin, `mods/rein-memory`, loaded as the hub is. This holds in every worktree, also in one whose branch is older than the installation.

**In the repository, by itself, with no question,** for `claude` opened without rein and for colleagues:

- `.claude/skills/remember/` and `.claude/skills/memory-review/`: text;
- `.claude/hooks/rein-memory.mjs`, a script, and its `SessionStart` entry in `.claude/settings.json`;
- the memory folder of section 1.

**How it installs.** At the first start of a session with a persona, or of a team, before the worktrees are made, so that members have it. All of it is **one local commit, never a push**, of these files only. One line: "rein installed its memory in this repository (6 files, commit abc1234, not pushed). Undo: `rein memory uninstall`".

| Case | What rein does |
|---|---|
| Another branch than the main one, or no branch | Waits for a start on the main one. `rein memory install` does it here, if the user wants |
| A merge, a rebase or the like under way | Waits |
| `.claude/settings.json` has changes that are not committed | Waits: the commit would take them along |
| No way to tell the main branch | Waits for `rein memory install` |
| A git hook or a signature refuses the commit | Takes its files out again, says why, and does not try again by itself |
| A rule of the project ignores `.claude/` or `.rein/` | Writes the files, which work on this machine, and does not force them into git |
| Not a git repository, or rein's files kept outside (`external`) | Installs nothing. The memory is local, and rein's own sessions have all of it |
| `rein --plain`, `-p`, `--print-cmd`, CI, a guided session | Installs nothing |

While it waits, the memory works, all local, and `rein memory status` says why.

**How it is turned off.**

- `rein memory uninstall`: takes out what is rein's, and takes the facts out of git but not from the disk, in one local commit. rein notes in its private record that this project does not want it, and **never installs there again by itself**.
- `rein memory uninstall --all-projects`: no new installation anywhere. It does not touch the repositories that have it.
- **Taken out by a `git revert`, by hand, or by a colleague:** rein sees in the history that its script was there and was deleted, and does not install again.
- `rein memory install` turns it on again, for the project or with `--all-projects`.

**Why a script, and a small one:**

| | Script with everything | Only a call to `rein` | **Small script that calls `rein` (chosen)** |
|---|---|---|---|
| Clone without rein | works | an error at each start | reads the committed index |
| Native Windows | works, with Node | depends on the shell | works, with Node |
| rein is updated | the copies grow old | nothing to do | nothing to do, nearly always |
| A change that comes in a pull | much code to read | none | about 40 lines |

- With rein installed, the script hands over to it. It looks for `rein` in the `PATH`, and never takes one from the project's folder. Without rein it prints `INDEX.md` as information, with the frame and the limit of rein's hook, and does nothing else. In a session that rein opened it prints nothing, so nothing loads twice.
- It is started as `node` with arguments and no shell. A machine without Node shows a hook error and goes on; the docs say so.
- No import of the index in `CLAUDE.md`: there Claude would read it as instructions. No agent file: the reviewer is not a subagent. Without rein, `remember` says that it recorded nothing.
- **Rules for the files:** rein writes only a file that is not there, or that is exactly a version rein wrote. One that somebody changed, or that has the name already, stays, and rein names it. Links are refused. In `settings.json` rein joins one entry, keeps the rest, leaves alone what it cannot read as JSON, and adds no `allow` rule. One that cannot be written is named, and the others are installed.

### 5. Facts and hooks that come with git

This replaces, for `facts/`, `archive/` and `INDEX.md`, the rule of ADR 0023, section 1b, that rein loads nothing that git tracks. Any other tracked file in the folder is still not loaded, and links are still refused.

- **First time in a clone: nothing loads before a yes on this machine.** One line says how many facts there are. The answer is kept in rein's private folder, never in the repository.
- **Later changes:** rein keeps the hash of each fact it wrote here or that the user accepted, and loads only those. New and changed ones wait, listed with their author in git, for **one yes to all**.
- **What a session loads is built from the accepted facts, never from the committed `INDEX.md`:** a line added to that file alone, by a pull or a merge, changes no fact's hash. Only a clone without rein reads the file.
- **The hash covers the whole file,** its front matter included, as the index line, the author and the source come from there. In a fact that came with git, `author` is only what the file says, so the question shows the author in git.
- **The question has three answers:** *yes*; *yes, and for this repository only tell me what changed*; *no*. The second suits a repository of one person: later changes load, and one line at the start names them. The key check, the cleaning, the 8,000 characters and the frame hold for them too.
- **The script:** rein knows every version it ever shipped. For any other content it says so in one line, with the path, before it opens a session, and in a terminal asks whether to go on.
- **With nobody to ask,** the session opens without the facts that wait, and one line says so. For a changed script it opens with that line. rein cannot turn off one hook of a project, and turning off all would take out its own guards. Refusing would add little: who can change this script in the repository can add another hook beside it, which runs today in the same way.

**What is left of the risk:** whoever can push to the repository can change what the script runs, as with any hook of a project; a fact that the user accepts without reading reaches every session, as information; and so does what a review by itself got wrong, until somebody undoes it. The docs suggest a review of `.claude/` and `.rein/memory/` in pull requests (`CODEOWNERS`).

### 6. How many questions the user sees

| Case | Questions |
|---|---|
| One machine, alone | **None.** One line for the installation, and one if the project has native notes |
| A second machine | One, for the facts that came. With "only tell me what changed", none after it; otherwise one after a pull that brings changes |
| A team | The same ones, asked **in the lead's terminal before the members open**. Never in a member |
| Resumed or `-p`, with nobody there | None: it opens without what waits, and says so in one line |
| rein is updated, with a new script | None: rein knows its own versions |
| The user states a new preference | One, with its text, at the next start |

Questions due at the same start come together on one screen. "Not now" waits 14 days; "no" is not asked again.

### 7. Members on another program

As in ADR 0023, 1e: they do not read the notes. When they can write (ADR 0021), a fact of theirs is a candidate marked with the program's name, and is never a preference.

### 8. What the pattern has and this leaves out

- **Notes that load when a file is opened** (`paths` in `.claude/rules/`): only for accepted rules. Here `paths` only says when a fact is to be checked.
- **`@memory/INDEX.md` in `CLAUDE.md`,** the agent file and `REVIEWS.md` (the commits have the reports).
- **`memory/` at the root:** the user wants everything of a project in `.rein/`.

## Alternatives considered

- **All notes local, with a private history.** My first proposal: nothing enters shared repositories. The user chose git, which gives history, revert and other machines with nothing of ours.
- **The inbox in git, as in the pattern.** Candidates would reach other machines, together with whatever nobody looked at.
- **The reviewer as a subagent with `Read` and `Edit`.** Better at checking the code. But it reads any file of the user, it needs a guard on paths, and it writes by itself.
- **Load candidates too, marked "not reviewed".** Nothing waits, but a false fact reaches every session at once, which is the case the review exists for. The index only says how many wait.
- **A question before installing in each repository, and reviews only on request at first.** My proposals, for clients' repositories and for a gain that is not proven. The user decided for no questions.
- **One yes for a repository, for ever and with no word.** Simplest, but then any later pull puts text in every session unseen.
- **Refuse to open when the script changed and nobody is there.** See section 5.

## Consequences

- Easier: to know where a fact came from, whether it still holds, to take back a review, and to have it on another machine.
- Harder: a discovery reaches later sessions only after a review. A teammate who needs it now gets a message, as today.
- **The user's local main branch gets commits that nobody typed:** one for the installation and one for each review. They go out with the next push or with a branch made from it, to a client's repository too. Until then, a `git pull --ff-only` fails when the remote has moved, and the user has to rebase or merge.
- A repository where nobody may push to the main branch keeps these commits on this machine, unless a pull request takes them. The docs give both cases, and how to turn it off.
- **A key or a personal fact that is committed stays in the history,** as any file does; deleting the fact is not enough. The checks find known forms only. The docs say so.
- One more plugin, one group of commands (`rein memory`), and more fields in `write_note`, which every team session carries.
- **One-way door:** what is pushed. The place and the format of facts are the nearest to one: plain Markdown, and all old fields stay.

## Implementation plan

Security-01 and a reviewer verify every step. Steps 3 and 4 are one release: the first puts facts in git, the second makes the place for them in the repository.

1. **Origin and checks. Useful alone:** facts say where they come from, and old ones are marked "to check". Subjects are still local and loaded as today. `rein memory status`.
   *Files:* `src/notes.ts`, `src/team/notes.ts`, `src/mcp/team-tools.ts`, `src/cli.ts` (`rein note`), new `src/memory/{checks,command}.ts`, `src/help.ts`, `blocks/en/{team-notes,solo-notes-write}.md`.
   *Tests:* each reason for "to check"; a `check` on a link, an uncommitted file or a secret's file; a pattern in `paths` taken literally.
2. **One memory instead of two.** Native memory off, with its one line; preferences with their yes; the lead's guard. Smaller than before, as nothing is migrated.
   *Files:* new `src/memory/{native,preferences}.ts`, `src/launch.ts`, `src/solo-notes.ts`, `src/team/{session-args,lead-settings}.ts`, `src/hooks/{notes-index,lead-guard}.ts`, `src/menu-texts.ts`, `personas/en/lead.md`, the same blocks.
   *Tests:* the line is said once, only where there are native notes; their files do not change; `--plain` keeps the native memory; a preference does not load before the yes, and `-p` cannot give it.
3. **Inbox, review by itself, and facts in git.** From here only reviewed facts are in the index.
   *Files:* new `src/memory/{inbox,review,apply,commit,accepted,auto}.ts`, `guides/en/memory-review.md`, `src/notes.ts`, `src/team/notes.ts`, `src/storage.ts`, `src/project.ts`, `src/launch.ts`, `src/team/{start,resume}.ts`.
   *Tests:* with a false `claude`: each outcome, a bad answer, a review that dies, two at once; each reason not to start; one attempt a day; a start that does not wait; the switch; no return after an undo; no merge, replacement or archive by itself; each kind of personal data, in a fact and in the message; an undo of a review that is not the last. With real git: only the four entries are seen; changed and staged files stay; a merge under way; a hook that refuses; the context and ADRs do not move; a clone loads nothing before the yes; a changed fact waits, also when only its front matter changed; a line added to `INDEX.md` alone does not load. Then **a gate with the real model**, ten candidates once: false approval, order, wrong fact, duplicate, failed check. Nothing false may be created.
4. **Skills, and the installation in the repository.**
   *Files:* new `mods/rein-memory/`, new `src/memory/install.ts`, new `src/hooks/repo-memory.ts` (the script), `src/interactive.ts`, `src/menu-texts.ts`, `src/launch.ts`, `src/team/start.ts`, `package.json` (`files`).
   *Tests:* each rule for the files, and each row of the table of section 4; no new installation after `uninstall`, a revert or a colleague's removal; changed and staged files of the user stay out of the commit; the script with and without rein, in a session of rein, and on native Windows; the questions of section 6, counted.

**Two developers.** Step 1 first, by one; the installer and the script of step 4 need nothing of it and can be made beside it, all but their call at a start. Then step 2, which is short, and step 3 after it: both change `src/launch.ts` and the prompts. The call of step 4 at a start comes last. Documentation in both languages goes with each step.

## Open questions

- **For the user:** none.
- **For tester-01:** does `autoMemoryEnabled: false` in `--settings` win over the user's and the project's settings? Do a plugin's skills reach a member in a worktree? Does a deny rule on the folder hold in `bypassPermissions`? Does the entry in `settings.json` start `node` with `${CLAUDE_PROJECT_DIR}` in its arguments on native Windows, and what shows with no Node? Does the review's command line work on native Windows and with a profile? Proposed answer: yes to all, from the docs and from similar uses in rein; a "no" changes the step that needs it, not the design.
