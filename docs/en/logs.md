# Logs and bug reports

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/logs.md)

rein keeps two logs on your machine, both on by default: a small log of its own, and Claude Code's debug log of each
session rein starts. It sends neither of them anywhere. When something goes wrong, `rein report` makes one text file
for you to read and attach to a bug report.

## Make a report

1. In your project's folder, run:

   ```sh
   rein report
   ```

   rein writes the file in that folder and says what is in it:

   ```text
   rein wrote the report to:
     /home/ana/code/acme-shop/rein-report-20261229-030732.txt
   Days: 2026-12-29
   14 lines of the log: end 6, start 7, error 1
   It holds command names, versions, the terminal and errors by name: no prompt, path, name or file content. Nothing is sent.
   Read it before you send it. rein sent nothing.
   An issue on GitHub is public for good.
   ```

2. Open the file and read it.
3. Attach it to a [new issue](https://github.com/jnerytech/rein/issues/new), and say what you did and what you expected.
   **An issue on GitHub is public for good.**
4. Delete the file. git sees it, so do not commit it.

The report takes the last 3 days. `rein report --days 14` takes all the days rein keeps. `rein report --claude` adds
lines from Claude Code's debug log, with none of their text (see [What the report holds](#what-the-report-holds)).

## Turn a log off

```sh
rein log              # which logs are on, where, and how large
rein log off claude   # no debug log of Claude Code
rein log off rein     # no log of rein's own
rein log off          # neither
rein log on           # both again
REIN_LOG=0 rein       # neither, for this command
```

The same two switches are in **Project settings** in the `rein` menu. A switch holds for every project.

Turning a log off keeps the files that are there. rein still removes Claude Code's old logs when a session starts, but
no longer removes rein's own: to remove those, delete the folder.

## Where the logs are

`rein log` names the folder:

| Your project | Folder |
| --- | --- |
| Keeps rein's files in the repository | `.rein/logs/` of the main project folder, for members in a worktree too |
| Keeps them [outside the repository](project-files.md#where-rein-keeps-project-files) | `~/.config/rein/projects/<key>/logs/` |
| Has no `.rein/` or private folder yet, or you are in no project | `~/.local/state/rein/logs/` |

Inside it, each day has a folder with `rein.jsonl`, rein's log, and one `<name>-<id>.debug.log` for each session of
Claude Code.

## How long rein keeps them

| Log | Kept |
| --- | --- |
| rein's own | 14 days, and at most 5 MB |
| Claude Code's | 3 days, and at most 200 MB for the project |

rein removes the oldest first. It removes debug logs when a session starts and every hour while a team runs, and never
one written in the last 10 minutes. A project you do not open keeps its logs.

`rein project store` moves no log. The old folder stays and rein removes nothing more from it: delete it yourself.

## What rein's log holds

One line for each thing that happened, with the time (UTC), the version of rein, a random number for that run of rein
and a code for the project. The code is made with a number that only your machine has, so it does not say where the
project is.

| Line | Written when | What it says |
| --- | --- | --- |
| `start` | `rein` runs | the command's own words and the names of its options, never your words or their values; Node.js, system, processor, terminal and its size, language |
| `end` | that run ends | the exit code and how long it took |
| `error` | rein refuses or fails | the kind of error, the name of rein's message and the system's error code; for a fault in rein, the files and line numbers of rein's own code |
| `session` | a team's session starts, restarts or stops | lead or member, cost tier, permission mode, whether it has its own worktree, how it connects, whether it worked |
| `question` | you answer a question of rein's | the kind of question, how you answered it and how long it took |
| `hook` | a limit stops a tool call of a session | which limit |

It never holds prompts or what you type, paths, names of projects, branches, members or personas, addresses, environment
variables, file contents, the text of an error message or what is on the screen.

## What Claude Code's debug log holds

This file is Claude Code's, as Claude Code writes it. It can hold paths, the settings and permission rules of the
session, what hooks print (for rein, the project's notes and facts) and what MCP servers print as errors.
**Do not attach it to an issue as it is.**

While it is on, Claude Code shows `Debug mode enabled · logging to <file>` under its header. rein knows of no setting
that hides the line. If you give `--debug` or `--debug-file` yourself, yours wins and rein keeps no debug log of that
session. Members on [opencode](opencode.md) have none.

## What the report holds

- A header: when it was made; the versions of rein, Claude Code, Node.js, git and tmux; the system, the processor and
  the terminal; and which logs are on.
- The lines of rein's log, from this project and from commands run in no project. rein checks each line again, leaves
  out what it does not write itself and says how many it left out.
- With `--claude`, up to 1,000 lines of this project's debug logs, only of kinds rein knows: errors of the API and of
  tools, failed connections to a server, stalls and refused permissions. Of each line rein takes the kind, the time and
  numbers, never its text.

## Who can read the logs

- git does not see the folder: it has its own `.gitignore`, also when you track `.rein/`. If git tracks a file of it,
  or the folder is a link, rein keeps no log there, and `rein log` says why.
- On Linux and macOS, rein makes the files readable by you alone. A copy of the project folder takes the logs along.
- The file tools of the sessions rein starts may not read or change them. A shell can, and a member on opencode can read
  them, so a log proves nothing about what happened.
