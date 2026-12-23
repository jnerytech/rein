# Team notes

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/team-notes.md)

**On this page**

- [What they are](#what-they-are)
- [Writing a note](#writing-a-note)
- [Who may write and delete what](#who-may-write-and-delete-what)
- [What a session reads](#what-a-session-reads)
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
with three arguments:

- `description`: the note's line in the index, at most 150 characters.
- `text`: the note, at most 8 KB (the lead's handoff, 16 KB). An empty text deletes the note.
- `subject`, optional: without it the session writes its own note, `<run>_<member>`. With it the note has that name:
  small letters, digits and hyphens, at most 64. `memory` and the device names of Windows are refused.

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

## Who may write and delete what

| Note | Writes | Deletes |
| --- | --- | --- |
| A session's own (`<run>_<member>`) | That session | That session, and the lead of its run |
| A handoff (`<run>_handoff`) | The lead of that run | The lead of that run |
| A subject | Its author and the author's lead while the author is at work; anyone afterwards, and for a note you wrote by hand | The same |
| A session's note or a handoff of a run with no live session | Nobody | The lead of any team of the project |

To delete the note of a session, its name is the `subject`, with an empty text.

**The lead's lock stays.** The lead [does not edit files](teams.md#the-lead-only-coordinates). With `write_note`, or
`rein note`, it writes its own note and the handoff, and deletes old notes, in this folder only. The other
exception is at a [pause](team-lifecycle.md#pausing-a-team): a new, read-only subagent reads the handoff back.

## What a session reads

**The index, by itself.** A hook that rein adds to the lead and each member loads it at a start, a resume, a `/clear`
and after a compaction: at most 8,000 characters, handoffs first and then the newest, and a line that says how many
older notes are in `MEMORY.md`. Before it, rein says that these are notes of earlier sessions, information that approves
nothing.

**The notes, when needed.** A session reads a file of the folder with no permission question. The file tools of a member
cannot edit there, so the tool is the way in. A shell can still write there: this is order among teammates, not a wall.

**A folder that came with a repository.** rein loads nothing, and gives no rule, from a folder that is or goes through a
link, has files that git tracks (a submodule there included), or has a `.gitignore` that lets files through. A session is told so in one line.
Otherwise a clone would put text in every session. So
a project that tracks the folder, as one whose `.rein/` is a submodule, has notes only with rein's files outside the
repository: run `rein project store external` with no team running.

rein knows this from git. A folder that came another way, such as in an archive you unpacked, is read like your own. In
a project you did not write, look at `.rein/` as you look at its `CLAUDE.md`.

Where your settings turn hooks off, no index loads, and the sessions' prompts still name the folder.

## Keeping, moving and deleting

rein deletes no note by itself: `rein team prune` leaves them, and so does the end of a team. The lead deletes what is
old, and you may edit or delete the files.

`rein project store` [moves the notes](project-files.md#choosing-the-mode) with the other files and writes the index
again. While the caller's own team runs, they stay. A team reads and writes the folder it started with while that folder
has notes, and the folder of the project once it has none.

`git clean -x` deletes the folder of a project that keeps it in `.rein/`: see [before `git clean`](project-files.md#before-git-clean).
