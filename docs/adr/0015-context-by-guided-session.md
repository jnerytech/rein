---
id: "0015"
title: "Project context changes only by a guided session the user starts"
status: accepted
implementation: done
date: 2026-12-16
related: ["0003", "0004", "0007", "0013", "0016"]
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
  the persona-creator in its project-instructions mode, with the file chosen by rein, today in `acceptEdits`
  (`CONTEXT_NEW_PERMISSION`, `src/context-new.ts:25`). It handles one file, nothing checks what it wrote,
  and nothing brings it to `rein team resume`.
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
- **What this closes and what it does not.** It closes the lead's guard and the commands of rein for an
  agent that is confused, not for one that is hostile: `env -u CLAUDECODE`, `script -qc` or a plain `cp`
  get around the refusal. The members run without prompts and have no path hook, so a member that follows
  a hostile README can still write `projects/<key>/context/developer.md` with its Write tool, or
  `.rein/context/` through Bash, and the next session reads it. That is possible today and does not get
  worse. What covers it is the detection of step 7: the hash of every context file is recorded when the user
  keeps it, in all three layers, and compared at the start of each session and of `team start` and
  `resume`, with a notice in plain words ("the context of `developer` changed outside rein"). It warns at
  the next start; it does not prevent. A hook that denies those paths to the members would prevent it; it is
  a separate task (see the open questions).

### 2. One guided session for several files

- `rein context new [<all|persona>...]` opens one persona-creator session for the files named (with none,
  `all`). rein picks every path (`contextTarget`); the first message lists them, and the creator interviews
  once, drafts at most 15 lines per file, shows the draft and writes only after the user approves. The
  persona-creator text (project-instructions mode, both languages) says "one file per path listed".
- For a team, the offer lists `all`, the lead's persona and each persona of the team's members (at a
  start, the ones it is about to start; at a resume, the saved ones), all marked, and the user unmarks
  what they do not want to touch. The permission mode is `default`, not `acceptEdits` as now (see the next
  bullets for why): the creator already shows its draft and writes only after the user approves, so the
  prompt that `acceptEdits` saves is one per file, and what it costs is a class of writes nobody sees.
- A guard keeps the session's edits in those files. A guard is still wanted in `default` mode, where an
  allowed edit asks but is not refused, so the session gets `--settings` with the hook of `lead-guard.ts`,
  generalized to a list of allowed files. The list is one JSON array in one variable, which the hook
  parses: no path is split on a separator (the rule of `lead-guard.ts:13` and ADR 0004 stays). The hook
  compares each path for exact equality after `realish`, not by folder and prefix. Each listed path must
  be absolute, pass `assertPlainPath` (no control characters) and equal its own `realish` (no component is
  a link); on every edit the hook compares the `realish` of the target with that literal path. Without
  this a link `ctx/all.md -> outside/victim.md` passes, because both sides resolve to the same file.
  Tests: `all.md.bak`, `all.md/..`, a link on the file itself, a link in a parent folder and a path with a
  separator are refused.
