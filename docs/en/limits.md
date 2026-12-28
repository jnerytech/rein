# Limits

[← rein](../../README.md) · [Português (Brasil)](../pt-BR/limits.md)

**On this page**

- [The quota limit](#the-quota-limit)
- [The model-call limit of a turn](#the-model-call-limit-of-a-turn)

A team can use up your account fast, and a model can loop inside one prompt. rein has a limit for each: the quota
limit, which you turn on with `--quota`, and the model-call limit, which is on by default.

## The quota limit

A subscription has a share of use for each window of time: the last 5 hours (`5h`) and the last 7 days (`7d`).
A team can use it up fast. `--quota` gives the team a limit for each window, in percent of the share:
`5h=80,7d=60` for one per window, or `80` for both. rein measures the use as the team works and tells you where
it stands, asks the members to save their work when the team nears the limit, and stops the team before it reaches it.
An account paid by use has no window: give it [a limit in dollars](#a-limit-in-dollars).

```sh
rein team --members developer,reviewer --quota 5h=80,7d=60
rein team quota
rein team quota --limit 5h=70
```

When a team starts with no limit on a claude.ai plan, one line says how to set one; on an Anthropic API key, the line suggests
a limit in dollars. It stops for good once you have set a limit for any team.

- **Steps.** Under each limit sit three steps: a warning 10 points under it, a checkpoint 5 under and a stop 2 under
  (80 gives 70, 75 and 78). `--quota-margins 10,5,2` changes the distances; `--quota-margins 7d=15,8,3` changes one window.
  `--quota-resume auto|manual` says what comes after a stop: `auto` (the default) resumes by itself at the reset, and `manual` waits for `--continue` (both below).
- **How it measures.** Each session shows a status line that keeps the numbers Claude Code gives it (the share of
  each window and when it resets) in a file of the team's run folder. It shows `quota 5h 62/80 · 7d 31/60`,
  or your own status line when your Claude Code folder has one. The status line of the project is turned off while the limit is on,
  and rein says so at the start. A team with no limit has no status line of ours, no file and no setting.
  On native Windows the line starts with the `node` of your `PATH`, so that Git Bash and PowerShell read it the same.
  A team with a limit does not start or resume when the path of rein, of its state folder or of the Claude Code folder
  has a quote or a control character. Without Git Bash, your own status line is not shown; the meter still measures.
- **The team's level** is the highest of the windows, from the highest reading of the last ten minutes. A level
  shown from the checkpoint level up is kept: it does not fall because a reading is late or missing, or when the window resets, only when you
  go on (`--continue`) or change the limit or the margins. A window that climbs fast counts two minutes ahead.
  The warning level goes down by the numbers.
  `rein team status` shows the line, and `rein team quota` shows each window, its steps and any file it ignored.
- **Warnings.** Every rein process of the team (the lead's and each member's) checks the readings every 15 seconds.
  When the level goes up (warning, checkpoint, stop), the lead's tmux pane shows one message, once per level (only when the lead runs inside tmux; otherwise see `status` and the hub).
  After 10 minutes with no fresh reading it says so once: the limit is not being measured. `rein team status` names a
  process that stopped checking, and `rein team resume` tells the level a team is at when it is not within the limit.
- **The checkpoint.** At the checkpoint level a hook (`PostToolBatch`, in every session's settings) tells the lead and each member, once in each stretch of that level, to write what
  it did, what is left and where it stopped to `<run>/quota/checkpoints/<member>.md` (`lead.md` for the lead), and to stop. When the lead and every
  member are idle with a checkpoint newer than the level (one already idle counts), the team is `checkpointed` (work saved): it stays idle until you
  go on. A lead whose session is not open is not waited for. Members on opencode are not either: a limit on your Claude account does not stop them.
  `rein team quota` shows the first 500 characters of each checkpoint; only you read them, they are not given to a model.
- **The stop.** At the stop level the same hook ends the turn of every member at its next batch of model calls. Two minutes later, the lead's
  process closes the sessions of the members still working, and ends a member on opencode that is stuck with its session closed
  ([opencode](opencode.md)). The hook reads a small file, `<run>/quota/state.json`, that every rein process
  keeps; a file deleted or edited is written again and `rein team quota` says so. Members are denied editing it and running `rein team quota` (permission rules); the rule that holds is that a session cannot loosen the limit, and a changed file is written again.
  A team with `disableAllHooks` in your settings (yours, the project's or the managed one) does not start or resume with a limit: the hooks are what stop it.
- **Going on.** `rein team quota --continue` (from another terminal: the `!` shortcut of Claude Code does not work for it) wakes the members:
  each one's own process types a fixed line into its idle session. From the stop level, every window must be below its checkpoint line,
  or the command says which one is not (`--limit 7d=70 --continue` raises it and goes on together). From the checkpoint levels the team stays `checkpointed`.
  A change of the limit or the margins that lowers the level goes on the same way, and so does `--off`. The lead is not woken: you are there.
- **Resuming by itself.** By default (`--resume auto`) the team goes on when the windows that stopped it reset, with no one there. The lead's
  process does it (a member's, if the lead's is not checking: silent for a minute, or opened before the team had a limit) when all of this holds: every window at the checkpoint level or above has
  reset; the wait from the stop to the last of those resets is at most `--max-wait-hours` (6; exactly 6 resumes); fewer than `--max-resumes` (2) automatic
  resumes were done; the last one was more than 30 minutes ago; a rein process is up. The notice at the stop says "will resume at 14:10" or
  "stays stopped: the wait for the reset is longer than --max-wait-hours". The first reading after the reset is not trusted as zero: a team still high stops again,
  and that counts as a resume. A team that you stopped with `rein team stop` does not come back this way: at the reset its level goes down, for a lead that
  you left open, and no member is started or woken. `rein team resume` brings it back. If one condition fails, nothing frees the team: the level stays, the hook goes on blocking, and the pane notice, `rein team status`
  and `rein team quota` say which condition (manual resume, resumes used up, less than 30 minutes, wait too long), or that the window has reset and no rein process resumed the team. Only `--continue` (or `--off`) frees it; a person at a terminal who runs `--continue`, a new limit or `--resume` counts the automatic resumes from zero
  (from inside a Claude Code session or with no terminal no limit of a held team changes, and `--resume manual` is written with the count kept, so no session can renew the resumes). `--resume manual` and `--off` also stop the wait. Members whose session was closed (the hard brake, a restart) are started by the
  lead's process, as `rein team resume` does, also when a member's process resumed the team; if that would ask a question (the account, the network, a folder to trust), it starts nobody and says to run `rein team resume`.
  With no lead checking, the notice of the resume names the members that stay closed and says to run `rein team resume`.
  If a member's input box is not empty or its editor mode is vim, the line that wakes it is not typed (a person's text is never mixed with it): the member stays idle and
  the team is not stopped, but nothing is silent: `rein team status` and `rein team quota` say "member not woken: <member>: its input box is not empty" (or vim mode, a closed window, or a line typed but not sent) with the time, and
  the lead's pane says so once per member and wake, with what to run: `rein team attach <member>` and type there, or `rein team quota --continue` to try again.
- **In the menu.** The new-team menu has the limit in the advanced options (`5h=80,7d=60`, `usd=20`; empty for none). The menu of a team to resume shows
  "Go on after the quota stop" while the team is held, which is `rein team quota --continue`.
  The hub shows `team 5h 44/80% · 7d 37/60% · $4.10/$20` in its top line, at the stop level when its window resets, and after that why the team is still held.
- **Changing it.** `rein team quota [<run>]` takes `--limit`, `--margins`, `--resume`, `--max-resumes`,
  `--max-wait-hours`, `--off` and `--continue`. A session of Claude Code, or a command with no terminal to answer in, can tighten the limit but
  cannot loosen it (a higher limit, no limit for a window, smaller margins, more resumes, `--off`, `--continue`): run those yourself in a terminal.
  While the team is held (checkpoint or stop level) it cannot change a limit or a margin at all, a tighter one included: a held level stays only
  under the ones it was reached under, so a different one can free the team.
  A limit given to a team that had none takes hold when the sessions restart: `rein team refresh --all`, and `rein team resume` for the lead.
- **Accounts.** The shares come with a subscription account (claude.ai). An account with an API key gives none: a
  window limit shows `no reading yet` there. Use a limit in dollars.
- **A team file** can hold the same as a `quota` object: `"quota": { "limits": { "5h": 80, "7d": 60 }, "margins": [10, 5, 2] }`.
  The start prints the limits in force before a session opens. In dollars: `"quota": { "usd": 20 }`.

### A limit in dollars

**What it is not.** It is an estimate at list prices, not a bill, and not a hard cap: the calls already running end and
are paid, so the team can pass the amount. For a hard cap, set a spend limit at your provider.

```sh
rein team --members developer,reviewer --quota usd=20
rein team quota --limit usd=40     # a running team
rein team quota --limit usd=       # take it away
```

- **The amount.** From 1 to 100000 dollars, with at most two decimals and a point (`20.50`). Alone or beside the
  windows (`--quota 5h=80,usd=20`); `--quota 80` alone still means the two windows.
- **Steps.** The same three, in percent of the amount: of $20, a warning at $18, the checkpoint at $19 and the stop at
  $19.60. `--quota-margins usd=30,20,10` changes them at the start, `--margins usd=30,20,10` on a running team. Below $10,
  take wider margins: 2% is less than one long call.
- **No reset.** A stop stays until you raise the amount or take it away, from a terminal of your own:
  `rein team quota --limit usd=40 --continue`. `--resume auto` does not apply. When a change of yours leaves nothing
  holding the team, the members go on, and the command says so. A new amount that is under the stop line but not under the
  checkpoint line keeps the team held. An amount whose stop line was already spent is refused.
- **What is counted.** What each session of the team cost, as its program reports it, whole, from its start: Claude Code
  sessions and members on opencode, their helper agents and the members you removed.
- **What is not counted.** A session on a claude.ai plan, where nobody pays by use (limit it with `5h=80`); a model with
  no known price (a gateway of the OpenAI API, a local model); a session open since before the limit, until it restarts;
  a spend file that is full or cannot be read. `rein team quota` says who is left out and why. A `+` after a sum
  (`$4.10+/$20`) says that rein knows some spending is missing: a model with no known price, a session that shows no
  amount (below), or a spend file that is full or cannot be read. A session on a claude.ai plan adds no `+`. Through a
  gateway, with a discount or a company's prices, the figure can be far from the bill.
- **A session that shows no amount.** When one has had a turn and rein still sees no amount from it, a minute and a half
  later `rein team status` and `rein team quota` say `count incomplete` with its name, the sum has the `+`, and the lead's
  pane and the lead are told once. The team is not stopped for it, so it can spend more than the limit: look at why that
  session has no status line (hooks or status line turned off, or a session open since before the limit).
  An amount that stops coming is noticed too, and the name leaves when it comes back: a Claude Code session that runs
  tools twice with no new amount from its status line, or a member on opencode whose cost cannot be read for three minutes.
  After `/clear` the name stays, since what the old session did not show is gone. Not noticed: a turn with no tool call
  after the status line died, a session with hooks turned off as well, one that never showed an amount beside an earlier one
  that did, and a member whose own process hangs. The limit is a brake against surprises, not a wall against a member that
  writes false numbers. While Claude Code's transcript view (ctrl+o) is open, the status line is not drawn, so that
  spend is not counted and the session is named; it comes right when the view is closed.
- **A fast rise.** A sum that climbs fast is counted two minutes ahead, so the stop can come a little before the amount,
  and there may be no time to ask the sessions to save. What is in their worktrees stays there.
- **A running team.** A first amount in dollars is measured after the sessions restart, even beside a window limit:
  `rein team refresh --all`, and `rein team resume` for the lead.
- **Where you see it.** `rein team status` shows each limit, what is used of it and its level; in a pipe, `quota: 5h 44/80 · $4.10/$20 (warning)`. With a limit in dollars alone,
  the status line of a session is your own, or empty.

## The model-call limit of a turn

A model can loop inside one prompt: the same call, the same failure, for hundreds of calls, and no turn ever ends.
Every session of a team counts its model calls (the rounds of the agent) in the turn it is in (a turn is what one prompt starts), and rein acts at two numbers.
A batch of tools run in parallel is one call, and a subagent's calls are not counted:

- **Warning, at 100 calls.** The session is told once, in that turn, to check that it is not in a loop.
- **Stop, at 200 calls.** A **member** is told, in rein's fixed words, to stop and write the lead (`SendMessage`) what it tried, what failed and why
  it thinks it is stuck, and not to repeat the same approach. For the rest of that turn only messages go through; any other tool call ends the turn.
  The lead receives the message like any other and decides: another approach, another member, or a question to you.
  rein also says so once in the lead's pane, in case the member could not write. The **lead** (which has nobody above it) ends its turn at once,
  with the words "stop and tell the user what you tried and why you are stuck"; send it a message to go on.
- **A new turn counts from zero.** Nobody has to release a member or the lead.
- **Three stops in a row** of the same member, with no turn in between that stayed under the stop, pause it: in its next turn the first batch of model calls that is not only messages ends the turn, so it can only write
  to the lead. The pane, `rein team status` and the hub tell you, so you look at what it is doing. The turn after that is free.
- **Seeing it.** `rein team status` and `rein team calls` show the numbers and who passed the stop; the hub's top line names them
  (`model calls dev-01 over the stop · dev-02 paused`).
- **Changing it.** `rein team calls [<run>] --max-model-calls warn=100,stop=200` (either number alone changes only that one), `off` to turn it off,
  or `--max-model-calls` when you start a team; a team file holds `"modelCalls": { "warn": 100, "stop": 200 }` or `{ "off": true }`. A session of Claude Code, or a command
  with no terminal to answer in, can tighten the limit but cannot loosen it (a higher number, `off`): run those yourself in a terminal.
  The limit holds in sessions that are already open, from their next batch of calls.
- **Apart from the quota.** The two limits are independent: one never releases the other. A member held by the quota stop is not
  released by a new turn, and a member over the model-call stop is not stopped by the quota.
- **The limit of the hook.** The counters are files of rein's. A member's settings deny it editing them and running `rein team calls`,
  but a deny rule is not a wall: it stops a confused agent, not one set on getting around it.
