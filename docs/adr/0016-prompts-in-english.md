---
id: "0016"
title: "Prompts are always English; the language setting steers the interface and the reply"
status: proposed
implementation: not-started
date: 2026-12-16
related: ["0003", "0004", "0009", "0013", "0015"]
supersedes: []
superseded-by: null
refs: []
---
# ADR 0016: Prompts are always English; the language setting steers the interface and the reply

## Context

rein ships every model-facing text twice: `personas/{en,pt-BR}/` (12 files each, 73 KB in English and
79 KB in Portuguese), `blocks/{en,pt-BR}/` (45 each), the guides, the templates, the texts that hooks hand
to a model (`guardText` in `src/hooks/quota-guard.ts:38`, `modelCallsText` in
`src/hooks/model-calls-guard.ts:42`), and the project context the user writes. `--pt` or `REIN_LANG` picks
the set, so a Portuguese session gets a Portuguese prompt, and its persona tells the model to answer in
Portuguese (`personas/pt-BR/developer.md:11`). ADR 0009 put it that way: text for Claude is content and
stays in `personas/<lang>/` and `blocks/<lang>/`.

The user's decision: models follow instructions better in English, so what is appended to the system
prompt is always in English, with one instruction to reply in the user's language, and if the user wants,
rein saves a Portuguese copy for them to read.

What the code already allows: `readBlock` falls back to English (`src/blocks.ts:20`),
`resolveVariant` falls back to English when a persona has no variant of the language
(`src/personas.ts:240`), and a team never mixes languages (`matchLang`, `src/personas.ts:253`).

What costs today: every change to a persona or block is written and kept in step in two languages, and
`tests/persona-structure.test.ts` holds the two sets to the same headings and to word caps that grow
because "Portuguese needs more words" (`WORD_CAPS`). The model gets a translation, not the source.

## Requirements and quality attributes

- Everything rein appends to a model's input is English: personas, blocks, guides, the project context, the
  texts of hooks, briefings, kickoff and refresh messages.
- One instruction, in English, tells the model which language to answer the user in, when it is not English.
- The user's language still governs: rein's own interface (menus, CLI messages, the hub, errors), the
  documents (`docs/en`, `docs/pt-BR` stay in pairs) and the reply of the model.
- A reading copy in the user's language is a read-only file. It never reaches a prompt.
- Maintenance falls: one set of texts to write and test. No users yet, so the Portuguese prompt files can go.
- Honest about the gain: less to maintain is certain. Better obedience from English is plausible and is not
  measured here.

## Decision

### 1. One set of prompt texts, in English

- `personas/pt-BR/` and `blocks/pt-BR/` are deleted, with the guides and templates that only steer a model
  (`guides/<lang>/`). `personas/en`, `blocks/en` and the rest stay, with the lookup of language removed for
  built-ins: the loaders read English.
- The persona text no longer says "answer in Portuguese". The line goes from the Portuguese files with them;
  the English ones never had it.
- A user's or project's own persona, and a project's own context file, are the user's text: rein loads
  them as written, in whatever language, as today (`<root>/<lang>/<name>.md` of ADR 0003 keeps working). The
  rule is about what rein ships and appends.
- Hook texts that go to a model (`guardText`, `modelCallsText`) are English only. What a hook shows the
  user (the pane message of ADR 0013, `rein team status`) stays in `menu-texts.ts` in both languages.
- Texts between members and to the lead are English; so is the briefing. The lead's report to the user is
  in the user's language, by the instruction of section 2, as it is now by the project rule.
- The specs and board templates stay as they are (section "Open questions").

### 2. One instruction for the reply language

- A new block `blocks/en/reply-language.md`: "Reply to the user in {{LANGUAGE}}. Write code, comments, commit
  messages and files in the language the project already uses; in English when it has none." The
  placeholder is the English name of the user's language (`Intl.DisplayNames`, `pt-BR` gives "Brazilian
  Portuguese"). It is added after the writing rules in `prepare()` (`src/launch.ts:273`), for every session,
  members and creator included, and only when the language is not English.
- `--pt` and `--lang` now mean "language of the interface and of the reply". `run.options.lang` still
  records it for the team; `matchLang` is only for a user's own personas.
- The writing rules (`blocks/en/writing.md`, "Plain words") stay one English text. They say what to
  avoid, so they apply in any language the model answers in.

### 3. The reading copy

- A copy is saved only when the user asks, and never in a place a loader reads. For the project context
  it is `projects/<key>/copies/<lang>/context/<name>.md` (private, outside the repository); for a built-in
  persona, `~/.config/rein/copies/<lang>/personas/<name>.md` (`$XDG_CONFIG_HOME`).
- A model makes it, in a guided session, as `rein context new` does (ADR 0015): the end of the interview asks
  "Save a copy in Portuguese to read? It is never sent to a model." and writes it, at the path rein gave,
  through the same edit guard. For built-in personas, `rein persona copy <persona>... [--lang <lang>]` is the
  same kind of session.
- rein owns the first line, not the model: `<!-- rein copy of <file>; source sha256 <12 hex>; <date> -->`,
  written or replaced when the session ends, with the hash of the English file as it is then.
- `rein context status` and `rein --list` compare that hash with the current English text and mark
  "(pt-BR copy out of date)". A copy that no longer matches is never rewritten by itself.
- A test places a copy file at every copy path and checks that no composed prompt contains its text.

### 4. The context creators write English

The persona-creator writes the project's context in English always (ADR 0015), in an interview held in the
user's language, and offers the copy at the end. Its own text is English, as is every persona's.

