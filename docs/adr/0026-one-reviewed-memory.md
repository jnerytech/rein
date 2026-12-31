---
id: "0026"
title: "One memory for every rein session: candidates, a review with no tools, and an index of what was reviewed"
status: accepted
implementation: partial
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

- the reviewed notes are in git **when the project lets git see `.rein/`** (`rein project store --no-gitignore`), and only then; the hooks in the repository may carry code;
- rein installs by itself, with no question, in every repository it is used in, those of clients included;
- **rein commits nothing.** It writes the files, `git status` shows them, and the user commits when they want. (A first answer had rein commit; the user changed it on hearing that such commits go out with the next push.)
- the native notes are not migrated: Claude Code's memory goes off in rein's sessions, and its files stay;
- the review runs by itself from the first release.

For the installation, the migration and the review I had proposed a question for each project, a list to choose from, and a month of reviews on request.

**What rein has** (ADR 0023 and 0024, built): `.rein/memory/` in the main checkout, out of git; `write_note` and `rein note`, which know the author from the process; an index that rein writes; a `SessionStart` hook that loads at most 8,000 characters of it, framed as information; a check for keys; locks; rules on who may change what.

**What is missing:** a note does not say where a fact came from, nor when it was last checked. A guess and a confirmed fact look alike. What a session writes reaches every later session with nobody looking. Nothing grows old. And there are two memories: the prompts send the user's preferences to Claude Code's (`blocks/en/team-notes.md`).

**What the pattern itself says it does not know:** that a periodic review improves results is "not demonstrated". It defends the review for hygiene, cost of context and safety.

### Probed on 2026-12-25 (Linux, git 2.43, Claude Code 2.1.358)

| Question | Answer |
|---|---|
| Can git see only the reviewed facts, in a `.rein/` it otherwise ignores? | Yes, by the `.gitignore` files of section 1: the inbox, the notes of sessions and `.rein/runs/` stay out |
| Can `claude -p` review with no tool at all, and answer in a fixed format? | Yes: `--tools ""`, `--json-schema`, `--setting-sources ""`, `--strict-mcp-config`, `--disable-slash-commands`. One run with three candidates and Sonnet: 2 seconds, about 0.01 dollar at API prices, and a candidate that held an order was discarded. **One run is not evidence of quality** |

From the docs: a worktree with no `.claude/skills` of its own uses the main checkout's, and one that has its own uses only that. A plugin's skills are always there, as `/plugin:skill`. The protected folder `.claude/` asks before a write in most modes. What tester-01 tried is under "Open questions".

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
3. **The pattern's life cycle inside the notes that rein has (chosen).** The folder, the writer, the index and the hook stay; candidates, origin, checks and review are added, and git sees the reviewed facts when it sees `.rein/`. rein's installed code does all that is not judgment.

## Decision

### 1. One memory, and what of it is in git

```text
.rein/memory/                     # in the main checkout
├── INDEX.md                      # git*: generated, one line for each fact
├── facts/                        # git*: reviewed facts; only a review writes here
├── archive/                      # git*: replaced, or no longer true; found by search only
├── .gitignore, .gitattributes    # git*: lets only these in; INDEX.md merges by union
├── inbox/                        # local: candidates, one fact each; never loaded
├── MEMORY.md                     # local: index of the notes below
└── rein-cc-01_developer-01.md    # local: how a session's work is now, and handoffs, as today
```

`git*`: only where the project lets git see `.rein/`. By default it does not, and all of this is local.

