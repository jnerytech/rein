---
id: "0015"
title: "Project context changes only by a guided session the user starts"
status: proposed
implementation: not-started
date: 2026-12-16
related: ["0003", "0004", "0007", "0013"]
supersedes: []
superseded-by: null
refs: []
---
# ADR 0015: Project context changes only by a guided session the user starts

## Context

Project context (ADR 0003) is persistent instruction text. `.rein/context/all.md` and `<persona>.md` go into
the system prompt of every session of the persona, in every team and worktree. A wrong line repeats in
every session. The trigger: `.rein/context/devops.md` told the devops to run `npm publish`, when the
pipeline publishes, and a setup session could only answer "run `rein context edit devops`".

What exists today:

- The lead interviews the user and writes context itself (`blocks/<lang>/project-setup.md`,
  `team-context.md`; `pendingSetup` and `contextInUse` in `src/team/session-args.ts:162-167`). In repo mode
  it writes layer 2 and runs `rein context promote --replace`, which moves the file into `.rein/context/`
  and records its text as seen, so the notice "the repository adds project context" does not fire
  (`src/project.ts:1131-1195`).
- The approval is a convention of the model. The lead's guard lets it write anywhere in `projects/<key>/`
  (`src/hooks/lead-guard.ts:42-70`), and `promote --replace` runs from its Bash. An injected instruction
  that skips the question writes to every later session.
- A user-started guided session already exists: `rein context new <all|persona>` (ADR 0003, step 5) opens
  the persona-creator in its project-instructions mode, with the file chosen by rein, in `acceptEdits`
  (`src/context-new.ts`). It handles one file, nothing checks what it wrote, and nothing brings it to
  `rein team resume`.
- `launch()` ends rein with Claude's exit code (`src/launch.ts:137`), so no step can follow a session.
- A member cannot propose anything. It can only tell the lead.

## Requirements and quality attributes

- Nobody inside a team writes context: not the lead, not a member. No queue, no `propose`, no `apply`.
- The user changes context by one guided session that they start from the CLI: when they start a team in a
  project with no context, and when they resume a team and ask for it. It covers `all` and the team's
  personas, the lead included.
- After the session rein checks what was written, shows the exact change, and only what the user keeps
  counts as seen. Nothing else is read as approval.
- The lead's context applies only at `rein team resume`; members take it by `rein team refresh`. The user is
  told in plain words what restarts and how, in a few lines.
- No new question for a team the user did not want to change. No new dependency. No users yet, so old paths
  may go. The barrier is against the sanctioned path, not against an agent with Bash in yolo (ADR 0013,
  section 7).

## Decision

### 1. No session inside a team writes context

