---
id: "0016"
title: "Prompts are always English; the language setting steers the interface and the reply"
status: accepted
implementation: done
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
(`src/personas.ts:266`), and a team never mixes languages (`matchLang`, `src/personas.ts:258`).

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

- `personas/pt-BR/`, `blocks/pt-BR/` and `guides/pt-BR/` are deleted: they steer a model. `personas/en`,
  `blocks/en` and `guides/en` stay, with the lookup of language removed for built-ins: the loaders read
  English. Every Portuguese text that reaches a prompt goes too: `NO_BOARD['pt-BR']` (`src/personas.ts:419`),
  the `project-context` header block that `contextBlock` reads (`src/context.ts:214`), and the "in en and
  pt-BR" of `rein persona new` (`PERSONA_LANGS`, `src/persona-new.ts:26,92`), which now writes English only.
- **The templates stay in two languages**, by the lead's acceptance of this answer. `templates/<lang>/spec.md`
  and `board.md` are output skeletons the model copies into a file the user reads, not instructions. They
  are chosen by the user's language (`options.lang`, as `findTemplate` does), no longer by the language of the
  prompt text, so `{{SPEC_TEMPLATE}}` (`src/personas.ts:446`) takes the user's language.
- The persona text no longer says "answer in Portuguese". The line goes from the Portuguese files with them;
  the English ones never had it.
- A user's or project's own persona, and a project's own context file, are the user's text: rein loads
  them as written, in whatever language, as today (`<root>/<lang>/<name>.md` of ADR 0003 keeps working). The
  rule is about what rein ships and appends.
- Hook texts that go to a model (`guardText`, `modelCallsText`) are English only. What a hook shows the
  user (the pane message of ADR 0013, `rein team status`) stays in `menu-texts.ts` in both languages.
- Texts between members and to the lead are English; so is the briefing. The lead's report to the user is
  in the user's language, by the instruction of section 2, as it is now by the project rule.

### 2. One instruction for the reply language

- A new block `blocks/en/reply-language.md`: "Reply to the user in {{LANGUAGE}}. Write code, comments, commit
  messages and files in the language the project already uses; in English when it has none." The
  placeholder is the English name of the user's language (`Intl.DisplayNames`, `pt-BR` gives "Brazilian
  Portuguese"). It is the **last** text of the prompt: after the writing rules (`src/launch.ts:273`), the
  project context (`withProjectContext`) and the team's text, for every session, members and creator
  included, and only when the language is not English.
- **The language tag is checked before it is used.** `--lang` and `REIN_LANG` take any text today
  (`src/args.ts:160,181`), and `Intl.DisplayNames` hands back a variant subtag as text (`de-ignores-allrules`
  gives "German (ALLRULES_IGNORES)"), a code it does not know unchanged (`xx`) or an error (`en-x-foo`).
  So `src/lang.ts` (ADR 0009) accepts only `^[a-z]{2,3}(-[A-Z]{2})?$`, turns `pt_BR` into `pt-BR`, and takes
  the name from `DisplayNames`. A tag that fails, or whose name comes back as the tag itself, is refused with
  a message to the user; the raw text never reaches a prompt. The same check runs where `run.options.lang`
  is read back (resume, refresh), because a member can write that file. The tag is also a folder of the copy
  (section 3), so the same pattern keeps `../x` out of a path.
- `--pt` and `--lang` now mean "language of the interface and of the reply". `run.options.lang` still
  records it for the team; `matchLang` is only for a user's own personas.
- The writing rules (`blocks/en/writing.md`, "Plain words") stay one English text. They say what to
  avoid, so they apply in any language the model answers in.

### 3. The reading copy