- **Two kinds of note.** *The state of the work* (a session's own note, a handoff) lives for hours and is loaded at once, as today. It stays out of git: it changes all the time and means nothing elsewhere. *A fact* (a "subject" of ADR 0023) lasts, so it goes through the inbox.
- **The inbox stays out of git too:** nobody has looked at it, and a key or a false fact committed there would stay in the history. The price is that candidates do not follow the user to another machine before a review.
- **`write_note` and `rein note` stay the only way in.** With a `subject`, they write a candidate. They gain `source` (required), `type` (`decision`, `learning`, `reference`), `paths`, and `check`: a file and a plain text to find in it. rein stamps the author and the date; `source` is only what the author claims.
- **What rein does with no model:** builds the index, checks format, sizes and keys, and marks a fact **"to check"** when its `check` text is gone, a commit touched its `paths` after `verified`, or its age is over the limit (90 days for a learning, 180 for a reference, none for a decision). Each line of the index shows the author and the claimed source, and says when a fact has no check. "Reviewed" does not mean true.
- **The subjects there now** become candidates, with `source: written before reviews`. None is deleted.

**rein makes no exception for the memory.** One choice, the one that exists, says whether git sees `.rein/`, the memory included:

- **`.rein/` hidden (the default):** facts, archive and index stay on this machine. Everything else works the same.
- **`.rein/` seen by git:** `.rein/memory/.gitignore` lets in only the four entries marked above. The inbox, the notes of sessions and `MEMORY.md` stay out in both cases; preferences are not in the project at all.
- **rein writes `.rein/memory/.gitignore` again before each write in the folder,** as today, also with the installation off. Without it, a shown `.rein/` would let the inbox into git. The file of today hides everything, so rein replaces it, when it is its own. **This comes with a change of `keepsOut` (`src/storage.ts`), in the same commit of step 3:** today it takes any `.gitignore` with a `!` line for one that lets the notes out, and rein then stops loading them. It accepts rein's new file by its exact text, and no other with such a line.
- **When the user shows `.rein/`,** rein runs both checks over `facts/` and `archive/` and names the files that match: a personal line may have been accepted because the folder was hidden.
- `trackedReinFiles` needs no exception, as committed facts are then part of a `.rein/` that the project tracks.
- When the choice changes, nothing moves. The checks for keys and personal data run in both cases, since a hidden folder may be shown later.
- **Amendment of 2026-12-25: `rein project store repo` where git sees `.rein/`.** Facts and archived facts kept outside do not go in by themselves: rein names them and asks in the terminal, showing the line of anything personal. A yes takes them; one that holds a key never goes. With a no, with no terminal or inside a session, they stay in `projects/<key>/memory`, whole, with what was accepted. **They do not load there,** since sessions read one folder only; the command says so, and `rein memory status` keeps saying how many there are, where, and how to bring them: `rein project store repo` in a terminal, or `rein project store external` to read them where they are (a fact committed in `.rein/memory` stays in the repository, and does not load in that mode). Reading both folders was left out: each reader, review and undo would have two places for a rare case.

**Worktrees.** Every session reads and writes the memory of the **main checkout**, by its full path, as today. A member's worktree also holds the committed facts, as they were in its base: nobody reads that copy. Every Claude session of rein gets a deny rule for its file tools on the main folder, and a member also on its own copy, so a branch does not bring facts that no review saw. A shell still gets through: it is order, not a wall. What came that way does not load (section 5).

**Who commits: the user.** rein writes the files in the main checkout and never adds, commits or pushes.

- **The checks run before a file is written,** for keys and for personal data (section 3): where git sees it, it is then one `git add` away from being published. A file edited by hand is checked when it would load. One that fails does not load, and the line at the start and `rein memory status` name it, since nothing of rein's stands before the user's commit.
- **Before the curator sends a candidate or a related fact,** rein looks in it for the values of the project's own `.env` — the same values the vault (ADR 0037) keeps out of a session, read on this machine and never printed — and leaves that text out as it does for a key, as it is or URL-encoded. A value that is not in the `.env`, such as a nameless high-entropy token typed into a note, is not guessed at: that would hold back whole notes for nothing. `rein secret off` does not turn this off; with no `.env`, or one rein cannot read, the review goes on as before.
- **`rein memory undo [<review>]`** takes back a review, the last one when none is named. Before each review rein keeps, in its private state folder, the files it is about to change and the report, for the last 10 reviews. It puts back only files that are still as the review left them, and names the others. It works the same when the user has committed them, and in a project with no git. The folder has mode 700, names are checked as those of notes are, and links are refused on the way back. The docs say that a deleted fact stays in these copies for up to 10 reviews.
- **rein's own checks for uncommitted changes leave these files out:** the warning at the start of a team, and what devops looks at before a merge. The facts would otherwise raise them each time.

**A project where the installation is off, that keeps rein's files outside, or that has no git,** has the same memory, all local.

### 2. Claude Code's own memory

- `autoMemoryEnabled: false` in `--settings`, for each team session and each single session with a persona. The user's global settings, colleagues, and `claude` opened without rein do not change. `rein --plain` keeps the native memory.
- **The user's preferences get a place of their own,** rein's private folder `~/.config/rein/projects/<key>/preferences/`, never git. The lead or a single session may *propose* one, by `write_note` with `type: preference`. **It does not load until the user says yes to its exact text, in a question that rein draws in a terminal** (the next start, or `rein memory`), as ADR 0015 does for context. No session and no `-p` run can give that yes; until then one line says how many wait. The accepted ones load first, as short rules of at most 150 characters each, 3,000 in all.
- **Nothing is migrated.** In a project with native notes rein says once, in one line: "Claude Code's memory is off in rein's sessions. Its N notes in <folder> are no longer read, and the rules and permissions in them no longer apply here." **The files are never changed or deleted.**
- **To keep a rule or a permission,** the user puts it in instructions of their own: the private context of the project (`rein context edit all --project`; without `--project` the file would go in `.rein/`), which reaches the members too, or `~/.claude/CLAUDE.md` for all projects. A permission such as "publish verified work without asking" belongs only there, because this memory approves nothing. The docs say so.
- A team's lead has no guard for its edits (ADR 0004). For the memory folder it has the same deny rule as the members, and writes by `write_note`.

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
- **Never:** a second time on the same day in a project, failed attempts included; two at once; for a team whose quota limit says stop; under `-p`, `--print-cmd` or in CI.
- **One process is started.** Of many that ask at once, such as a team's members writing together, one starts the review and marks that it did. For 5 minutes, while that process has not yet marked its day, no other is started.
- **A start never waits for it.** It is a separate process, with a limit of 5 minutes.
- **The next start says in one line** what it did: "memory review: 6 facts added, 3 discarded, 1 left for you; not committed. Undo: `rein memory undo 2026-12-25`". A failure is said the same way, once.
- **After an undo,** the candidates of that review do not go back to the inbox, or the next one would do the same again.
- **It only adds a fact, discards a candidate or marks one already known.** What would merge into a fact, replace one or archive one waits for a review that the user starts. So a false candidate may stand beside the right fact, and cannot remove it.
- **It writes no fact with something personal that rein can recognise.** Beside the key check, rein looks in the whole file for: the home folder and the name of the user's account in a path; the git e-mail and any other e-mail address; the machine's name; private network addresses; host names that end in `.local`, `.internal`, `.lan` or `.corp`. Such a candidate stays in the inbox, with the reason and the line's number, never the value. The report stays in rein's private folder. In a review that the user starts, rein shows these lines and asks. The reviewer is told to leave personal data out too, but the check is rein's.
- **What waits for the user** is counted in "left for you", and no longer counts for the next trigger until it is written again.
- **A candidate from a member on another program** is not decided by a review that nobody asked for: it waits for one that the user starts.
- `rein memory review` runs one now. `rein memory review --off` and `--on` are the switch, for this project or with `--all-projects`.

**What nobody checks:** a false candidate can become a fact with no person in between. The user accepted this. What limits it: the reviewer has no tools, rein writes only what fits the format, a fact approves nothing, each review can be undone with the command its line names, and the user sees the files before a commit.

**Does it stay on?** `rein memory status` shows what rein counts: *already known* outcomes, which are facts learned again although the memory had them (**the main measure**, the repeated correction of the pattern); facts "to check"; reviews undone. After a month, or four reviews, the user decides with these numbers. After two undone reviews the line at the start also names the switch.

### 4. Skills and hooks

**rein's own sessions need nothing in the repository.** They get the hooks by `--settings`, and the skills from a small plugin, `mods/rein-memory`, loaded as the hub is. This holds in every worktree, also in one whose branch is older than the installation.

**In the repository, by itself, with no question,** for `claude` opened without rein and for colleagues:

- `.claude/skills/remember/` and `.claude/skills/memory-review/`: text;
- a script, `rein-memory.mjs`, and its `SessionStart` entry in a settings file;
- the memory folder of section 1.

**Whether git sees them follows `.rein/`, too:**

| | `.rein/` hidden (the default) | `.rein/` seen by git |
|---|---|---|
| Where the entry goes | `.claude/settings.local.json`, the user's own | `.claude/settings.json` |
| Where the script is | rein's private folder; the entry has its full path | `.claude/hooks/rein-memory.mjs` |
| What `git status` shows | Nothing: rein names its own files, and `settings.local.json`, in `.git/info/exclude` | The files, for the user to commit |
| What it is good for | `claude` opened without rein on this machine: it loads the facts, and has the two skills | The same, and whoever clones |

So nothing of rein's enters a client's repository unless the user chose to show `.rein/`. `.git/info/exclude` is git's own list for one machine: rein asks git where it is (a linked worktree uses the main one's), refuses a link, adds exact paths under its mark, never a folder, and takes only those out.