- The lead's guard stops allowing `projects/<key>/` for context (`REIN_LEAD_WRITABLE` goes; Claude Code's
  memory folder stays). The blocks `project-setup.md`, `project-setup-global.md`, `project-setup-storage.md`
  and `team-context-save.md` go. `team-context.md` shrinks to a notice: when a line of the context looks old
  or wrong, tell the user in plain words ("run `rein context new <persona>`, or choose to update the context
  when you resume the team"), and never edit it. In a project with no context, the lead says once that
  `rein context new all` sets it up.
- Everything that writes context or changes which context is read refuses inside a Claude Code session
  (`insideSession`, `CLAUDECODE`) and with no terminal, in the function that writes, as ADR 0013 does:
  `rein context new`, `edit`, `promote`, `link` and the review of section 4. `edit` runs `$EDITOR` through
  `sh -c`, as git does, so a session that sets it would run a script as the user. The lead loses `promote
  --replace` with the rest. The `!` shortcut of the lead's session keeps `CLAUDECODE`, so the user runs
  these from another terminal.

### 2. One guided session for several files

- `rein context new [<all|persona>...]` opens one persona-creator session for the files named (with none,
  `all`). rein picks every path (`contextTarget`); the first message lists them, and the creator interviews
  once, drafts at most 15 lines per file, shows the draft and writes only after the user approves. The
  persona-creator text (project-instructions mode, both languages) says "one file per path listed".
- For a team, the offer lists `all`, the lead's persona and each persona of the active members, all marked,
  and the user unmarks what they do not want to touch. The default is `acceptEdits`, as now.
- A guard keeps the session's edits in those files. `acceptEdits` approves any edit, so the session gets
  `--settings` with the hook of `lead-guard.ts`, generalized to a list of allowed files (the same code, an
  environment variable with the paths). Bash is not covered: its own prompts stay, and what the project
  holds is data, as the creator's text already says.
- A session that ends without changing a file leaves it alone.

### 3. The session runs inside the command that offers it

- `launch()` is split: `runSession(bin, args, hooks)` returns a promise with the exit status, and `launch`
  is `runSession` followed by `process.exit`, as now. The signal handling stays the same. The commands below
  use `runSession`, so rein goes on after the session: it reviews (section 4) and then starts or resumes the
  team in the same terminal.
- **Starting a team in a project with no context.** `pendingSetup` is true and the user has not declined:
  before anything starts, the CLI asks "This project has no context yet. Set it up now? [y/N]" (the
  `ask-sync.ts` question, default no). Yes runs the guided session for `all` and the team's personas, then
  the review, then the team starts. No records the decline (`rein context decline`) and says in one line how
  to undo it. The question about git tracking `.rein/` (`project-setup-storage.md`, asked by the lead now) is
  asked here, once, before the session. Not asked with `--print-cmd` or with no terminal.
- **Resuming a team.** `rein team resume --context`, and a new choice in the team menu's resume step
  (`Resume` / `Resume and update the context first`, `src/team/menu.ts:204-234`) run the session and the
  review, then resume. A plain `rein team resume` asks nothing new.

### 4. After the session, rein checks and the user keeps or undoes

- Before the session rein copies each target to `projects/<key>/context-prev/` (private, mode 0700, not in
  the repository, `lstat` on each level, copy created with `openSync(tmp, 'wx', 0o600)` and a random
  suffix). It also keeps the text and hash in memory.
- When the session ends, for each target rein reads the file safely (a regular file, no link in its path as
  `assertReinLayerPath` checks, at most 64 KB, no NUL) and checks the **whole file** against a hard set. Any
  character of `\p{C}` except the line feed, or of `\p{Z}` except the plain space, is refused: the zero-width
  characters, bidi controls, variation selectors, the tag characters U+E0000 to U+E007F (invisible to a
  terminal, read by a model), U+2028 and U+2029. A file with one is not kept: the review names the line and
  restores the previous text.
- The **changed lines** (the diff against the copy) are also looked at, but only flagged, because the user
  is there and a refusal would also catch honest text: a letter outside ASCII and Latin-1 and Latin
  Extended-A (a possible look-alike), a URL or `mailto:` or `data:`, `<` or `>`, a backtick, and the words
  `sudo`, `curl`, `rm`, `npm publish`, `ignore`, `execute`, `rode`, `apague`, `sempre`, `nunca`, `always`,
  `never`, `run`, `delete`, in any case. A flagged line says "this line tells an agent to do something".
- rein shows the diff with two lines around each change, the line count after (a warning past 80, as now)
  and every character outside printable ASCII that is not a normal accented letter drawn as an escape
  (`\u{…}`), so what the user sees is what is in the file. Then "Keep it? [y/N]": the default undoes. There is
  no flag or variable that answers it. This is per file.
- **Keep** records the hash of the text that was shown as seen (`seenRepo` in `project.json`, as
  `replaceContext` does), and removes the copy. Before it records, rein reads the file again: if the hash
  is not the one the diff was made from, it says "the file changed while you were reading it" and shows the
  review again. **Undo** restores the copy (through `wx` and a rename; a file that did not exist is
  removed) and says so. An unkept change is never marked as seen, so the notice of ADR 0003, section 6
  fires for it at the next start.
- A review the terminal never finished (it was closed during the session) leaves the copy. `rein context
  review` runs the same check on whatever copy is there. The next `rein context` and `rein team resume` say
  that one is waiting.

### 5. What restarts, and how the user is told

After the review, at most these lines, in plain words:

- **The team is down** (the usual case when resuming): nothing to restart. rein says "Context kept for
  `all`, `developer` and `lead`. Resuming team `x` with it." and goes on with the resume.
- **Some members are up** (`planResume` says `keep`): rein asks once, as part of the chosen flow, "Restart
  the idle members now so they take it? [y/N]". Yes runs the code of `rein team refresh` for them. A busy
  member is not touched: rein says "`developer-01` is busy; run `rein team refresh developer-01` when it is
  idle". Until then `rein team status` marks it `(context out of date)`.
- **The lead is open in another terminal** (`alive`): the lead is that terminal, so rein cannot restart it.
  It says: "The lead takes the new context when you close it (`/exit`) and run `rein team resume` in a new
  terminal."

### 6. What is kept from the discarded proposal queue

The earlier text of this ADR (proposals in a folder, `propose`, `apply`, verified by security-01 as a
design) is gone, and so is its code. Kept, because it still fits a user who reads a diff: the character
classes and look-alike rule (now two tiers, section 4), the hash of the target checked before the write, the
temporary file opened with `wx` and a random suffix, the atomic rename, the default of no, no flag that
answers the question, the refusal inside a session in the function that writes, and the escape display.
The `wx` flaw of `replaceContext` and `promote` (`copyFileSync` to `<target>.<pid>.tmp` follows a link a
repository can commit) ships first, as its own commit, before any step below.

## Alternatives considered

- **A queue of proposals, applied by `rein context apply`** (the earlier version of this ADR). It needed a
  store, a validator for free text from any agent, an approval command and marks in three places, and the
  user would approve a line out of the conversation that gave it. The user chose a guided session, which
  reuses `rein context new` and asks the user, not a model, to write. Dropped.
- **The lead writes after `AskUserQuestion`, as now.** The question is in the model's turn, which an
  injected instruction can skip. Dropped.
- **One session per file.** Simpler prompt, but a cold start and a new read of the project for each of up to
  eight files, and the same questions repeated. A single session with a list costs a longer prompt. Chosen.
- **Approve through Claude Code's permission prompt inside the lead's session.** It would show a command, not
  the diff, and it is not known to work in the lead's yolo mode. Dropped.
- **Ask "update the context?" at every resume.** A new question for a team the user did not want to touch.
  Dropped for the flag and the menu choice.

## Consequences

- Easier: the one place that changes the instructions of every session is a terminal the user is in,
  with a diff and a default of no. The lead's guard and the refusals inside a session close the paths rein
  gives agents. Fixing the trigger is one command: `rein team resume --context`.
- Harder: a member that sees a repeated mistake cannot fix it; it tells the lead, who tells the user, who
  starts a session. The flow has more steps than a queue would, and the user leaves the lead's session to
  do it. Context grows only when the user chooses.
- A session that follows a malicious README can write a convincing line; the hard set, the flags, the diff
  and the default of no are what stands between it and every session. A user who presses `y` without
  reading it gets what they read.
- An agent with Bash can still write the file by hand, as the user (`env -u CLAUDECODE`, a plain `cp`). The
  copy in `context-prev/` and `seenRepo` are files it can write too, so neither is an audit. What detects
  it stays: `(context out of date)` on sessions started before, and the notice for a changed repository
  file at the next start.
- One-way decisions: the name of the private folder `context-prev/` is internal and can change. The command
  forms (`new` with a list, `resume --context`) are public and cheap to keep. Everything else can change.
- ADR 0003, sections 3, 4 and 6 are amended: the lead does not interview or write; setup and updates are
  CLI sessions. Those sections are not rewritten.

## Implementation plan

0. **The temporary-file flaw, alone.** `replaceContext` and `promote` open the temporary file with `wx` and a
   random suffix (`src/project.ts:1131-1195`). Test: a link at the old temporary name is not followed.
1. **`runSession`.** Split `launch` (`src/launch.ts`); the signal handling and the exit status are kept.
   Tests in `tests/launch.test.ts`: the promise resolves with the code, `launch` still exits with it, a
   signal ends it as before.
2. **Guard for the creator's edits.** Generalize `src/hooks/lead-guard.ts` to a list of paths; build the
   `--settings` in `src/context-new.ts`. Tests in `tests/hooks/`: an edit outside the list is blocked, one
   in it passes, a guard that fails blocks.
3. **`new` with several files.** `src/context-new.ts` (parse a list, the prompt with every path),
   `src/project.ts` (`contextTarget` per name), `personas/{en,pt-BR}/persona-creator.md`, `docs`. Tests:
   `tests/context-new.test.ts` (a list, an unknown persona, `all` once), `tests/persona-structure.test.ts`.
4. **The review.** New `src/context-review.ts` (the copies in `context-prev/`, the hard set, the flags, the
   diff and its escapes, keep and undo, the hash check, the seen record), `src/project.ts` (`rein context
   review`), `src/cli.ts` (`new` goes through `runSession`, then the review), `src/menu-texts.ts` (English
   and Portuguese), docs. Tests, new `tests/context-review.test.ts`: each hard character refused; a flagged
   line is shown, not refused; the diff text; keep marks seen, undo does not; the file changed during the
   review; a file that did not exist before; a link in the path; a copy left by a closed terminal.
5. **The offers.** `src/team/index.ts`, `src/team/args.ts` (`--context`), `src/team/menu.ts` (the choice),
   `src/cli.ts` (the menu's resume and start), `src/team/start.ts` (the no-context offer, the git question),
   `src/team/refresh.ts` (the question for members that are up), `src/menu-texts.ts`, docs. Tests: no
   question in a plain resume; the offer only with a terminal and `pendingSetup`; "no" records the decline;
   the lines of section 5 for each state, with the fake host.
6. **Close the old paths.** `src/team/lead-settings.ts`, `src/hooks/lead-guard.ts` (no context folder),
   `src/project.ts` and `src/cli.ts` (`new`, `edit`, `promote`, `link` refuse inside a session and with no
   terminal), `src/team/member.ts` and `session-args.ts` (the notice instead of the setup), `blocks/*`
   (the files named in section 1), docs of ADR 0003's pages. Tests: the guard refuses a write in
   `projects/<key>/context/` and allows the memory folder; each command refuses with `CLAUDECODE` and with
   no terminal, called through the function; the lead's text names the commands and no longer says "write".
7. **Optional: detect a change made outside rein.** `keep` and `edit` record the hash of the text; a session
   start compares it with the file and says "the context changed outside rein".

Each step ships alone. Steps 5 and 6 are last because until then the lead still writes.

## What stays without a test

- That the persona-creator interviews well for several files at once, and that its draft is good: only real
  sessions show it.
- A real terminal: the diff and the question with wide characters or a narrow window; Ctrl+C during the
  nested session and what rein does after it.
- A real team: resume with members up and busy, and `refresh` from the same command.
- That a PreToolUse hook blocks an edit in `acceptEdits` on the Claude Code in use (it does for the lead in
  yolo): a lab check before step 2 ships.
- That a shell opened by `rein team attach` or by the team's tmux window does not inherit `CLAUDECODE`, or
  the user would be refused in their own terminal: a lab check before step 6.

## Open questions

- **One session for the files, or one each?** Proposed answer: one session, all the team's files marked.
- **What does "no" to the first offer do?** Proposed answer: it records the decline, so a team starts
  quickly next time; `rein context new` or `decline --undo` brings it back.
- **Does the first-time offer ask the git question itself?** Proposed answer: yes, once, before the session,
  with the existing `rein project store` choices.
- **Should text with typographic quotes or dashes be flagged?** Proposed answer: no. Only the letters outside
  Latin-1 and Latin Extended-A are flagged.