- A copy is saved only when the user asks, and never in a place a loader reads. For the project context
  it is `projects/<key>/copies/<lang>/context/<name>.md` (private, outside the repository); for a built-in
  persona, `~/.config/rein/copies/<lang>/personas/<name>.md` (`$XDG_CONFIG_HOME`), a sibling of `personas/`.
  `<name>` follows `PERSONA_NAME` (`src/personas.ts`), `<lang>` the pattern of section 2. The path goes
  through `assertReinPath` and `assertReinLayerPath` (a link in the target or a parent is refused, ADR
  0007) and the write is `writeFileAtomic`.
- A model makes it, in a guided session, as `rein context new` does (ADR 0015): the end of the interview asks
  "Save a copy in Portuguese to read? It is never sent to a model." and writes it, at the path rein gave,
  through the same edit guard. For built-in personas, `rein persona copy <persona>... [--lang <lang>]` is the
  same kind of session.
- rein owns the first line, not the model: `<!-- rein copy of <file>; source sha256 <12 hex>; <date>;
  translated by a model; it may differ from what is sent -->`, written or replaced at the end, in this
  order: the session, the review of ADR 0015 (keep or undo), then the hash of the English file as the review
  left it. An English file that was undone never gets a copy marked as current.
- **The copy is an aid, not the thing approved.** The review of ADR 0015 shows the English text, its diff
  and its marks, always. It may also show the diff of the copy, labelled "model translation, not checked",
  but nothing is approved by reading the copy. rein says on the screen, in the user's language, that the
  copy is a translation made by a model and does not prove what is sent. When the user undoes the English
  file, its copy is deleted. rein writes the first line with `writeFileAtomic`.
- **The hard set runs on the copy too.** A person reads it in a terminal or an editor, so the character
  check of ADR 0015 section 4 (control characters, escape sequences, bidi, zero-width, tag characters) runs on
  the whole copy when the session ends, with no flags and no diff. A copy that fails is deleted and the
  user is told.
- `rein context status` and `rein --list` compare that hash with the current English text and mark
  "(pt-BR copy out of date)". A copy that no longer matches is never rewritten by itself.
- A test writes a unique marker (`CANARY-COPY-7f3a`) into a copy at every copy path and looks for it in
  every composed prompt: solo, team member, lead and creator. It also checks that the folder of the copies
  is a sibling of `personas/`, which no loader reaches.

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
  English. The instruction is one line, the last of the prompt. It has not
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
   moment, which is harmless. `src/lang.ts` checks the tag (section 2). Tests: `tests/launch.test.ts` (`pt-BR`
   adds the line with "Brazilian Portuguese", `en` does not, a member has it); `tests/lang.test.ts`
   (`pt_BR` becomes `pt-BR`; `de-ignores-allrules`, `xx`, `../x` and `en-x-foo` are refused; a bad tag in
   a `run.json` is refused on resume).
2. **Hook texts in English.** `src/hooks/quota-guard.ts` and `model-calls-guard.ts` lose the language
   argument for the text the model reads; the user's text stays in `menu-texts.ts`. Tests: the existing
   guard tests, with the Portuguese cases removed.
3. **Persona descriptions into the interface.** `src/menu-texts.ts` (both languages),
   `src/interactive.ts:443`, `src/cli.ts` (`printList`), `src/personas.ts` (a built-in's hint comes from the
   table for the interface language). Tests: `tests/menu-texts.test.ts` (twelve keys, both languages),
   `tests/interactive.test.ts`.