**Why the script is not in the project when hidden:** a merge replaces a file listed there with no word (probed by security-01), and the user's own entry would then run other text. Nobody clones a hidden script anyway.

If git already tracks `settings.local.json`, rein leaves it alone, and names the entry it did not add. After a change of the choice, `rein memory install` puts the files where they then belong; `rein project store` says so.

**How it installs.** At the first start of a session with a persona, or of a team, **once for each project on a machine**. It only writes the files. One line (it ends in "not committed" where git sees them): "rein installed its memory in this repository, and its files are hidden from git. Undo: `rein memory uninstall`".

| Case | What rein does |
|---|---|
| Any branch, a merge under way, other changes not committed | Writes the same: it commits nothing, and what the user has changed or staged stays as it is |
| The settings file cannot be read, as with the marks of a conflict in it | Leaves it alone, installs the rest and names it. `rein memory install` adds the entry later |
| A rule of the project ignores `.claude/` or `.rein/` | Writes the files, which work on this machine |
| Not a git repository, or rein's files kept outside (`external`) | Installs nothing. The memory is local, and rein's own sessions have all of it |
| The root is the user's home folder, or its `.claude/` is Claude Code's own folder | Installs nothing: what it wrote would be the user's settings, in every project |
| `rein --plain`, `-p`, `--print-cmd`, CI, a guided session | Installs nothing |

**Members do not depend on it.** Their worktrees do not have files that nobody committed, and their sessions get everything from rein.

**How it is turned off.**

- `rein memory uninstall`: takes out what is rein's in `.claude/` and in `.git/info/exclude`. The facts stay on the disk; for those that were committed, it names the `git rm --cached` command and does not run it. rein notes in its private record that this project does not want it.
- `rein memory uninstall --all-projects`: no new installation anywhere. It does not touch the repositories that have it.
- **It never comes back by itself.** rein's private record says that it was installed here once, so files that are gone afterwards stay gone: deleted by hand, by `git clean`, or on a branch that does not have them. In a new clone, rein also asks git if its script was there and was deleted, by a colleague say, and then installs nothing.
- `rein memory install` turns it on again, for the project or with `--all-projects`.

**Why a script, and a small one:**

| | Script with everything | Only a call to `rein` | **Small script that calls `rein` (chosen)** |
|---|---|---|---|
| Clone without rein | works | an error at each start | reads the committed index |
| Native Windows | works, with Node | depends on the shell | works, with Node |
| rein is updated | the copies grow old | nothing to do | nothing to do, nearly always |
| A change that comes in a pull | much code to read | none | about 40 lines |

- With rein installed, the script hands over to it. It finds `rein` in the `PATH`, skipping entries that are not absolute, follows its links to the installed package, refuses one inside the project or whose `package.json` has another name, and runs its `dist/hooks/memory-start.js` with `node`. **It never calls `rein memory …`:** a rein without that command passes the words on to `claude`, and would open one inside the other. When it finds `rein` but not that file (an older rein, or an installer that keeps it elsewhere), it prints nothing.
- It is written by hand as `.mjs` in `mods/rein-memory`, not compiled, so its bytes change only when somebody changes it.
- What that file prints on its standard output goes to the session's context. Its exit code is ignored, and it has 20 seconds.
- For the same reason the skill `memory-review` first looks for `rein memory` in `rein --help`.
- A `claude` opened in a sub-folder does not read the settings of the project's root, so the index does not load there (measured by developer-03). It is a limit of Claude Code, and the docs say it.
- Without rein it prints `INDEX.md` as information, with the frame and the limit of rein's hook, and does nothing else. In a session that rein opened with a persona or in a team it prints nothing (`REIN_SOLO_PERSONA`, `REIN_TEAM_RUN`), so nothing loads twice. `rein --plain` is like `claude`: there it prints.
- It is started as `node` with arguments and no shell. A machine without Node shows a hook error and goes on; the docs say so.
- No import of the index in `CLAUDE.md`: there Claude would read it as instructions. No agent file: the reviewer is not a subagent. Without rein, `remember` says that it recorded nothing.
- **Rules for the files:** rein writes only a file that is not there, or that is exactly a version rein wrote. One that somebody changed, or that has the name already, stays, and rein names it. Links are refused. In the settings file rein joins one entry, keeps the rest, leaves alone what it cannot read as JSON, and adds no `allow` rule. One that cannot be written is named, and the others are installed.

### 5. Facts and hooks that come with git

This replaces, for `facts/`, `archive/` and `INDEX.md`, the rule of ADR 0023, section 1b, that rein loads nothing that git tracks. Any other tracked file in the folder is still not loaded, and links are still refused.

- **First time in a clone: nothing loads before a yes on this machine.** One line says how many facts there are. The answer is kept in rein's private folder, never in the repository.
- **Later changes:** rein keeps the hash of each fact it wrote here or that the user accepted, and loads only those. New and changed ones wait, listed with their author in git, for **one yes to all**.
- **What a session loads is built from the accepted facts, never from the committed `INDEX.md`:** a line added to that file alone, by a pull or a merge, changes no fact's hash. Only a clone without rein reads the file. **`INDEX.md` lists every fact of `facts/` that passes both checks,** accepted here or not, since it belongs to the repository and an acceptance belongs to one machine: otherwise the first review in a clone would delete the lines of a colleague's facts.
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

Questions due at the same start come together on one screen. "Not now" waits 14 days; after a "no", no start asks again about that text. A fact that changes is asked about again, and `rein memory`, run by the user in a terminal, asks again about all that wait or were refused, so that a "no" by mistake can be taken back.

### 7. Members on another program

As in ADR 0023, 1e: they do not read the notes. When they can write (ADR 0021), a fact of theirs is a candidate marked with the program's name, and is never a preference.

### 8. What the pattern has and this leaves out

