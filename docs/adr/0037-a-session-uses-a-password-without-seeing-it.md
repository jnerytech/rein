---
id: "0037"
title: A session uses a password of .env without seeing it
status: accepted
implementation: done
date: 2026-12-29
related: ["0009", "0012", "0032", "0036"]
supersedes: []
superseded-by: null
refs: [src/hooks/secret-guard.ts, src/secret-reads.ts, src/secret-glob.ts, src/secret-env.ts, src/secret-mask.ts, src/secret-run.ts, src/secret-command.ts, src/secret-switch.ts, src/hooks-off.ts, src/launch.ts]
---
# ADR 0037: A session uses a password of .env without seeing it

## Context

A project keeps its passwords and keys in `.env`. A session of rein reads that file like any other, and what it reads goes to the AI provider. The user named that the biggest problem: anything is better than Claude reading the `.env` as it can today. The other half of the requirement: the developer is never blocked or annoyed.

So the goal is to keep **accidents** away, not to stop a session that sets out to get a password. Where a case is in doubt, ordinary work passes, and the values are kept out of what reaches the model.

The promise, in these words wherever rein says it:

> Claude does not see your passwords while it works normally. It can still get one if it sets out to, or if a text it reads tricks it into that: this keeps accidents away, it is not a safe.

## Requirements and quality attributes

- **No value by accident** in a tool's result or in a message.
- **Ordinary work goes on:** `npm run dev`, `docker compose --env-file .env`, `node --env-file=.env`, `cp .env.example .env` in a new project, a commit message that names `.env`.
- **A refusal says what works** instead.
- **A broken guard stops nothing.**
- **Cheap:** a hook runs before each command and each message.
- No new dependency.

## Options

1. **Permission deny rules.** Tried with Claude Code 2.1.358: a `Read`/`Edit` deny rule on `.env` also refuses `cp .env.example .env`, `ls -la .env` and `touch .env`, and its message names no way out.
2. **Hooks that refuse what reads, and a command that uses the values (chosen).**
3. **A filter over the output of every tool.** It would catch more. A `PostToolUse` hook can replace a result, but Claude Code takes no new text for a tool that fails, so a stack trace still sends the value.
4. **Claude Code's sandbox with `.env` unreadable.** A wall for the file, also against scripts. It exists on macOS, Linux and WSL2 only, needs packages on Linux, and an application that reads `.env` itself stops working inside it.

## Decision

### 1. Three commands a session and a person share

- `rein secret list`: each name, "set" or "empty". Never a value or its length.
- `rein secret add <NAME> [--for "<why>"]`: adds `NAME=` to the project's `.env` for the person to fill in. It only appends. It refuses a file that is in git or that git would see, a link, another user's file and a `REIN_` name.
- `rein secret run <NAME>... -- <command>` (or `--all`): runs the command with the values in its environment, with no shell, and replaces them in what it prints with `[secret NAME]`, also in hex, base64 and the forms of an address. Standard output and error are pipes; standard input is passed on. `--all` hides the values of 8 characters or more, and says which shorter ones with a secret name it left.

The files are those of the main project folder, from a worktree too: `.env`, then `.env.local` over it. rein reads them with its own reader (`src/secret-env.ts`): a value on several lines or with a comment after it must be hidden whole, so it keeps every reading a program might take.

### 2. Two hooks

`src/hooks/secret-guard.ts`, in every session rein starts with a persona: single, lead, member, isolated (ADR 0036). Not in `rein --plain`.

