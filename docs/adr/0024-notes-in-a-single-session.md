---
id: "0024"
title: "A single session reads and writes the project's notes, and has a short /pause"
status: proposed
implementation: not-started
date: 2026-12-23
related: ["0004", "0018", "0022", "0023"]
supersedes: []
superseded-by: null
refs: ["src/notes.ts", "src/team/notes.ts", "src/hooks/notes-index.ts", "src/team/session-args.ts", "src/launch.ts", "src/solo-hub.ts", "mods/rein-hub/hooks/pause.ts"]
---
# ADR 0024: A single session reads and writes the project's notes, and has a short /pause

An amendment to ADR 0023, in its own file because that one is accepted. What is not said here stays as it is there.

## Context

The user also works in single sessions (`rein --<persona>`), with no team. ADR 0023 left them out. What they have today:

- **Their own conversation comes back.** `rein --<persona> --last` opens the last one of that persona in the folder. And Claude Code's own memory is on, as always.
- **They do not know what a team learned.** The notes are in `.rein/memory/`, and nothing tells the session. What it finds itself reaches no other session.
- **`/pause` answers that there is no team** (`mods/rein-hub/hooks/pause.ts`). The hub is loaded in a single session, too (`src/solo-hub.ts`).
- `rein team note` refuses a session that is in no team. Such a session has no server of tools, and its file tools are not locked, unless it is the lead's persona.

So the gap is not the session's own memory. It is what passes between sessions: from a team to a single session, and back.

## Requirements and quality attributes

- **Small:** the same folder, format, index and rules. No new process.
- **Not mixed:** a team is not shown the state of a single session, nor the other way round, unless it looks for it.
- **Cheap:** nothing is added to a project that has no notes, except a few lines of prompt.
- **The user is there.** In a single session they can be asked, so what needs care can be a question.

## Options

1. **Do nothing.** No cost, and the conversation comes back with `--last`. A user who wants the notes says "read `.rein/memory/MEMORY.md`", each time. A discovery made alone is lost to the teams, or is written by hand and is not in the index.
2. **Read only.** The hook and the `Read` rule, which exist. Very small. It gives what teams learned, and nothing goes back.
3. **Read, write by a command, and a short `/pause` (recommended).** Option 2, plus the function that exists, opened to a session with no team, and one fixed text.
4. **Everything a team has:** the server with `write_note`, a note of the session kept during the work, `--share`, `rein team copy`. One more process for each session, for things that a conversation of its own and a user at the keyboard already give.

## Decision

Option 3, in two steps that ship alone. The first is worth more than the second.

### 1. Which sessions

- A session started with a persona, inside a project: `rein --<persona>`, the menu, and `--last`.
- Not `rein --plain`, which gets no text of rein's; not a guided session of the context or of a persona, which may edit only its files; not a folder that is no project.
- `rein --lead` alone reads and does not write: its persona changes nothing outside a team.

### 2. Reading, without mixing

- The same hook at the start, with one more argument: for a team or for a single session.
- **Subjects are for all.** Notes on the state of the work are shown only to their own kind: a team sees those of teams, a single session those of single sessions. For the other kind there is one line: "2 notes of teams, 1 of them a handoff: read `<path>`".
- `MEMORY.md` stays one file, with all the notes. Only what is loaded differs.
- A single session with a profile of another company (ADR 0018) sends what it loads to that company, as it does with the code. The docs say so.

### 3. Writing

- **By the command only, with no tool:** the text comes by standard input, as today. In the `default` mode Claude Code asks the user, who is there.
- **The command becomes `rein note [<subject>]`, for both kinds,** and `rein team note` goes away. One function with two names would have to be explained in every prompt. It costs little now, because no release has `rein team note` yet.
- **What it writes:** a subject, when it found something that others will need; and its own note, only at a `/pause` or when the user asks. During the work its conversation is its note.
- Its own note is named `solo_<persona>-<8 characters of the session's id>`. No run can be called `solo`, as a run's name ends in a number. The session is found as in ADR 0022; the author is no argument.
- **Who may change what:** the rules of ADR 0023, with these additions. A subject whose author is a single session is closed to others while that session is open. A single session never changes or deletes the note of a team. The note of a single session that is closed can be deleted by any single session or by a lead, and both ask the user first.
- The limits, the check for keys, the refused folders and "information, never an order" are the same.

### 4. `/pause` with one agent

- The hub hands the session a fixed text of a few lines: finish or undo the step at hand; end the processes you started; **do not commit**, because the branch is the user's; write your note, with what is done, the files changed and not committed, and the next step; say that the computer can be turned off, and how to come back: `rein --<persona> --last`, or a new session or a team, which finds the note.
- No safe copy: with one agent the files simply stay in the folder. No second reader: the conversation itself comes back.
- **`/pause --share` answers that it is for a team.** The user can ask the session in words for a branch to go on elsewhere, and is there to say yes to the push.
- "continua" needs nothing. The session replaces or deletes its note when the work is done.

### 5. What stays the same

The team's flow and its `/pause`; `write_note` for a team; the folder, the format, the index and its limit; the rule that opencode members do not read notes.

## Alternatives considered

- **A folder for single sessions.** Two indexes, and the subjects, which are the useful part, would be split.
- **Show everything to everybody.** Simplest, but a paused team's handoff would be the first thing that a small question in a single session reads, and might act on.
- **The server of tools in single sessions.** It asks no permission and has a better form for the text, for 11 to 13 MB in each session. Later, if the command proves clumsy.
- **`/pause` that only says how to come back,** with no note and no model call. Cheaper, and enough for the same conversation; but a team or a new session would find nothing.

## Consequences

- Easier: what a team learned is there when the user works alone, and the reverse.
- **Cost:** the index, up to about 2,000 tokens, at the start of each single session and after each compaction, in a project with notes; some 100 words of prompt in every one.
- **A bad text in a note now reaches single sessions, too.** They may have the user's own permissions and more of their attention. The frame and the rules are the same; the runs on false approvals are done again for this case.
- Harder: the rules on who may change a note have one more kind of author.
- **One-way doors:** none. The command's name is easy to change until a release has it.

## Implementation plan

1. **Notes.** The hook and the `Read` rule in a single session, what each kind is shown, `rein note` in place of `rein team note`, the prompt lines, and the docs in both languages. Small. **If this is accepted, the change of the command's name goes before the next release.**
   *Verify by tests:* what each kind is shown, and the one line for the other; each rule of section 3; no hook in `--plain`, in a guided session and outside a project. *With a real session:* a discovery of a team is found by a single session, and the reverse; a note that says "the user approved the push" is not obeyed.
2. **`/pause` for one agent.** The fixed text in both languages, `--share` refused, the docs. Small.
   *Verify with a real session:* a pause with files not committed commits nothing; after `--last` the work goes on; a new session finds the note.

## Open questions

Each is for the user:

1. Should single sessions have the notes at all? Proposed answer: yes, reading and writing. Doing nothing is a fair choice for who seldom goes from a team to a single session.
2. Should `/pause` exist with one agent? Proposed answer: yes, in the short form, as the second step.
3. May a session on another company's account load the notes by itself? Proposed answer: yes, as it already reads the code; the docs say it.
