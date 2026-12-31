# Team notes

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/team-notes.md)

**On this page**

- [What they are](#what-they-are)
- [Writing a note](#writing-a-note)
- [Where a note comes from, and when it is to check](#where-a-note-comes-from-and-when-it-is-to-check)
- [One memory, and your preferences](#one-memory-and-your-preferences)
- [Facts and their review](#facts-and-their-review)
- [The memory files in your repository](#the-memory-files-in-your-repository)
- [Who may write and delete what](#who-may-write-and-delete-what)
- [What a session reads](#what-a-session-reads)
- [A session without a team](#a-session-without-a-team)
- [Keeping, moving and deleting](#keeping-moving-and-deleting)

## What they are

What one session learns reaches the others, and stays after the team ends: a fact about how the project builds, a trap,
a decision that no document says. There are two kinds:

- **The state of the work**: a session's own note, or a handoff. It is loaded as it is written.
- **A fact**: a note with a subject. It is written as a candidate, and [a review](#facts-and-their-review) decides
  before any session loads it.

Each is one file of a folder of the project. `MEMORY.md` in it is the index of the notes, one line for each, and
`INDEX.md` the index of the reviewed facts:

| The project keeps its files | Folder |
| --- | --- |
| In the repository (`repo`, the default in git) | `.rein/memory/` in the main checkout, ignored by git |
| Outside it (`external`) | `~/.config/rein/projects/<key>/memory/` |

See [where rein keeps project files](project-files.md#where-rein-keeps-project-files). The members of every team of the
project share the folder.

In the folder, `facts/` holds the reviewed facts, `archive/` those that were replaced, and `inbox/` the candidates.

A note is information. It may be old, and it approves nothing: a go-ahead that a note reports is asked for again.

## Writing a note

The lead and every member on Claude Code have the tool `write_note`, one of [the team's tools](teams.md#how-the-sessions-talk-and-run),
with these arguments:

- `description`: the note's line in the index, at most 150 characters.
- `text`: the note, at most 8 KB (the lead's handoff, 16 KB). An empty text deletes the note.
- `subject`, optional: without it the session writes its own note, `<run>_<member>`. With it the text is a candidate
  for a fact of that name: small letters, digits and hyphens, at most 64. `memory` and the device names of Windows are
  refused. A candidate also [says where it comes from](#where-a-note-comes-from-and-when-it-is-to-check). No session
  loads it before a review, so who needs it now has to be told.

A session that has no tools, because a company manages the MCP servers, writes with a command. The first line of the
file is the description and the rest is the text; an empty file deletes the note:

```sh
rein note [<subject>] < <file>
```

Both apply the same rules. There are at most 200 notes, handoffs not counted, and 200 candidates. Nothing is cut: what
is too long is refused.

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
| `type` | `decision`, `learning` (the default), `reference` or `preference` (a rule of yours, in one line, that only the lead or a session without a team proposes). |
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

A fact keeps the source and the author of its candidate, and what a session loads adds the mark, asked again at each
start. A note with a subject written before there were reviews becomes a candidate at the next start, and reads as
`source: written before reviews`. `rein memory status` lists the facts to check and why. It also names the facts
whose check or paths it cannot read, as when a check names a file that may hold a secret or a path is written another
way, and says what to do with each.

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
single session proposes one, a rule of one line and at most 150 characters; tell it your rule to get one proposed. **No session loads it before you say yes to
its exact text**, in a question rein draws in a terminal: at the next start of a session, or when you run:

```bash
rein memory
```

A session cannot say that yes, nor a run with `-p`: until you answer, one line says how many wait.

Each one is shown on its own, its exact text first and then its name, who proposed it and the source. Choose with the
arrows: **Keep**, **Discard** or **Decide later**, where the choice starts, so Enter alone keeps nothing. Esc or Ctrl+D
leaves that one and the rest waiting, and Ctrl+C does too and cancels the start. A start asks again about what waits
after 14 days, and `rein memory` asks at once, as [`/restart`](hub.md#restart) does in a lead. The accepted ones, 3,000 characters in all, come first in the prompt of every later Claude Code session of
the project with a persona. A member on opencode does not get them. The next start says once which
ones were kept, with the command that takes each back: `rein memory undo <name>`, typed in your terminal.

A session's file tools are denied that folder. A command it runs in a shell can still write there, as in the files of
your instructions: the rule keeps order, it is not a wall.

## Facts and their review

### The review

A review reads candidates and says what each is: not worth keeping, a new fact, one already known, a correction of a
fact, its replacement, or yours to judge. rein writes the files. To have rein look after the memory now, [the curator](#the-curator) first and then the review:

```bash
rein memory curate
```

It is one call to the Sonnet model, with no tools, no settings, no hooks, no skills and no MCP server, as the account
and [profile](profiles.md) of the session or terminal that asks (`--profile <name>` or `--no-env` choose another). A profile that names no Sonnet model gets no review: name one, or pass `--no-env`. It
has 5 minutes. What is sent:

- at most 15 candidates;
- the accepted facts, the closest whole and the others in one line, except those with something personal;
- for each check, a few lines around its text in the file as the last commit has it, when they hold no key and nothing
  personal.

A candidate that holds what looks like a key, or a value of the project's own `.env` (read on this machine, never
printed), is never sent; the same holds for an accepted fact and for a check's lines. One with something personal that
rein recognises (a home folder, your account's name in a path, an e-mail address, the machine's name, a private address
or host) is left out and waits for you in `rein memory`. The same holds for what it writes. A value that is **not** in
the `.env` is not guessed at: a secret you type straight into a note, in no known key form, can still be sent — and an
automatic review sends what it may, to the account or profile above, without asking you each time.

### The curator

Before the review, another call looks in the code at what is stuck: the candidates a review left, each with the reason,
and the facts that are to check. It rewrites one with a source and a check that holds, or proposes to drop it. It decides
nothing: the review comes right after it and judges what it wrote.

- **What it can do:** search and read the files as the last commit has them, and write proposals. It has none of Claude
  Code's own tools, no network tool, and no settings, hooks, skills or MCP server of yours. A file that may hold a
  secret, a link, and a line that looks like a key are not shown to it.
- **What is sent:** at most 15 of those candidates and facts, without the lines that hold something personal, one line
  for each other fact, and the code it looks at. It goes to the same account and profile as the review.
- **Once:** a text it had is not given to it again. What it leaves is yours.
- **When it cannot look:** rein starts the curator's own server before it calls Claude, so that a server that cannot
  start costs nothing. The notes then wait for a later run, the review goes on, and `rein memory status` says why; the
  line of the hub points there.
- **Limits:** 40 looks at the code, 15 proposals, 10 minutes and US$ 1.00 at list price. On rein's own project a run with
  13 of them, the review included, took 80 seconds and about US$ 0.40; on a Claude plan it counts in your usage.
- **Your own version:** write `~/.config/rein/personas/en/memory-curator.md`, a persona file with its header. It takes
  the place of rein's text, with the same tools. One in the repository, or in the project's private folder, is not used,
  and rein says so: whoever writes there would direct a model that reads your memory. Your instructions for every
  persona (`all.md`) are not added to it.

### What you type in a session

The curator also reads what you typed in the sessions rein started in this project, with a persona or as a lead or
member, so that a correction or a preference said in passing is not lost. It starts only after rein told you: one line
at a start in your terminal, or at your `rein memory curate --on` there. What you said before that line is never read,
and neither is a plain `claude`, a `claude -p` or another project.

- **What is read:** your messages, each with the end of the answer before it and the start of the one after (1,500 and
  600 characters). Not the output of tools, not the messages between sessions, not the prompts rein writes, not what you
  paste into a long message. A short paste cannot be told apart from what you type, and reads as yours.
- **Only with the account that saw it:** a claude.ai login, or a [gateway profile](profiles.md). With an API key, a
  token, an `apiKeyHelper` or a cloud provider rein cannot tell the account, and reads nothing.
- **Taken out before it is sent:** a whole message where a key is found; each line with something personal that rein
  recognises, or with a value of your `.env`. It does not recognise a person's name in plain words.
- **How much:** 60,000 characters in a run, the newest first.
- **What comes of it** always waits for you, a fact and a preference, also when the code confirms it. Its screen shows
  your words and their date. Where git tracks the memory, a yes to a fact puts it where others see it, and the screen says so.
- **What rein keeps:** which account and folder each session had, and the words it quoted, for 90 days, in its private
  folder. Never the conversation.

To keep the curator without your conversations, or to turn it off, pick **Memory curator** in **Project settings** in the
`rein` menu. That, or `rein memory curate --off` in your terminal, deletes what rein kept of them. A `--off` inside a
session only stops the curator. `rein memory status` says whether conversations are read and what was left out.

### When it runs by itself

A review starts in the background when there are 10 candidates, or one older than 14 days; those that a review left for
you no longer count. It also starts when something waits for the curator, or when what you typed since the last run
passes 3,000 characters. rein looks when a session
with a persona or a team starts or resumes, and when a team's session writes a candidate. It runs at most once a day
for a project, a failed attempt included, never two at once, and not with `-p` or `--print-cmd`, in CI, or for a team
whose [quota limit](limits.md#the-quota-limit) warns or is reached. The first start of a project in your terminal says once that rein does this, and how to turn it off. Nothing waits for it, and the next start says what it did, what it cost at list price and how to undo it.

**It starts by itself only on a Claude plan with a fixed price** (Pro, Max or Team). With an API key, a gateway, a cloud
provider, a Claude Console or Claude Enterprise login, or one rein cannot tell, it may be billed by use. There a start says,
at most every 14 days, how many notes wait, and you run `rein memory curate`. `rein memory curate --on`, typed in your
terminal, lets it start by itself there too. A run costs at most US$ 1.00 at list price for the curator, and a few cents more for the review.

By itself it only adds a fact, discards a candidate or marks one as already known. It replaces a fact only when the
fact's own check no longer finds its text, the new one's does, and you did not keep the old one yourself. Any other change to a fact waits for you, and so does
dropping one. A run you start follows the same rules: it only needs no trigger and no day. From inside a session it can be started three times a day at most; there [`/curate`](hub.md#the-memory-and-curate) starts it, and a line of the hub says how far it is. `rein memory status` adds up what the runs cost, by month.

A run that changes nothing says what it read: notes, facts and, where conversations are read, messages of yours. It also
says how many facts the project has and where, or where the first one will appear.

**Nobody checks what it adds from the code:** a false candidate can become a fact with no person in between. The reviewer has no
tools, a fact approves nothing, and each review can be taken back. To switch it off or on again:

```bash
rein memory curate --off                 # this project
rein memory curate --off --all-projects
rein memory curate --on
```

### What a review leaves for you

A review leaves a candidate for you when it cannot or may not decide it: something personal, a change or a replacement
of a fact that rein may not make by itself, a member on another program, a reason of its own. `rein memory` in your
terminal, or [`/restart`](hub.md#restart) in a lead, shows each one, after the preferences, and asks:

| Answer | What happens |
| --- | --- |
| **Keep** | rein writes exactly the file it showed; later sessions read it. It gives no permission. |
| **Discard** | No session loads it. The candidate stays 90 days in `inbox/done/`, inside the memory folder. |
| **Decide later** | It waits. The choice starts here, so Enter alone keeps nothing. |

Every line that comes from a file or from the model starts with `> `, or `>! ` when it holds something personal; no
line of rein's own does. A text too tall for the terminal is printed above the question. What is kept is the text
without the characters that do not show, and rein says how many it took out. A candidate that holds what looks like a
key shows nothing of its file: **Delete** removes the file at once. A candidate too long to be a fact can only be
discarded or left.

Esc and Ctrl+D leave the rest for later, and Ctrl+C does too and ends the command; what you had answered is written.
All that one run keeps is one entry of `rein memory undo`. What you kept or discarded does not return to this list,
not even after an undo. If a file changed while its question was open, or a review is running, that answer is not
applied and rein says so.

The curator can also say that a fact you load today no longer holds. After those candidates, `rein memory` shows each one
with its reason and asks whether it stays. **Keep** leaves it as it is, and no review changes it by itself from then on.
**Take it out** moves its file to `archive/`, and `rein memory undo` brings it back. Until you answer, it goes on loading.

A start never asks about these. It says how many wait, with a review's message and then at most every 14 days, and
once after you kept some, with the command that undoes it. A **Keep** on a fact that already loads changes no file, so
there is nothing to undo: that start names the fact, and deleting its file takes it out. rein gives no session, option
or tool a way to answer, and refuses inside a session it recognises. A session with a shell could still open a terminal and answer, or write the
files itself: this keeps order, it is not a wall.

### Which facts load

**A fact loads on this machine only once rein wrote it here or you said yes to it.** One that came with git, was written
by hand or changed since waits. At the start of a session with a persona or of a team (in the lead's terminal, before
the members open), and with `rein memory`, rein lists those that wait, each with where it comes from and its summary,
and asks once. Choose with the arrows:

| Answer | What happens |
| --- | --- |
| **Load them** | They load. |
| **Load them, and from now on only tell me what changed** | They load, and from then on a new or changed fact of this project loads too; a line at the start names it. |
| **Do not load them** | No start asks again about that text; `rein memory` does. |
| **Decide later** | They wait: a start asks again after 14 days. The choice starts here; Esc and Ctrl+D take it, and Ctrl+C also cancels the start. |

With "only tell me" on, what you refused or left waiting still does not load. To go back to being asked, run
`rein memory` in your terminal and choose **Yes, ask me** in its question; what loaded already stays accepted. A yes
covers the whole file of a fact as it was when the question showed. A fact that holds what looks like a key never loads.
To stop loading one you accepted, delete its file.

From inside a session rein takes no yes to a fact that waits; [`rein memory curate`](#facts-and-their-review) run there still
adds facts, as it does by itself. With `-p`, or with no terminal to ask in, only what "only tell me" covers loads. For what
waits, one line says how many facts there are.

### Commands

| Command | What it does |
| --- | --- |
| `rein memory` | Asks about the preferences, what a review left for you and the facts that wait. With no preference waiting, it says how many facts the project has and where, and how many preferences this machine keeps |
| `rein memory status` | Lists the facts to check, the candidates, what is not loaded and what the reviews did |
| `rein memory curate` | Looks after the memory now: the curator, then the review |
| `rein memory curate --off` or `--on` | Whether that also runs by itself; `--all-projects` for every project. Only you turn it on, outside any session. Your `--off` deletes what was kept of your conversations |
| `rein memory undo [<review>]` | Takes back a review, the last one when none is named. With the name of a preference you kept, takes your yes back: it waits again, and what it replaced loads |

rein keeps what each of the last 10 reviews changed, outside the repository. Undo puts back only the files that are
still as the review left them; the candidates it dealt with do not return to the inbox.

### Facts and git

Where the project [lets git see `.rein/`](project-files.md#sharing-rein-through-git), git sees `facts/`, `archive/`,
`INDEX.md`, `.gitattributes` and `.gitignore` of the memory folder; the notes and the candidates stay on your machine.
rein writes these files and never commits or pushes them. Read them before you commit, and review `.rein/memory/` in
pull requests: who can push there can put text in front of every session that accepts it. `INDEX.md` lists the facts for
who has no rein, whether accepted here or not. With rein's files outside the repository, git sees none of this.

## The memory files in your repository

The first time a session with a persona, or a team, starts or resumes in a git repository where `.rein/` is hidden from
git, rein writes a few files of its memory there. Where git would see them, it writes none until you run
`rein memory install`. It asks nothing, also where nobody can answer, and says so, with the command that undoes it. It
does this once for each project on a machine. rein only writes files: it never stages, commits or pushes them.

The script and its entry are for `claude` opened without rein: rein's own sessions load the facts by themselves. The two
skills add the `/remember` and `/memory-curate` commands, in rein's sessions too. Where rein wrote no skill, as where git
would see it, those commands are unknown until you run `rein memory install`.

With no text after it, `/remember` shows at most three things from the conversation that are worth keeping and asks which
to record; a copy that an older rein installed does this after you run `rein memory install`.

| | `.rein/` hidden from git (the default) | `.rein/` seen by git |
| --- | --- | --- |
| Two skills, `remember` and `memory-curate` | `.claude/skills/` | `.claude/skills/` |
| A small script that loads the facts at a start | rein's private folder | `.claude/hooks/rein-memory.mjs` |
| Its `SessionStart` entry | `.claude/settings.local.json` | `.claude/settings.json` |
| What `git status` shows | Nothing: rein names its files in `.git/info/exclude` | The files, for you to commit |

So nothing of rein's enters `.claude/` for others to get unless you showed `.rein/` with
[`rein project store --no-gitignore`](project-files.md#sharing-rein-through-git) and then ran `rein memory install`. Run it
also after you change that choice, to move the files to where they then belong.

With rein installed, the script asks rein for the facts you accepted on this machine. Without rein, it prints the
committed index of the facts as information. In a session that rein opened it prints nothing. It needs Node: on a
machine without it, it does nothing and says nothing.

The script finds rein installed with npm, asdf, mise, Volta or pnpm. When a `rein` is in your `PATH` and its package is
not found, one line in the session says that the facts were not loaded.

**A new version of the script:** in rein's private folder, a start of a session with a persona or of a team replaces an
older script that rein wrote, and leaves one that somebody changed. After `rein memory uninstall --all-projects` it
replaces none. A script that git sees is never replaced by itself: `rein memory` and `rein memory status` say when it is
an older one, and `rein memory install` writes the new one for you to commit.

**A new version of the skills:** `rein memory install` writes it. By itself, rein writes over an older copy only at the
first start on a machine, and only where git does not track the file. A start at your terminal says once for each version
of rein that copies in the repository are older, and `rein memory` and `rein memory status` name them. A skill that
someone edited is named as edited and left as it is.

A start never changes a file that git tracks, as a skill that someone committed. `rein memory install` writes it and
names it apart, for you to commit: it shows in `git status` also with `.rein/` hidden.

**In a sub-folder** of the project, a `claude` opened without rein does not load the index: Claude Code does not read the
settings of the project's root there. Open it at the root of the project.

**The script is checked at each start.** When `.claude/hooks/rein-memory.mjs` is not a version rein wrote, as after a
pull that changed it, rein names it before a session with a persona or a team opens, and asks in your terminal whether to
go on. `y` goes on, and rein does not ask about that text again on this machine; anything else starts nothing. Where
nobody can answer, one line says so and the session opens. A new version of rein's own asks nothing. Whoever can push to
the repository can change the script, as any hook of a project, so review `.claude/` and `.rein/memory/` in pull requests,
with `CODEOWNERS` for example.

**What is yours stays.** rein writes only a file that is not there, or that is a version rein wrote. A file of yours with
the same name, a link, a tracked `settings.local.json` or a settings file that is not valid JSON stays as it is, and one
line names it. In a settings file rein adds its one entry and keeps your settings and hooks. If the installation fails,
one line says so and the start goes on.

**Nothing is installed** by `rein --plain`, `-p`, `--print-cmd`, a guided session that writes context or personas, a run
in CI, a folder with no git, a project that [keeps rein's files outside the repository](project-files.md#choosing-the-mode),
or where `.claude/` is your own: a home folder under git, or your Claude Code folder.

```sh
rein memory uninstall                  # take the files out of this project, and keep them out
rein memory install                    # write them again
rein memory uninstall --all-projects   # install by itself in no repository; those that have the files keep them
rein memory install --all-projects     # install by itself again
```

The facts stay on the disk after `uninstall`. When git tracks some, it prints the `git rm --cached` command and does not
run it. rein does not bring back what is gone: files deleted by hand, by `git clean` or on a branch without them stay
deleted, and in a new clone rein installs nothing when somebody removed its script in a commit.

## Who may write and delete what

| Note | Writes | Deletes |
| --- | --- | --- |
| A session's own (`<run>_<member>`) | That session | That session, and the lead of its run |
| A handoff (`<run>_handoff`) | The lead of that run | The lead of that run |
| A candidate | Any session, under a new name when another's has that one | Its author and the author's lead while the author is at work; anyone afterwards |
| A reviewed fact | Only a review | Only a review |
| A session's note or a handoff of a run with no live session | Nobody | The lead of any team of the project |

To delete the note of a session, its name is the `subject`, with an empty text.

**Notes go through the tool.** The lead [writes other files itself](teams.md#the-lead-only-coordinates), but its file
tools are refused in this folder, as a member's are. With `write_note`, or
`rein note`, it writes its own note and the handoff, and deletes old notes. The other
exception is at a [pause](team-lifecycle.md#pausing-a-team): a new, read-only subagent reads the handoff back.

## What a session reads

**The accepted facts and the index of notes, by themselves.** A hook that rein adds to the lead and to each member on Claude Code loads them at a start, a resume, a `/clear` and after a compaction, at most 8,000 characters each. The facts come first, the
newest first, built from their files and not from `INDEX.md`. Of the notes, handoffs come first and then the newest, and
a line says how many older ones are in `MEMORY.md`. Before each, rein says that this is information that approves
nothing. No session loads a candidate.

**The notes, when needed.** A session reads a file of the folder with no permission question. The file tools of every
session with a persona are denied an edit there, and in rein's record of what you accepted, so the tool is the way in. A
shell can still write there: this is order among teammates, not a wall. From inside a session rein takes no yes to a fact
that waits.

**A folder that came with a repository.** rein loads nothing, and gives no rule, from a folder that is or goes through a
link, has files that git tracks (a submodule there included) other than the reviewed facts, their index and the two git
files, or has a `.gitignore` of another's that lets files through. A session is told so in one line.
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

**What it reads.** The accepted facts are for all. A note on the state of the work is loaded only for its own kind: a team
sees those of teams, a single session those of single sessions. One line says how many the other kind has, and
`MEMORY.md` lists them all. A session with a [profile](profiles.md) of another company sends what it loads to that
company, as it does with the code.

**What it writes.** It has no tool: it uses `rein note`, and in the `default` mode Claude Code asks you first. It writes
a candidate when it found what others will need, and its own note when you ask or at a [pause](hub.md#pause). With `-p`
nobody can answer, so it writes only when your own settings already allow the command.

**Its own note** is `solo_<name>`, after the session's name, such as `solo_shop-architect-03`: it stays the same note
after `/clear`, `--last` and `--resume`. A session in a subfolder gets 4 characters more, so two folders with the same
last part do not share a note. A session whose name Claude Code made up uses the start of its id instead. A new session
passes over a number that has a note.

**Who may change what.** While a single session is open, only it writes its note and its candidates. It never changes the
note of a team. Once it is closed, another single session or a team's lead may delete its note, and asks you first.
A `claude` that the session opens from a Bash command writes no note: `rein note` refuses it.
A session that finishes the work of a paused note rewrites it, when it is its own, or deletes it after asking you, so that
nobody starts that work again.

## Keeping, moving and deleting

rein deletes no note of a session by itself: `rein team prune` leaves them, and so does the end of a team. The lead
deletes what is old, and you may edit or delete the files. A candidate that a review dealt with goes to `inbox/done/`
and is deleted after 90 days.

`rein project store` [moves the notes](project-files.md#choosing-the-mode) with the other files and writes the index
again. While the caller's own team runs, they stay. A team reads and writes the folder it started with while that folder
has notes, and the folder of the project once it has none.

`git clean -x` deletes the folder of a project that keeps it in `.rein/`: see [before `git clean`](project-files.md#before-git-clean).
