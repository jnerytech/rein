# Watching the team: the rein hub

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/hub.md)

The lead's session shows the **rein hub** above the prompt: a table with one line per session
(the lead and every member still in the team). It has no frame, and it stays in place while the conversation
scrolls above it. Type `/team` in the lead to swap the table for a one-line summary, and again to bring it back.
A command of your own with the name of one of the hub's (`/team`, `/hub`, `/pause`, `/leave`, `/restart`, `/curate`) stays yours: rein's then
takes `rein-` before its name, such as `/rein-team`, and the hub says so when the session starts.

![The lead's screen while developer-01 is busy: the hub table above the prompt, with each session's state, context, model and cost](../images/team-working.en.svg)

The table's top line shows the team and run, the active members (of the limit, in a dynamic team), how
many sessions are up, how many members were removed (`N removed`; a removed member has no line, but
what it spent stays in the total), the team's estimated total cost, and your account's usage limits: the 5-hour and
7-day windows, the percentage used and, in parentheses, the time until each one renews. The limits come from Claude
Code and belong to your account, so they cover all your sessions, not only this team. When the line
does not fit the terminal's width, it goes on below: the usage limits move to a second line first.

A team with a quota limit (see [the quota limit](limits.md#the-quota-limit)) has one more group in that line: `team 5h 44/80% · 7d 37/60%`,
the team's share of each window and its limit, in yellow or red when the team is at the warning, checkpoint or stop level. A team at the stop level adds
`stop level · resets in 1h05m`. A team still held after that reset says so, with the condition that failed: `window reset, not resumed: manual resume`,
or `window reset, not resumed yet` while none is recorded. A [limit in dollars](limits.md#a-limit-in-dollars) adds what the team
spent and the amount, `$4.10/$20` (`$4.10+/$20` when rein knows that some spending is missing); a stop on dollars has no time to wait for. The hub only shows what rein recorded; it decides nothing.

Then come the columns. The lead's line is first; the others follow by state (busy, starting, waiting, error and
stuck, idle, exited, stopped), so whoever is working is at the top.

| Column | What it shows |
| --- | --- |
| `member` | `lead` or the member's name. A `!` after it means its [context is out of date](project-context.md#project-context): its context files changed since it started. The table's last line says so. |
| `persona` | The member's persona. |
| `branch` | The member's git branch, when it works in its own worktree. The column shows only when some member has one; a long branch loses its start, not its end. |
| `program` | What the session runs on, `claude` or another program such as [opencode](opencode.md). The column shows only in a team with a member on another program. |
| `account` | What the session runs in: its [gateway profile](profiles.md#profiles-in-a-team), as `name (host)`, or, with no profile, `claude.ai`, `gateway <host>`, `Anthropic API key`, `Anthropic token` or `cloud provider`. The column shows only when some session is on something other than your claude.ai login, as far as the record knows (teams started before it was recorded show none). A session with no team shows its account beside the model, unless it is your claude.ai login. |
| `state` | `busy`, `idle`, `starting`, `stuck`, `exited` or `stopped`; for busy and idle, for how long. `stuck` is a [stopped process](teams.md#a-stuck-session). A member on another program can also be `error`, or be waiting, shown with the reason: `asks a person`, `rate limit`, `provider`. |
| `ctx` | Context used, as a bar and a percentage of where the session auto-compacts when the compact column shows a figure (capped at the model's window), else of the model's window; stops at 100%. |
| `tokens` | Context used and the model's context window, in tokens (for example `270.8k/1.0M`). |
| `compact` | `on · @367k · ~Nk left` (threshold and tokens left before auto-compact), `off`, or `auto` (nothing recorded). The lead's own line shows Claude Code's actual threshold, without `~`. A member's carries a `~`: Claude Code compacts below the window a session is set to (the lead set to 400k compacts at 367k), so the hub takes that gap from the lead and subtracts it from the member's window. Without a measure from the lead (set to `auto`, or with auto-compact off), it shows the window as recorded. `ctx` uses the same figure. |
| `compacted` | How many times the session auto-compacted so far (`2×`), counted from its transcript; `/compact` does not count. Blank for none, and the column shows only once some session has compacted. |
| `model`, `effort` | The session's model and effort. |
| `cost` | Estimated cost of the session, from its token counts and list prices built into the hub. It is an estimate, not your bill; `*` marks a model the hub has no price for. A session on an `openai` [profile](profiles.md#use-a-gateway-that-speaks-the-openai-api) shows `—`: the hub does not know the gateway's prices, so that money is in no total. The total in the top line shows `—` when only such sessions have a cost, and the sum followed by `+` when some were left out. A solo session on such a profile shows `—` too. |
| `turns`, `tools`, `out` | Turns, tool calls and output tokens so far. A turn is one finished turn of the session's main conversation (what you send and the answer, tools included); subagents' turns do not count. A compaction keeps the count; `/clear` starts a new conversation, and the count with it. |
| `age` | How long the session has been running. |
| `last` | The last tool it used, and how long ago (for example `Bash 47s ago`). |

Columns with several parts (`state`, `tokens`, `compact` and `last`) align each part with the lines
above and below. When the terminal is narrow, the tool name in `last` is shortened first (`Send… 2m ago`),
and its age is never cut. If that is not enough, columns go in this order: `age`, `out`, `tools`,
`last`, `effort`, `persona`, `branch`, `program`, `account`, `tokens`, `model`, `compacted`, `compact`. `member`, `state`, `ctx`, `cost` and `turns`
always stay.

Under the table, the **totals per model** show what the whole team used: one line per model, with
`in`, `out`, `cache wr` (tokens written to the cache) and `cache rd` (tokens read from it) apart, since
cache reads are usually most of the tokens, and the estimated `cost` (`—` for a model that only `openai` sessions used); a `sum` line adds them up once
there are two models (it can differ a little from the `total` in the top line, which uses the lead's cost as Claude Code reports it). They count every session of the run, the lead and the removed members included,
and the subagents, each response once under the model that produced it. When the table is short of room, the
totals go after the blank lines and the rule and before any member, and the last line says `totals hidden`.
The hub finds a session's transcript through `~/.claude/sessions/`, which Claude Code may clear when a
session ends: a member that left before the hub was loaded, or reloaded, can be missing from the totals.

A busy member stands out: its name and state in bold orange, and nothing on its line in grey. A name
that is yellow for an out-of-date context stays yellow.

Color only signals something: a busy member's name and state; the state mark (yellow for a member idle more than 5 minutes); a member's name and its `!`
in yellow when its context is out of date; `ctx` in
yellow from 50% and red above 80%; `compact` in yellow with less than 10% left; and a
usage limit in yellow from 80% and red from 95%.

The one-line summary shows the team, the active and busy members, the stuck and exited ones, the estimated cost,
the usage percentages and `/team`. It stands in the table's place, never beside it.

The hub starts on the table in a terminal of 80 columns and 30 rows or more, and on the summary line in a
narrower or lower one; until you type `/team`, resizing the terminal switches between the two. `/team` opens
the table at any size. The table takes at most half of the terminal's rows, so the conversation and the prompt
stay on screen.

The `[-]` at the top right is Claude Code's own. A click on it, or `ctrl+x ctrl+a`, hides the whole hub, table or
line, in a team or in a single session, and `/team` and `/hub` then show nothing. `ctrl+x ctrl+a` again, or a click on
the `plugin panel hidden` line left in its place, brings it back.

Times in the table count up every second; the data is read again every 5 seconds. The hub only reads: it
changes nothing in the team. The hub is in the team's language, and in a single session in the session's: English or
Portuguese.

The hub is a Claude Code mod shipped inside the rein package (`mods/rein-hub`). rein loads it only into
the lead, with `--plugin-dir`, when it starts or resumes a team, and into a single session (below);
members don't load it. Set `REIN_HUB=off` to start either without it; the team and the session work the same.

## Leaving the lead and coming back

In the lead's session, one dim line under the hub says how, with the table open or closed, by where the lead runs:

| The lead runs in | The line |
| --- | --- |
| A tmux session of rein's | `/leave: go out, the team keeps working · back: rein team attach` |
| A pane of your own tmux | `/leave: go out, the team keeps working · back: tmux attach` |
| A plain terminal | `Closing this terminal ends the lead · back: rein team resume` |

The table gives up its own rows to keep this line. The hub of a lead opened by an older rein has no such line.

`/leave` sends the terminal that typed it back to where it came from, also while the lead is answering. It ends nothing:
the lead and the members keep working, and another terminal on the same lead stays. In a tmux session of rein's, a
terminal that came from another tmux session goes back to it, and any other is detached; in a pane of your own tmux,
you are detached from that whole tmux session, your other windows staying open. It answers with how to come back and
with the tmux keys that detach. In a plain terminal it changes nothing and says how to end the lead and resume it.

If you have a command of your own named `/leave`, in the project or in your home, yours stays and rein's is
`/rein-leave`: the line names it, and the hub says so when the session starts. With both names taken, the line names the
tmux keys.

## `/restart`

A lead reads the project's context, and the setup of the team, when it starts. In the lead's session, `/restart` opens
it again with what changed, once the lead's turn is over. Your terminal leaves the lead and asks what waits:

- **A setup a session drafted** with `/rein:setup` or `rein setup save`, as `rein team resume` shows it.
- **Preferences and facts of the project's memory**, one screen each, as [`rein memory`](team-notes.md#what-a-review-leaves-for-you) shows
  them. Facts that came with git are not among them.
- **Context files and project personas changed outside a review**, each with its difference. A yes loads them. Without one,
  nothing restarts.

Then rein closes the lead, restarts the idle members whose context changed (it names a busy one, with the command for
later) and opens the lead with the same conversation. When nothing waits, it asks whether to open the lead again or to go
on as it is, and Enter opens it again. `rein team attach` asks the same before it takes the terminal, when something waits; of the memory, only the
preferences you did not put off in the last 14 days. A member reads what you kept when it next starts. Another terminal
attached to the same lead says that it was opened again, and how to come back to it.

Where the lead runs in a plain terminal, `/restart` ends the session and the `rein` that runs there opens it again. There
a plain `/exit` also shows a setup that waits, before it ends. Where a changed file got no yes, rein asks there whether
to open the lead all the same, since it loads that file: Enter leaves it closed, and the screen gives the command to open
it later.

With no rein waiting in this terminal, `/restart` ends nothing and says so. That is so after a `tmux attach` of your own,
or when you ran rein from inside tmux: leave with `/leave` and run `rein team attach`. If you have a command of your own
named `/restart`, yours stays and rein's is `/rein-restart`. A lead opened by an older rein has no `/restart`.

## The memory and `/curate`

While rein [looks after the project's memory](team-notes.md#facts-and-their-review), a line under the members, or under
the line of a single session, says how far it is, with its time and what its finished calls cost at list price:

- `memory   curating, 3 of 6 · 1m20s`
- `memory   reviewing · 1m35s · $0.34`
- `memory   1 waits for your yes · /restart · 2 added · 1 discarded · $0.40`; in a single session it names `rein memory`
- `memory   2 added · 1 discarded · $0.40`, all dimmed, when nothing waits

What waits for you comes first and is the only part in colour, so a narrow terminal cuts figures and not that. In the
team's table a blank line sets the line apart from the members, where there are rows to spare.

The last one stays for ten minutes, and counts the preferences and facts that wait for you, those of earlier runs too.
rein writes these figures in a private file; no model does.

`/curate`, in the lead or in a single session with a persona, starts a run as `rein memory curate` would. It takes no
turn of the session, and says at once when nothing waits, when a run is going on, when the team is near its quota limit,
or when sessions started it three times today already. Only what you type starts it. It uses the account of the session,
also one that is billed by use. A lead or a session opened by an older rein has neither.

## When a member waits for an answer

A member can stop on something only you can answer: a permission prompt (in `auto`
[it is refused](usage.md#permission-modes) instead), a dialog of Claude Code, or a question of
[opencode](opencode.md). When it has waited two minutes, the lead's hub adds a yellow line, under the top line of the
table or above the one-line summary, and keeps it until the wait ends:

```text
devops-01 waits for an answer, 2m · rein team attach devops-01
```

It names two members and counts the others (`+2 more`). The lead also gets one message for each wait, once it is idle,
in the team's language, so that it tells you; it does not answer in your place. With
[Remote Control](usage.md#remote-control) you see that away from the terminal. Open the member with the command in the
line and answer there.

rein cannot say what the question is. A member that waits for a model provider or a rate limit does not count. With the
lead closed, nobody is told, and no message is sent while the [quota](limits.md#the-quota-limit) has the team stopped. The
two minutes are fixed, and the line goes with the hub (`REIN_HUB=off`).

## When a session runs on another model

Claude Code can move a session to another model by itself, for instance after a message is flagged, and keeps it there
until `/model` is typed in that session. Such a row has `≠` beside its model, the line under the table names it, the lead
is told once, to tell you, and `rein team status` says it with the way back. A session where you typed `/model` yourself has
the `≠` alone. rein never changes the model. The model is compared with the one rein started the session with: an alias such
as `opus` stands for its family, so within a family only a switch that Claude Code recorded shows. On a gateway, whose model
names are its own, only the recorded switches show too.

## `/pause`

In the lead's session, `/pause` stops the team where it can go on later, and `/pause --share` also prepares a handoff
for another machine. The hub only answers one line and hands the lead the steps; [the lead and the members do the
work](team-lifecycle.md#pausing-a-team). Typed while the lead works, it runs when the turn ends. Any other argument
shows the usage and nothing else happens: what you type after it never reaches the lead. If the steps do not get in,
a short notice says that the pause did not begin. If you have a command of your own named `/pause`, in the project or in
your home, yours stays and rein's is `/rein-pause`, with `--share` the same. The hub says so when the session starts.

In a single session with a persona, inside a project, `/pause` hands the session a few steps: finish or undo the step at
hand, end the processes it started, commit nothing, and write [its note](team-notes.md#a-session-without-a-team). In the
`default` mode Claude Code asks you before the note is written. Your files stay as they are, and its answer gives the
command that opens this conversation again, `rein --<persona> --resume <id>`: `--last` may open another one, such as
when the session has a `--name` of your own. `/pause --share` is for a team: ask the session in words for a branch to go
on elsewhere. `rein --lead` alone writes no note, so `/pause` there only says how to come back. A session with no
persona, such as `rein --plain`, is told that there is no team.

## A single session

A session with no team, started with `rein` (the menu, a persona or `rein --last`), shows a smaller
hub: one session, no table. Not in print mode (`-p`), where there is nothing to draw on. New and resumed
sessions get it alike.

By default the hub is one line above the prompt, at any width, and it never wraps:

```text
rein · opus-5-6 · medium │ ctx 83k/230k 36% · 147k left │ $1.23 est. · 14 turns │ 5h 44% (2h10m) · 7d 37% (3d) │ /hub
```

It shows the model and effort, the context used against where the session auto-compacts (the percentage and the
tokens left; against the model's window when auto-compact is off), the estimated cost, the number of prompts sent,
and your account's 5-hour and 7-day limits with the time until each one renews in parentheses (yellow from 80%, red from 95%). With an API key
or a gateway the account reports no limits, and the line shows none.

When the line does not fit, it drops pieces from the least to the most important: the model and effort, the turns,
`/hub`, the name `rein`, the cost, the limits. The context stays. If Claude Code cannot read the figures for a
minute or more, a dim age (`· 2m`) ends the line.

`/hub` swaps the line for the details, in the same place and with no frame: a line per thing, a bar for the
context, and the limits with when they renew. `/hub` again goes back to the line (`/team` is the lead's). The effort is the one rein
started the session with; changing it with `/effort` is not seen.
