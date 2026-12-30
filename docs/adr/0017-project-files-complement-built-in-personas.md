---
id: "0017"
title: One folder of persona files; a rein persona's name complements it, any other name is a new persona
status: accepted
implementation: done
date: 2026-12-16
related: ["0003", "0004", "0007", "0015", "0016"]
supersedes: []
superseded-by: null
refs: ["src/personas.ts", "src/context.ts", "src/project.ts", "src/persona-new.ts", "src/context-new.ts"]
---
# ADR 0017: One folder of persona files; a rein persona's name complements it, any other name is a new persona

## Context

The user decided (2026-12-16, relayed by the lead): "What I want is a .md with the name of rein's personas is a
complement, and a different one is a new one." Before that: "It should never replace a default persona of rein,
always complement it." The rule is one, and it holds in every layer, the user's too.

**What exists today.** A project says something about a persona in two kinds of folder:

| | What it is | Where | Effect |
|---|---|---|---|
| Context | plain text, no header | `all.md` and `<persona>.md` in `~/.config/rein/context/`, in `~/.config/rein/projects/<key>/context/` (the private one, where a project starts) and in `.rein/context/` | added to the prompt of the persona (`loadContext`, `contextBlock`, `src/context.ts`) |
| Persona file | a whole persona with a header (`name:`, `model:`, `effort:`, `workspace:`) | `<lang>/<name>.md` in `~/.config/rein/personas/` and in `.rein/personas/` | `addVariants` (`src/personas.ts`) lets a later layer replace the variant of the same name and language |

The second row can hide a built-in: `.rein/personas/en/developer.md` replaces `developer` in that project, with
its rules and its model. `docs/en/personas.md` ("Each file stands alone") and ADR 0004 (a `lead.md` of the user
or the project replaces the lead) say so on purpose. Nobody has written such a file here, and there are no users
yet, so nothing old needs a migration.

## Requirements

- A file named like a built-in persona only adds to it, in every layer. A file with another name is a persona.
- One folder per layer holds both, so the user looks in one place.
- The private layer of a project is kept: it is where a project starts (`storage: external`, ADR 0007).
- The guided sessions of ADR 0015 keep their guarantees: a list of files the session may write, the hashes and
  the review after it, the lead writing nothing.
- No alias and no migration code (no users). The steps to move the files by hand are written.

## Decision

1. **The rule.** In a persona folder, `<name>.md` is a complement when `<name>` is the name of a built-in
   persona (`developer`, `lead`, and the rest of `personas/en/`) or is `all`; any other name is a new
   persona. A complement is plain text, appended to the built-in's prompt; it never replaces or hides
   anything. The rule is the same in the user layer, the project's private layer and the repository layer.