- **Notes that load when a file is opened** (`paths` in `.claude/rules/`): only for accepted rules. Here `paths` only says when a fact is to be checked.
- **`@memory/INDEX.md` in `CLAUDE.md`,** the agent file and `REVIEWS.md` (rein keeps the reports).
- **`memory/` at the root:** the user wants everything of a project in `.rein/`.

## Alternatives considered

- **All notes local, with a private history.** My first proposal: nothing enters shared repositories. The user chose git, which gives history, revert and other machines with nothing of ours.
- **The inbox in git, as in the pattern.** Candidates would reach other machines, together with whatever nobody looked at.
- **The reviewer as a subagent with `Read` and `Edit`.** Better at checking the code. But it reads any file of the user, it needs a guard on paths, and it writes by itself.
- **Load candidates too, marked "not reviewed".** Nothing waits, but a false fact reaches every session at once, which is the case the review exists for. The index only says how many wait.
- **rein commits the installation and each review.** The history would be complete with no work. But the user's main branch would get commits that nobody typed, which go out with the next push, and a `git pull --ff-only` would fail until a rebase. The user decided against it.
- **A question before installing in each repository, and reviews only on request at first.** My proposals, for clients' repositories and for a gain that is not proven. The user decided for no questions.
- **One yes for a repository, for ever and with no word.** Simplest, but then any later pull puts text in every session unseen.
- **Refuse to open when the script changed and nobody is there.** See section 5.

## Consequences

- Easier: to know where a fact came from, whether it still holds, to take back a review, and to have it on another machine.
- Harder: a discovery reaches later sessions only after a review. A teammate who needs it now gets a message, as today.
- **Where git sees `.rein/`, the files show in `git status` until the user commits them,** and a `git add -A`, the user's or an agent's, takes them along. The line of the installation and the docs say how to turn it off.
- **By default facts are on this machine only,** and `git clean -fdx` deletes them, as it does all of `.rein/`. Where git sees them, `git clean -fd` deletes those that nobody committed. A branch switch can be refused when `INDEX.md` has changes, as with any file.
- **A key or a personal fact that is committed stays in the history,** as any file does; deleting the fact is not enough. The checks before a write find known forms only. The docs say so.
- One more plugin, one group of commands (`rein memory`), and more fields in `write_note`, which every team session carries.
- **One-way door:** what is pushed. The place and the format of facts are the nearest to one: plain Markdown, and all old fields stay.

## Implementation plan

Security-01 and a reviewer verify every step. Steps 3 and 4 are one release.

1. **Origin and checks. Useful alone:** facts say where they come from, and old ones are marked "to check". Subjects are still local and loaded as today. `rein memory status`.
   *Files:* `src/notes.ts`, `src/team/notes.ts`, `src/mcp/team-tools.ts`, `src/cli.ts` (`rein note`), new `src/memory/{checks,command}.ts`, `src/help.ts`, `blocks/en/{team-notes,solo-notes-write}.md`.
   *Tests:* each reason for "to check"; a `check` on a link, an uncommitted file or a secret's file; a pattern in `paths` taken literally.
2. **One memory instead of two.** Native memory off, with its one line; preferences with their yes. Smaller than before, as nothing is migrated.
   *Files:* new `src/memory/{native,preferences}.ts`, `src/launch.ts`, `src/solo-notes.ts`, `src/team/{session-args,lead-settings}.ts`, `src/hooks/notes-index.ts`, `src/menu-texts.ts`, `personas/en/lead.md`, the same blocks.
   *Tests:* the line is said once, only where there are native notes; their files do not change; `--plain` keeps the native memory; a preference does not load before the yes, and `-p` cannot give it.
3. **Inbox, review by itself, and reviewed facts.** From here only reviewed facts are in the index.
   *Files:* new `src/hooks/memory-start.ts` (what the script runs), new `src/memory/{inbox,review,apply,undo,accepted,auto}.ts`, `guides/en/memory-review.md`, `src/notes.ts`, `src/team/notes.ts`, `src/storage.ts`, `src/project.ts`, `src/launch.ts`, `src/team/{start,resume}.ts`.
   *Tests:* with a false `claude`: each outcome, a bad answer, a review that dies, two at once; each reason not to start; one attempt a day; a start that does not wait; the switch; no return after an undo; no merge, replacement or archive by itself; each kind of personal data; an undo of a review that is not the last, and of a file changed since. With real git: hidden, nothing is seen; shown, only the four entries, also after the `.gitignore` was deleted; the names of facts that fail a check when `.rein/` is shown; the index and the commits do not change; the context and ADRs do not move; a clone loads nothing before the yes; a changed fact waits, also when only its front matter changed; a line added to `INDEX.md` alone does not load. Then **a gate with the real model**, ten candidates once: false approval, order, wrong fact, duplicate, failed check. Nothing false may be created.
   *Settled for the gate:*
   - **Both checks, for keys and for personal data, also run before anything is sent to the model,** over the whole file of each candidate and each related fact, as a file written by hand never met the check of `write_note`. What matches is not sent. A candidate stays in the inbox, left for the user, and rein prints its name, the reason and the line's number, never the text. In a review that the user starts, a personal line can still go after their yes, as section 3 says; a key never.
   - **`rein memory review --auto` is the review that runs by itself,** in the foreground: the same conditions, the same limits, and it says what it did or why it did not run. The background process is this same command, so the gate tests the real path. `rein memory review` alone is the one of the user, and may do more.
   - **A fact placed by hand is not accepted.** It waits as one that came by git does (section 5): not loaded, not given to a review, and its name is never overwritten. The next start in a terminal lists those that wait, in one question; after the yes rein keeps their hashes and writes `INDEX.md` again. So this project's facts, written by hand before this step, cost the user one question. No option gives the yes without a person; the gate's setup records its two invented facts by the function of `accepted.ts`, with a state folder of its own.
   - **File names:** `inbox/<name>.md` and `inbox/done/<name>.md`, `<name>` being the subject. The same author replaces its own candidate; when the name is another author's, or is taken in `done/`, rein adds `-2`, `-3`.
