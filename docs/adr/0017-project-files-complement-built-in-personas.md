---
id: "0017"
title: A persona file never replaces a built-in persona; project text only complements it
status: proposed
implementation: not-started
date: 2026-12-16
related: ["0003", "0004", "0007", "0015", "0016"]
supersedes: []
superseded-by: null
refs: ["src/personas.ts", "src/context.ts", "src/persona-new.ts", "docs/en/personas.md", "docs/en/teams.md"]
---
# ADR 0017: A persona file never replaces a built-in persona; project text only complements it

## Context

The user decided (2026-12-16, said to the lead): "It should never replace a default persona of rein, always
complement it." The user also asked whether the complement (the text for `developer` or `devops`) should live
in `personas/`, next to the new personas such as `maintainer`.

**What exists today.** A project can say something about a persona in two ways:

| | What it is | Where | Effect |
|---|---|---|---|
| Context | plain text, no header | `all.md` and `<persona>.md` in three layers: `~/.config/rein/context/`, `~/.config/rein/projects/<key>/context/` (the private one, where a project starts) and `.rein/context/` | added to the prompt of the persona (`loadContext`, `contextBlock`, `src/context.ts`) |
| Persona file | a whole persona with a header (`name:`, `model:`, `effort:`, `workspace:`) | `<root>/<lang>/<name>.md` in the user layer and in the project's `.rein/personas/` | `addVariants` (`src/personas.ts`) lets a later layer replace the variant of the same name and language |

The second row is the problem. A file `.rein/personas/en/developer.md` hides the built-in `developer` in
that project: the project loses every change rein makes to that persona, its rules and its model choice.
`docs/en/personas.md` ("Each file stands alone") and ADR 0004 (a `lead.md` of the user or the project
overrides the lead) say so on purpose. Nobody has written such a file in this project, and there are no
users yet, so no old file needs to move.

**What the code does not do today.** Nothing refuses a built-in name: `refusal()` (`src/personas.ts`) refuses
flag names and a wrong `name:`. `rein persona new developer` goes on and writes the replacement.

## Requirements

- A project or a user never replaces a built-in persona by writing a file. They add to it.
- One rule that a reader can state in one sentence and the program can check.
- The three layers of context keep working: for every project (`global`), private to one project, and
  in the repository. Many projects keep their context private, and the private layer is where a project starts
  (ADR 0007).
- The guided sessions of ADR 0015 (their lists, hashes, review, guard) keep their model, or change by little.
- No alias and no migration code (no users). The steps to move a file by hand are written.

## Options

**A. Two folders, one rule (recommended).** `context/` complements; `personas/` defines new personas. A file in
a persona folder (user or project layer) whose name is a built-in's is refused, whatever it holds. To say
something about a built-in persona, the user writes `context/<name>.md` (`rein context new <name>`). Nothing
else moves.

**B. One folder: what the user suggested.** Everything per project goes in `personas/`. A file named like a
built-in is a complement (text only, no header); a new name defines a persona (with a header); `all.md`
becomes `personas/en/all.md`. A header on a built-in name is refused. `context/` goes away.

**C. Keep both and only warn.** `personas/developer.md` keeps replacing, and rein prints a warning. This does
not meet the decision, so it is out.

## Decision

Recommended: **A**. The user decides between A and B (an open question below says what each costs).