- **The hook does not cover Bash, and in `acceptEdits` Claude Code approves some file commands inside the
  working directory without asking.** Measured by researcher-01 on Claude Code 2.1.349 (fake server, fake
  key): `cp`, `sed -i` (without a backup suffix), `touch`, `mkdir`, `rmdir`, `rm`, the redirections `>` and
  `>>` and the Write tool pass; `mv` asks (the documentation says it passes; it does not), `tee`, `bash -c`,
  `python3 -c`, `perl -i`, `dd`, `ln -s`, `git apply` and `find -delete` ask; anything outside the folder
  asks. A hostile README could make the session rewrite `.rein/context/devops.md`, which is not in the list,
  with `sed -i`. A second hole is the hook itself: the project can carry `.claude/settings.json` with
  `disableAllHooks: true`, and then `acceptEdits` approves every Edit and Write in the folder, including
  `package.json` and the CI workflows, which the hashes of the context folders do not cover. So the session
  starts with `--setting-sources user`, which does not read the project's settings (`permissions`, `hooks`,
  `env`, `disableAllHooks`) and keeps rein's own `--settings`. The project's `CLAUDE.md` is not a setting
  and is still read. If the user needs the project's rules in this session, or `hooks-check`
  (`src/team/hooks-check.ts`) finds `disableAllHooks` or `allowManagedHooksOnly`, the guard cannot be
  trusted: rein says so in one line before the session starts, and refuses `--mode acceptEdits` in that
  case. The mode is `default` anyway (next bullet). (Changed after acceptance, 2026-12-16: the refusal is
  now a warning; see the note at the end of the next bullet.) What follows is what is kept in depth for the
  user who chooses `--mode acceptEdits` and for a prompt answered too fast:
  - The session's `--settings` also carry `permissions.deny`: `Bash(sed:*)`, `cp`, `mv`, `rm`, `rmdir`,
    `touch` and `mkdir`, the pattern `LEAD_DENIED_COMMANDS` already uses, which the measurement shows
    holds with `LANG=C`, `timeout`, `env`, `xargs`, `command`, `nice`, `( )` and `$( )` in front; and
    `Edit(<path>)` for every context and persona file that is not in the list (`all` and each name of the
    persona catalog in each context folder, and the persona folders except the maintainer path), written
    relative to the project. The measurement shows that `Edit(path/**)` also stops the Write tool and
    `echo >`, `cp`, `touch`, `mkdir` and `tee` at that path, while `Write(path/**)` did not stop the Write
    tool and a rule with a leading slash is a system path, not the project's. The `>` redirection is not
    covered by the `Bash` rules, so the `Edit` rules are what stops it on those files. A file with another
    name is never read as context and is caught by the hashes below. `bash -c` and the interpreters are not
    denied; they ask.
  - The session starts with `--setting-sources user`, as above.
  - Before the session rein hashes every file in the context folders of all layers and in the persona
    folders (names included), and after it again, reading each as section 4 says: no link followed, a
    regular file only, a size limit and a limit on the number of files, so a FIFO or a huge file in a
    context folder does not hang rein. A link inside those folders shows as "link" and is a target with
    undo as the default. The names are shown with control characters escaped, since the name of a new file
    comes from the model. A file outside the list that changed, appeared or went
    away is added to the review as a target, marked "changed outside the list", with undo as the default,
    restored from the text rein kept in memory. A file in the list is a target as before.
- **The decision: the creator's session runs in `default` mode.** The measurement shows that in
  `acceptEdits` the redirections `>` and `>>` pass without asking, and the guard is a hook on Edit and
  Write that does not see Bash. So `echo x > package.json` or a CI workflow rewritten by a hostile README
  would ask nothing, and no hash of the context folders sees it. In `default` every write outside the
  guard's list asks, and so does every Bash command that is not read-only, so the user sees it. The Bash
  deny list and the `Edit(...)` rules above stay as a second layer that no answer to a prompt can undo.
  `rein context new` and `rein persona new` use the same constant (`src/persona-new.ts` imports it), so
  both run in `default`. The user can still pass `--mode acceptEdits` (`--safe` becomes the default and
  needs no flag); rein then says, before the session starts and whatever the user read in the help, in one
  line that in that mode redirections and `cp`, `sed -i`, `rm` and `touch` inside the project pass without
  asking and are covered only for the files above. What is left out in any mode: a hostile agent with
  `bash -c` or an interpreter, which asks, and the user who answers yes.
  (Changed after acceptance, 2026-12-16, by a decision of the user after a real test: the mode the user
  picks holds, any of `default`, `plan`, `acceptEdits`, `auto` or `yolo`; the operator is responsible. The
  user picks it with `--mode` or `--safe`, or in the mode choice of the interactive menu
  (`PERMISSION_CHOICES`, `src/interactive.ts`), which holds for a guided session too, starting on `default`;
  with no choice the mode is `default`. rein only warns, in plain language, of what the mode leaves
  unprotected, and goes on: this replaces the refusal of `--mode acceptEdits` when `hooks-check` finds
  `disableAllHooks` or `allowManagedHooksOnly`, which is now a warning too. What stays: the guard hook, the
  deny rules, `--setting-sources user`, the hashes, and the review with undo as the default. What is added:
  the mode is always passed explicitly (`--permission-mode <chosen>`, so a `defaultMode` in the user's
  settings does not change it in silence), `auto` becomes a mode of rein, and Remote Control is turned off
  in the guided sessions (it is on by default today). In `acceptEdits`, `auto` and `yolo` a redirection can
  still overwrite a project file with no question; the review after the session and the warning are what is
  left. ADR 0017, item 9, has the full rule.)
- `mkdir` is in the deny list and stays there: rein creates the folder of a new persona before the session
  starts, as `preparePersonaDir` (`src/persona-new.ts`) does today, and the Write tool creates a file in a
  folder that exists. A session never needs `mkdir`.