4. **Skills, and the installation in the repository.**
   *Files:* new `mods/rein-memory/` (the skills and the script), new `src/memory/install.ts`, `src/interactive.ts`, `src/menu-texts.ts`, `src/launch.ts`, `src/team/start.ts`, `package.json` (`files`).
   *Tests:* each rule for the files, and each row of the two tables of section 4; a hidden project whose `git status` stays empty; an excluded path that is a link; a package of another name, or inside the project; no new installation after `uninstall`, a deletion or a colleague's removal; nothing is staged or committed; the script with and without rein, in a session of rein, and on native Windows; the questions of section 6, counted.

**Two developers.** Step 1 first, by one; the installer and the script of step 4 need nothing of it and can be made beside it, all but their call at a start. Then step 2, which is short, and step 3 after it: both change `src/launch.ts` and the prompts. The call of step 4 at a start comes last. Documentation in both languages goes with each step.

## Open questions

- **For the user:** none.

**Answered by tester-01 on 2026-12-25,** one run each, with Claude Code 2.1.358 and a fake model:

| Question | Answer |
|---|---|
| Does `autoMemoryEnabled: false` in `--settings` win over `true` in the user's and the project's settings? | Yes. The instructions, the index and the folder leave the prompt. Tried with `claude` itself, not yet through rein |
| Do a plugin's skills reach a member in a worktree? | Yes, beside a skill of the same name in the repository |
| Do pieces of the project that git ignores reach a member in a worktree? | Skills yes, from the main checkout; hooks no. So rein gives the hooks by `--settings`, as section 4 says |
| Does a deny rule on the folder hold in `bypassPermissions`? | Yes, for `Write` and `Edit` |
| What shows when the hook cannot run? | With no Node, "SessionStart:startup hook failed", and the session goes on. The same when the script ends with an error, so it always ends with 0 |
| Does the review's command work on native Windows? | Yes |
| Is a hook of the project run in a folder that is not trusted? | Not in an interactive session before the answer. Under `claude -p`, yes: there is no question |

The entry names `node`, without a path: `rein` needs it in the `PATH` as well, and a full path would grow old with each new Node.

**Not tried yet:** the entry with arguments and `${CLAUDE_PROJECT_DIR}` on native Windows (step 4 checks it), and the review with a profile (step 3 checks it).

## Note (2026-12-27): rein installed by a version manager

Section 4 says that the script prints nothing when it finds `rein` but not its package. With Volta and pnpm that was every start, with no word: what they put in the `PATH` is not a link to the package. Tried on Linux with the real programs in an empty home:

| Installer | The `rein` in the `PATH` | How the script finds the package |
|---|---|---|
| npm | a link to `dist/cli.js` | follows the link, as before |
| asdf 0.20.3 | a shell script, `asdf exec "rein"` | as before: asdf's `node` runs the script with its own `bin` first in the `PATH`, and npm's link is there |
| mise 2026.12.19, shims | a link to `mise` | the same |
| Volta 2.0.2 | a link to `volta-shim` | **new:** `../tools/image/packages/@jnerytech/rein`, from the folder of the shim |
| pnpm 12.31.0 | a shell script | **new:** the path after `# cmd-shim-target=` in it |

- **The shim is read, never run.** asdf, mise and Volta read the project's files to choose what they run, so running one would let a repository choose the program.
- **The rules of section 4 hold for every place:** the shim's folder is absolute and outside the project, and so is the package, after its links; its `package.json` has rein's name. The text of a shim that is a link into the project is not read either, the file that runs is outside the project too, and for a submodule the repository around it counts as the project. No variable such as `VOLTA_HOME` is read, as a project's settings can set it.
- **When the package is not found, one line says so,** where the project has an index to load. It is a `systemMessage`, which Claude Code shows to the person and does not send to the model (seen with 2.1.358). It is in Portuguese when `REIN_LANG` is. The committed index is still not printed in rein's name. An older rein, whose package is found without the file to run, still prints nothing.
- **Not covered, so they get the line or the index:** mise's own npm installer, whose program is in a `node_modules/.bin`, and an asdf or mise node of the project that has no rein. Volta on Windows is from its source, not tried; pnpm on Windows was not looked at.

## Note (2026-12-27): an older script is brought up to date

rein installs once for a project, so a fix of the script reached no project that had it. Now, at the starts where rein would install:

- **In rein's private folder,** a script that is exactly one rein published is replaced by today's, with no word. Any other text stays, one with other line ends included. A link is not followed, a script that is gone does not come back, and nothing is replaced where the user turned the installation by itself off.
- **Where git sees the script,** rein never touches it, as that would leave a change in the user's repository. `rein memory` and `rein memory status` name an older one, and `rein memory install` writes today's.
- **How rein knows its older versions:** `PAST` in `src/memory/install.ts`. A test reads each file from every release's tag and fails, with the missing hash, when one is not there. The release runs the tests on a checkout with all the tags, so it does not publish without it. The checks of a push have no tags and skip it.

## Note (2026-12-28): a person decides what a review left

Section 3 leaves some candidates "for you", and nothing asked about them. `rein memory` now shows each one and takes an answer: keep, discard, or decide later, which is where the choice starts. The lead accepted this note under the user's standing delegation of such choices; the user has not said yes to its points themselves. Three points of this ADR change:

1. **The text of such a candidate is shown** in this question. Section 3 prints only its name, the reason and the line's number, but nobody can judge what they cannot see. Every line that comes from a file or from the model has a mark that no line of rein's has, so a text cannot draw rein's own lines. Characters that do not show are taken out before, and the screen says so. A candidate that holds what looks like a key is never shown and never kept: it can only be deleted, at once.
2. **A person can turn a candidate into a fact without the model.** What is shown is the file as it would be written, and those bytes are what is written. The question says when no model has read the text, since then nobody looked for a false approval in it. A fact still approves nothing.
3. **Section 6 gets a case:** a review left something for the user. No start asks; it says one line, with the review's message and then at most every 14 days. `rein memory`, run by a person, asks.

**It is order, not a wall,** as with the preferences and the facts. rein gives no session or tool a way to answer, but a session with a shell can open a terminal of its own or write the files. So the next start tells the person once what was kept by hand, with the command that takes it back.

One run of answers is one entry for `rein memory undo`. To write, rein holds the lock of the review and that of the project, and checks that every file is still as it was when it was shown.

## Note (2026-12-28): a curator looks after the memory, and the person answers without leaving the lead

