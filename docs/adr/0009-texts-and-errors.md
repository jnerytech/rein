---
id: "0009"
title: "Code returns data; only the CLI and the menu write text"
status: accepted
implementation: partial
date: 2026-12-11
related: ["0003", "0004", "0007", "0008"]
supersedes: []
superseded-by: null
refs: ["src/args.ts", "src/cli.ts", "src/menu-texts.ts", "src/interactive.ts", "src/team/registry.ts", "src/team/workspace.ts", "src/storage.ts"]
---
# ADR 0009: Code returns data; only the CLI and the menu write text

## Context

rein speaks English and Brazilian Portuguese. The audits (A3, A1 #4, A4 #8) found 61 texts that
still come out in English under `--pt` (board L1). The cause is in the structure, not in missing
translations:

- **Text is written wherever the code happens to be.** `src/` has about 90 `console.*` and
  `ports.out.*` calls, and every `throw new Error(...)` or `UsageError(...)` carries an English
  sentence. A module deep in the code has no language, so it writes English.
- **Two ways to localize an error.** `LocalizedError(message, localized)` (`src/args.ts:7-15`) carries
  both an English text and a function of the catalog. Only two places use it (`src/command.ts:75`,
  `src/project.ts:993`). Everything else is English.
- **The language is chosen in several places.** `menuLanguage(flag, env)` (`src/menu-language.ts:22`)
  reads `--lang`, then `REIN_LANG`, then the last choice, then `en`. `languageFlag` (`src/args.ts:41`)
  reads the flag again for errors (`src/cli.ts:121`). A team uses `run.options.lang`, and
  `rein context` has no language at all (A3).
- **Every `UsageError` shows "run rein --help", and the error classes do not say what kind of
  error they are.** `RunBusyError` (`src/team/registry.ts:152`) and `WorktreeError`
  (`src/team/workspace.ts:88`) extend `UsageError`. So a busy lock or a branch that already exists
  points the user at the help (A4 #8a, board B5). Meanwhile `project.ts:150, :682` throw a plain
  `Error` for something the user can fix, so they exit with 1 instead of 2 (A4 #8b).
- **One catalog file.** `src/menu-texts.ts` holds every menu text in both languages (about 640 lines).
  Every new area adds to it.

The user decided (board D76) that code returns data or error codes, and only the CLI and the
menu write text, in the user's language. L1, the translation of the 61 texts, follows this ADR.

## Decision

1. **The rule.** Modules below the CLI and the menu return data and throw errors that carry data.
   They do not build sentences for people. Only these write text:
   - the CLI entry (`src/cli.ts`) and the command handlers it calls (`rein team …`, `rein context …`);
   - the menu.

   A port such as `ports.out` takes text that a handler has already worded. Text for Claude is
   different: personas, blocks and the prompts rein sends to sessions are content, and stay in
   `personas/<lang>/` and `blocks/<lang>/`.
2. **One place picks the language: `src/lang.ts`.**
   - `resolveLang({ flag, env, last })` returns `{ lang, texts, notice? }`. It reads, in order:
     `--lang`/`--pt`, `REIN_LANG`, the last menu choice, then `en`.
   - `cli.ts` calls it once, before it dispatches. It passes `texts` to the handler and uses the
     same `texts` for the error at the end.
   - A team command uses the run's `options.lang` when the run is known, since the team was started
     in it, and the resolved language otherwise.
   - A hook running inside a session, such as `lead-guard`, gets `REIN_LANG` in its environment from
     the session's arguments.
   - `menuLanguage` and `languageFlag` go away.
3. **Errors live in `src/errors.ts`, each with a kind and a way to be said.**

   ```ts
   type Say = (t: Texts) => string;
   export type ErrorKind = 'usage' | 'refused' | 'failure';
   export class ReinError extends Error {
     constructor(readonly kind: ErrorKind, readonly say: Say) {
       super(say(textsFor('en')));          // English `message`, for logs and tests
     }
   }
   export class UsageError   extends ReinError { constructor(say: Say) { super('usage', say); } }
   export class RefusedError extends ReinError { constructor(say: Say) { super('refused', say); } }
   export class RunBusyError extends ReinError { constructor(say: Say) { super('refused', say); } }
   export class WorktreeError extends ReinError { constructor(say: Say) { super('refused', say); } }
   ```

   - The thrower says *which* text and *which* values: `new RefusedError((t) => t.team.busy(run))`.
     The words come from the catalog. This is how an error carries what the CLI needs to say it.
   - `LocalizedError` goes: every `ReinError` is localized.
   - `PathRefusal`, `AmbiguousRunError`, `NewerRunError`, `ClaimTakenError` and `ContextFileError`
     become `ReinError`s of the right kind. A class stays only when a caller catches it by name.
   - A plain `Error` means a bug or an environment failure (I/O, git crashed). Its English message is
     shown as it is.
4. **Exit codes, by kind, in one place (`cli.ts`).**

   | Kind | Exit | Output |
   |---|---|---|
   | `usage`: the command line is wrong | 2 | the text, then "Run rein --help" |
   | `refused`: used right, but rein will not do it now (busy lock, branch exists, unsafe path, older run) | 2 | the text only |
   | `failure`, or a plain `Error` | 1 | the text |
   | menu cancelled | 130 | nothing |
   | `claude` not found (`launch.ts`) | 127 | the text |

   Only `usage` points at the help. This fixes the busy lock and worktree hint (B5), and makes the
   errors a user can fix exit with 2.
5. **The catalog is split by area: `src/texts/`.**
   - `index.ts` assembles `Texts` and exports `textsFor(lang)`.
   - One file per area: `menu.ts`, `team.ts`, `context.ts` (context and storage), `launch.ts`,
     `help.ts` and `errors.ts`.
   - Each file exports `en` and `ptBR` objects, and `ptBR` has the type of `en`. The compiler then
     reports any key missing in one language, as `MENU_TEXTS` does today.
   - `src/menu-texts.ts` becomes `src/texts/menu.ts`.
6. **A test keeps the rule.** A test fails when a module outside `cli.ts`, the command handlers, the
   menu and `src/texts/` builds an English sentence for output: a call to `console.*`, or an error
   with a string literal. Existing cases are listed in the test as known, and the list only shrinks
   as L1 moves them.

## Alternatives considered

- **Errors with a code and parameters, `{ code: 'team.busy', args: [run] }`, looked up by string:**
  the error can be serialized, but the parameters are not type-checked against the text, and a
  typo is found at run time. Rein never sends errors across a process boundary, so the function of
  the catalog is enough, and the compiler checks it.
- **Pass `texts` down to every module and let each one word its own output:** few changes per
  call site, but every function needs a language argument, and the 61 texts show where that leads:
  modules without it fall back to English.
- **Keep `LocalizedError` and add it where needed:** the smallest change. It keeps two ways to
  write an error, and the English text and the translation drift apart.

## Consequences

- **Easier:**
  - a new text is written once per language, in its area's file;
  - a missing translation is a compile error;
  - the exit code and the help hint follow from the kind, not from the class tree.
- **Harder:**
  - every error site changes from a string to a catalog key, and the catalog grows by those texts;
  - a module that used to print progress, such as `rein team prune`, returns what happened, and its
    handler words it.
- **One-way doors:** none. These are internal interfaces, and the project has no users.
- **The order with the other refactors (board):**
  - Do R4 before L1, because L1 is the move of the 61 texts into `src/texts/`.
  - Do it after R2 (`locations.ts`) and R3 (splitting `project.ts`). R3 moves the context and storage
    code that throws most of the untranslated errors, so R4 then changes each error site once, in
    its final place.
  - It does not depend on ADR 0008 (run record v4). 0008's "older run" message is written for the
    current classes. When R4 lands it becomes a `RefusedError`.
  - B5, which fixes the help hint and the exit codes now, can ship first as a small fix. R4 then
    folds it into the kinds.

## Implementation plan

1. **`src/errors.ts` and the exit codes.**
   - Add the classes and the table above.
   - `cli.ts` maps kind to exit code and text.
   - Move the current classes onto `ReinError`, with their English text in `src/texts/errors.ts`.
   - Tests:
     - a busy lock exits with 2, without the help hint;
     - a bad flag exits with 2 and the hint;
     - an I/O failure exits with 1.
2. **`src/lang.ts`.**
   - `resolveLang` replaces `menuLanguage` and `languageFlag`. `cli.ts` resolves the language once and
     passes `texts` to `rein context` as well.
   - Test the order: flag, then `REIN_LANG`, then the last choice, then `en`. Also test that
     `rein --pt context status` gets pt-BR texts.
3. **`src/texts/`.**
   - Split `menu-texts.ts` by area, without changing any text. `npm test` must pass with no
     snapshot changes.
4. **The rule test** (decision 6), with today's cases listed as known.
5. **L1** (its own task): move the 61 texts area by area, shrinking the known list. Each step
   changes en and pt-BR together.

## Open questions

- Should `rein team` handlers word progress lines as they happen (a callback per event), or only at
  the end? Proposed answer: as they happen, through `ports.out`. The handler words the events a
  module reports, so a long `prune` or `start` still shows progress.
- Should the English `message` of a `ReinError` be kept? Proposed answer: yes. Logs, tests and a
  crash report read better with a sentence than with a key. It is built from the `en` catalog, so
  it never drifts.

## Note (2026-12-26)

What is built, and where it differs from the text above:

- **Decision 5, the texts, is built with other names.** `src/menu-texts.ts` stays and joins the subjects, so what imports it
  did not change. `src/texts/` has `common`, `personas`, `menu`, `storage`, `context`, `memory`, `team`, `launch`, `account`
  and `profiles`, each with both languages (`teamEn`, and `teamPt` with its type). There is no `index.ts`, `help.ts` or
  `errors.ts`. The help is still in `src/help.ts` and `src/team/help.ts`. A file in `src/texts/` never imports
  `menu-texts.ts`.
- **Decisions 3 and 4, the errors, are built in part.** `src/errors.ts` has `UsageError`, `RefusedError` and
  `LocalizedError`, not `ReinError` with a kind. The exit codes are the ones of the table, and a `RefusedError` does not
  point at the help. A localized error is always a usage error, so it does.
- **Decision 2, the language, is built in part.** `src/lang.ts` matches a language to the ones there are; `menuLanguage`
  (`src/menu-language.ts`) and `languageFlag` still choose it, in more than one place.

**Left:** most `UsageError` and `RefusedError` still carry an English sentence only, about 180 of them written in place; the
test of decision 6; one place that chooses the language. It holds no release.

## Note (2026-12-30): the language of rein's screens is kept after a setup

A person did the setup in Portuguese, with rein's screens in Portuguese, and the next command they typed answered in English. The lead decided that rein keeps the language.

**Before this note rein remembered none, on purpose.** The menu's last language was kept until 2026-12-16 (433061ba) and then dropped. That one was also the language of personas, teams and answers, so one choice in a menu changed later sessions in silence. This one changes rein's own words and nothing else.

1. **The order, for what rein itself prints to a person:** `--lang` or `--pt`, then `REIN_LANG`, then the kept language, then English. The system's locale is not read.
2. **What it never changes:** the language sessions answer in, a persona's text, a team's `lang`, `langChosen`, and anything in a prompt or in a launch argument. So `menuLanguage` uses it for `texts` alone. `given` and `lang` stay as if it were not there.
3. **Where it counts:** in a terminal and outside a session. With the output in a pipe or a file, with `--json`, or run by a session, rein speaks as before. For an error, the terminal looked at is that of the error output.
4. **Where it is kept:** `"screens": { "lang": "pt-BR" }` in `~/.config/rein/config.json`, which holds rein's other choices for all projects. Never in a repository, and one that a repository brings is not read. A value the menus have no words for is taken as none.
5. **When it is written:** after a plan of a setup is applied (ADR 0033), with the plan's `conversation`, when the person saw the screen in that language. With `--lang` or `REIN_LANG` the screen was in the one they gave, so nothing is kept. The line that says the setup is in place adds: "rein's screens stay in Portuguese. To change it: rein, Project settings".
6. **How to change it:** a row in **Project settings**, "Language of rein's screens", with the languages the menus have. A choice made there is marked (`"chosen": true`), and a later setup does not replace it.
7. **A team that named no language** is recorded with `en`, and its screens use that. They take the kept language instead when the record has neither `langChosen` nor another language (`toldLang` in `src/setup/offer.ts` is that test). What a team prints with no terminal stays as it is.

What it costs: a rule more on where a language comes from. What the docs say today, "to be sure of English, leave `REIN_LANG` unset", becomes `--lang en`, or the row of the menu.