- **Before a tool runs.** Refused: Read, Edit, NotebookEdit and Grep that name `.env` or `.env.<anything>`, and Write over one that has values; in Bash, PowerShell and Monitor, the programs that print a file, `<`, `source`, copies from it, `git show|diff|grep|log|blame` on it, and `node -e`, `python -c` or `sh -c` whose text names it. A copy or `>` onto a `.env` that has values is refused too, because it loses them. Not a file of passwords: a name with `example`, `sample`, `template`, `dist`, `defaults` or `schema`, and a file git tracks. A program the hook does not know passes. A pattern in a command (`*`, `?`, `[…]`, `{a,b}`) is compared with the files of the folder it is read in (after a `cd`, of that folder and of the session's), by the rules of bash or PowerShell; a quoted one is text in bash. The `glob` of Grep is compared by ripgrep's rules, at any depth, since it wins over `.gitignore`; a broad one such as `*` counts only where the search shows lines. Where it matches nothing, or too much to follow, the word itself is judged.
- **Before a message is sent.** Refused: `@` with such a file, and a message that holds a secret of the project's files. The answer names the secret, never its value. The hook also sets `suppressOriginalPrompt`: without it Claude Code writes the stopped message into the session's record on the machine (tried with 2.1.358: with it, an interactive session keeps no copy; `claude -p` still keeps one).
- **On any failure the hook lets through,** on purpose: it keeps accidents away, and a broken one must not stop all work. A later reader should not turn this into failing closed without changing the promise.

**Which values a message is searched for.** Not every value: a `.env` holds `development`, `localhost` and model names, and a message that says them must go. Searched, from 8 characters, and never one plain word such as the `postgres` of a development address: the password inside an address; a key of a known form (GitHub, OpenAI, Anthropic, AWS and the like); a value of 16 or more letters and digits that looks made by a machine (both cases, digits in more than one place); and the value of a name that says it is secret: a part of the name, between `_`, ends like `PASS`, `TOKEN`, `KEY`, `CRED` or `AUTH` (`PGPASSWORD`, not `AUTHOR`), and the name does not end in what the value is (`_USER`, `_HOST`, `_ID`, `_URL` and the like). Even then, one plain word, a path, an e-mail address, a host name and an address with no password are not searched for. A real secret under another name and of no known form is not caught: searching for more would refuse ordinary sentences.

A message of another session or of a background task reaches the same hook (tried with 2.1.358): there `@` attaches nothing, so only values are looked for.

### 3. The switch

On by default. `rein secret off` turns off the hooks and the line in the text for every project (`"secrets": false` in `config.json`); only a person at a terminal can say it. `rein secret` alone says the state, and says when a setting of Claude Code turns all hooks off. The commands work either way.

**Added on 2026-12-29: where a setting turns hooks off.** `disableAllHooks: true` in any settings file silences this hook in every kind of session. Claude Code turns off all hooks or none; `--settings` with `false` turns all of them on again, a plugin's hook goes with the others, and there is no switch for one source (tried with 2.1.358). So (`src/hooks-off.ts`):

- **From the repository:** rein passes `false`, but only where that starts nothing of the repository's own: no hook, status line, `@` command or plugin in its settings, and no hook in its skills, agents and commands, from the session's folder up to the root of the checkout, and anywhere below by what git tracks. In doubt it changes nothing.
- **From the person, or their company:** it stands. A `settings.local.json` counts as the person's by the check of ADR 0028, section 3; one that git has, as the repository's; any other, as in a folder without git, stands too. One with `false` stands over the other files, so the hooks are on.
- **Where the guard is off, deny rules take part of its place:** `Read` on `.env` and its usual variants, but a name git tracks. They stop the file tools, `cat`, `grep` and `wc`, and not `source`, `sh -c`, a script or a message. A `Read` rule stops `Edit` and `Write` too; an `Edit` rule would also refuse `cp .env.example .env`. Not beside the guard, where option 1 stays refused: they refuse `ls -la .env` and a new `.env.test`, and name no way out.
- **Where the guard is off, the start says so:** what is lost, what still holds and what to do. For a team, the command that starts the sessions says it, since nobody watches a member's own start.
- An isolated session with a guard of the person's keeps passing `false` always (ADR 0036, section 4).
- **From nobody, at the start:** rein passes `false` all the same. Claude Code takes a `true` written in the repository's file while a session runs at once (tried), and a session can write that file. Hooks of the repository's run there already, so `false` starts none. The cost: a person who turns hooks off in the middle of a session sees it at the next start.

### 4. The line in the text

Every session with a persona is told where passwords live, to use the three commands, and never to ask for one in the chat (`blocks/en/secrets.md`).

## Alternatives considered

- **Failing closed.** A broken guard would refuse every command of every session.
- **Searching a message for every value of 8 characters.** It refuses ordinary sentences.
- **`parseDotenv` of rein's profiles.** It reads one value for a name; hiding needs every reading.
- **Refusing Glob by its pattern.** It lists names, and `find . -name ".env*"` passes.

## Consequences

The guard adds little over starting Node: on a loaded ARM machine, about 70 ms in all for an ordinary command and about 115 ms for a message.

### What it does not stop

| Tried | Result |
|---|---|
| `cat`, `grep`, `sed`, `base64`, `source`, `$(<.env)`, `python -c "open('.env')"` | refused |
| `rein secret run X -- printenv X`, or through `base64` | hidden |
| `rein secret run X -- sh -c 'echo $X \| rev'`, or cut in pieces | **leaks** |
| `cp .e?v x`, `cat .[e]nv`, `cat .{env,x}` | refused |
| a script that opens the file, a name built in parts | **leaks** |

Also not stopped: a program that prints its own settings (`docker compose config`) or sends them elsewhere; a search of a whole folder that does not name the file and does not skip what git ignores (`grep -r` in a plain shell, `rg -uu`, `find . -name .env | xargs cat`), a program written in a here-document; a password typed in the chat that is not in `.env` yet; `ps` by the same user while a command runs; a member on opencode, which has no hook. A password a session read once was sent to the provider: change it.

## Implementation plan

Done in this change: the commands, the hooks, the switch, the text and the docs.

## Open questions

For a later version, none decided:

- `sandbox.credentials` of Claude Code for web keys, which gives a command a stand-in and puts the real key in at a proxy.
- A sandbox as a wall for the file, with `rein secret run` as a tool of rein's MCP server.
- A filter over the output of every tool.
- Rules for each password: which programs, which host.