- The `Edit(<path>)` rules are one rule per file, because a deny rule wins over an allow rule and a folder
  with an exception cannot be written. The list is built from the persona catalog and the language folders
  (`en` and the user's own languages) and covers `all`, each catalog name and each persona folder file
  except the maintainer path. A name the catalog does not have yet is left to the hook and the hashes.
  Where the maintainer is offered (`default` mode only, section 7) the project's persona folder takes no
  folder rule and the rest of its files are held by the guard and the hashes, with every write
  asking (unless the user's own `allow` rule covers it).
  Tests: in `acceptEdits` and `yolo` the folder keeps its whole rule and there is no offer; in `default`
  with the offer, a sibling file of the maintainer is refused by the guard.
- A session that ends without changing a file leaves it alone.
- The layer is chosen as `promote` and `edit` choose it today: `--repo`, `--project` or `--global`, else
  `defaultContextLayer` (`src/project.ts`), one layer for the whole session. A file of another layer is a
  second session.
- By ADR 0016 the creator writes every context file in English, whatever language the user speaks, and the
  interview is held in the user's language. At the end it asks "Save a copy in <language> to read? It is
  never sent to a model." and, on yes, writes the copy to the path rein gave for it
  (`projects/<key>/copies/<lang>/context/<name>.md`). rein adds those paths to the guard's list when the
  language is not English. They are not diffed (nothing loads them) but the hard set of section 4 runs on
  each, and a copy that fails is deleted. rein writes the first line, with the hash, after the review has
  kept the English file (ADR 0016, section 3). The review always shows the English text, never the copy.

### 3. The session runs inside the command that offers it

- `launch()` is split: `runSession(bin, args, hooks)` returns a promise of `{ code, signal }`, and `launch`
  is `runSession` followed by `process.exit`, as now. After a signal the review still runs (files may have
  changed) but the team is not started. The signal handling stays the same. The commands below
  use `runSession`, so rein goes on after the session: it reviews (section 4) and then starts or resumes the
  team in the same terminal.
- **Starting a team in a project with no context.** `pendingSetup` is true and the user has not declined:
  before anything starts, the CLI asks "This project has no context yet. Set it up now? [y/N]" (the
  `ask-sync.ts` question, default no). Yes runs the guided session for `all` and the team's personas, then
  the review, then the team starts. No records the decline (`rein context decline`) and says in one line how
  to undo it. A session in which the user keeps nothing (every file undone, or none changed) counts as
  a decline too and says so, so the question does not come back at every start. The question about git
  tracking `.rein/` (`project-setup-storage.md`, asked by the lead now) is
  asked here, once, before the session. Not asked with `--print-cmd` or with no terminal.
- **Resuming a team.** `rein team resume --context`, and a new choice in the team menu's resume step
  (`Resume` / `Resume and update the context first`, `src/team/menu.ts:204-234`) run the session and the
  review, then resume. A plain `rein team resume` asks nothing new.

### 4. After the session, rein checks and the user keeps or undoes

- Before the session rein keeps the text and hash of each target **in memory**; the diff and the undo use
  that, because a session with Bash could overwrite a file on disk. It also copies each target to
  `projects/<key>/context-prev/` (private, mode 0700, not in the repository, `lstat` on each level, copy
  created with `openSync(tmp, 'wx', 0o600)` and a random suffix), only for the case of a terminal closed
  before the review (below).
- When the session ends, for each target rein reads the file safely (a regular file, no link in its path as
  `assertReinLayerPath` checks, at most 64 KB, no NUL) and checks the **whole file** against a hard set. Any
  character of the class `[\p{C}\p{Z}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]` is refused, except the line feed,
  the tab and the plain space. `\r\n` is read as a line feed first, so a file with CRLF passes. The class
  covers the zero-width characters (including U+200D, so an emoji sequence with a joiner is refused: context
  is plain facts), the soft hyphen, the byte order mark, the no-break space, bidi controls, the variation
  selectors (they are category Mn, so `\p{C}` alone misses them), the tag characters U+E0000 to U+E007F
  (invisible to a terminal, read by a model), U+2028 and U+2029. A line the session **added or changed**
  with one is refused: the review names the line and restores the previous text. A character in a line
  that is in the unchanged part of the diff only warns ("it was already in the file before the session"),
  because text pasted from the web often has a no-break space and a session could not otherwise update
  such a file. The rule is by diff, not by membership in the set of old lines: a second copy of an old line
  that the session adds is an added line and is refused. The test duplicates such a line and expects the
  refusal.
  The test builds one file per character of the class
  (and one with CRLF, one with a tab, which pass) so the prose and the regex cannot drift apart.
- The **changed lines** (the diff against the copy) are also looked at, but only flagged, because the user
  is there and a refusal would also catch honest text: a letter outside ASCII and Latin-1 and Latin
  Extended-A (a possible look-alike), a URL or `mailto:` or `data:`, `<` or `>`, a backtick, and the words
  `sudo`, `curl`, `rm` (as a whole word), `npm publish`, `ignore`, `execute`, `rode`, `apague`, `sempre`,
  `nunca`, `always`, `never`, `run`, `delete`, in any case. Only what the change **adds** is flagged: a
  token that the previous file did not already contain. Rein's own context says "never run `npm publish`
  locally", so a flag on every instruction would be noise. A flagged line says "this line tells an agent to
  do something".
- rein shows the diff with two lines around each change, the line count after (a warning past 80, as now)
  and every character outside printable ASCII that is not a normal accented letter drawn as an escape
  (`\u{…}`), so what the user sees is what is in the file. Then "Keep it? [y/N]": the default undoes. rein
  first drops the input already waiting on the terminal (keys typed during the session) and reads a whole
  line after the question is drawn, so a stray `y` and Enter cannot answer it. There is
  no flag or variable that answers it. This is per file.
- **Keep** records the hash of the text that was shown as seen (`seenRepo` in `project.json`, as
  `replaceContext` does: the hash is of the text `readContextFile` returns, or the notice of the next
  start fires), and removes the copy. `seenRepo` exists only for the repository layer
  (`announceRepoContext`), so a file of the project or global layer is kept with no record, and no notice,
  as today. Before it records, rein reads the file again: if the hash is not the one the diff was made
  from, it says "the file changed while you were reading it" and shows the review again. **Undo** restores
  the text kept in memory (through `wx` and a rename; a file that did not exist is removed) and says so.
  An unkept change is never marked as seen, so the notice of ADR 0003, section 6 fires for it at the next
  start.
- A review the terminal never finished (it was closed during the session) leaves the copy. `rein context
  review` runs the same check on that copy, and says that a copy left on disk is a base the session might
  have changed, so it compares with `git` where it can. The next `rein context new`, `resume --context` and
  `rein team resume` run the pending review **first**, so a new session never takes an unreviewed change as
  its base. With no terminal they refuse, they do not skip it.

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
The `wx` flaw of `replaceContext` (`copyFileSync` to `<target>.<pid>.tmp` followed a link a repository can
commit; `promoteContext` already used `COPYFILE_EXCL`) was fixed first, as its own commit (`e6824e7`).

### 7. The creator can suggest a project maintainer

A maintainer is one solo session that takes a change from code to a green CI: tests, security, docs, the
workflow and the release. It suits a small project, or a user who does not want to set up a team. rein's own
`.rein/personas/en/maintainer.md` is the model.

- **Where the offer comes from.** At the end of the guided session of section 2, after the context files are
  written and before rein reviews them, and in `rein persona new` with no name, as the first suggestion. The
  creator asks once with `AskUserQuestion`: "Also create a maintainer for this project? One session that
  does the whole change, for solo work." Nothing else changes if the answer is no, and no decline is
  recorded: it is a suggestion, not a setup step.
- **What the creator fills in, from the project.** It reads the project first, as it does for context, and
  puts in only what it saw: the real check commands (the scripts in the manifest, the Makefile, the steps of
  the CI workflow), the release steps if the project has a release workflow or a release section in its
  docs, the folders and languages, the commit style from `git log`. A command it did not find is left out,
  not guessed. A guide the creator reads only when the answer is yes, `guides/en/maintainer-outline.md`
  (found through a `{{MAINTAINER_GUIDE}}` placeholder, as `{{EARS_GUIDE}}` is), carries the outline: focus,
  principles (a change is a complete slice, small and reversible steps, fix the cause), how it works
  (orient, design apart, abuse before coding, small steps, verify with the project's commands, review the
  diff, deliver), done means, report. This keeps the persona-creator's own text, and its word cap, small.
- **What needs the user first.** The creator asks which actions the maintainer takes alone. The list it
  offers starts safe: push, publish or release, deploy, delete a branch or data, run a migration, change
  the CI's permissions. Each unchecked action is written as "ask the user before: ...". Nothing is
  pre-checked.
- **Workspace and model.** The creator asks the workspace question it already asks, with `worktree` as the
  recommended answer. A solo session ignores the key (`personaWorkspace` is read only for a team, in
  `src/team/workspace.ts:24`), so it only matters if someone puts the persona in a team, and there `main`
  would put a code writer in the main checkout next to the lead and the devops, against the rule that
  only readers, reviewers and integrators work there. `main` is the user's choice, as it is for rein's own
  maintainer. `model: opus` and `effort: medium` are offered as the default.
  (Note, 2026-12-30: the value now follows how the project uses git, `main` where the maintainer commits on
  the main branch, and the question says it with the model and the effort. The user found `worktree` in a
  file that says to commit on main, and nobody had told them. See ADR 0033, section 9.)
- **Where it is written.** `.rein/personas/en/maintainer.md` in the project (by ADR 0016, English only; the
  creator offers the reading copy as it does for context). `rein persona new` already chooses the place
  from the flag or the folder; here the project is the default. Git ignores `.rein/` unless the user
  chose to track it, so the file stays on this machine, as every project persona does.
- **It is a persona, so it is reviewed.** A persona file is the whole system prompt of a session, a stronger
  place for an injected line than a context file. The review of section 4 therefore takes the maintainer
  file as one more target: the hard set on the whole file, the flags on the changed lines, the diff, the
  keep or undo. There is no "seen" record for it, since a persona is not a context file; the user keeps it
  after reading it. The same review runs after `rein persona new` for any persona, which today has none.
  For a persona the review adds three things:
  - **The fields as rein reads them.** The frontmatter is read with `parsePersonaFile`
    (`src/personas.ts:112`), whose `field()` takes the first `workspace:` line and ignores a second one in
    silence. The review prints one line made by rein, `model`, `effort`, `workspace` and the tiers as the
    parser read them, with a mark on each that changed, and shows `workspace` with emphasis when it goes
    from `worktree` to `main`. It does not refuse a changed value: editing a persona is normal.
  - **A bad field is an error.** When `invalid[]` is not empty (`invalid effort "turbo"`, `invalid
    workspace ...`) the review shows it as an error, and the default is to undo, so the user does not keep a
    persona whose field fell back to the default without their seeing it.
  - **The list of what needs the user first, in a box.** The creator writes it under a fixed heading,
    `## Ask the user before`. The review prints that section, and only it, before the full diff:
    "the maintainer does these without asking: everything not listed here". A file without that heading gets
    a warning. A new file has every line changed, so the marks are noise there; the box is where an injected
    line that removes an item would show.
- **When one exists.** The creator checks the catalog first. A `maintainer` in the project layer is not
  overwritten: the creator offers to update it, shows what would change and writes only after approval, and
  the diff of the review shows it again. One in the user layer or built-in is named in the question ("this
  would replace your own maintainer in this project").
  The maintainer path is in the guard's list before the question, since rein builds the list before the
  session. So the review always treats that path as a target: a file the user did not ask for shows as
  "new, not requested" and undo is the default. rein does not write the file: the Write tool of the
  session does, and the session runs in `default` mode, so the user answers a prompt for the write. What
  keeps an existing maintainer from being overwritten is three things together: the first message says
  whether the file exists (`create` or `update`) and tells the creator to read it and show the change
  first; the user's answer to that write prompt; and the review, which compares the hash of the file with
  the one before the session and restores the text kept in memory on undo. The guard lists the path, so it
  cannot stop a write to that one path; it holds every other persona file out. (Changed after acceptance,
  2026-12-16, to describe step 8 as built: the first text said the write used `wx` and checked a hash
  itself, which a session that writes with its own tool cannot do. The user's decisions of this section
  are as before.)
- **The offer exists only in `default` mode.** A deny rule wins over an allow rule, so a persona folder
  that holds the maintainer path cannot keep its `Edit(<folder>/**)` rule: the path would be denied too.
  Measured by security-01 on Claude Code 2.1.349 with the rules of step 8 as first built (no folder rule
  for that folder), in `acceptEdits`: `echo x > .rein/personas/en/evil.md` created a file and
  `echo x > .rein/personas/en/developer.md` overwrote a project persona, with the hook silent because it
  sees only Edit and Write; a pattern that leaves out one name (`[!m]*`) was not reliable. So the
  suggestion is made only when the session runs in `default`, where every write and every Bash command
  asks, unless the user has an `allow` rule of their own that covers it (the session warns of broad ones),
  and the user sees the command. In any mode other than `default` (`--mode`) there is no maintainer
  suggestion, the maintainer path is not in the guard's list and the persona folders of the project keep
  `Edit(<folder>/**)` whole. A draft file that rein installs after the review (a path in the private
  folder, outside `.rein/personas`) would allow the offer in every mode; it is left out for now, since
  the user's `default` is the usual case, and can be a later ADR if users ask for it.
- **A link is not offered.** The maintainer path is not offered when `reinPathProblem(root, 'personas',
  <lang>, 'maintainer.md')` (`src/context.ts`) reports a problem: a link below `.rein`, or a path that
  leaves the project. It compares with the real root of the project, so a project that sits under a
  folder that is a link (a `~/repos` on another disk) is still offered. The guard's exact list cannot
  then be sent through a link.
- **Not in the team's context.** The maintainer is for solo work. The team offers of section 3 list `all`,
  the lead and the personas of the active members, so it is not there. `all.md` still reaches it, as it
  reaches every persona. Its description says "for a solo session", so a lead that reads the catalog does
  not pick it for a team by habit; a user who puts it in a team gets the workspace the file says
  (`worktree` unless they chose `main`).
- **Not a built-in persona.** The useful part of a maintainer is the project's commands and its list of what
  to ask first, and a built-in one would hold neither. A generic one would also be the `developer` with the
  `devops` rules and a release step, with a default that can publish. ADR 0004 cut the built-ins to twelve
  for the cost of keeping them. A suggestion per project keeps the content true.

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
- **A built-in `maintainer` persona.** Its content depends on the project (commands, release, what to ask
  first), and a generic one would hold a release step with a default that can publish. A suggestion per
  project is chosen (section 7).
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

0. **Done:** the temporary-file flaw of `replaceContext`, in `e6824e7`. Nothing to do here.
1. **`runSession`.** Split `launch` (`src/launch.ts`); the signal handling and the exit status are kept.
   Tests in `tests/launch.test.ts`: the promise resolves with the code, `launch` still exits with it, a
   signal ends it as before.
2. **Guard for the creator's edits.** Generalize `src/hooks/lead-guard.ts` to a list of paths; build the
   `--settings` in `src/context-new.ts`, with the `permissions.deny` for the file commands of section 2.
   Tests in `tests/hooks/`: an edit outside the list is blocked, one in it passes, a guard that fails
   blocks; `all.md.bak`, `all.md/..`, a link and a path with a separator are refused (exact equality);
   the settings hold the Bash deny list, the `Edit` rules for the files outside the list and
   `--setting-sources user`; the guard refuses a listed path that is a link
   or relative; `CONTEXT_NEW_PERMISSION` is `default` and `echo x > package.json` is not run without
   asking in that session (the lab check below). The lab check of the permission modes runs before step 3
   ships. rein records the Claude Code version it was measured with (2.1.349) and says in one line, without
   blocking, when the installed one differs.
3. **`new` with several files.** `src/context-new.ts` (parse a list, the prompt with every path),
   `src/project.ts` (`contextTarget` per name), `personas/{en,pt-BR}/persona-creator.md` (only `en` once
   ADR 0016 is in; the creator writes English and offers the reading copy at the end, section 2), `docs`.
   Tests: `tests/context-new.test.ts` (a list, an unknown persona, `all` once, the copy path in the guard's
   list only for a language other than English), `tests/persona-structure.test.ts`.
4. **The review.** New `src/context-review.ts` (the copies in `context-prev/`, the hard set, the flags,
   the diff and its escapes, keep and undo, the hash check, the seen record), `src/project.ts` (`rein
   context review`), `src/cli.ts` (`new` goes through `runSession`, then the review), `src/menu-texts.ts`
   (English and Portuguese), docs. Tests, new `tests/context-review.test.ts`: one file per character of
   the hard class refused, and CRLF and a tab passing; a flagged line is shown, not refused, and only for
   what the change adds; a file outside the list that changed, appeared or went away enters the review and
   is restored on undo; a pending copy runs its review before a new `new` or `resume --context`; keep on
   the project layer records no seen hash; saying yes and keeping nothing records the decline; a character
   in an unchanged line only warns, one in an added line is refused; stray input is dropped before the
   question; with no terminal and a pending copy the command refuses; the diff text; keep marks seen, undo
   does not; the file changed during the review; a file that did not exist before; a link in the path; a
   copy left by a closed terminal.
5. **The offers.** `src/team/index.ts`, `src/team/args.ts` (`--context`), `src/team/menu.ts` (the choice),
   `src/cli.ts` (the menu's resume and start), `src/team/start.ts` (the no-context offer, the git question),
   `src/team/refresh.ts` (the question for members that are up), `src/menu-texts.ts`, docs. Tests: no
   question in a plain resume; the offer only with a terminal and `pendingSetup`; "no" records the decline;
   the lines of section 5 for each state, with the fake host.
6. **Close the old paths.** `src/team/lead-settings.ts`, `src/hooks/lead-guard.ts` (no context folder),
   `src/project.ts` and `src/cli.ts` (`new`, `edit`, `promote`, `link`, `persona new`, `persona copy`,
   `context decline` and `review` refuse inside a session and with no terminal), `src/team/member.ts` and
   `session-args.ts` (the notice instead of the setup), `blocks/*` (the files named in section 1), docs of
   ADR 0003's pages. Tests: the guard refuses a write in `projects/<key>/context/` and allows the memory
   folder; each command refuses with `CLAUDECODE` and with no terminal, called through the function; the
   lead's text names the commands and no longer says "write".
7. **Detect a change made outside rein** (not optional: section 1 depends on it), together with step 4.
   `keep` and `edit` record the hash of the text in all three layers, in a field of its own
   (`seenRepo` stays for the repository notice); the start of a session, `team start` and `resume` compare
   each file with it and say "the context of `developer` changed outside rein". Tests: a file written by
   hand in each layer is reported at the next start; a kept file is not; a file never recorded is reported
   once as "not reviewed". The first start after the update finds every existing file unrecorded, so rein
   says it once, in one grouped line naming the files and `rein context status` to look at them, and records
   their current text as the baseline; it does not repeat at every session. A user with hand-written
   context sees one line, once. The field lives in `project.json`, which a member in yolo
   can also write: it is detection, not proof.

8. **The maintainer suggestion** (section 7), after step 4, because it uses the review. New
   `guides/en/maintainer-outline.md` (with `guides/pt-BR/` until ADR 0016 deletes that folder);
   `src/personas.ts` (the `{{MAINTAINER_GUIDE}}` placeholder next to `{{EARS_GUIDE}}`, line 446);
   `personas/{en,pt-BR}/persona-creator.md` (about 60 words: when to suggest, read the guide on yes, ask
   what needs the user first, never overwrite; the word cap in `tests/persona-structure.test.ts` rises by
   that much and no more); `src/context-new.ts` and `src/persona-new.ts` (the maintainer path in the first
   message and the guard's list when the project layer has no `maintainer`, or the existing file for an
   update, and only in `default` mode, with no link in the path); `src/context-review.ts` (takes a persona
   file as a target, with no seen record) and `src/persona-new.ts` (review after the session);
   `src/menu-texts.ts` (the review texts in both languages); docs of both languages (`personas.md`). Tests:
   the placeholder resolves to a file that exists; the guard's list holds the maintainer path only when the
   offer applies; an existing project `maintainer` is not overwritten; a persona file with a hard character
   is refused and restored; a new persona from `rein persona new` goes through the review; the review's
   field line shows the first `workspace:` of two and marks a change; an `invalid` field shows as an error
   and defaults to undo; the `## Ask the user before` box is printed and a missing heading warns; a
   maintainer that exists is offered as `update`, not `create`, and a change to it is a review target with
   the hash before the session; the outline guide has the sections the persona structure test expects (`##
   Focus`, `## Principles`, `## How you work`, `## Done means`, `## Report`).

Each step ships alone, except that step 7 ships with step 4. Steps 5 and 6 are last because until then the lead
still writes. Step 8 can wait.

## What stays without a test

- That in `default` mode with rein's `--settings` the commands `echo x > package.json`, `cp`, `sed -i` and
  `touch` inside the project ask before they run in the creator's session: a lab check before step 3
  ships, run once with a project `.claude/settings.json` that has a broad `allow`, which
  `--setting-sources user` must ignore.
- What `acceptEdits` approves of Bash was measured on 2.1.349 (section 2); the rest of that lab is not: a
  real model, the protected paths (`.git`, `.claude`), `//abs` and `~` in rules, `additionalDirectories`,
  links, the `auto` mode and the interactive session beyond `mv`. A new Claude Code version can change
  the list, so the check is run again before step 3 ships and whenever the version in use changes. The
  hashes of the folders are the guard that does not depend on it.
- `--setting-sources user` was measured on 2.1.349 (researcher-01): the project's `settings.json` and
  `settings.local.json` are ignored whole (permissions, hooks, `disableAllHooks`), and rein's own
  `--settings` file keeps its hook and its deny rules. Without the option a project's `disableAllHooks:
  true` also switches off a user hook, so the option is what keeps the guard on. Not measured: a managed
  policy (it wins over everything, and on WSL `/etc/claude-code` may be writable by the user),
  `disableAllHooks` coming from the user's settings or from `--settings`, plugins under the option, the
  interactive session, a real model. `hooks-check` covers the managed and user cases by falling back to
  `default` mode.
- The limits of the design, which no test can remove: a hostile agent with Bash (`bash -c`, an interpreter)
  or a member in yolo can write context; the detection of step 7 warns, it does not prevent.
- What the keyboard buffer does around the question after a real session. A half-typed line (`y` without
  Enter) is delivered by a terminal in canonical mode only after Enter, so the drain turns on raw mode
  (`setRawMode(true)`), reads until `EAGAIN` and only then draws the question; and that the first Ctrl+C
  is not delivered twice (rein and Claude Code share the terminal's process group). Both are manual
  checks. A test sends SIGHUP and SIGTERM to rein while the question is open: the copy stays and nothing
  is marked as seen.
- With `--setting-sources user` the project's `permissions.deny` is not read either. The lab check of step
  2 also runs a project `.claude/settings.json` with a broad `allow`, to see that it changes nothing in the
  creator's session.
- That the creator's suggestion of a maintainer is useful and reads the project's real commands
  (the outline is tested; the choice of what to put in it only shows in a real session).
- That the persona-creator interviews well for several files at once, and that its draft is good: only real
  sessions show it.
- A real terminal: the diff and the question with wide characters or a narrow window; Ctrl+C during the
  nested session and what rein does after it.
- A real team: resume with members up and busy, and `refresh` from the same command.
- That a PreToolUse hook blocks an edit in `acceptEdits` on the Claude Code in use (it does for the lead in
  yolo): a lab check before step 2 ships.
- That a shell opened by `rein team attach` or by the team's tmux window does not inherit `CLAUDECODE`, or
  the user would be refused in their own terminal: a lab check before step 6.

## Decided with this ADR

The user answered these, through the lead, on 2026-12-16. They stand as decisions when the ADR is accepted.

1. One session for all the files of a team, all marked, and the user unmarks what they do not want.
2. "No" to the first offer records the decline, so a team starts quickly next time; `rein context new` or
   `decline --undo` brings the offer back.
3. The offer asks the git question itself, once, before the session, with the choices of `rein project
   store`.
4. Text with typographic quotes or dashes is not flagged. Only letters outside Latin-1 and Latin Extended-A
   are.

## Open questions

- **Does a team's lead recruit the maintainer?** Proposed answer: not by design (the description says "for a
  solo session" and the team offers do not list it), and no code stops it. A later ADR can add a rule if a
  lead does it in practice.
- **Should `rein persona new` with a name also suggest the maintainer?** Proposed answer: no. A user who
  names a persona knows what they want; the suggestion is only for the context session and for `persona new`
  with no name.
- **A `maintainer` that arrives by `git pull`** when the user tracks `.rein/` is not reviewed (the same holds
  for any project persona, `docs/en/personas.md:105` tells the user to check it). It is not worse here, but a
  maintainer is the persona most worth planting. Proposed answer: another ADR makes the notice of ADR 0003
  list `.rein/personas/*` changed by a pull.
- **Should the team's members get a hook that denies the context and persona paths?** Proposed answer: yes,
  as its own task after this ADR: the same code as the guard, with a list of forbidden paths, in the
  members' `--settings`. Until then step 7 only warns.
- **Does the review of a persona file need its own "seen" notice?** Proposed answer: no for a file made by
  the CLI session. A persona file that arrives by `git pull` is a separate question for ADR 0003's notice
  of changed repository files, which this ADR does not change.

## Note (2026-12-26)

In a session in Portuguese, "Keep it?" also takes `s` and `sim`, and shows `[s/N]`. `y` and `yes`
work in both languages, and the default still undoes. The user's choice.

## Note (2026-12-26): what is built

Checked in the code at `284ab48f`: steps 0 to 8 are built, so `implementation` is `done`. One thing changed since:

- **The lead's edit lock is gone** (the note of 2026-12-25 in ADR 0004). `src/hooks/lead-guard.ts` now guards only the
  guided sessions. What keeps a session's file tools off the context is a set of deny rules (`personaSettings`,
  `src/claude-settings.ts`), and rein's commands still refuse inside a session (section 1).

Those deny rules also answer the open question about the members: every Claude Code session of a team has them, not only
the lead's. A shell gets around them, and the detection of step 7 still stands behind.

## Note (2026-12-28): how the review after the session asks

The user found the review of a ten-line file unreadable: one warning for each backtick, about 45 lines, which pushed
the text being judged off the screen. Section 4 changes in this:

- **Each file is said first** ("File 2 of 3", new, changed or removed, its path), then the changed lines with their
  numbers, wrapped with the continuation set further in, and then the warnings, one row for each kind with its lines.
- **Backticks are no flag by themselves.** A pair around one word of letters, digits and `. _ - / @ : # * ~ = +` says
  nothing. Any other pair, and a line of a fenced block, counts in one row for the file. It is named with its text when
  it holds `$(`, `${`, `;`, `|`, `&`, `<`, `>` or a backtick, or has `!` before it. A backtick or a fence that does not
  close is named. The whole pair is compared with the previous text, not the backtick. The other checks still read the
  whole line, and what is refused is unchanged.
- **The question is a screen with two answers**, each saying what it does, chosen with the arrows, in place of
  "Keep it? [y/N]" read as a typed line (the note of 2026-12-26 goes with it). It starts on the answer that keeps
  nothing of the session, which Enter, Esc and Ctrl+C give. Input typed before it is drawn is dropped, as before.
  After the last file one summary says what became of each.
