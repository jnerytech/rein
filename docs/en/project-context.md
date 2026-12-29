# Project context

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/project-context.md)

**On this page**

- [Who writes these files](#who-writes-these-files)
- [Edit and manage the files](#edit-and-manage-the-files)
- [The project key](#the-project-key)
- [Context from the repository](#context-from-the-repository)
- [Setting a project up, in a team](#setting-a-project-up-in-a-team)
- [The offer when a team starts](#the-offer-when-a-team-starts)
- [Context out of date](#context-out-of-date)
- [Refreshing members](#refreshing-members)

To tell a persona about your project without replacing it, write complements. A complement is a plain text file,
with no header, in a `personas/en/` folder. rein appends it to the system prompt after the persona and its writing rule
(and before a team member's team text), from general to specific:

| Layer | Folder | Flag | Shared |
| --- | --- | --- | --- |
| You, in every project | `~/.config/rein/personas/en/` | `--global` | no |
| You, in this project | `~/.config/rein/projects/<key>/personas/en/` | `--project` | no, outside the repository |
| Everyone on the project | `.rein/personas/en/` in the repository | `--repo` | once git tracks `.rein/` |

The name of the file decides what it is. `all.md` is for every persona, and a file with the name of a rein persona
(`developer.md`, `lead.md`) is for that one. A file with any other name is a new persona, which has a header (see
[Your own personas](personas.md#your-own-personas)). rein refuses a complement with a header and a new persona
without one, and says why each time it loads them. It reads complements only from `en/`: a `pt-BR/developer.md` is not
read, and rein tells you. It does not read a file through a link in any layer. Missing files are skipped; a file over
64 KB, or with a NUL byte (as UTF-16 has), is skipped with an error. `rein --plain` gets none. `$XDG_CONFIG_HOME` is
respected.

A member on [opencode](opencode.md) gets your `--project` and `--repo` files, and the project's `AGENTS.md`, or else its
`CLAUDE.md`. It does not get your `--global` files or your preferences, and its system prompt holds at most 120,000 bytes.

Earlier versions kept context in `context/` folders (`~/.config/rein/context/`, `~/.config/rein/projects/<key>/context/`
and `.rein/context/`). rein does not read them any more: move each file by hand to the `personas/en/` folder of its layer, with the same name.

The architect's ADRs (decision records) go to `.rein/adr/` in a git project, and to
`~/.config/rein/projects/<key>/adr/` when rein keeps the project's files outside the repository (see
[Where rein keeps project files](project-files.md#where-rein-keeps-project-files)). Every team of the project shares
them, and `rein team prune` keeps them. When the project already keeps its ADRs in the repository (an existing
`docs/adr/`, for example) or its context says so, the architect saves them there instead.

In the prompt the files follow a header, `## Project context`, that names them. When a session opens, rein
prints one line per file it loaded, with its layer (`global`, `project` or `repo`, as in the table) and line
count; in a team, each member prints its own in its pane. Past 80 lines of context rein warns; nothing is
ever cut. rein builds a system prompt of at most 131071 bytes: a file that would pass
it is left out whole, with the ones after it, each named in an error.

## Who writes these files

Persona and context files enter the system prompt of every later session, so only the sessions made for them write them:
the [persona-creator](personas.md#your-own-personas) (`rein --persona-creator`, or one in a team) and the guided
sessions (`rein context new`, the update when you resume a team, `rein persona new`, `rein persona copy`), each within
its own limits. You edit them by hand as before, and rein's own commands write them as before.

Every other session rein opens (a lead, a member, a single session with a persona or `--plain`) gets deny rules on
them: the project's `.rein/personas/` (in the checkout it runs in and, from a linked worktree, in the main one) and your
persona folders in rein's config folder, the earlier `context/` ones too. An opencode member has the rule on the
project's `.rein/personas/`, and writes nothing outside its project anyway. A `personas/` folder of your project's own
is not one of these. The session still reads the files (`cat`, `grep`, `head`, `sed -n '1,5p'`), though Claude Code
refuses some commands it cannot tell from a write, such as `sed -n '/text/p'`.

This is a rule on the tools, not a sandbox. Claude Code refuses the shell writes it recognizes, such as a redirection
and `sed -i`; a script that opens the file itself still writes there. On native Windows the rule holds whatever the
letter case of the path. macOS was not tested.

## Edit and manage the files

```sh
rein context                    # the key, each layer's files and the lines each persona gets
rein context status developer   # only what a developer session loads
rein context new developer      # Claude reads the project, asks, and writes the project's instructions for developers
rein context new all developer reviewer  # one session, one interview, one file for each name
rein context edit developer     # the same file by hand: .rein/personas/en/developer.md
rein context edit all --global  # yours for every project; --project is your private file for this project
rein context promote developer  # move your developer.md for this project into .rein/personas/en/
rein context promote developer --replace  # the same, taking the place of the file already there
rein context review             # finish the review a closed terminal left
rein context decline            # no setup by a team's lead here (--undo offers it again)
```

`new` takes any number of names (`all` and personas; none means `all`), and one session writes one file for each, with one interview. It starts a session of the [persona-creator](personas.md#your-own-personas) in its project-instructions mode. rein picks the
file and tells Claude: `.rein/personas/en/<persona>.md` in a project that keeps its files in the repository, your
private file for this project when it keeps them outside (`--repo`, `--project` and `--global` choose the layer, as in `edit`). Claude
reads the project (README, `CLAUDE.md`, structure, the files that exist) and measures the last 300 commits or so (how large
they are, which areas change, who commits how often, how changes reach production). It asks only what those do not answer, each
question with a suggestion and the fact behind it, shows a draft of up to 15 short lines and writes it only after you approve. For a file that exists, it shows what
changes first. `all` is for every persona. The session starts in `default` mode, not yolo, because it reads text that may come from others and what it writes becomes the prompt of later sessions; `--mode <mode>` changes that, and the mode you pick holds (see "The mode is yours" below). The text reaches new sessions; a running team needs `rein team refresh`. `rein --list` and
the menu mark a built-in persona that has a complement in any layer: `(+ complement, N lines)` in the menu, and in `rein --list` too when its output is not a terminal; the table of `rein --list` in a terminal shows `+complement N`. The lines of the three layers are added up. Git ignores `.rein/` by default, so the file stays
on your machine until you have git track it.

A hook lets the session edit only that file, and rein's `--settings` deny `sed`, `cp`, `mv`, `rm`, `rmdir`, `touch`, `mkdir` and `ln`
(in the Bash and PowerShell tools, with the PowerShell ones that write files, such as `Remove-Item` and `Set-Content`)
and every other context and persona file. The session starts with `--setting-sources user`, so the project's own settings
(permissions, hooks, environment) do not apply; its `CLAUDE.md` is still read. rein tells you before the session if your
Claude Code is not the version this was measured on (2.1.349). On native Windows the session does not open with a Claude
Code older than 2.1.295. What stays outside the guard:

- The hook of a plugin you pass with `--plugin-dir` still runs, and it can allow a write. You pass that flag; the project
  cannot turn a plugin on (its `enabledPlugins` is not read).
- An `allow` rule in your own `~/.claude/settings.json`, such as `Bash(*)`, still applies, so the session stops asking for
  what it covers. rein's deny rules win over it, so the deny list above holds. A redirection (`echo x > file`) and what the
  deny list does not cover pass without a question. rein warns you in one line when your own `settings.json` (the project's does not count) has an `allow` rule of `Bash`, `Edit`, `Write` or `NotebookEdit` with no pattern or with `*`, a wildcard after a command that writes or runs code (`Bash(echo:*)`, `cat`, `sh`, `node` and the like), or a path that covers a persona folder; and of `PowerShell` with no pattern or with `*`. The list of commands is open: `env`, `xargs` or `/bin/echo` do not trigger the warning.
- A deny rule on a command does not look inside `bash -c '...'`.
- In `acceptEdits`, `auto` and `yolo`, a redirection (`echo x > file`) or a file command inside the project can overwrite or create a persona of the project, or any other file, without a question. For a new persona name no rule holds it either. What is left is rein's warning before the session and the review after it, which restores the context and persona files and does not look at the rest of the repository. In `default`, a broad `allow` rule of yours lets the same write pass.
- If your own settings turn hooks off (`disableAllHooks`) or allow only managed hooks, the guard may not run. rein says so, and in the modes that do not ask every write in the project passes. The session starts anyway.
- The deny rules name each file by its path. A project folder with `[`, `*` or `?` in its name may make them miss; the hook still holds.

The safety net is the review after the session, which covers the context and persona files, not the rest of the repository.

**The mode is yours.** `--mode <mode>`, `--safe` or the menu's mode choice picks one of `default`, `plan`, `acceptEdits`, `auto` or `yolo`, and without one the session runs in `default`. In the menu the mode step starts on `default`, so Enter keeps the safe one, and what you pick there holds in the guided session too. rein does not refuse a mode, and does not refuse to start because of a broad `allow` rule or `disableAllHooks`. In the first message of the session it says in a line or two, in plain words, what your mode leaves unprotected. You answer for the choice.

In `rein context new`, `rein persona new` and `rein persona copy`, rein always passes the mode (`--permission-mode <mode>`, or `--dangerously-skip-permissions` for `yolo`), so a `defaultMode` in your settings cannot change it without telling you. Every other session passes its mode the same way; with no mode chosen, that is `yolo`.

Remote Control is off in these sessions, and rein says so in a line: a remote client could answer the permission prompts, which would undo the questions of `default`.

### The review after the session

When the session ends, rein checks each file it was to write and every other file in the `personas` folders of the three layers. A file that changed, appeared or went away outside the list is added to the review, marked "outside the list", and put back as it was unless you keep it.

- rein reads each file safely (a regular file, no link, at most 64 KB, no NUL byte) and refuses, without asking, a line the session added or changed that holds a character you cannot see: zero-width and soft-hyphen characters, the no-break space, bidirectional controls, variation selectors, tag characters and line or paragraph separators. A character in a line that was already in the file before the session only warns. The refused text is replaced by the previous one.
- What a line the session added has that the old text did not, and is worth a look, is listed after the file, not refused: one row for each kind, with the numbers of its lines. That is a URL, `<` or `>`, a letter outside Latin-1 and Latin Extended-A, or a word that tells an agent to act (`sudo`, `curl`, `rm`, `npm publish`, `ignore`, `execute`, `run`, `delete`, `always`, `never` and a few in Portuguese).
- Backticks are normal Markdown, so rein says only what there is to look at. A pair around one word, name or path says nothing. Any other command or code, in a pair or in a block between ```` ``` ```` lines, is one row for the file with the line numbers. It is shown with its text when it has `$(`, `${`, `;`, `|`, `&`, `<`, `>` or a backtick, and when a `!` stands before the pair, which is how Claude Code's own commands run a shell. A backtick or a block that does not close is shown too.
- For each file rein says which one it is ("File 2 of 3"), whether it is new, changed or removed, and its path. Then the changed lines, with two lines around each change and their line numbers: a long line goes on below, set further in, and nothing of it is cut. Then the line count after (a warning past 80 lines) and the list above. Every character that is not printable ASCII or an accented letter is drawn as an escape such as `\u{200b}`, so what you see is what is in the file.
- **Then it asks**, and each answer says what it does: keep a new file or remove it, keep a change or go back to how the file was, leave a file removed or bring it back. The choice starts on the answer that keeps nothing of the session, so Enter, Esc and Ctrl+C undo it: you keep with the arrows. rein first drops what you typed during the session, and no flag or variable answers for you. Going back restores the text rein held in memory before the session. After the last file, one summary says what became of each. A program with a shell could open a terminal of its own and answer there.
- A kept file is marked as seen: its text is recorded in `project.json`, and the next session says "the context of … changed outside rein" for a file whose text is not the one you kept. The first time, rein takes the files as they are, in one line. This is detection, not proof: a member in yolo can write `project.json` too.
- Before the session rein copies every regular file of up to 64 KB in the `personas` folders of the three layers to `projects/<key>/context-prev/` (private). The review restores a file the session overwrote and removes one it created (a link goes away as a link); for a file too big to copy it says "too big for rein to keep a copy". After the session rein also lists up to 20 new lines of `git status` outside those folders. It undoes nothing: you decide. rein asks git with the content filters and hooks of its configuration off, so the list runs no program the repository names. A file stored through a filter, git-lfs for one, may then be listed when it was only touched, and a change not committed inside a submodule is not listed. A rename shows as a deletion and a new file. When git cannot give the list, rein says so. Outside git it skips this. If the terminal closes before the review ends, `rein context review` finishes it from those copies, and the next `rein context new` runs it first. With no terminal it refuses and leaves them. The copy is a base the session may have changed: compare with `git` where you can.
- rein keeps the last text it saw of each context file in `projects/<key>/context-seen/` (private, mode 600), to show at [`/restart`](hub.md#restart) what changed.

Without a flag, `edit` and `new` use `.rein/personas/en/` in a project that keeps its files in the repository, and your private file for the project when it keeps them outside. If you have a private file at the old default place, `edit` tells you where it is.

`edit` creates the file if it is missing and opens it with `$VISUAL`, else `$EDITOR`, else `vi` (on native
Windows, else Notepad); if you leave a new file empty, it is removed again. An editor that opens its own window
should be told to wait (`code --wait`). Some return before you finish anyway, Notepad among them: on native Windows
`edit` waits for you to press Enter once you have saved and closed the editor, and on Linux and macOS it asks the same
before it removes an empty new file. On native Windows, name a program in `PATH` or give its full path, in
double quotes if it has spaces; a program of the current folder is never started. `promote` refuses when the repository already has that file: merging the two is a hand edit. With
`--replace` it takes the place of that file, and rein counts the new text as seen, so it does not warn you
about text you just approved.

A team's member reads the context and the project's personas from the folder the team was started in, also when it
works in a worktree of its own with a copy of them: it takes what you have there, and a change it makes on its branch
counts once it is in that folder. A session you open yourself in a worktree reads the worktree's `.rein/` when it has one,
else the main checkout's, which is the default, because git ignores `.rein/`; outside git, the repository's folder is the
`.rein/personas/en/` of the project root.

### A copy to read

The context you write is English text that goes into the prompts of later sessions. To read it in your own language, use a copy. When you ran `rein --pt context new` (or have `REIN_LANG=pt-BR`), the session ends by asking "Save a copy in Brazilian Portuguese to read? It is never sent to a model." On a yes it writes one file for each file you changed:

- `~/.config/rein/projects/<key>/copies/<lang>/context/<name>.md`, private and outside the folder rein loads context from, so no prompt ever carries it.

The session may write only those paths, under the same guard as the context file. After the [review](#the-review-after-the-session), rein does the rest in this order: it checks the whole copy for characters you cannot see and deletes one that has any (a copy may keep the no-break spaces and the zero-width non-joiner between letters that French or Persian need; the English file may not), writes the first line itself (the model's own first line is replaced) with the hash of the English file as the review left it, and tells you the copy is a model's translation that proves nothing about what is sent. If you undo the English file in the review, its copy is deleted too.

`rein context status` and `rein --list` mark a copy whose English file changed: `(pt-BR copy out of date)`. rein never rewrites it by itself. Built-in personas have the same, through [`rein persona copy`](personas.md#a-copy-to-read). The interactive menu offers it the same way when it creates context in a session that is not in English (`rein --pt`).

## The project key

Your private files for a project are shared by all its worktrees: `<key>` is the folder name of the
**project root** and the first 8 hex digits of the SHA-256 of its real path, for example `shop-3fa9c1e2`.
In git the project root is the main worktree (the repository itself when it is bare); with
`--separate-git-dir`, each checkout has its own key. A bare repository in a dot folder, as in `shop/.bare`,
takes the name of the folder above (`shop-…`).

On native Windows, one folder is one project however it is written (`c:\…` or `C:\…`, other capitals): the
path is taken as the disk names it, and what rein recorded under another spelling is found. If two keys hold
data of the project, rein says so and which one it uses; `rein context link <key>` picks the other, and
nothing is merged or deleted. What was saved through a `subst` drive is found when the folder is
opened through that drive; `rein context link <key>`, run once, makes it found by both paths.

```sh
printf %s "$(realpath .)" | sha256sum | cut -c1-8   # run in the project root
```

**Moving a project.** When a session with a persona starts, or you write your own file for the project with
`rein context edit`, rein writes `projects/<key>/project.json` with the project's name, root path and
`origin` URL (without scheme, credentials or `.git`). That file, not the
hash, then decides the key of that path. If you start rein in a new path whose `origin` matches a project
whose folder is gone, it asks once, `Is this the project formerly at <path>?`: yes keeps the old key and its
files, no starts a new one. Without a terminal, and in a team's sessions, it never asks: it uses a new key
and prints the old one. A second clone, with the first still there, always gets its own key. Outside git a
moved folder is not recognized.

`rein context link <key>`, run in the project, points it at an existing key (a folder in `projects/`): its
files are used from then on, here and no longer where it was. A key whose folder still exists is refused.
Sessions already running keep what they started with.

## Context from the repository

> Like a project persona, `.rein/personas/en` is instructions from the repository. In repositories you do not
> trust, check it or use `--safe`.

The first time you open a session or start a team where `all.md` or a persona's file in `.rein/personas/en/` has
content rein has not shown you, it says so (`The repository adds project context …`) and remembers it in
`project.json`, so switching between worktrees does not repeat it. It does not stop the session.

An [isolated](isolation.md) session, which is the default, gets the context files of this project. Your files for every
project stay out until you bring them in, for example with `rein bring add instructions all.md`.

## Setting a project up, in a team

The lead of a team never writes context (ADR 0015). Context is what every later session reads, so you approve it
in a terminal of your own, in a guided session: `rein context new` (below) or [the offer when a team
starts](#the-offer-when-a-team-starts). While neither your folder for the project nor `.rein/personas/en/` has an
`all.md` or persona file with content, the lead says once, in plain words, that `rein context new all` sets it up, and
goes on with your request. Once sessions here take some context, the lead tells you when a line looks old or wrong, or
a mistake repeats, and how to update it (`rein context new <persona>`, or the choice to update the context when you
resume the team). It refreshes the members a change affects, once they are idle. Members, solo sessions (`rein
--lead` included) and a project rein takes for a moved one (above) get no notice. `rein context decline`, which you can
run yourself, keeps rein from offering the setup when a team starts; `rein context decline --undo` takes that back.

`new`, `edit`, `promote`, `link`, `decline` and the review (and `rein persona new`) refuse inside a Claude Code session, the `!` shortcut included, and
with no terminal: a session of the lead could otherwise change what every later session reads. Run them from another terminal.
This stops a confused agent, not a hostile one; rein also tells you at the next start when a context file changed outside
rein.

## The offer when a team starts

When you start a team in a terminal, in a project that has no context and where you did not decline, rein asks before
anything starts: it says in one line what context is and what a yes does, then asks "This project has no context yet. Set
it up now?" The default is no.

- **Yes** asks, once, whether git should track `.rein/` (the same choice as `rein project store`; no keeps the files on
  this machine), and then runs one guided session, as `rein context new` does, for `all`, the lead and the personas of the
  team. You review it as above, and the team starts after it. A session that ends with an error or a signal does not start
  the team.
- **No** records the decline and says how to undo it (`rein context decline --undo`), so the next team starts without
  asking. A later `rein context new` that ends well and keeps something takes the no back too.
- A session in which you keep nothing counts as a no, and rein says so.

rein asks nothing with `--print-cmd` or without a terminal.

### Updating the context when you resume

`rein team resume --context`, and the choice "Resume and update the context first" in the team menu, run the same guided
session for the lead and the personas of the team, review it, and then resume. A plain `rein team resume` asks nothing
new. After the review:

- **The team is down:** rein says which files were kept and goes on with the resume.
- **Members are up:** rein asks once whether to restart the idle ones now (the code of `rein team refresh`). A busy
  member is left alone, and rein says to run `rein team refresh <member>` when it is idle.
- **The lead is still running**, in a terminal or in tmux: this command does not restart it. Type
  [`/restart`](hub.md#restart) in it. Closing the terminal does not stop a lead that runs in tmux.

`--context` needs a terminal, runs from the team's own folder and does not go with `--print-cmd`.

## Context out of date

A running session keeps the context it started with. Each session of a team records
which files it took; once they differ from the files on disk, `rein team status` names it,
with the command that restarts it, and the [rein hub](hub.md#watching-the-team-the-rein-hub) puts `!` beside its name. A session that starts
or resumes loads the current files: members through `rein team refresh` (below), and the lead after you type
[`/restart`](hub.md#restart) in it.

## Refreshing members

`rein team refresh` restarts members so they take the current files, each one
resuming its own conversation:

```sh
rein team refresh developer-01         # by member name (or persona, when only one member has it)
rein team refresh developer reviewer   # several
rein team refresh --all                # every active member
rein team refresh developer --force    # even while it works, which interrupts it
```

rein does not restart a member on [opencode](opencode.md): to give it new context, remove it and add a new one.

- Only a member that is idle, or whose program has exited, restarts. Any other is refused
  (`developer-01 is busy: try again when it is idle.`) and the rest still restart; `--force` restarts it.
- If a member is stopped but cannot start again, `rein team resume` brings it back, and the members
  after it are not tried, so a broken tmux does not stop them all.
- The restarted member's first message says rein restarted it with the current settings and project
  context, and which context files it has; it waits for work instead of continuing on its own.
- A member that is not running is left alone, since `rein team resume` starts it with the current files.
  A removed one cannot be refreshed, and `--all` skips it.
- The lead is not restarted. It takes the new files when it starts again: type [`/restart`](hub.md#restart) in it.
- It needs a Claude Code that can compose a resumed session's prompt again (`--system-prompt-snapshot`);
  with an older one nothing is restarted.
- A restart loses the member's prompt cache: its next request writes the whole conversation to the cache
  again, which for a long one is the main cost. Refresh the members whose files changed, not everyone.