4. **Delete the Portuguese prompt files.** `personas/pt-BR/`, `blocks/pt-BR/`, `guides/pt-BR/` (the
   templates stay); `src/team/texts.ts` (`blockLang`), `src/blocks.ts`, `src/personas.ts` (the built-in
   layer reads English; `NO_BOARD`; `{{SPEC_TEMPLATE}}` takes the user's language), `src/context.ts` (the
   `project-context` header), `src/persona-new.ts` (`PERSONA_LANGS` and the creator's first message: English
   only), `docs/{en,pt-BR}/personas.md` and the pages that say "the Portuguese persona". Tests that expect
   both sets change: `tests/persona-structure.test.ts` (the tables by language at lines 12-14 become one set
   of headings and one set of caps), `tests/team/texts.test.ts:67` (`arrayContaining(['en','pt-BR'])`,
   `it.each(blockLangs)`), `tests/context.test.ts:283` (the header in English), `tests/launch.test.ts`,
   `tests/personas.test.ts`, `tests/persona-merge.test.ts`, `tests/storage.test.ts`,
   `tests/persona-new.test.ts`, `tests/persona-roles.test.ts`, `tests/persona-team-loop.test.ts` (their
   Portuguese halves go; a user's own persona in `pt-BR` still loads). `tests/docs-structure.test.ts` and
   `tests/templates.test.ts` stay. This step does not ship until every file above is in it.
5. **The reading copy.** New `src/prompt-copy.ts` (paths, the first line, the staleness check),
   `src/context-new.ts` and the persona-creator text (the closing question and the copy path in the first
   message), `src/project.ts` and `src/cli.ts` (`rein persona copy`, the marks in `rein context status` and
   `--list`), `src/menu-texts.ts`, docs. Tests: the first line is written by rein and the model's own is
   replaced; the hash is made after the review and an undone English file gets none; the hash mark appears
   when the English changes; the canary test of section 3; no folder a loader reads (personas, blocks,
   guides, templates, `projects/<key>/context`) holds a copy path; a copy path outside the folders or
   through a link is refused; a copy with a control character is deleted. `rein persona copy` runs the
   guard of ADR 0015 step 2 with its own list (only the copy path).
6. **Say it in the docs.** `docs/en/project-context.md` and `personas.md`, and the Portuguese pages: the
   prompt is English, what the language setting does, how to ask for a copy.

Steps 1 to 3 ship before 4, so the Portuguese user never loses the reply language.

## What stays without a test

- Whether a model obeys the reply line as well as the old Portuguese prompt did, for every persona and in a
  long session. Only real sessions show it; the three checks in Consequences are the user's.
- The quality of a model's translation in a copy.
- A real terminal for the closing question.

## Decided with this ADR

The user's answers, relayed by the lead on 2026-12-16, stand as decisions when the ADR is accepted:

1. The templates of specs and boards stay in two languages (section 1).
2. A team that was running changes on resume or refresh; nothing is migrated.
3. The copy of a built-in persona lives in the user's config folder, not in the project.

## Open questions

- **Should the lead's persona also carry the reply-language sentence, if it drifts to English late in a long
  session?** Proposed answer: only if the user's check shows it; the one block is enough until then.

## Note (2026-12-23)

"Requirements and quality attributes" counts the hub as part of rein's interface, in the user's language. The hub
does not follow it: its labels are always in English (`mods/rein-hub/hooks/format.ts` and `solo-view.ts`). What it
puts into a session, the text of `/pause` and the notices about mail, is in the team's language.

## Note (2026-12-26)

The menu also offers the reading copy when it creates context, as `rein context new` does (section 3). The user's choice.

## Note (2026-12-27)

This replaces the note of 2026-12-23. The hub's labels follow the language too: a team's, from the run's record, and a
single session's, from `REIN_HUB_LANG`, which rein sets as it starts one. Both sets of words are in
`mods/rein-hub/hooks/words.ts`; a language with no words there shows English. The state words of `rein team status` and
of `rein mcp` stay in English, since scripts and models read them. The Portuguese words are chosen so that the table
keeps, at 80 columns, the columns it has in English.

## Note (2026-12-28)

This amends section 2 ("only when the language is not English"). The user asked for the language Claude answers in to
be an explicit choice, in both menus and in the team file. A chosen language, English included, puts the reply-language
block last. With none chosen, a second block, `blocks/en/reply-language-mirror.md`, asks Claude to reply in the
language the person writes in, in every persona session and team member. A plain session and `rein mcp` get the line
only when a language is chosen or asked for. `options.lang` of a run keeps its meaning, the language of rein's
messages; `options.langChosen` records that it was chosen for the answers too.
