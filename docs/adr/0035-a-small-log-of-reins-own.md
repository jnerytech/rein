---
id: "0035"
title: "rein keeps a small log of its own, and writes a report from it on request"
status: proposed
implementation: done
date: 2026-12-28
related: ["0013", "0014", "0018", "0031"]
supersedes: []
superseded-by: null
refs: ["src/log.ts", "src/report.ts", "src/say.ts", "src/cli.ts", "src/team/session-log.ts"]
---
# ADR 0035: rein keeps a small log of its own, and writes a report from it on request

Proposed on 2026-12-28. The user asked for logs kept by default, by day, to send when something goes wrong. security-01
studied it and advised a private folder. The user then decided, knowing the study: the logs stay in the project's
`.rein/logs`, on by default, since rein is in beta and they want to see everything.

## Context

A fault a user reports leaves nothing to look at but their words. Claude Code has a debug log, but it holds all that hooks
print, which for rein is the project's notes and facts, and it says little of what rein itself did: most of the faults
seen were before Claude Code opened, or in a refusal of rein's.

A default that keeps data about a person needs saying what it keeps, where, and for how long.

## Decision

1. **rein's own log is on by default.** Claude Code's debug log stays off.
2. **It lives in the project's `.rein/logs/<day>/rein.jsonl`**, in the private folder of the project in external mode, and
   in rein's state folder (`~/.local/state/rein/logs/`) for a run where the project has no `.rein/`: rein never makes
   one for the log. Folders 0700, files 0600. Since `.rein/` can be tracked by git, where one `git add` would publish
   the log, the folder has a `.gitignore` of its own, looked at before each line. A link in the way, a file of it that
   git tracks, or a `.gitignore` that lets git see it means no log, and `rein` says why in one line.
3. **A line holds only listed fields, each with its own check**: command words, option names, versions, the terminal, the
   exit code and time, a refusal by the name of its text, a fault by the lines of rein's own files, a session by role,
   tier and mode, a question by its kind and answer, and a hook's refusal. A project is a code made with a number of the
   machine. There is no free text.
4. **Left out on purpose:** prompts, what is typed, paths, the names of projects, branches, members and personas,
   addresses, e-mail, environment values, file contents, error messages, screen contents, Claude Code's log, the hub.
5. **Kept 14 days**, 1 MB a day (errors and failed ends go on for 250 KB more, since the day something loops is the day
   worth sending), 5 MB in all. A run removes what is past that in the folder it logs in: a project nobody opens again
   keeps its log, and so does a folder left behind by a change of storage mode.
6. **Written by** `cli.ts`, and the model-call and quota guards when they refuse. Not by the status line, the hub, the
   hooks that only tell, or the lead's guard, which imports nothing but Node's own modules.
7. **`rein log off`** turns it off for every project (`"log": false` in rein's `config.json`); `REIN_LOG=0` for one run.
   A `config.json` that cannot be read keeps the log off, and `rein log off` says so and leaves the file as it is.
8. **`rein report`** writes one text file in the current folder from the last days, every line checked again, and sends
   nothing.
9. A failure of the log never stops, slows or changes a command.

## Consequences

- Each run of `rein` writes two short lines; `--version` writes none. Finding the project and asking git costs a short
  command about 0.1 s on a small Linux machine.
- A team's members in worktrees log in the main project's folder. A change of storage mode leaves the old logs where
  they are, and nothing removes them there.
- File tools of team sessions are denied these folders, the repository's `.rein/logs` in external mode too. A shell gets around that, so the log proves nothing; the report
  checks each line for that reason.
- `rein project` commands that move or delete a project's files do not touch the log: the project's code stays in it for
  up to 14 days.
- A new event or field is added to the table of `src/log.ts`, with its check and its test.

## Alternatives considered

- **Claude Code's debug log on by default:** it holds the project's notes, grows to megabytes, and rarely explains a fault
  of rein's.
- **rein's private folder only:** what security-01 advised; the user wants to see the logs beside the project.
- **Free text with secrets taken out before sending:** taking out what looks secret always misses something.

## Later

`--debug` for one run of a team, keeping Claude Code's debug log of each session for 3 days, at most 200 MB.