## Alternatives considered

- **Keep both sets (today).** The cost grows with every persona and block, and the model gets a translation.
  Dropped by the user's decision.
- **Keep Portuguese files as the reading copy, shipped with rein.** It would keep the whole cost of
  maintenance and the tests, to make the copy that nobody sends. A generated copy costs nothing until it is
  asked for, and the staleness mark tells when it is old. Dropped.
- **Translate at run time and send that.** The very thing the decision avoids. Dropped.
- **English text with the reply instruction inside each persona.** Twelve copies of one sentence; the
  block is one. Dropped.
- **Make the copy with a plain translation call from rein (`claude -p`).** A second way to start Claude, with
  its own account and gateway checks (ADR 0012). The guided session already has all of them. Dropped.

## Consequences

- Easier: one text per persona and block; no word caps for a language; the structure test checks one
  set. Twelve persona files and 45 block files stop having a twin.
- Harder: a Portuguese-speaking user cannot read the prompt as it is sent. The copy fixes that on request,
  at the cost of a session, and may be wrong in places (it is a translation made by a model).
- A risk, not measured: with an English prompt a model may answer in English, or write Portuguese files in
  English. The instruction is one line, at the end of the prompt, which the model reads last. It has not
  been tried with a real model here (no key, and a fake key answers nothing). The user should check three
  things in a real session: the reply language of a persona and of a member; the language of a file a member
  writes in a Portuguese project; the lead's report to the user after a long task. If the lead drifts to
  English late in a long session, the same sentence goes into the lead's persona too.
- The interface descriptions of built-in personas (the hints of `rein --list` and the menu come from each
  persona's `description:`) lose their Portuguese. They move to a table in `menu-texts.ts`, twelve short
  strings, as interface text.
- ADR 0009, section 1, is amended: text for Claude is English only, under `personas/en` and `blocks/en`.
  ADR 0015's creator and the hook texts of ADR 0013 and 0014 follow this one.
- Not one-way: the copy paths and the first-line format are internal. Deleting the Portuguese files is a
  one-way edit of the repository, which git keeps.

## Implementation plan

1. **The reply instruction.** New `blocks/en/reply-language.md`, a `replyLanguage(lang)` in
   `src/blocks.ts`, one call in `prepare()` (`src/launch.ts:273`), the same in the team's member and lead
   prompts (`src/team/session-args.ts`). The Portuguese persona files still say it; the line is doubled for a
   moment, which is harmless. Tests: `tests/launch.test.ts` (`pt-BR` adds the line with "Brazilian
   Portuguese", `en` does not, a member has it); `tests/blocks.test.ts` if there is one.
2. **Hook texts in English.** `src/hooks/quota-guard.ts` and `model-calls-guard.ts` lose the language
   argument for the text the model reads; the user's text stays in `menu-texts.ts`. Tests: the existing
   guard tests, with the Portuguese cases removed.
3. **Persona descriptions into the interface.** `src/menu-texts.ts` (both languages),
   `src/interactive.ts:443`, `src/cli.ts` (`printList`), `src/personas.ts` (a built-in's hint comes from the
   table for the interface language). Tests: `tests/menu-texts.test.ts` (twelve keys, both languages),
   `tests/interactive.test.ts`.
4. **Delete the Portuguese prompt files.** `personas/pt-BR/`, `blocks/pt-BR/`, `guides/pt-BR/` and the
   Portuguese templates if section "Open questions" says so; `src/team/texts.ts` (`blockLang`),
   `src/blocks.ts`, `src/personas.ts` (the built-in layer reads English), `docs/{en,pt-BR}/personas.md` and
   the pages that say "the Portuguese persona". Tests: `tests/persona-structure.test.ts` keeps one set of
   headings and one set of caps (the caps may drop); `tests/persona-roles.test.ts`,
   `tests/persona-team-loop.test.ts`, `tests/personas.test.ts` lose their Portuguese halves;
   `tests/docs-structure.test.ts` stays for the docs.
5. **The reading copy.** New `src/prompt-copy.ts` (paths, the first line, the staleness check),
   `src/context-new.ts` and the persona-creator text (the closing question and the copy path in the first
   message), `src/project.ts` and `src/cli.ts` (`rein persona copy`, the marks in `rein context status` and
   `--list`), `src/menu-texts.ts`, docs. Tests: the first line is written by rein and the model's own is
   replaced; the hash mark appears when the English changes; no prompt contains a copy's text (a copy at every
   path); a copy path outside the folders is refused.
6. **Say it in the docs.** `docs/en/project-context.md` and `personas.md`, and the Portuguese pages: the
   prompt is English, what the language setting does, how to ask for a copy.

Steps 1 to 3 ship before 4, so the Portuguese user never loses the reply language.

## What stays without a test

- Whether a model obeys the reply line as well as the old Portuguese prompt did, for every persona and in a
  long session. Only real sessions show it; the three checks in Consequences are the user's.
- The quality of a model's translation in a copy.
- A real terminal for the closing question.

## Open questions

- **The templates for specs and the board** (`templates/<lang>/`): the model copies their headings into a
  file the user reads. Proposed answer: they stay in two languages, as output content, outside this ADR; a
  later ADR can decide.
- **Does an old Portuguese session of a running team change on resume?** Proposed answer: yes. A resumed
  session takes the new prompt through `rein team refresh` or `resume`; nothing is migrated.
- **Where should the copy of a built-in persona live?** Proposed answer: the user's config folder, since it is
  the user's read-only aid, not project content.
