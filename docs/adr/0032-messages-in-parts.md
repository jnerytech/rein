---
id: "0032"
title: A command hands over its message in parts, and one place lays it out
status: proposed
implementation: not-started
date: 2026-12-28
related: ["0009", "0027"]
supersedes: []
superseded-by: null
refs: [src/terminal.ts, src/clack.ts, src/team/closing-notice.ts, src/team/ports.ts, src/say.ts]
---
# ADR 0032: A command hands over its message in parts, and one place lays it out

## Context

The user asked for output that is nicer and more professional. What prompted it: `rein team stop` with six kept worktrees prints six paragraphs, `rein team resume` stacks lines that start with `rein: `, and `rein team set --no-worktrees` hides its one next step in a sentence.

- The catalogs (ADR 0009) return finished sentences, some with a table's spaces in them. `printOut` (`src/terminal.ts`) then breaks them at the terminal's width and has to guess what is a command, a name or a column. At 80 columns the table of `rein team status` falls apart.
- 117 places in `src/` put `rein: ` before a line by hand, and each command decides its own order. `stop` says its result last (`stop` in `src/team/index.ts`).
- The lead and the members run the same commands through a pipe and read session names, paths and branches there.

## Requirements and quality attributes

- **Usable:** somebody who never read the docs knows in five seconds what happened, whether anything was lost, and what to type next.
- **Safe:** what is deleted, what is kept and what rein does not know is always said. A control character of a repository cannot reach the terminal (CWE-150).
- **Readable at 80 columns and below,** without colour, without Unicode, and by a program through a pipe.
- **Compatible:** `--json`, exit codes, the stream of each message and `err.message` do not change.
- **Maintainable:** both languages have the same shape. No new dependency.

## Options

1. **Better sentences, same printer.** Cheapest. Tables still break, repeated warnings still repeat, and each command still chooses its own look.
2. **A message in parts, laid out in one place.** A command gives the result, the rows, what they mean and the next commands. Costs a change in every command, which can go one by one.
3. **A library for terminal interfaces.** More than this output needs, one more dependency to follow, and the piped form would still be ours to write.

## Decision

Option 2.

1. **The parts.** `Message` in `src/message.ts`: `mark` (`done`, `attention`, `failed`), `title`, `rows`, `text`, `next` (what for, and the commands). `messageLines(message, view)` is pure: it returns the lines for a width, with or without colour and Unicode. The catalogs return a `Message` where they returned sentences.
2. **The order is fixed:** the result, the rows, what it means, what to type. A command stands alone on its line and is never cut or wrapped. The same warning about many members is one message with a row each.
3. **In a terminal:** the mark `✓`, `!` or `✗` in colour, the title in bold, commands in cyan. Meaning never depends on colour or on the mark. Text wraps at the terminal's width, at most 80; under 60 columns a row goes on two lines. No boxes, except the notice when the lead closes (ADR 0027).
4. **Not in a terminal:** no marks, colour or wrapping. `rein: ` stays before the title on stderr. A row may have cells for this form alone (`piped`), such as a session name or a full path.
5. **Streams:** `attention` and `failed` go to stderr, the others to stdout.
6. **Safe where it is laid out:** `messageLines` runs `plain` on each part before it adds colour. Its lines do not go through `visible`, which would take the colour out.
7. **Said at the end, and always said.** A command collects its messages and shows the result first. What was collected is shown also when a later step throws.
8. **An error may carry a `Message`** beside its text. The text stays one plain English sentence for `rein mcp`, logs and tests.

## Alternatives considered

- **`log.success` and `log.warn` of clack:** they draw a mark and a text, but have no rows, no commands and no piped form. rein takes `unicodeOr` from it.
- **Everything in boxes:** a box breaks the copying of a command and wastes width. It stays for the one notice that must stand out from another program's screen.
- **The same text in a pipe as in a terminal:** either the terminal gets names only an agent needs, or the agents lose them.
- **`rein: ` in the terminal too:** the person just typed `rein`; the prefix repeated is the noise they complained about.

## Consequences

- A new message costs a little more to write, and comes out right at every width.
- The two forms can drift apart: what a row says in `piped` is not seen by whoever tries the command in a terminal. Tests of the piped form cover session names, paths and attach commands.
- Until all commands are converted there are two looks. No version is released between the first step and the end of steps 2 to 4.
- Nothing here is hard to undo: no data, no public interface. The piped text is read by the lead and the members, so it changes with care.

## Implementation plan

The screens, the files of each step and what must not change are in the spec `output-texts` of the project's specs folder.

1. The parts, the layout, `out.show` and errors with a message; first user: the refusal of a team of an older rein. Code and texts move to files of their own, with no change of words. Check: the layout at 80, 60 and 40 columns, piped, without colour and without Unicode.
2. Ending a team: `stop`, `remove`, `sweep`, `prune`. For a folder that is not on its member's branch, rein asks git where its commit is, and says that it does not know only when git fails.
3. Starting: `rein team`, `resume`, `add` and the start of one session.
4. Looking and changing: `status`, `list`, `set`, `quota`, `calls`, `refresh`.
5. Outside teams: `memory`, `persona`, `profile`, `project`, `context`.
6. The errors that have more than one sentence and a command.
7. The pictures of the docs, and a last read of every screen in both languages.

Steps 2, 3 and 4 do not depend on each other. Each changes its docs and both languages in the same commit.

## Open questions

- Does an old Windows console, or MSYS2, show the marks? Proposed answer: `unicodeOr` picks ASCII where it is not sure; tried by hand once, before the release.
- Should a fact that a memory review left out be asked about, instead of naming `rein memory review`? Proposed answer: yes, as a change of its own, after this one.