1. **The rule (both options).** A persona file of the user layer or the project layer is refused when its name
   is the name of a built-in persona (`developer`, `lead`, and the rest of `personas/en/`). The file is
   not loaded, the built-in stays, and rein prints one line at each run, as it does for other refused
   files (`catalog.refused`, `src/cli.ts`): `<path>: "developer" is a built-in persona; to add to it, run
   rein context new developer; not loading it`. A header, a model line or a `workspace:` line makes no
   difference: the check is the name. The user layer follows the same rule (decided here from "a default
   persona of rein"; the open question asks the user to confirm it).
2. **Where the complement is written (A).** In `context/`, as today: `all.md` for every persona, `<name>.md`
   for one. The three layers and the guided sessions of ADR 0015 stay as they are. The text that rein reads
   for a persona is still: the built-in, then the complement, never a different persona.
3. **`rein persona new <name>`.** Refuses a built-in name with the same line as item 1. With no name it works
   as today. In the maintainer offer of ADR 0015 (`maintainerOffer`, `src/context-new.ts`), the case "a built-in
   persona already has this name" is no longer a question of replacing: if rein ships a built-in `maintainer`
   one day, the project's is refused and the offer is not made. A session of the persona-creator with no
   name can still choose `developer`, and the file would be written and refused only at the next start. So
   the creator's text changes (`personas/en/persona-creator.md` says "Later layers replace a persona of the
   same name", and `personaNewPrompt`, `src/persona-new.ts`, says to ask before shadowing one): a built-in
   name is not accepted. The review of a persona (ADR 0015, section 4) also says "rein will not load this
   file: `developer` is a built-in persona", as it does for `invalid` fields, with undo as the default.
4. **The lead.** `lead.md` in the user or project layer no longer overrides the lead (a sentence of ADR 0004
   and `docs/en/teams.md`). The user writes `context/lead.md`, which a lead already reads like any persona.
5. **Language (ADR 0016).** Unchanged under A, with one line more: persona files in a language folder are
   the user's own personas, as ADR 0016 keeps them, and the complement has no language. The rule also
   refuses `personas/pt-BR/developer.md`, a translation of a built-in that loads today as a variant of it. A
   translation to read is the copy of ADR 0016 (`rein persona copy`), not a persona file. Under B the
   complement could not sit in a language folder without changing what it means, because a variant is chosen
   by the session's language and a complement applies to every session; so B would read `personas/en/` only,
   for every session, and ignore a complement in another folder with a warning.
6. **Impact on the work of ADR 0015.** Under A: none on `context new`, the guard list, the hashes, `rein
   context status`, the offer when a team is created, and `rein team refresh` ("context out of date" is
   computed from the context files, `src/shared/context-digest.ts`). `rein --list` and the menu never show a
   built-in name as `(project)` or `(user)`, since such a file is refused. The one change in the sessions is
   item 3.

## Alternatives considered

- **B, one folder.** Its good side is one place to look for everything a project says about a persona. Its
  costs are large:
  - The private layer of the project has no equivalent: personas have no `projects/<key>/personas/`. Either
    that folder is created (a new layer, with its own rules for links and for what a repository can plant) or
    the private context is dropped, and with it the way most projects begin (`storage: external`, ADR 0007).
  - A file's meaning would depend on the set of built-in names, which rein changes: a file with no header
    on a name that later becomes a built-in would turn from a refused file into a complement. The header
    check (a header on a built-in name is refused; no header on a new name is refused) keeps it from
    changing silently. (A has its own upgrade case, the third open question, so this is a smaller cost.)
  - The guided sessions of ADR 0015 were built on `context/`: the Edit rules per file (a deny rule cannot
    have an exception, so a folder that holds both the complements and the new personas loses its folder rule),
    the hashes of two kinds of file in one folder, `contextTarget`, `contextFiles`, `promote`, `link`, the
    status, and the digest of `team refresh`. All of that moves, in code that was only just accepted.
  - Steps, roughly: classify the files of a persona folder by name; add the private persona layer; move the
    three context layers and `all`; change the guard and the review; change the digest; docs and tests in both
    languages. About six steps, against three for A.
- **C, warn only.** Does not meet the decision.
- **A with a stricter rule (refuse a built-in name only in the project layer).** Leaves the user layer able to
  hide a built-in, which has the same cost to the user as in the project. Not taken.

## Consequences

- Easier: one rule; a built-in persona always keeps rein's text, so a change in rein reaches every project.
  A persona name in a list always means one thing.
- Harder: someone who wanted a different `developer` altogether cannot have it; they write a new persona with
  another name (`rein persona new <name>`) and use that. A complement can add and cannot remove: it cannot
  switch off a rule of the built-in, which is what the user asked for.
- The rule is cheap to undo (a check in the loader), so A is a two-way decision. B is closer to a one-way one:
  the layout of files that repositories track is public.

## Implementation plan

Under A, each step ships alone:

1. **The loader.** `src/personas.ts`: `addVariants` refuses a user or project file whose name is a
   built-in's (the catalog already holds the built-in variants when the later layers are read). The message
   of item 1, with the text of the command. Tests (`tests/personas.test.ts`): a user file and a project file
   named `developer` are refused and the built-in text stays; `lead` too; a new name still loads; the line
   names the path and the command. The tests that expect an override of a built-in change: `lets user files
   override and add personas` (line 133), `lets project files override user and built-in ones` (line 334),
   and the one that says `lead` may be overridden (line 179).
2. **`persona new`.** `src/persona-new.ts` refuses a built-in name, and `src/context-new.ts` drops the
   `elsewhere: 'built-in'` case of the maintainer offer. Tests: `rein persona new developer` exits with the
   line and writes nothing; the offer is not made when a built-in has the name; the creator's texts no longer
   say a later layer replaces a persona; the review of a persona file named like a built-in says it will not
   be loaded and defaults to undo.
3. **Docs, both languages, in the same commit as the behaviour.** `docs/en/personas.md` ("Your own personas":
   the sentence that a later layer replaces a persona, and "Each file stands alone"), `docs/en/teams.md` (the
   `lead.md` sentence), `docs/en/project-context.md` (one line that this is the way to add to a built-in), the
   same pages in `docs/pt-BR/`. `tests/docs-structure.test.ts` stays green. Also here: the sentence of ADR 0004
   (lines 69 and 284) that a `lead.md` overrides the lead gets the same dated note "Changed after acceptance",
   pointing to this ADR. The value `model: default` stays (it still stops the fallback from the variant of
   the session's language, such as `pt-BR`, to the `en` one of the user's own persona); only the comment of `personaTuning`
   (`src/personas.ts`, "how an override drops a built-in's model") changes.

Under B the plan is longer and is written only if the user picks it (a new ADR, or this one rewritten
before it is accepted).

## What the migration is, for each option

- **A.** Nothing moves. A project that has a file named like a built-in in a persona folder (none here) gets the
  refusal line at its next start and moves its text to `context/<name>.md` by hand:
  `.rein/personas/en/developer.md` → `.rein/context/developer.md`, deleting the header lines.
- **B.** For this repository: `git mv .rein/context/all.md .rein/personas/en/all.md`, and the same for
  `developer.md` and `devops.md`; the private ones in `~/.config/rein/projects/<key>/context/` go to a
  `personas/en/` of the same folder. Done by hand once, no code.

## Open questions

- **A or B?** Proposed answer: A. The user's wish ("never replace, always complement") is met by the rule
  alone; B adds a layout move that costs the private layer and the work of ADR 0015, and gives one folder in
  exchange. If the user still wants one folder after reading the costs, B is designed above and its plan is the
  next step.
- **Does the rule bind the user layer too?** Proposed answer: yes, because a user file that hides a built-in
  costs the user what a project file would. The user's own complement goes in `~/.config/rein/context/`.
- **What if rein ships a built-in later that a project persona already uses (`maintainer`)?** Proposed
  answer: the project's file is refused with the same line and the project renames it. No users yet, so
  no cost today; with users, the release note says it.
- **Should `rein --list` mark a built-in that has a complement, as `developer (+ context)`?** Proposed answer:
  not in this ADR, but it is the cheap answer to the wish to see the complement next to the personas, which
  is what B gives and A does not. It can come later in `rein --list` and `rein context status`.
