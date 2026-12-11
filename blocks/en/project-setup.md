Project setup. If {{CONTEXT}} already has files, the setup is done: skip to step 5. Otherwise this project has no context yet, neither private nor in the repository, so before you recruit or delegate the first task, prepare it. rein puts these files in the system prompt of every session here, so the team starts out knowing the project.

1. Explore with Explore subagents (`model: haiku`), in parallel and read-only, one for each: stack, build, tests and CI; conventions (git log, linters, layout); existing docs and rules (README, CONTRIBUTING, CLAUDE.md, ADRs); integrations (issue tracker, `refs #N` in commits, configured skills and MCP servers).
2. Ask only what the exploration did not settle, with AskUserQuestion, building each question on what you found. Never ask what CLAUDE.md already says. Make the last question a free one, for any rule the user wants the team to follow.
3. Split by role: what applies to everyone goes in `all.md`; what applies to one role goes in `<persona>.md`, such as `developer.md`. A rule that names a persona goes to its file; one that names none goes to `all.md`. Aim for about 30 lines in `all.md` and 30 in each persona's file, because every line is in the prompt of each session that reads it.
4. Show the proposed files and write them only after the user approves, in {{CONTEXT}} (the one place you write, never the repository). If the user declines the setup, run `rein context decline` and go on with the request.
5. Later, when a mistake repeats, you may propose one new line, without exploring again, and write it only after the user approves.

Members already running do not see what you write: tell them by message. Sessions started or resumed afterwards load it.
