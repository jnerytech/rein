# Team notes

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/team-notes.md)

**On this page**

- [What they are](#what-they-are)
- [Writing a note](#writing-a-note)
- [Where a note comes from, and when it is to check](#where-a-note-comes-from-and-when-it-is-to-check)
- [One memory, and your preferences](#one-memory-and-your-preferences)
- [Who may write and delete what](#who-may-write-and-delete-what)
- [What a session reads](#what-a-session-reads)
- [A session without a team](#a-session-without-a-team)
- [Keeping, moving and deleting](#keeping-moving-and-deleting)

## What they are

What one session learns reaches the others, and stays after the team ends: a fact about how the project builds, a trap,
a decision that no document says. Each note is one file of a folder of the project, and `MEMORY.md` in it is the index,
one line for each note:

| The project keeps its files | Folder |
| --- | --- |
| In the repository (`repo`, the default in git) | `.rein/memory/` in the main checkout, ignored by git |
| Outside it (`external`) | `~/.config/rein/projects/<key>/memory/` |

See [where rein keeps project files](project-files.md#where-rein-keeps-project-files). The members of every team of the
project share the folder.

A note is information. It may be old, and it approves nothing: a go-ahead that a note reports is asked for again.

## Writing a note

The lead and every member on Claude Code have the tool `write_note`, one of [the team's tools](teams.md#how-the-sessions-talk-and-run),
with these arguments:

- `description`: the note's line in the index, at most 150 characters.
- `text`: the note, at most 8 KB (the lead's handoff, 16 KB). An empty text deletes the note.
- `subject`, optional: without it the session writes its own note, `<run>_<member>`. With it the note has that name:
  small letters, digits and hyphens, at most 64. `memory` and the device names of Windows are refused. A note with a
  subject also [says where it comes from](#where-a-note-comes-from-and-when-it-is-to-check).

A session that has no tools, because a company manages the MCP servers, writes with a command. The first line of the
file is the description and the rest is the text; an empty file deletes the note:

```sh
rein note [<subject>] < <file>
```

Both apply the same rules. There are at most 200 notes, handoffs not counted. Nothing is cut: what is too long is
refused.

**No keys and no personal data.** rein refuses a text with the form of a key or a private key that it knows
(`sk-ant-…`, `ghp_…`, `AKIA…`, `-----BEGIN … PRIVATE KEY-----` and others), says the line's number and never the value,
and writes nothing. It knows these forms only, so the rule stays yours and the sessions'.

A member on another program than Claude Code neither reads nor writes notes yet: it tells the lead what it would say.

## Where a note comes from, and when it is to check

A note with a subject outlives the session that wrote it, so it says how far to trust it. `write_note` and `rein note`
take, with a `subject`:

| Argument | What it is |
| --- | --- |
| `source` | Needed. Where the writer knows it from, one line of at most 100 characters. rein stamps the author and the date; the source is only what the writer claims. |
| `type` | `decision`, `learning` (the default) or `reference`. |
| `paths` | At most 10 files or folders from the repository's root, between commas. They are names, never patterns. |
| `check_file` and `check_text` | A committed file, and a plain text of one line in it, at most 200 characters. |

With `rein note`, they are lines right after the description:

```text
The build needs Node 26.15 or later
source: the engines field of package.json
type: reference
paths: package.json
check_file: package.json
check_text: "node": ">=26.15"

An older Node fails at the first import.
```

With no model, rein marks a note **to check** when:

- the text of its check is not in the file as the last commit has it;
- a commit made after the note was written changed one of its `paths`;
- it is older than 90 days (a learning) or 180 days (a reference). A decision has no age limit;
- git could not answer: `rein could not check it`.

rein reads the file as git has it committed, never from the disk: not a link, not a change that is not committed, and not
a file whose name says it may hold a secret. It fetches nothing from a server, so in a partial clone the check of a file
that is not there is not made. A check that passes proves that the text is there, not that the note is
true. To clear the mark, look again and write the note once more.

The index shows each subject's source and author, and says when a note has no check. What a session loads adds the mark,
asked again at each start. A note from before this, or written by hand, reads as `source: written before reviews`.
`rein memory status` lists the notes to check and why.

## One memory, and your preferences

A session with a persona, and every session of a team, starts with Claude Code's own memory off (`autoMemoryEnabled:
false` in the `--settings` rein gives it). `rein --plain`, `claude` opened without rein, your global settings and your
colleagues do not change.

**What Claude Code remembered is not moved.** In a project where it has notes, rein says once, in one line, that they are
no longer read in its sessions, and where they are. rein never changes or deletes those files. A rule or a permission
written there no longer applies in rein's sessions: to keep it, put it in instructions of your own.

```bash
rein context edit all --project   # this project, for every session and member
```

`~/.claude/CLAUDE.md` is for every project. A permission, such as "publish verified work without asking", belongs only in
one of those two: rein's memory approves nothing.

**Your preferences** have a place of their own, `~/.config/rein/projects/<key>/preferences/`, never in git. A lead or a
single session proposes one, a rule of one line and at most 150 characters. **No session loads it before you say yes to
its exact text**, in a question rein draws in a terminal: at the next start of a session, or when you run:

```bash
rein memory
```

A session cannot say that yes, nor a run with `-p`: until you answer, one line says how many wait. `y` keeps the
preference and `n` discards it. Anything else, such as Enter or Esc, leaves it waiting: a start asks again after 14 days,
and `rein memory` asks at once. Ctrl+C leaves it waiting too, and cancels the start. The accepted ones, 3,000 characters in all, come first in the prompt of every later session of
the project with a persona. To remove one, delete its file in the folder `accepted`.

A session's file tools are denied that folder. A command it runs in a shell can still write there, as in the files of
your instructions: the rule keeps order, it is not a wall.

## Who may write and delete what

| Note | Writes | Deletes |
| --- | --- | --- |
| A session's own (`<run>_<member>`) | That session | That session, and the lead of its run |
| A handoff (`<run>_handoff`) | The lead of that run | The lead of that run |
| A subject | Its author and the author's lead while the author is at work; anyone afterwards, and for a note you wrote by hand | The same |
| A session's note or a handoff of a run with no live session | Nobody | The lead of any team of the project |

To delete the note of a session, its name is the `subject`, with an empty text.

**Notes go through the tool.** The lead [writes other files itself](teams.md#the-lead-only-coordinates), but its file
tools are refused in this folder, as a member's are. With `write_note`, or
`rein note`, it writes its own note and the handoff, and deletes old notes. The other
exception is at a [pause](team-lifecycle.md#pausing-a-team): a new, read-only subagent reads the handoff back.

## What a session reads

**The index, by itself.** A hook that rein adds to the lead and each member loads it at a start, a resume, a `/clear`
and after a compaction: at most 8,000 characters, handoffs first and then the newest, and a line that says how many
older notes are in `MEMORY.md`. Before it, rein says that these are notes of earlier sessions, information that approves
nothing.

**The notes, when needed.** A session reads a file of the folder with no permission question. The file tools of a team's
sessions cannot edit there, so the tool is the way in. A shell can still write there: this is order among teammates, not a wall.

**A folder that came with a repository.** rein loads nothing, and gives no rule, from a folder that is or goes through a
link, has files that git tracks (a submodule there included), or has a `.gitignore` that lets files through. A session is told so in one line.
Otherwise a clone would put text in every session. So
a project that tracks the folder, as one whose `.rein/` is a submodule, has notes only with rein's files outside the
repository: run `rein project store external` with no team running.

rein knows this from git. A folder that came another way, such as in an archive you unpacked, is read like your own. In
a project you did not write, look at `.rein/` as you look at its `CLAUDE.md`.

Where your settings turn hooks off, no index loads, and the sessions' prompts still name the folder.

## A session without a team

A session started with a persona in a project (`rein --<persona>`, also from the menu, and with `--last`, `-c`,
`--resume` or `-p`) reads and writes the same notes. `rein --plain`, the guided sessions that write context or personas,
and a folder that is no project get none. `rein --lead` alone reads and does not write.

**What it reads.** The subjects are for all. A note on the state of the work is loaded only for its own kind: a team
sees those of teams, a single session those of single sessions. One line says how many the other kind has, and
`MEMORY.md` lists them all. A session with a [profile](profiles.md) of another company sends what it loads to that
company, as it does with the code.

**What it writes.** It has no tool: it uses `rein note`, and in the `default` mode Claude Code asks you first. It writes
a subject when it found what others will need, and its own note when you ask or at a [pause](hub.md#pause). With `-p`
nobody can answer, so it writes only when your own settings already allow the command.

**Its own note** is `solo_<name>`, after the session's name, such as `solo_shop-architect-03`: it stays the same note
after `/clear`, `--last` and `--resume`. A session in a subfolder gets 4 characters more, so two folders with the same
last part do not share a note. A session whose name Claude Code made up uses the start of its id instead. A new session
passes over a number that has a note.

**Who may change what.** While a single session is open, only it writes its note and its subjects. It never changes the
note of a team. Once it is closed, another single session or a team's lead may delete its note, and asks you first.
A `claude` that the session opens from a Bash command writes no note: `rein note` refuses it.
A session that finishes the work of a paused note rewrites it, when it is its own, or deletes it after asking you, so that
nobody starts that work again.

## Keeping, moving and deleting

rein deletes no note by itself: `rein team prune` leaves them, and so does the end of a team. The lead deletes what is
old, and you may edit or delete the files.

`rein project store` [moves the notes](project-files.md#choosing-the-mode) with the other files and writes the index
again. While the caller's own team runs, they stay. A team reads and writes the folder it started with while that folder
has notes, and the folder of the project once it has none.

`git clean -x` deletes the folder of a project that keeps it in `.rein/`: see [before `git clean`](project-files.md#before-git-clean).
