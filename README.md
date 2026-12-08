# rein

Launch [Claude Code](https://claude.com/claude-code) sessions with a persona, in yolo mode by default,
with session names that tell projects and personas apart.

```sh
rein --architect          # claude + architect persona, permissions skipped, named <folder>-architect-01
rein --reviewer --pt      # Brazilian Portuguese variant of the reviewer persona
rein                      # interactive menu
```

## Install

Requires Node.js 20+ and the `claude` CLI on your `PATH`.

```sh
npm install
npm run build
npm link        # puts `rein` on your PATH
```

## Usage

```
rein                        Interactive menu to configure the session
rein --<persona> [args...]  Start claude with that persona (yolo by default)
rein --plain [args...]      Start claude with rein's defaults, no persona
```

| Option | Meaning |
| --- | --- |
| `--persona <name>` | Same as `--<name>` |
| `--lang <tag>`, `--pt` | Persona language (default `en`, or `$REIN_LANG`); `--pt` = `--lang pt-BR` |
| `--safe` | Keep Claude's normal permission prompts |
| `--mode <mode>` | `yolo` \| `default` \| `acceptEdits` \| `plan` |
| `-i`, `--interactive` | Open the menu |
| `--list` | List personas |
| `--print-cmd` | Print the `claude` command instead of running it |

Everything else is passed to `claude` unchanged, in order:

```sh
rein --architect -c                       # continue the last session as the architect
rein --debugger --model opus "why does the build fail?"
rein --pm -- --some-claude-flag           # anything after -- is never read by rein
```

Under the hood, `rein --architect` runs:

```sh
claude --dangerously-skip-permissions --append-system-prompt "<persona text>" --name <folder>-architect-NN
```

### Interactive mode

`rein` on its own walks through persona, language, permissions, model, effort, new/continue/resume and the
session name, shows the resulting command and asks before launching. Your last choices are saved in
`~/.config/rein/last.json` and offered as defaults next time.

### Session names

New persona sessions are named `<folder>-<persona>-<NN>`, e.g. `imgx-architect-03`. `NN` is one past the
highest number already used for that folder and persona, taken from running sessions
(`~/.claude/sessions`) and saved transcripts (`~/.claude/projects/<folder>`), so names stay unique in
`/resume`. rein does not add a name when you pass `--name`, `-c`/`--continue`, `-r`/`--resume` or
`-p`/`--print`. `CLAUDE_CONFIG_DIR` is respected.

## Personas

Built-in: `architect`, `reviewer`, `debugger`, `pm`, each in English (`en`) and Brazilian Portuguese (`pt-BR`).

Add or override personas in `~/.config/rein/personas/<lang>/<name>.md` (`$XDG_CONFIG_HOME` is respected).
The file name becomes the flag; a user file replaces the built-in one with the same name and language.
If a persona is missing in the requested language, rein uses the English one and says so.

```markdown
---
description: Shown by rein --list and in the menu
---
Everything after the frontmatter is appended to Claude's system prompt.
```

## Environment

| Variable | Meaning |
| --- | --- |
| `REIN_LANG` | Default persona language |
| `REIN_CLAUDE_BIN` | `claude` binary to run (default `claude`) |

## Development

```sh
npm test          # vitest
npm run typecheck
```
