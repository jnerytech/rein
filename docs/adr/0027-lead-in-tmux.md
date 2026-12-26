---
id: "0027"
title: "The lead of a team opens in tmux, so a closed terminal does not end it"
status: accepted
implementation: done
date: 2026-12-25
related: ["0002", "0005", "0012", "0013", "0018", "0019", "0021", "0025", "0026"]
supersedes: []
superseded-by: null
refs: ["src/team/start.ts", "src/team/resume.ts", "src/team/plan.ts", "src/team/launch.ts", "src/team/tmux.ts", "src/team/commands.ts", "src/launch.ts", "https://code.claude.com/docs/en/terminal-config", "https://code.claude.com/docs/en/fullscreen"]
---
# ADR 0027: The lead of a team opens in tmux, so a closed terminal does not end it

## Context

Members run in detached tmux sessions. The lead is a child of `rein team` in the user's terminal (`exec-lead` in `src/team/plan.ts`, then `runClaude` in `src/launch.ts`), so a closed terminal or a dropped SSH connection ends it. The members then have nobody to answer to, and the automatic resume of ADR 0013, which only the lead's process does, stops too.

**Decided by the user on 2026-12-25, relayed by the lead:** the lead opens in tmux by default, on start and on resume. This ADR decides how. On the same day the user accepted what section 5 says: the weaker protection of the lead's pane as the default, with the deny rule on the members and `REIN_LEAD_TMUX=off` as the way out.

### Probed on 2026-12-25 (Linux, tmux 3.4, Claude Code 2.1.358, own sockets, no login)

| Question | Answer |
|---|---|
| The terminal hangs up while attached | The tmux client ends; the session and its command go on |
| Colours of Claude Code in tmux | 256 colours, also with `COLORTERM=truecolor`. 24-bit with `CLAUDE_CODE_TMUX_TRUECOLOR=1`, a variable the docs pages we read do not mention |
| 24-bit colours from tmux to the terminal | Lost with a plain attach. Kept with `tmux -T RGB attach-session`, which acts on that client only |
| Scrollback | 2,000 lines. `history-limit` counts only for a window made after it is set |
| The hook `pane-died`, to send the clients away when the lead ends | Did not run in two of two trials with a client attached, and the exit status was empty. **Not used** |
| The process itself sends its clients away before it ends | Works: an attached client exits with 0, and one that came by `switch-client` goes back to its session |
| `TERM` unknown to the machine (a new terminal over SSH) | Attach fails with "missing or unsuitable terminal" |
| `#{config_files}` | tmux 3.4: empty with no tmux configuration, else the files. tmux 3.6: every file it looks for, there or not |
| Another process of the user types with `tmux send-keys` | It arrives as if the user had typed it |

From the docs: in tmux, Shift+Enter submits unless `extended-keys` is on; Claude Code's own Ctrl+B needs two presses.

## Requirements and quality attributes

In this order:

1. **The lead survives** a closed terminal and a dropped connection, and the user gets back with one command.
2. **The account is the run's,** never the tmux server's. No account variable and no profile's key goes in tmux's environment, in an argument or in a buffer.
3. **It looks as today:** one command, the lead on the screen, `/exit` back to the shell.
4. **Never two `claude` on one conversation.**
5. **Small:** it reuses the member's path, and the user's tmux configuration is not changed.

## Options

1. **A session of the lead in the tmux server the members use (chosen).** Same host, same names and same process model as a member. The user's own tmux configuration and environment may be there; the member's path already deals with both.
2. **A tmux server of rein's own (`-L rein`), with its own configuration.** Full control of keys and colours, and no foreign environment. But the user's prefix and keys are lost, members and lead would be in different servers or all of them would move, and it nests inside the user's tmux. It can still come later.
3. **Keep the lead in the terminal and ignore the hang-up.** `claude` has no terminal to draw on afterwards and nobody can get back to it.

## Decision

### 1. Where the lead runs

`leadPlace` answers once, in the user's terminal:

| Situation | The lead runs |
|---|---|
| A terminal outside tmux | in the tmux session `rein-<run>-lead-01`, and this terminal attaches to it |
| Really inside tmux | in this pane, as today: it already survives, and nothing is nested or switched |
| `TMUX` is set, but this terminal is not its pane (an editor opened from tmux) | as outside tmux; the attach runs without `TMUX` |
| No tmux, or its checks fail (a dynamic team) | in this terminal, with today's warning |
| The account is a cloud provider's (`CLAUDE_CODE_USE_BEDROCK` and the like) | in this terminal, with one line that says why: its credentials (`AWS_*`) are the terminal's, and in tmux the lead would get those of whoever opened the server |
| Native Windows | in this terminal |
| No terminal | as today: `start` runs `claude` directly, `resume` says how to open it |
| `REIN_LEAD_TMUX=off` | in this terminal |

The provider's row is about opening a lead. One that already runs in tmux is attached to, whatever the account.

- "Really inside" means that `#{pane_tty}` of `$TMUX_PANE` is this process's terminal.
- The variable is the only way to turn it off: no flag, no menu item, and it is documented among the advanced things (ADR 0025). It is needed for terminals where tmux is a nuisance, and costs nothing, since the path in the terminal exists anyway.
- **The run record does not change.** The session's name comes from the run, and the host says whether it is there. So a lead can be in tmux once and in a terminal the next time.

### 2. What runs in the session

`rein team lead-session <run>`, internal, as `rein team member` is. It does what `runMemberSession` does:

- **The account.** It takes the Claude Code folder, proxies and certificates from the record, removes the account variables the tmux server may have (`isAccountVar`; a cloud provider's credentials are not among them, see section 1), and checks the folder again. So `CLAUDE_CONFIG_DIR=~/.claude-rein rein team resume <run>` gives the lead `~/.claude-rein`, whatever server was already open.
- **Profiles.** Its command line has the paths of the profile files, never a key. The process reads the key and gives it to `claude` alone; the translator (ADR 0019) starts in this process and ends with it.
- **Files.** The prompt and settings files are written, named by process id and deleted by this process. A hang-up from `kill-session` is passed to `claude` and they are deleted, as today.
- **What tmux is told with `-e`:** the names of `FORWARDED_ENV`; `CLAUDE_CODE_SSE_PORT` (digits only) and `ENABLE_IDE_INTEGRATION` (`true` or `false` only), so the editor's connection stays; and, when the terminal says `COLORTERM=truecolor` or `24bit`, that and `CLAUDE_CODE_TMUX_TRUECOLOR=1`. Anything else the user exported does not reach the lead, as it does not reach members.
- **The resume note** (when, who came back) goes as arguments: a date and member names.
- **The watch for Ctrl+Z** runs, as in a member's pane.
- **When `claude` ends,** it writes `<run>/lead-end.json` (exit code or signal, time; how it is read is in section 5), sends each attached client back to its last session or detaches it, and exits. A start removes the old file first.
- A first start in which `claude` never ran forgets the run when it has no members, as today.

**Questions stay in the user's terminal, before tmux:** the account, the network, profiles, the project's files, the context offer and the memory's questions (ADR 0026). **The session itself asks nothing:** a member could type the answer in its pane, and with nobody attached it would wait forever. It passes no `ask`; if the project's files or the account changed in between, it stops with the reason, records no yes, and the user runs `rein team resume` again.

### 3. What the user sees

- **Start and resume:** the same lines as today, then the lead on the screen, with tmux's status line below. It names the run and how to leave: `Ctrl+B D`, with the user's own prefix.
- **To leave it running:** those keys, or closing the terminal. rein then prints that the lead goes on, with `rein team attach lead` and `rein team stop <run>`.
- **To come back:** `rein team attach lead`, or `rein team resume`. `attach lead` works without `CLAUDE_CONFIG_DIR`. `resume` keeps the account rule of ADR 0012: in a terminal that uses another folder than the team's, it stops and, with the lead running, says both ways.
- **`/exit`** ends the lead and gives today's closing notice in the user's terminal. If the lead failed, its last lines are printed first, cleaned of control characters, and rein ends with its code.
- **Two terminals** show the same screen, and both can type. rein does not disconnect the first: after a dropped connection it may still be listed.
- **Inside tmux, attaching** uses `switch-client`, as for members; when the lead ends, the user goes back to the session they came from.
- **An attach that fails for `TERM`** is tried once more with `xterm-256color`. If that fails too, rein says that the lead is running and how to reach it.

**Settings of the session.** `remain-on-exit` always, as for members. The status line has only fixed text and formats such as `#{session_name}` and `#{prefix}`, never text of the record: tmux runs a `#(command)` written there. The rest only when none of the configuration files the server names exists; a user who has one keeps their own:

- on the session or window: 50,000 lines of history, the mouse on, the status line above, `allow-passthrough on` (not `all`) for notifications;
- on the server: `extended-keys on`, so Shift+Enter makes a new line. This is the one setting other sessions see, and only programs that ask for it are affected.

The mouse is on because the wheel would otherwise reach Claude Code as arrow keys and walk through old prompts. The price: selecting text goes through tmux, and the terminal's own selection needs Shift (Option on some Macs).

### 4. Commands

| Command | With the lead in tmux |
|---|---|
| `resume`, lead running | brings back the members that are down, then attaches. The host is asked first: Claude Code's list of sessions is per account folder, and without the variable it would say the lead is closed |
| `resume`, lead ended | closes what is left of the session and starts it again. Two at once: the session's name is the lock, and the second one attaches |
| `resume`, lead open in another terminal | today's message |
| `attach lead` | opens it; for a lead that is in a terminal, says so |
| `stop` | ends the members, then the lead, last. Run from inside a session of the team, it leaves the lead, as today: the lead could not report otherwise. It then says that the lead is still up, and the command that ends it |
| `status`, `list`, the menu, `prune` | a lead whose tmux session runs counts as up, whatever the account folder of the caller |
| `--print-cmd` | the tmux commands, what runs inside, then the attach |

`stop` ending the lead is what the docs already say ("the whole team, including the lead"). A lead nobody sees must not stay behind.

### 5. Who can type in the lead's pane

**This is weaker than a plain terminal, and tmux cannot fix it.** Any process of the user, a member's shell included, can read the lead's screen and type in it, and a typed "yes" looks like the user's. ADR 0012 (section 10) and ADR 0021 (section 5) already say so of tmux. It is also true today for a user who opens the lead inside their own tmux.

- Every member gets the deny rule `Bash(tmux *rein-<run>-lead*)`, and its PowerShell form. It ends at `-lead` because tmux accepts the start of a name. It stops mistakes, not an agent that sets out to get around it: a pane number is enough.
- The members' preamble says it: write to the lead with `SendMessage`, never through its terminal.
- An isolated opencode member cannot reach the tmux socket (ADR 0021). One that is not isolated can.
- **A session with the lead's name may be somebody else's:** a member can create it first. Before rein attaches, `#{pane_start_command}` must be `lead-session` of this run; if not, rein says so and does not attach. The same check comes before rein closes one: `stop` leaves another's session and says so, `prune` counts it as none, and clearing an ended lead does not touch it. This catches mistakes, not intent.
- **`lead-end.json` is data a member can write.** rein takes only a regular file with an integer code from 0 to 255, or a signal from a short list, which becomes the exit code 128 + its number and is never raised on rein. Anything else is "ended, reason unknown".
- What rein asks "in a terminal outside Claude Code" does not change.
- rein itself types nothing in the lead's pane.

ADR 0013's message in the lead's pane now works for every lead in tmux, with its fixed text.

**A command that closes the whole team.** On 2026-12-25 a member ran `TMUX_TMPDIR=<its folder> tmux kill-server` to close a tmux of its own. `$TMUX` wins over `TMUX_TMPDIR`, so it closed the team, the lead included. Decided the same day by the team's lead: more deny rules, in Bash and PowerShell forms.

| Rule | Members | Lead |
|---|---|---|
| `tmux kill-server:*` | yes | yes |
| `tmux kill-session` with no target, `tmux kill-session -a*`, `tmux kill-session * -a*` | yes | yes |
| `tmux kill-*rein-<run>-*` | yes | no: rein's own messages tell the lead to close a session of that name |

- The refusal gives no reason, so the prompts of members and lead say what to do: name the server of one's own in every command, `tmux -L <name> …`.
- Tried in the real Claude Code 2.1.358, with a fake model and a fake `tmux`: that command is refused, also after `cd … &&` and `unset TMUX;`. `-L` and `-S`, a session of one's own by name, `list-sessions` and `rein team stop` run. The PowerShell form was not tried.
- It stops a mistake typed as a command. It does not see one inside a script, `bash -c` or `trap`, nor `tmux -f <file> kill-server`, nor `kill-server` after `\;`, nor a pane by number.
- It also refuses `env -u TMUX TMUX_TMPDIR=<folder> tmux kill-server`, which is legitimate. `-L` is the way.
- An opencode member does not get these rules.

### 6. Not in scope

**A single session (`rein`) stays in the terminal.** Nobody depends on it while it is closed, and `--resume` brings it back. It also uses the account the terminal exports, which must not go through tmux (ADR 0012).

## Alternatives considered

- **Always `switch-client` to a new session when inside tmux:** the user asked for nothing to be nested or to surprise, and the pane they are in already survives.
- **Record the lead's host in the run:** a second source of truth that goes stale when the lead moves to a terminal.
- **Close the session with the lead (no `remain-on-exit`):** simpler, but an error that ends the lead at once would never be seen.
- **Against `kill-server`, a hook in `src/hooks`:** it could give the reason, but rein would read shell by itself, and it misses scripts just the same.
- **Against `kill-server`, `$TMUX` not passed to the member:** alone it is worse, as a bare `tmux` then goes to the default server, which is the team's. With a private `TMUX_TMPDIR` it covers scripts too, but every tmux call of rein would need the real server from another variable. It is the next step if a script ever closes a team.
- **Against `kill-server`, a tmux server for the team:** `$TMUX` would name that one, and the team closes just the same.
- **Pass the whole environment of the terminal:** it would put keys in tmux's arguments and environment.

## Consequences

- Easier: a dropped connection costs nothing; the automatic resume of the quota limit goes on; two resumes at once cannot open two leads.
- Harder: the lead no longer sees what the user exported in the terminal (a virtualenv, `AWS_PROFILE`). A variable it needs goes in the `env` of the folder's `settings.json`. What it sees instead is the tmux server's: a command such as `aws` can run with the login of whoever opened the server, as it already can in a member (ADR 0012). The docs say it. And a server that rein itself opens keeps the rest of the terminal's environment, `AWS_*` included, as today: requirement 2 is about the account variables and the profiles' keys.
- A forgotten lead stays up. Idle it costs no tokens, and about 250 MB.
- A reboot still ends everything. So does a logout, on a system set to end the user's processes (`KillUserProcesses`, without `loginctl enable-linger`).
- No one-way door: no record field, no format others read.

**Not probed:** Remote Control and notifications (they need a login), copy to the clipboard, Shift+Enter in a real terminal, macOS, tmux older than 3.4.

## Implementation plan

Each step ships alone. **Steps 1 to 4 can start now on 62dc1e8:** they do not touch `start.ts`, `resume.ts` or `session-args.ts`, and nothing changes for the user until step 5. Steps 1 and 3 can run in parallel; 2 needs 1, and 4 needs 1 and 2. `menu-texts.ts` is shared with the memory's work: add the new texts in one block of their own.

1. **The tmux layer.** `src/team/tmux.ts`, `tmux-host.ts`, `host.ts`, new `src/team/lead-place.ts` (`leadPlace`, the session's id). `HostSpec` gets an optional `view` (history, mouse, status line); the host gets `release(id)` (send clients back) and `lastLines(id)`; `attach` gets the colours and the second try of `TERM`.
   *Verify:* `tests/team/tmux-host.test.ts` on its own socket: history of 50,000; with a configuration file no option but `remain-on-exit` changes; `release` with an attached client and a switched one; each row of the table in section 1; no text of a record in the status line; a session of the lead's name with another command is not attached to.
2. **The lead's process.** New `src/team/lead-session.ts`; `src/team/launch.ts` (the part shared with a member, and the folder rein enters itself), `args.ts`, `index.ts`, `definition.ts` (reserved name).
   *Verify:* a tmux server with another account's folder, address and token: the lead gets the record's; `tmux show-environment`, also `-g`, and `#{pane_start_command}` hold no key, with a `token` and an `openai` profile; a project file that changes after the check ends the session with the reason and records no yes; the session files are gone after `/exit`, `kill-session` and a failed start; `lead-end.json`, also forged (a link, `SIGSTOP`, a code of 999); a first start that fails forgets the run.
3. **Commands on a lead in tmux.** `src/team/commands.ts`, `run-state.ts`, `prune.ts`, `run-factory.ts` (a run id is free only if the lead's session is too), `args.ts`, `index.ts`, `help.ts`, `menu-texts.ts`.
   *Verify:* with a fake host: `attach lead`, `stop` from outside and from inside, `status` and `prune` with another `CLAUDE_CONFIG_DIR`.
4. **The step of the plan.** `src/team/plan.ts`: `open-lead` beside `exec-lead`, with the same folders and board made first; it starts the session, attaches, and says what section 3 says. If the session cannot start, the plan is undone.
   *Verify:* `tests/team/plan.test.ts`: detached, ended with 0, ended with an error, stopped meanwhile, attach refused; `--print-cmd` equals what runs.
5. **Turn it on. After developer-02's memory step 4 is in.** `src/team/start.ts`, `src/team/resume.ts`, and the docs of step 7 in the same integration.
   *Verify:* a real team with a fake model and an empty HOME: start, kill the client, attach; `resume` with the variable against a server without it, then `attach lead` without it; `resume` twice at once; from inside a tmux made by hand; no tmux; `REIN_LEAD_TMUX=off`; an account of a cloud provider, which stays in the terminal.
6. **The guard.** `src/team/session-args.ts` (`memberArgs`), `blocks/en/team-preamble.md`. After step 4 of the memory. **No release has step 5 without this one.**
   security-01 saw `Bash(tmux *rein-shop-team-01-lead-01*)` work in the real Claude Code 2.1.358, in `bypassPermissions`: `send-keys` and `capture-pane` were refused, also after `cd /tmp &&` and through `/usr/bin/env`; another server, another member's session and `-t %3` ran.
   *Verify:* the same with the shorter form that ends at `-lead`, and the PowerShell form.
7. **Docs,** in both languages: `teams.md`, `team-lifecycle.md`, `README.md`, and the lead's manual where it says "this terminal". Leaving, coming back, copying text, Ctrl+B twice, the environment, and the two lines for a user with a tmux configuration (`mouse`, `extended-keys`).
8. **The guard against closing the team** (section 5, last part). `src/team/lead-place.ts`, `src/team/lead-settings.ts`, the prompts of members and lead in both languages, and `teams.md` in both. In the same release as step 5. Its commit sets `implementation: done`.
   *Verify:* the exact rules of a member and of the lead in `tests/team/quota.test.ts`, and the prompts' snapshots.

**Later, if asked for:** `attach lead` that finds a lead in the user's own tmux pane; the same settings for members; a server of rein's own.

## Open questions

- None. The user answered the one on section 5 on 2026-12-25 (see Context).