2. **Where the files are.** One folder of personas in each of three layers, in the order they are read, from
   general to specific:

   | Layer | Folder | Flag of the commands |
   |---|---|---|
   | user (every project) | `~/.config/rein/personas/` | `--global` |
   | the project's private one (new) | `~/.config/rein/projects/<key>/personas/` | `--project` |
   | the repository | `.rein/personas/` | `--repo` |

   `~/.config/rein/context/`, `projects/<key>/context/` and `.rein/context/` are not read any more. The commands
   `rein context new|edit|promote|link|status|review|decline` keep their names and work on the files of these
   folders. `rein persona new` takes the same three flags: `--user` goes, and `--project` now means the private
   layer (it meant the repository's folder before). The default layer follows `defaultContextLayer`, as now.
3. **`all.md` is `personas/en/all.md`.** The complement of every persona is a file in the same folder as the
   rest, so one listing shows everything. `all` is a reserved name in every layer (user, private and
   repository): it cannot be a new persona (`RESERVED_PERSONA_NAMES` or a rule beside it). The alternative,
   `personas/all.md` outside the language folder, would be the one file with a different place.
4. **Complements are read from `en/` only.** They have no language: a complement applies to every session,
   in whatever language, and ADR 0016 sends the model English. A complement in another folder
   (`pt-BR/developer.md`) is not read, and rein says "complements are read from en/". A new persona in a
   language folder keeps working as ADR 0016 left it (variants chosen by the session's language). A
   translation to read is the copy of ADR 0016, not a persona file; the paths of the copies do not change.
5. **The check, by name and by shape.** The name decides what a file is; the shape must agree, so a file never
   changes meaning in silence:
   - a built-in name with a header (a file that starts with a frontmatter block, `---`): refused, "it is a rein
     persona; a file with its name is plain text that adds to it; remove the header, or use another name for a
     new persona";
   - a new name with no header: refused as today ("no `name:`");
   - the refusals use `catalog.refused` (`src/cli.ts:105`) and are printed at each run, with the file name
     escaped (a name may hold a control character).

   A new persona has no complement of its own: its file is the whole persona, and `maintainer.md` is read once.
6. **How a complement is read.** As a context file is today (`readContextFile`): at most 64 KB, no NUL byte,
   only a regular file, and rein does not read through a link in any of the three layers: it checks with
   `lstat` the file and the folders from the root of the layer (`~/.config/rein`,
   `~/.config/rein/projects/<key>`, the checkout) down to `personas/en`; a link above the root is the user's
   choice (a `~/.config/rein` linked by a dotfiles manager must keep working), as `reinPathProblem` measures
   below `<root>/.rein` today (`repoFileProblem` does it for the repository today; the user and private
   layers use `statSync`, which follows a link, so a link to `~/.aws/credentials` would enter the prompt). A
   warning past 80 lines, empty files skipped. The order is user, private, repository; in each, `all.md`
   then `<persona>.md`; the same header names the files in the prompt (`contextBlock`). `contextPaths` asks
   for `<persona>.md` only when the persona is a built-in.
7. **`lead.md`.** A file `lead.md` in a layer is now a complement of the lead, not its replacement (it was
   one in ADR 0004 and `docs/en/teams.md`). A full persona with a header in that name is refused by item 5.
8. **`rein --list` and the menu** already show "+project context (N lines)" (`personaContext` and
   `personaContextShort` in `menu-texts.ts`, from `personaContextLines`). That mark becomes `(+ complement, N
   lines)` in English and `(+ complemento, N linhas)` in Portuguese, for a built-in that has a complement in
   any layer. No second mark is added. `rein context status` lists the files and their layers, as now.

9. **The user chooses the permission mode; rein warns and goes on.** `rein context new` and `rein persona new`
   run in the mode the user picks (`default`, `plan`, `acceptEdits`, `auto` or `yolo`); the operator is
   responsible for the choice. rein does not refuse a mode and does not refuse a start because of an `allow`
   rule. The user picks the mode with `--mode`, `--safe` or the mode choice of the interactive menu; with none
   it is `default`. The menu's choice holds for a guided session too (the user who picked `auto` in the menu
   gets `auto`); in a guided session the choice starts on `default`, so Enter keeps it. What rein does:
   - In the guided sessions (`rein context new`, `rein persona new`, `rein persona copy`) it always passes the
     mode explicitly (`--permission-mode <chosen>`), so a `defaultMode` in the user's settings cannot change
     the mode in silence (a bug found in a real test). The other sessions (a common persona, a team member,
     `--print-cmd`) pass the mode too: with none chosen it is `yolo`, and `--safe` or `--mode default` passes
     `--permission-mode default`. (Changed 2026-12-23: they passed no flag for `default`, and Claude Code then
     took the user's `defaultMode`, or its own `auto`, which ran commands without asking.)
   - Before the session it says in plain language, in one or two lines, what the mode leaves unprotected: in
     `acceptEdits`, `auto` and `yolo` a command such as `echo x > .rein/personas/en/developer.md` can
     overwrite or create a persona of the project without asking, and in `default` an `allow` rule of the
     user that is broad lets it pass too. A broad rule is an `allow` of `Bash`, `Edit`, `Write` or
     `NotebookEdit` whose pattern (a) is empty or `*` (the six texts `BROAD_ALLOW` holds today in
     `src/team/hooks-check.ts`, and `NotebookEdit`), (b) has a wildcard after a command that writes or runs code
     (`echo`, `printf`, `tee`, `cat`, `cp`, `mv`, `sed`, `dd`, `install`, `sh`, `bash`, `node`, `python`,
     `perl`), as in `Bash(echo:*)`, or (c) covers a path inside one of the three persona folders. The list in
     (b) is open, and this is a known limit. The warning names the rule and the file it comes from. Only the
     user's settings count (`<claudeDir>/settings.json`): the session runs with `--setting-sources user`
     (`CONTEXT_NEW_FLAGS`, `src/context-new.ts`), so a rule in the project's `.claude/` does not apply to it;
     step 4 measures this with the real `claude` and a fake server.
   - When the user's settings (or the managed ones) hold `disableAllHooks` or `allowManagedHooksOnly`, the
     hook does not run, and the warning says "the hook is off: every write in the project passes" in the
     modes that do not ask; the project's settings do not count.
   - Remote Control is turned off in the guided sessions (`remoteControl: false`; it is on by default in an
     interactive session today, and the team member is the only one that turns it off). A remote client can
     answer the permission prompts, which would undo "the user sees the command" of `default`.
   - What stays in every mode, measured by security-01 on the real `claude` with a fake server and a
     `defaultMode` of `acceptEdits`, `auto` and `bypassPermissions` (the mode of `yolo`): the hook that holds
     Write and Edit to the files in the list, the `Edit` rules for the files and folders that rein can name,
     the Bash deny list of ADR 0015 (`cp` is denied), `--setting-sources user`, and the review "Keep? [y/N]"
     with undo as the default.
   - Two cheap defenses, in every mode, so that the limit below is smaller. (1) Before the session rein keeps
     the name, the hash and a copy of every existing file of the three persona folders (each is at most 64
     KB); `rein context review` afterwards compares, restores the overwritten ones and removes the created
     ones, with the question "Keep? [y/N]" and undo as the default, so this does not depend on the terminal
     staying open. (2) Before and after, rein reads `git status --porcelain`, and the review prints one line,
     "these files outside the persona folders changed in the session: ...", with no automatic undo (the user
     decides); this is what gives a meaning to "what is left is the review", since `echo >` can change
     `package.json`, `.github/`, `.claude/` or `CLAUDE.md` too.
   - The limit that is left, said plainly: in `acceptEdits`, `auto` and `yolo` a redirection can overwrite or
     create a persona of the project, or any other file, with no question, and for a new persona name not even
     a rule holds it. What is left is the warning and the review after the session: it restores the persona
     folders, and only tells the user about the other files.

   Decided by the user on 2026-12-16 ("the mode I choose holds, no restriction; the operator is responsible").
   The two defenses above are the architect's addition, from security-01. *Changed the same day, after a real
   test:* the first text of this item and of the next one made the commands accept only `default` and `plan`
   and refused to start with a broad `allow` rule; the user chose to be free to pick `auto`, so both
   refusals became the warning above. ADR 0015's refusal of `--mode acceptEdits` when `hooks-check` finds
   `disableAllHooks` is a warning too (see its dated note).
10. **No refusal by `allow` rule.** Item 9 is the whole rule; this number is kept so that the steps and the
    messages that cite it stay valid. The warning of a broad rule is item 9's third part; its test shows it
    for `Bash(*)`, `Write(*)`, `Bash(echo:*)` and `Write(.rein/**)`, and not for a narrow rule.

### What changes in the work of ADR 0015

| Piece | Change |
|---|---|
| `contextDirs`, `contextPaths`, `readContextFile` (`src/context.ts`) | the three folders are the `personas/en/` of the layers; `isRepoContextFile` tests `.rein/personas/en/`; the digest of `team refresh` (`contextPaths` → `sessionContext`, `session-record.ts`) follows with no change of its own |
| `contextTarget`, `contextFiles`, `defaultContextLayer`, `replaceContext`, `promote`, `link`, `edit` (`src/project.ts`) | paths and the folder name; `promote` copies a private file to `.rein/personas/en/` with `COPYFILE_EXCL`, as now |
| storage switch (`storageDirs`, the move of `context`, `adr` and `personas`) | moves the complements (the built-in names and `all`) between the private folder and `.rein/personas/en/`, and the project's new personas, in every language, between the two `personas/<lang>/` folders; where git would see them, both move on the same yes, and a persona git tracks stays in the repository. Until 2026-12-30 a new persona stayed where it was, so a project set up by the guided setup was left with its persona behind and nothing said so |
| `pendingSetup`, `isUsed`, `contextNames`, `contextInUse`, `announceContextChanges`, `contextPrevDir`, `seenRepo` | read the `personas/en/` of each layer for the names of the rule; `seenRepo` keeps the text of the repository's complement files; new personas stay unrecorded, as ADR 0015 left them |
| the list of the guided session (`creatorSession`, `src/context-new.ts`) | the targets are files of one folder; the guard still lists exact files (`realish`, exact equality) |
| `Edit(<path>)` deny rules | one per file for `all` and every built-in name in each layer's folder that is not in the list; the folder cannot be denied as a whole, since a listed target is in it, so a new name is held by the guard and the hashes only (item 9) |
| hashes before and after, and the review | the folders watched are the three `personas/` ones; a file outside the list that changed is a target "changed outside the list", undo by default; the review tells a complement from a new persona (it prints the fields of a persona, not of a complement) |
| `maintainerOffer` | unchanged: `maintainer` is a new name; if rein ships a built-in `maintainer`, the project's would be a complement and the offer is not made |
| `rein persona new <name>` | a built-in name or `all` is refused with "run `rein context new <name>`"; the persona-creator's texts stop saying that a later layer replaces a persona |
| lead guard (`src/hooks/lead-guard.ts`) | the hook already refuses `projects/<key>/personas/` for Write and Edit; step 5 adds `Edit` deny rules for the Bash gap; the repository's folder is already denied to the lead |
| `rein --list`, the menu | the mark of item 8 replaces "+project context"; the source tag `(private)` for a new persona of the private layer |

## Alternatives considered

- **Two folders and one rule (recommended before the user's decision).** `context/` complements and `personas/`
  defines; a built-in name in `personas/` is refused. Three small steps and no file moves. Not taken: the user
  wants one place and one rule by name, and B keeps the private layer by a new folder.
- **Complement by name, but only in the repository's folder.** Loses the private layer of a project and the
  user's own, which are most of the use. Not taken.
- **A header says what a file is (`complements: developer`).** Moves the rule from the name to the content and
  lets a typo create a persona. The user's rule is by name. Not taken.
- **Warn only, keep the replacing.** Does not meet the decision.

## Consequences

- Easier: one rule, one folder, one listing. A built-in keeps its text everywhere, so a change in rein reaches
  every project. `rein --list` shows what is complemented.
- Harder: nobody can replace a built-in; they write a new persona with another name. A complement adds and
  cannot remove a rule of the built-in, which is what the user asked for.
- The private persona layer is new. It has the same trust as the user layer, but it is read without following
  links, like the other two. Any session of the same user can write in `~/.config/rein` (a team member has no
  hook, a session in `yolo`), so "only the user writes there" is not a reason to follow a link. This also
  closes the same gap that the context folders have today.
- A name that rein later takes for a built-in (`maintainer`) turns a project's persona into a refused file at
  the upgrade, with the line of item 5; the project renames it. With users, the release note says so.
- One-way parts: the folder of a layer and the names of the flags are public once projects track them. No users
  yet, so now is the cheap time.

## Implementation plan

Each step ships alone and leaves `main` green. The old `context/` folders are read until step 3 and not after.

1. **The loader and the rule** (developer-02, who made the loader changes of ADR 0016). `src/personas.ts`:
   `addVariants` reads `personas/<lang>/` of each layer and sorts a file by item 5; a private layer (the
   project's private folder, a new argument of `loadPersonas`) with the source tag `private`; `all` reserved;
   the refusals; `en/` only for complements. Tests: each case of items 4 and 5 with its line; a complement is
   not a persona (not in the catalog); the tests of `tests/personas.test.ts` that expect an override of a
   built-in change (`lets user files override and add personas`, `lets project files override user and
   built-in ones`, the `lead` case of "refuses the names of the flags").
2. **One name for the folder, no change of behavior** (developer-01, who has the context of ADR 0015).
   `contextDirs` (`src/context.ts`) is the one source of most of the work, but several places still write
   the old folder by hand: `replaceContext` and `promote` (`src/project.ts`), the notice of new repository
   context and its `seenRepo` key, `filesPlace`, the storage switch (`storageDirs`, `planStorage`),
   `ProjectPaths.context` (used by `keepsInRein` in `src/launch.ts`) and `isRepoContextFile`
   (`src/context.ts`). Put the folder name in one constant or function used by all of them; its value is
   still `context`. The tests pass with no change. Without this step the next one would move where `context
   edit` writes while `promote` still writes the old place, a window in which a file is written where
   nothing reads.
2b. **The explicit mode** (developer-01, before step 3; it does not depend on the folders). The mode work of
    item 9 that is not about persona files: `auto` becomes a mode of rein (`PERMISSION_MODES` in
    `src/options.ts`, `--mode`, the help, the menu choices, the texts in both languages, `--permission-mode
    auto` in `src/command.ts`), after a measurement with the real `claude` (`MEASURED_CLAUDE_VERSION`); the
    mode is always passed in the guided sessions only (`context new`, `persona new`, `persona copy`;
    `src/command.ts` builds the command of every session and passes `--permission-mode` only when the mode
    is not `default` today, which lets a `defaultMode` in the settings win; the other sessions keep that, so
    a user's `defaultMode` is not overwritten there); `hooksOffRefused` (`src/context-new.ts`, which throws
    an error in `acceptEdits` today) and the texts `contextNew.acceptEdits` and `contextNew.yolo` become
    warnings, with one for `auto` and the line about the hook being off, shown in the first message;
    `remoteControl: false` in the guided sessions. Tests: a guided session gets `--permission-mode <chosen>`
    for each of the five modes, also when the user's settings hold another `defaultMode`, and a common
    session with no mode chosen passes no flag (the tests of `command.test` that expect no flag stay); the
    warning of each mode is printed and the session still starts; Remote Control is off; the tests that
    expect the error change. (Changed 2026-12-23: the other sessions pass their mode too, `default` included;
    see item 9.)
    (Added 2026-12-16, after step 2b was built: `runInteractive` in `src/interactive.ts` asks the mode for
    every session and then replaces it with `CONTEXT_NEW_PERMISSION` for a guided one, so the user's choice
    is dropped; that line goes, the mode step uses `default` as its initial value in a guided session, and a
    test shows that `auto` picked in the menu reaches `--permission-mode auto`. The initial value is worked
    out where the step runs, once the menu knows the session is guided, and again if the user goes back and
    changes the persona. The mode of a guided session is not saved as the last choice (`saveLastChoices`):
    one guided session does not change the default of the common sessions, and a test shows it.)
3. **Move to `personas/en`, in one commit** (developer-01; security-01 verifies). Change the value of step 2
   and, in the same commit: the private layer; the reader, the writes, `status`, the storage switch and the
   flags of `rein persona new` (`--global|--project|--repo`); the set of names (below); the callers of
   `loadPersonas`. Parts:
   - **The set of names.** `contextNames`, `contextPaths`, `loadContext`, `deniedEdits`, `parseContextNew`,
     `personaContextLines`, `team/context-offer.ts`, `team/session-args.ts`, `team/session-record.ts` and
     `interactive.ts` receive "the built-in names and `all`", not the catalog. Otherwise a new persona
     (`qa.md`) counts as context in use, enters the hashes, is accepted by `rein context new qa`, and is read
     twice: as the persona and as its own complement.
   - **The link check.** `repoFileProblem` and `layerPathProblem` take `layerDir = <root>/.rein/<kind>` and
     compute `dirname(dirname(layerDir))`. With `.rein/personas/en` they would look at `<root>/.rein/.rein`,
     find nothing and report no problem, so a link would be read. The complement reader calls the check with
     `layerDir = .rein/personas` and the parts `en`, `<name>.md`, as the persona loader does
     (`src/personas.ts`), and `readContextFile` stops deducing the folder from `dirname(path)`. The user and
     private layers have no such function: add a helper that runs `lstat` on each component from the root of
     the layer (item 6).
   - **The private folder.** A `privatePersonaDir` beside `userPersonaDir` and `projectPersonaDir`, used by
     every caller of `loadPersonas` (`src/cli.ts`, `src/team/quota-resume.ts`, `src/launch.ts` for the
     placeholders `{{USER_PERSONA_DIR}}` and `{{PROJECT_PERSONA_DIR}}`) and by `inPersonaFolder` and
     `watchedDirs` in `src/context-review.ts`, so the review does not call a private file "outside the list".
   - **The registry.** The key `seenRepo` changes its path. It is a format of the project's record; with no
     users, no migration code is written.
   - **Texts.** The notice of new repository context (`.rein/context/<file>`, `src/project.ts`) and
     `personas/en/persona-creator.md` (lines that name `.rein/context/`, and the pt-BR version) name the new
     folder; step 7 does the docs.
   Tests: a complement of each layer reaches the prompt in order; the old folders are not read; a link on the
   file, on `personas`, on `en` (and the root linked, which must pass) is refused in each of the three layers,
   as `tests/context.test.ts` does for the repository today; a file that is not regular; `all` and a built-in
   name only, and a new persona is not read as a complement; the digest changes when a complement does; each
   command in each layer; the switch moves the complements (and the new personas, since 2026-12-30); `persona new` with a
   built-in name refuses. A leak of a credential through a link blocks this step.
4. **The guided sessions** (developer-01; security-01 verifies, since this is the guard). The guard's list
   and the `Edit` rules of the table above, the hashes and the review for the new folders, the
   persona-creator's texts (`personas/en/persona-creator.md`: plain text for a complement, a header for a
   persona; no "later layers replace"), `maintainerOffer` (made only in `default`; the code tests
   `permission !== 'default'`, which covers `auto`), the warning for a broad `allow` rule (item 9, criterion
   (a)(b)(c), only the user's settings; the real `claude` shows whether the project's rule applies), and the
   two defenses of item 9: the copy of every file of the three folders before the session, in `pending.json`
   or beside it, and the lines of `git status --porcelain` before and after. The mode work (`auto`, the mode
   always passed, the warnings of each mode, Remote Control off) is step 2b and is not repeated here.
   The copy and the restore follow the rules of ADR 0015 for links: the copy keeps only regular files up to
   64 KB and, for the rest (a link, a folder, a larger file), the name and the type, and the review says
   "changed, not restored: <file>" (a new persona file has no size limit in the loader, so a larger one is
   told, not skipped in silence); removing a created file removes a link as a link and never its target; the
   restore writes through a temporary file and `rename` (`writeFileAtomic`), never over a link; the copies
   live in the folder `context-prev/` (mode 0700), not in a `pending.json` that others can read; `git
   status` is skipped outside a git repository.
   Tests: the guard refuses a file outside the list, a link, a relative path; the per-file rules exist for
   `all` and each built-in name; a changed file outside the list is a review target; a broad rule of the
   user's settings (`Bash(*)`, `Write(*)`, `Bash(echo:*)`, `Write(.rein/**)`) is named in the warning, a
   narrow one (`Bash(git status)`) is not; after a session that overwrote one persona file and created
   another, closing the terminal and running `rein context review` restores the first and removes the
   second; a changed `package.json` is listed in the review and not touched; the lab check of the permission
   modes of ADR 0015 runs again for the new folder, also for `auto` and `yolo`.
5. **The lead's guard** (developer-01; security-01 verifies). `src/hooks/lead-guard.ts` and
   `src/team/lead-settings.ts`. The hook already refuses a write outside the memory folder of Claude Code,
   so `projects/<key>/personas/` is refused for Write and Edit. The gap is Bash: `leadSettings` denies
   `Edit` only on the project roots and worktrees. Add `Edit` deny rules for `<rein config>/personas/**`,
   `<rein config>/projects/*/personas/**` (a real test with `claude` and a fake server must show that `echo
   >` there is denied; the `*` in the middle of a path is not measured, so use the project's concrete key if
   it fails) and the old `context/` folders while they exist; a rule `Edit(<folder>/**)` also holds `echo
   >`, `cp` and `tee` there (measured for ADR 0015). Test: the lead cannot write any of the three folders,
   by Write, Edit or a Bash redirection.
6. **The mark in `rein --list` and the menu** (developer-02; needs step 3). `personaContext` and
   `personaContextShort` in `menu-texts.ts` in both languages; tests with a complement in one layer and in two.
7. **Docs, both languages, in the same commits as the steps** (tech-writer-01): `docs/en/personas.md` ("Your
   own personas" and "Each file stands alone"), `docs/en/project-context.md`, `docs/en/project-files.md` (the
   table of where files live), `docs/en/teams.md` (the `lead.md` sentence), the same pages in `docs/pt-BR/`; the
   dated note "Changed after acceptance" on the sentences of ADR 0004 (lines 69 and 284) and of ADR 0003 that
   name `context/`, pointing here; `tests/docs-structure.test.ts` stays green. The comment of `personaTuning`
   ("how an override drops a built-in's model") changes; `model: default` stays.

## Moving the files, as the user does it

No alias and no code. After step 3 is in `main`, in each project:

```sh
mkdir -p .rein/personas/en
mv .rein/context/all.md .rein/context/developer.md .rein/context/devops.md .rein/personas/en/
rmdir .rein/context
# the project's private files, if any:
mkdir -p ~/.config/rein/projects/<key>/personas/en
mv ~/.config/rein/projects/<key>/context/*.md ~/.config/rein/projects/<key>/personas/en/
# the user's own, for every project:
mkdir -p ~/.config/rein/personas/en && mv ~/.config/rein/context/*.md ~/.config/rein/personas/en/
```

Use `git mv` where git tracks `.rein/`; in this repository `.rein/` is not tracked, so a plain `mv`. A file in
`context/` named like something that is not a rein persona (`maintainer.md`, which was never read there) is a
new persona's name now: it needs its header or it is refused. After the move, `rein context status` lists the
files.

## Open questions

- **Does `rein persona copy` change?** Proposed answer: no. It copies built-in personas to read, to the same
  place, and the copy of a complement of ADR 0016 stays at `projects/<key>/copies/<lang>/context/<name>.md`.
- **Should the name `rein context` change?** Proposed answer: no. The word still says what the text is for, and
  renaming a command is a break for no gain here.

## Note (2026-12-25): who writes the persona files

Persona and complement files enter the prompt of every later session, so every session rein opens has deny rules on them
except the persona-creator's, guided or not. It is a rule on the tools, not a sandbox: a shell command that Claude Code
does not recognize as a write, such as a script, still writes there, and macOS was not tested.