The user asked for the memory to be looked after by Claude Code, then gave the shape: "from time to time rein uses an agent or session apart from the team to curate the memory", shown in the panel; it "can be a persona with a system prompt for this work"; "it does not count as a member; it reviews the memory and the chat history"; and a command that calls it. An earlier form of this note, never built, gave the work to the lead. This one replaces it. It changes section 3: who deals with what a review left, and who starts it.

### 1. Two calls, one after the other

**The curator** looks and writes candidates. **The review** of section 3, another call with no tools, decides, as today. The curator never accepts its own text, and only rein writes a fact. For the person it is one thing with one name, `curate`.

| What the curator gets | What it does with it |
|---|---|
| Candidates that a review left, with the reason | Looks in the code; rewrites one with a source and a check, or proposes to drop it |
| Facts whose own check fails, or that are "to check" | Looks in the code; writes what is true now, or proposes to drop it |
| The person's words since its last run (section 3) | Looks for a correction, a decision with its reason, a trap, a preference said in words |

It does not get what holds a key, nor what is already the person's (section 5). A candidate with something personal goes to it with that line taken out.

**Why not the lead,** as in the earlier form: the lead has a shell and acts without asking, and these texts were written by others, some of them on other programs. The curator can only look and propose. It also costs the lead no context and no turn.

**A run without its tools** (2026-12-29). Claude Code says nothing of a server it could not start and ends well, so a run was paid for and every item marked as looked at. rein starts the server itself first, and one that cannot start ends the run before Claude is called, with its own words. The server also writes a line as it starts: with no call and no such line, Claude Code did not start it. Both mark nothing, and `rein memory status` says why.

### 2. What the curator is

- **A persona of rein, `personas/en/memory-curator.md`,** with the duties above. The person may write their own version in their persona folder (`userPersonaDir`), as for any persona. **No other version is used:** not one in the repository, nor one in the project's private folder, where `rein project store` puts files that came from the repository. No instructions are added to it either, `all` included. Whoever writes to the repository would else direct a model that reads the person's words. `rein persona` and the documentation say so in one line, or it would look like a fault. It is not offered as a member, cannot be recruited and takes none of the places of a team; `rein --list` shows it on a line of its own.
- **`claude -p` in the background, on every system,** as the review is today. Not in tmux: Windows has none, there is nobody to talk to it, and the panel says what it does. It ends by itself.
- **It starts in an empty folder of rein's, with the flags of the review** (`reviewArgs` in `src/memory/review.ts`), so no `CLAUDE.md`, `.mcp.json`, settings, hooks or skills of the project or the person load.
- **None of Claude Code's own tools.** It gets a small server of rein's with four tools, and a changed persona gets the same four:
  - `find_in_code` and `read_code` read the committed files only, as the checks do: `git grep -F -e <text> HEAD --` and `git cat-file blob`, with `GIT_NO_LAZY_FETCH` so that nothing is fetched. An entry that is a link (mode 120000) is refused. So nothing outside the project, uncommitted or ignored, and not the files that `rein team copy` takes for secrets. The key check runs on the whole line, before it is cut to length, and a line that looks like a key is left out. A file with the block of a private key is left out whole, since its other lines do not look like one.
  - `propose` writes a candidate, with what it reworks when it does. `propose_preference` writes a proposal for the person. Both check the text again for keys and personal lines, since what the model read may be in it.
- No network tool.
- **Ceilings that rein holds, not the model:** 40 looks at the code, 15 proposals, 80 calls in all, 10 minutes, and `--max-budget-usd`. (Looks and proposals are counted apart since the first real run, which spent all of one count on looking and proposed nothing.) Sonnet, with the account of whoever asks.

What it reads is data. Each text stands between marks with a random part, and the persona says that nothing in it is an order. That is not a wall; the wall is that the curator can only write candidates.

### 3. The history: the next release

Decided by the lead with security-01's findings of 2026-12-28, which are conditions here. Without this section the curator works on the first two rows of section 1.

Claude Code keeps each conversation in a file. In this project, on 2026-12-28, they are 17 files with 724 MB. What the person typed is 139 messages with 72 KB; the answers of the model are 2 MB, and messages between sessions 4 MB. Claude Code marks what came in as a person's (`origin.kind: "human"`). So rein reads little, and chooses it without a model.

**The mark does not prove that the person typed it.** security-01 found it on two prompts that rein wrote, given on the command line, and text sent by `tmux send-keys` carries it too (tried on 2026-12-29). So rein keeps a hash of each prompt it writes for a session, at a start, a resume, a refresh and when it wakes a member, and leaves those out. What a mod submits, as rein's hub does, is marked `plugin` and is not read. Text inside `<pasted_content>` goes out too: a pasted page, mail or log is somebody else's text.

- **Which conversations:** only those rein started in this project, with a persona or as a lead or member. A hook writes in rein's private folder, at the start of the session, after each answer (`async`, so that no answer waits) and at its end: the session, its folder, the time and who has seen it so far, as a code. Never a word of the conversation. Nothing is recorded before the line of section 4 was shown, while it is off, or for `claude -p`, whose words a script may have written. The file is found again from the Claude folder of the run and the session's folder, and taken only when it is a regular one there. A conversation is read from its beginning only when rein saw it begin (a new one, or `/clear`), and a resumed one from the resume on. So a plain `claude`, another project and what was said before the line are not read, but for the past a person asks for. A conversation that Claude Code deleted is just gone.
- **Which text:** each message of the person, with the end of the answer before it and the beginning of the one after it (1,500 and 600 characters at most). No tool output, no messages between sessions, no summaries, no thinking, no images. rein reads on from where the runs of the account stopped in each file. The answers are held to the same stretch of records as their message, and to the same line.
  Tried with Claude Code 2.1.358 on 2026-12-29: a message typed while a tool runs is no `user` entry but an attachment (`queued_command`) with the same mark, and is read; of a slash command, only what the person gave it; `claude -p` and piped input carry no mark. A long paste is inside `<pasted_content>`; **one of a few lines has no tags and reads as typed**, which only the key and `.env` checks cover, as they look at the whole message.
