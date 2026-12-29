---
id: "0035"
title: "rein keeps its own log and Claude Code's debug log in .rein/logs, both on by default"
status: accepted
implementation: done
date: 2026-12-28
related: ["0013", "0014", "0018", "0031"]
supersedes: []
superseded-by: null
refs: ["src/log.ts", "src/log-place.ts", "src/report.ts", "src/report-claude.ts", "src/cli.ts", "src/launch.ts", "src/team/session-log.ts"]
---
# ADR 0035: rein keeps its own log and Claude Code's debug log in .rein/logs, both on by default

## Context

A fault a person reports leaves nothing to look at but their words. security-01 studied it and advised a small log of
rein's own, in a private folder, with Claude Code's debug log off: that log holds all that hooks print, which for rein is
the project's notes and facts, what MCP servers print as errors, and paths.

The user decided otherwise, knowing the study: both logs on by default, in the project's `.rein/logs`, removed by age and
size. rein is in beta and they want to see everything. What follows is how that is kept safe enough.

## Decision

1. **Place:** `.rein/logs/<day>/` of the main project: `rein.jsonl`, and one `<name>-<session>.debug.log` for each session
   of Claude Code rein starts (`--debug-file`). In external mode, the private folder of the project. Where neither is
   there, rein's state folder: rein makes no `.rein/` for a log.
2. **Out of git by itself:** the folder has its own `.gitignore`, looked at before each write, also where `.rein/` is
   tracked. A link, a file of it that git tracks or rules that let git see it mean no log, said in one line.
3. **Private:** folders 0700, files 0600, made by rein first. File tools of sessions are denied the folder.
4. **rein's log** holds only listed fields, each checked: no prompt, path, name, address or free text.
5. **Claude Code's log** is as Claude Code writes it. `rein report` takes nothing of it unless asked (`--claude`), and
   then only of lines of known kinds, and only the kind, time and numbers: none of their text.
6. **Removed** by rein: its own after 14 days or past 5 MB; Claude Code's after 3 days or past 200 MB, oldest first,
   never one written in the last 10 minutes, which is of a session at work.
7. **Off:** `rein log off [rein|claude]`, the two items of the project settings in the menu, or `REIN_LOG=0` for one
   command. The choice holds for every project. A person's own `--debug` or `--debug-file` wins.
8. **Nothing is sent.** A failure of a log never stops or changes a command.

## Why this is safe enough, and what it does not do

- The logs stay on the machine of the person who works there, who can read their own notes and facts anyway.
- What takes a secret out of such a folder is git or a copy. git is closed (item 2). A copy of the project folder takes
  the logs along, at most 3 days of Claude Code's in a project still in use.
- A shell gets around the deny rules, so a session can read or write the logs: they prove nothing, and the report checks
  each line.
- Members on opencode can read the folder, and rein keeps no debug log of them.
- Claude Code shows "Debug mode enabled" under its header while its log is on; rein knows of no setting that hides it.
- Removal happens at a start of a session, also with the log off, and hourly while a team's server runs: a project
  nobody opens again keeps its logs, as does a folder left behind by a change of storage mode.
- Finding the project and asking git costs a short command about 0.1 s on a small Linux machine.