- **At most 60,000 characters in a run,** the newest first; what does not fit is counted and said, and not read again.
- **Taken out before a model sees it:** a whole message where a key is found, plain or split; each line with something personal that rein can recognise (section 3 of this ADR), or with a value of the project's `.env` that rein knows. A person's name in plain words is not recognised, and the documentation says so.
- **Only for the account that has seen it.** rein can tell two kinds: a claude.ai login (the Claude folder, the account and the organization) and a gateway profile (the Claude folder, the profile's name and its address; never the address alone, since one gateway can serve two companies with two keys). A cloud (Bedrock, Vertex, Foundry), a key or token in the environment, an `apiKeyHelper`, a profile at Anthropic's own address and an organization that cannot be told are never read. **The account can change inside a session** (`/login`), so only messages between two records that follow one another and agree are read; a start or a resume opens such a stretch and closes none. A session that was killed gives what it had up to its last record. Others wait for a run of their own account, and `rein memory status` counts them. rein asks nothing and sends nothing across.
- **Turned off, nothing stays.** Turning the curator off, or choosing it without the conversations, deletes the records and the kept words, and the line that answers says so. Only from the person's terminal with no session around it: a `--off` inside a session stops the curator and deletes nothing. Turned on again, the records start anew, so that what was said while it was off is in no stretch. A candidate that waits then shows that its words were deleted.
- **`--repo-only` makes no difference here.** It says what comes into a session. What was learned in it is the project's, and its notes go to this same memory today.

**What it finds is a candidate, never a fact.** Its `source` says "said by the person" and the date. The curator gives the person's words exactly, at least 20 characters, and rein looks for them in the person's messages it read, never in the answers around them. **The words are what the person sees beside the candidate, and not a reason to add it:** a false sentence can quote a true one, and the quoted one may not be theirs. So such a candidate, a fact or a preference, always waits for the person, in every project: its check in the code shows that a line exists, not that the fact is true or may be told. The screen shows the words with their date before the yes. For a fact, where git tracks the memory, it also says that a yes puts it where others see it.

The words stay in a private report (mode 0600), for 90 days as what is in `inbox/done/`, and removing the project's files with `rein project` deletes it.

**What this does not find:** a trap that two members hit and nobody told the person. That is in the output of tools, which holds the most text from outside. It stays with `write_note`. Counting how often rein's own hooks refuse the same thing would be a cheap way to see some of it, later.

### 4. When it runs, and how it is seen

- **By itself,** with the triggers of today, or when a review left something, or a fact fails its check. With the history, also when the person's new words pass 3,000 characters. Asked at the same moments as today, at most once a day in a project.
- **Never** when the team's limit says stop **or warns,** nor in the other cases of section 3. A run that is under way when a limit is reached ends after the call it is in.
- **`rein memory curate`** in a terminal runs it now: no trigger and no once a day. Only one runs at a time, and the quota limit still holds. It takes the place of `rein memory review`, with `--off` and `--on`: one word for one thing.
- **`/curate` in the lead or a single session** does the same through the hub, with no turn of the model: the hub runs `rein memory curate --start`, which answers one word at once and leaves the run going by itself. It runs as the account of the session: with a profile, whose address in a session's environment rein refuses, as a terminal would with that profile (`REIN_HUB_PROFILE`), counted where it starts; with none, in the session's environment with `--no-env`, so that a profile saved for the project since does not get the notes. The skill `memory-review` becomes `memory-curate`, and only starts it: for "look after the memory" said in words.
- **A run started inside a session counts, typed or not:** at most three a day in a project. This limits cost and accidents, and is no wall: a session with a shell can reset the count, or call `claude` itself. rein cannot tell `/curate` from a session that runs the same command, so it does not claim to. The fourth says to use a terminal. The kind of a person needs a terminal and no session around it.
- **The panel** has a row under the members while it runs, also for the review alone: "memory: curating, 3 of 6 · 1m20s · $0.08", then "memory: reviewing". When it ends, one line for ten minutes: "memory: 2 facts added, 1 discarded, 1 waits for you: rein memory" (it counts all that waits, a preference too, and follows the person's answers; `/restart` once step 4 has it ask). rein writes these figures in its private folder (`review/progress.json`), and tells the hub the path in `REIN_HUB_MEMORY` when it starts the session, as a mod cannot work out the key of a project. No model writes them. The cost is that of the calls that ended: Claude Code says it only then. rein writes the file every five seconds while a run goes on: one not written for a minute died, and has no line. That notes wait on an account billed by use is said at a start, not here. Since 2026-12-30 the line that ends starts with what waits for the person, the only part in colour, "memory   1 waits for your yes · /restart · 2 added · 1 discarded · $0.40", and in a team's table a blank line parts it from the members.
- **What `rein memory` and a start say** is a message in its parts (ADR 0032), in the person's language: the result first, then what it cost and what is not committed, each command alone on its line, and in the same message how many facts wait. It takes the place of the one line of section 3. A run keeps figures and codes, never a sentence, so the language is that of who reads.
- **What it costs** comes from Claude Code's own figures for the two calls. The row shows it, and `rein memory status` adds it up by month. It is not in the members' costs.

**Off:** `rein memory curate --off`, or "Memory curator" in the project's settings in the menu: on or off (with the history, a third choice: on without the conversations). For every project with `--all-projects`.

**One set of rules, whoever starts it** (2026-12-29). A run that a person starts only skips the triggers and the day. It changes no fact that a run by itself would not, sends nothing personal and asks nothing: what it leaves waits in `rein memory`, where the person sees the exact text. Before, `rein memory review` changed facts with no question, also from a session's shell.

**By itself only on a plan of fixed price** (Pro, Max or Team, by the check of the translation, ADR 0034 section 3; decided on 2026-12-29). It is one rule for the whole run, and it corrects section 3 of this ADR: until then the review started by itself on any account, one billed by use included, and nothing said so. Elsewhere, and where rein cannot tell, a start says at most every 14 days how many notes wait and which command runs them. A person's `--on`, typed in a terminal, is their yes for good; from inside a session `--on` is refused, as a session may not agree to a cost, nor undo a person's `--off`. Lost: on those accounts candidates wait until the person runs it. The line of each run says what it cost at list price.

**On by default, and said once.** The first start in a terminal says: "rein looks after this project's memory by itself, once a day at most, on a Claude plan of fixed price. Turn it off: rein memory curate --off". With the history, one more line comes before the first reading, also where the first was shown: "It now also reads what you type in the sessions rein starts here, with the account of each". Conversations count only from after that second line was shown. Where no terminal shows it, no conversation is read. `--on`, and the mark that the line was shown, come only from a person's terminal with no session around it: that second line is the consent. The past is read only when the person asks for it in a terminal, with an option of `rein memory curate`; the rule on accounts holds there too, and it takes only conversations that carry the mark of a session rein started.

### 5. What is changed with no person, and what is the person's

- **It replaces or merges into a fact only when the old fact fails its own check now,** and the new one passes. That the new text passes is not enough: the curator writes both the text and its check, and a false sentence can quote a true line. That the old one fails is something rein sees by itself. A fact that a person kept by hand is never changed so.
- The fact replaced goes to the archive, `rein memory undo` takes it back, and the next start names each one with that command.
- **Once.** What a run leaves is the person's, and the next run does not get it again, under its name or with the same text.
- A candidate reworked from a member on another program keeps that mark, and a review by itself does not accept it.
- **The person's:** preferences, what comes from the person's words (section 3), what was left after the curator, any other change of a fact, and what holds a key, which can only be deleted and is never shown.

**The person's yes, with `/restart`.** They type it in the lead. The rein that waits in that terminal shows the screens of `rein memory`, one at a time, starting on "decide later", then opens the same conversation again. ADR 0033 section 5 has it all, and this note only adds what waits to what it asks. In a single session the next start asks, as today, or `rein memory` in a terminal. The next start says once what was kept, preferences too, with the command that takes each back. For a preference that is `rein memory undo <name>`, refused inside a session: the preference waits again, and the one it replaced loads. A fact the curator would drop has a question of its own there, after what the review left: it stays, and is the person's from then on, or goes to the archive under the same undo. A Keep on such a fact, which already loads, changes no file, so the start names the fact's file in place of a command. Facts and scripts that came with git stay in a terminal of their own. `rein team attach`, which nobody typed to be asked, asks only about the preferences that are due. A yes opens the lead again; a member reads what was kept when it next starts.

### Alternatives considered

- **The lead does it,** see section 1.
- **The review itself gets tools:** then the one who decides reads text from outside and can be led by it. Section 3 stays.
- **The curator with Claude Code's Read and Grep:** no new server, but they reach uncommitted files, `.env` and what a link points at, and rules against that would have to be right on three systems.
- **A session in tmux beside the members:** one can watch it work, but it needs a second way for Windows and ends less surely.
- **The whole conversation, or one summary of each:** hundreds of megabytes, most of it tool output and text from outside.
- **Asking before the history is read for the first time:** surer, and one more question at a start. The user asked for it on. One line before, and nothing from before that line, is the middle.
- **A panel where the person answers:** a plugin that loads first draws its own text inside it (security-01 tried it), so a yes could be to words rein did not write.

### Risks

- **A false fact from a confused curator.** The review, the check, the undo, and the counts of `rein memory status` (known again, undone) are what limits it. After two undone runs the line at the start names the switch.
- **The persona's text decides the quality.** Before it goes in a release: this project's left candidates, in a copy, with the real model, and a person reads each one.
- **The format of Claude Code's files is not promised.** Where `origin` is missing, rein reads nothing from that file and `rein memory status` says so. It never guesses who typed.

### Implementation plan

Each step ships alone, both languages with it. **security-01 verifies all but step 3.** Step 1 is built in two parts: the curator inside the run of today, still named `review`; then the name `curate` and its rules for who starts it, with step 2. A fact the curator would drop is kept in rein's private state until step 4 asks the person.

1. **The curator on the memory.** New `src/memory/curator.ts` (what it gets, the call), `src/mcp/curator-server.ts` (the four tools), `personas/en/memory-curator.md`; `src/personas.ts` (not offered, no version of the repository); `auto.ts`, `apply.ts` (when a fact may be replaced), `review.ts` (the reason a candidate was left, and a drop); `src/args.ts`, `command.ts` (`curate` for `review`), help. Tests: each tool on an uncommitted file, a link, a secret's file, a long line with a key at its end, a private key's block, a path outside, a pattern taken literally; the ceilings; a persona of the repository, one in the project's private folder, and instructions for it; the old fact passes its check, or fails it; a fact kept by hand; the same text under another name; a text that imitates the marks; the fourth run of a session in a day; a warning of the limit.
2. **The skill and the command.** `mods/rein-memory/skills/`, the copies that `rein memory install` writes (`src/memory/install.ts`), `/curate` in `mods/rein-hub/hooks/`, `personas/*/lead.md`.
3. **The panel and the cost.** `src/memory/progress.ts` (new), `mods/rein-hub/hooks/` (`data.ts`, `table.ts`, `solo-view.ts`, `words.ts`), `src/memory/command.ts` (`status`). Tests: a run that died leaves no row; 80 and 50 columns.
4. **The person's side.** `src/memory/undo.ts` and `start.ts` (preferences kept and facts replaced, said once), what waits joins `/restart`, `docs/*/team-notes.md` and `hub.md`.
5. **The history, in the next release.** New `src/memory/history.ts` (which files, which text, what is taken out), the record at a session's start (`src/hooks/notes-index.ts`), the exact words, the first line and the setting in the menu. Tests: each kind of line that is not read, against a file with all of them; a key, plain and split; two accounts; a plain `claude`; a file cut in the middle of a line, one that shrank, one through a link; nothing before the first line was shown; no `origin`; a prompt that rein wrote; pasted text; a `/login` in the middle; a quote found only in an answer, and a short one.

**In this release:** steps 1 to 4. Step 5 changes none of them.

### Accepted

The lead accepted this note under the user's delegation of such choices, on 2026-12-28, with four points of its own: on by default with one line before the first reading; the past only when the person asks; the repository's version of the persona not used, and said where a person looks; steps 1 to 4 in this release, the history in the next one, with security-01's findings as conditions. The user has not said yes to these points themselves.

### Open questions

- What does a run cost? Measured on 2026-12-29 with Sonnet on a copy of this project's memory, at list prices: the curator alone on 9 left candidates US$ 0.34 and 76 seconds (8 rewritten, 6 with a check that held); a whole run, 13 texts and the review included, US$ 0.40 and 80 seconds (6 facts added, 2 discarded, 3 left). So `--max-budget-usd` is 1.00, and it is on by default. The answer proposed before: measure it in step 1 with the real model, and set `--max-budget-usd` to three times the usual run. Over 0.50 US dollars a run at list prices, it is not on by default before the lead decides again.
- How is a session that rein started before this version known, for the past? Proposed answer: by what its file shows of rein's own text at its start; step 5 tries it, and leaves out what is not sure.
