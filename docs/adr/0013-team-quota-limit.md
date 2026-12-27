---
id: "0013"
title: "A team's quota limit: measure it, stop at a checkpoint, resume when the window resets"
status: accepted
implementation: partial
date: 2026-12-15
related: ["0001", "0002", "0004", "0005", "0010", "0012", "0021", "0025"]
supersedes: []
superseded-by: null
refs: ["mods/rein-hub/hooks/register.tsx", "mods/rein-hub/hooks/format.ts", "src/hooks/lead-guard.ts", "src/launch.ts", "src/team/host.ts", "src/team/member.ts", "src/team/ports.ts", "src/team/resume.ts", "src/team/registry.ts", "src/connection.ts", "https://code.claude.com/docs/en/statusline.md"]
---
# ADR 0013: A team's quota limit: measure it, stop at a checkpoint, resume when the window resets

## Context

The user wants a maximum cost for the team, based on the account's **quota** (the share of the
subscription's usage windows already spent), and a way to change it. Their example, with a limit of 80%:
the team stops at about 78%, and a little before that the rein tells every member to stop at a
**checkpoint** (a point where the work can be picked up again) and tells the user. The user can raise the
limit and say "continue". The rein can also wait for the window to reset and continue by itself.

Decided by the user before this ADR:

1. The stop has steps: a warning at limit − 10, a checkpoint request at limit − 5, the stop at limit − 2
   (80: 70, 75, 78). The stop is a flag file read by a `PostToolBatch` hook in each member. A
   `UserPromptSubmit` hook that blocks is not used: it throws away messages from other sessions.
2. When the window resets (`resets_at`), the rein continues the team without the user.

Decided by the user after the reviews of the first versions (they are repeated in "Decided after review"):

3. **One limit per window.** The 5-hour and the 7-day windows have their own limits (80% and 60%, say), each
   with its own margins. The team's level is the highest of the windows.
4. The project's status line is replaced while a limit is on, and the user is told.
5. Waking an idle member by typing a fixed text in its tmux session, after four checks.
6. The automatic resume at a reset is on by default, with the safeguards of decision 6, and the user can
   turn it off.
7. The sessions stay open after the checkpoints; the hard brake after 2 minutes; the start stops when
   `disableAllHooks` is `true`; the commands that loosen a limit refuse inside a session (the user loosens
   from another terminal); the pane message of the lead has fixed text only; and `checkpointed` is not a stop.

What the code and the tests show (Claude Code 2.1.348):

- **The meter exists, but only in the lead's pane.** The hub reads `usage.rateLimits` of its own session
  and keeps `five_hour` and `seven_day` as `percentUsed` and `resetsAt`
  (`mods/rein-hub/hooks/register.tsx:107-112`, `mods/rein-hub/types/index.d.ts:83`). It refreshes only when
  that session itself has a turn, and it ends with the lead. Nothing outside the hub has the number.
- **The status line is the one place a rein process can get it.** Claude Code pipes a JSON to the status
  line command: `rate_limits.five_hour` and `.seven_day` with `used_percentage` and `resets_at` (epoch
  seconds), for subscription accounts, after the first response, and a window can be missing. The same
  JSON has `cost.total_cost_usd`, and behind a Claude apps gateway with a limit,
  `rate_limits.spend_limit`. With an API key the JSON has no `rate_limits` (researcher-01's test with a
  fake API; the documentation says the same). Not tested by us: a real subscription.
- **Lab, with a fake API, fake key and a folder of its own:**
  - `--settings` with a `statusLine` replaces the user's `statusLine` and the project's.
  - `refreshInterval` (seconds, 1 or more) runs the command while the session is idle: 3 s gave one run
    per 3 s, 1 s gave one run per second. Without it the command runs once at the start of an idle session.
  - A `PostToolBatch` hook that prints `additionalContext` puts that text in the model's next request.
  - A `PostToolBatch` hook that prints `{"decision":"block"}`, or `{"continue":false}`, ends the turn
    before the next request to the model.
  - A user's `"disableAllHooks": true` turns off a hook that comes in `--settings`; adding
    `"disableAllHooks": false` to the same `--settings` keeps it on, also against the project's.
- **The rein cannot send text into a session.** `SessionHost` starts, stops, probes and attaches
  (`src/team/host.ts`); members talk to each other with the agents' own `SendMessage`. The rein only
  starts a session with an opening note (`MemberEvent`, `src/team/member.ts`). Every Claude of the team,
  the lead's and the members', starts through `launch()` (`src/launch.ts`), and its process stays alive for
  as long as that Claude, with a free event loop (`src/launch.ts:102` uses an asynchronous `spawn`). The
  members' run in tmux sessions of the rein; the lead's runs in the user's own terminal.
- **The spend is fast.** In this team's own transcripts (list prices, researcher-01): median 0.27 USD per
  minute of team activity, 90th percentile 0.90, best 10 minutes 1.00 USD per minute. How many points of
  the quota that is, is not public.

## Requirements and quality attributes

- **Safety.** After the stop, the team spends at most one model call per member and per message it still
  receives. Meter, flag and hook do not depend on the lead being alive. Only the hard brake and the
  return of closed members need the lead's process.
- **Reaction time.** Meter file written to flag written: 15 s at most. A response to the flag in a team
  that is idle: 45 s at most (`refreshInterval` 30 s plus the tick). In a busy team the meter file is
  rewritten at each response. Flag written to the member's stop: the member's next tool batch.
- **No surprise.** A team without a limit is not changed: no status line, no hook, no file.
- **Credentials.** No key, token or address is read, copied or shown by this feature. The rule of ADR 0012
  about addresses and credentials is not touched.
- **Member text is data.** Nothing a member writes reaches another agent, a tmux format or a hook text.
- **The user's status line is not lost.**
- **Small steps.** The first delivery only measures and warns.

## Decision

### 1. The limit is a team option, off by default

`options.quota` in the run record (a new optional field: no new record version, ADR 0001) is what the user
chose. What the rein found and did is kept apart, in `quotaState` (decision 3).

| Field | Meaning | Default |
|---|---|---|
| `limits` | The limit of each window, in % (1 to 99): `5h`, `7d` and `spend` (a gateway's; not built, decision 8). A window with no limit is not watched. | none |
| `margins` | Points below a limit for the three steps: `[warn, checkpoint, stop]`. One list for every window, and a list for a window of its own. | `[10, 5, 2]` |
| `usd` | A ceiling in dollars for the run, for accounts without a quota (not built, decision 8). | none |
| `resume` | `auto` or `manual` (decision 6). | `auto` |
| `maxResumes` | Automatic resumes in a row, until the user acts. | `2` |
| `maxWaitHours` | The longest wait for a reset that `auto` accepts. | `6` |

On the command line: `--quota 5h=80,7d=60` gives each window its limit, and `--quota 80` gives all three the
same one (a window the account does not report is never read). `--margins 10,5,2` is for every window, and
`--margins 7d=15,8,3` for one (it can be given more than once).

These are fixed, not options: the tick of 15 s, the meter's `refreshInterval` of 30 s, a reading's age of 10
minutes, the hard brake's 2 minutes, 30 minutes between automatic resumes, 2 s for the user's status line
command, 4 KB read from any file of the team's, 500 characters of a checkpoint shown, 5 MB of samples.

- Each window has its own limit and its own margins. The 5-hour window has its limit, and the 7-day window
  another, and the two are not summed. A reset of the 7-day window can be days away, so `maxWaitHours` keeps
  `auto` from waiting for it without the user.
- Levels are `ok`, `warn`, `checkpoint`, `stopped`. Each window gets one from its own limit and margins (a
  value at or above `limit − margin` is in that level), and the team's level is the highest of the windows.
  Two more states are set by the tick, not by numbers: `checkpointed` (`checkpoint` once every member has
  saved, decision 4) and `resuming` (decision 6); the hook allows both, as it allows `ok`. The margins must be
  strictly decreasing (5, 5, 2 is a usage error), the stop margin at least 0, and `limit − margins[0]` at
  least 1 for every window (limit 5 with 10, 5, 2 is a usage error, not a team that starts stopped). `usd` is
  one more window of its own (not built, decision 8), so the highest level still wins.
- The pure function `quotaLevel` is the only place that turns numbers into a level, in `src/shared/quota.ts`
  (copied into the hub, ADR 0001). Every time in it is milliseconds. The meter converts the status line's
  `resets_at`, in seconds, when it writes (the hub does the same in `register.tsx:111`).
- A new limit counts at once; the limits and the margins of each window can change while the team runs
  (decision 7).

### 2. The meter is a status line the rein sets in each member's `--settings`

Only when `options.quota` has a limit or a ceiling when the session opens. A script,
`dist/hooks/quota-meter.js` (node only, as `lead-guard.js`), runs as the member's `statusLine` with
`refreshInterval` 30. The command line carries the absolute, quoted paths of the run folder and the member's
name, not an environment variable (decision 5).

1. It reads the JSON on stdin and writes `<run>/quota/<member>.json` atomically (write, then rename):
   `at`, `session` (Claude's session id), `fiveHour`, `sevenDay` (`pct`, `resetsAt`), `spend` (the
   gateway's, when there is one) and `costUsd`. Only finite numbers, a `session` that matches a fixed
   pattern, and at most 4 KB. It never copies the rest of the JSON, which has the transcript path and the
   folder. When anything is wrong it prints a fixed text and never echoes its input or the error.
2. It prints the line the user sees. If the team's Claude Code folder has its own `statusLine`
   (`settings.json` there), the script runs that command with the same stdin and prints its output. The
   command gets 2 s; after that the script kills its whole process group. The command runs with the
   session's environment, as it would without rein. If there is none, the script prints a short line:
   `quota 5h 62/80 · 7d 31/60` (the percentage, then its limit).
3. A project's own `statusLine` is not run by the script. The rein must not run a command from the
   repository outside Claude Code's trust check, and `--settings` replaces it anyway. The start says so
   once ("the project's status line is off while the quota limit is on").

**What the team's quota is.** For each window, the highest `pct` among the readings of the last 10 minutes
whose `resetsAt` is still in the future. The account is the same for all members, and the highest value
is the safe one: a meter file that a member rewrites to show 0% does not count, and one that shows a high
number only stops the team, which the user sees. A reading older than 10 minutes is missing, and a missing
reading never lowers a level (decision 3). A window whose `resetsAt` has passed leaves the JSON until a
response comes. The meter files have the same limit as the flag: a member can write them (decision 5), so
the rein ignores a file that is not a regular file or that fails the checks above, and says so to the user.

### 3. Every rein process of the team watches; none of them is special

`launch()` (`src/launch.ts`) is where rein starts Claude for the lead (`rein team`, `rein team resume`) and
for each member (`rein team member`). It gets one optional hook, `tick`, that runs every 15 s while Claude
runs (a timer that does not keep the process alive). It is installed only when `options.quota` has a limit or
a ceiling at the moment the session opens, as the meter and the hook are: a team without a limit gets no
timer, no file and no setting. The lead's process and every member's process have it. The lead has no
`rein team member` process: its process is the terminal's. A team started without a limit that gets one
later needs `refresh` to open its sessions again (decision 9). A tick:

1. Reads the run record and the members' meter files, each with one safe read: opened with `O_NOFOLLOW` and
   `O_NONBLOCK`, accepted only if `fstat` says a regular file, at most 4 KB. A named pipe or a link in the
   place of a file is ignored and shown to the user. The whole tick is inside a `try/catch`; a failure is
   logged to the user. Each process rewrites `<run>/quota/watch/<name>` at every tick (a time, nothing
   else), not the record, which is written only when something changes. `rein team status` shows a watcher
   whose file is older than 60 s. The `watch/` files are read with the same safe read, and a content that
   is not a time is ignored.
2. Computes the level with `quotaLevel` and writes it in `quotaState` of the record, under the run's lock:
   `level`, `since`, `reason`, `windows` (per window: `5h`, `7d`, `spend`, `usd`: its level, its `resetsAt`
   and the limit it had), `resumes`, `lastResumeAt`
   and `checkpoints`. The write is idempotent and a level only moves by these rules:
   - **Up**, by a fresh reading: each window has its own level, from its own limit and margins, and the
     team's level is the highest of them. Two watchers that read at the same moment reach the same level when
     the same files are there, and a later reading moves both up.
   - **Down**, in two ways. A `warn` level goes down by the numbers (a window that passed its `resetsAt`
     reads as new). A held level (`checkpoint`, `checkpointed`, `stopped`) does not go down by itself, not
     even at a reset: a window that passed its `resetsAt` is only "released", and the team leaves the held
     level through `resuming` (decision 6, five conditions) or by `--continue`, both of which wake the
     members. A change of a window's limit or margins that lowers the level counts as `--continue`. Never
     because a reading is old or missing, so a stopped team does not come back because a member stopped
     answering. The next reading after `resuming` sets the level, with the released windows read as new.
     A window's reset time is the farthest one the fresh readings name for that window: one a whole window
     past that of the highest share is the next window's, and one farther ahead than the window lasts is not
     kept. A held window keeps the time it got, or takes the first that can be one when it has none, so its
     resume waits for that reset even when the next window's first answer arrives before this clock reaches it
     (2026-12-24). A member can write a meter file. The cost that remains: a false earlier time that is the
     only fresh reading at the moment the level is reached frees the team early and spends one automatic
     resume, and the next readings stop it again.
3. Acts (decisions 4 to 6). A member's process acts on its own member only and never sends anything to
   another member's session. The lead's process is the only one that closes a member's session (the hard
   brake) and brings members back (decision 6).
4. Rewrites `<run>/quota/state.json`, the flag the hooks read, from the record (decision 5).

When no rein process of the team is up, nothing watches. A team that the user stopped, or that a reboot
ended, does not resume by itself: `rein team resume` is the way back, and it reads `quotaState` first and
tells the user the level and what to do. A lead left open after `rein team stop` is still freed at the reset:
the level goes down, nothing is started or woken, and the stop mark stays, also when the stop lands while
members are being brought back.

### 4. The steps, and who does what

| Level | The rein | The members |
|---|---|---|
| `warn` | Tells the user once (below), with the window and its limit. | Nothing. |
| `checkpoint` | Same notice, with the members still without a checkpoint. | The hook gives each member a note (once per level): finish the step, save the work (commit on its branch, ADR 0005), write `<run>/quota/checkpoints/<member>.md` (done, next step, branch and commit), then wait. |
| `checkpointed` | Notice: the work is saved, and the team stays idle until the reset or `--continue`. | Nothing: the hook allows. |
| `stopped` | Notice with the reset time and what the user can do (decision 7). | The hook ends the turn at the next tool batch. The lead's reason also asks it to tell the user in one line. |

- **The notice to the user** says which window (`5h` or `7d`) and its percentage and limit. It has three
  places, all with fixed text and numbers made by the rein:
  `rein team status`, a line in the hub, and the lead's chat (the lead's hook note asks it to say so). When
  the lead's process starts inside tmux, it records `$TMUX` and `$TMUX_PANE` in the record, and the notice
  also goes to that pane with `tmux -S <socket> display-message -t <pane>`. That is the only tmux text. The
  lead does not run in a tmux session of the rein, so without those two values there is no pane message.
  The pane and the socket are checked (an absolute socket path, a pane like `%12`) before use.
- **A member's text never goes to tmux.** `display-message` expands `#(command)` and `#{…}` (tested by
  security-01: `#(touch …)` ran), so the pane message has fixed text and numbers only, and every `#` is
  doubled anyway. A checkpoint's text is shown only by `rein team status` and the hub, cut at 500
  characters, with control characters (C0 and C1) and the Unicode direction controls (U+202A to U+202E,
  U+2066 to U+2069) removed.
- **Checking a checkpoint.** A member is checkpointed when its file exists, is a regular file, is newer than
  the level's `since`, and the member's live state is `idle`. A member that is idle when the level starts
  has nothing to save and counts as checkpointed. The rein shows checkpoints; it never reads them into an
  agent's context.
- **From `checkpoint` to `checkpointed`.** When every member is checkpointed, the tick sets `checkpointed`. It
  is not a stop: the hook still allows, and the stop stays at the window's limit − 2 as the user chose. It
  exists because a team whose work is saved is idle and spends nothing, and without a name for it nobody would
  wake the team on a reset, or by `--continue`, for days. Auto-resume (decision 6) and `--continue` accept
  `checkpointed` as they accept `stopped`. The level goes up to `stopped` at the stop margin, as always.
- **The panel message** uses `$TMUX` and `$TMUX_PANE`, which a member could edit in the record. Before use the
  socket must be absolute, of type socket (`lstat`) and owned by the user, and the pane must match `%<number>`.
- **A forged reading that looks valid** (99% and a `resetsAt` in the future, rewritten every minute) can keep a
  team stopped. The notice for a stop says which member's file and which window gave the highest value, and
  how old the reading is, so the user finds the odd file. This is only for a hostile agent.
- **The hook note is fixed text,** compiled into the hook, per level and per language (decision 5).
- **A hard brake.** Two minutes after `stopped`, the lead's process stops the session of a member still
  busy (`host.stop`), as the hook did not end its turn (a long tool, say). The conversation stays and
  resume starts it again (ADR 0002). Without the lead's process there is no brake: the hook is the
  enforcement and the brake a second layer. Closing the session of a stuck member on opencode does not end it: the brake
  then ends what it left (ADR 0021, section 1).
- **Margins.** A reading comes from the last response, and the flag takes effect at the next tool batch. If
  one tool batch lasts a minute and the team spends 1 USD per minute, and if 1 USD is one point of the
  window (not known), then 2 points are about one minute. This is an assumption, not a measure. The first
  delivery records numbers (decision 9), and the stop delivery adds a rule against fast climbs: the level
  counts `pct + slope × 120 s`, the slope from the last five minutes of readings. The margins stay the
  user's to change. The slope is that of one session's number, from a change the watcher saw: an idle session
  writes an old number again with a new time, so a higher number from another session, or the first one
  after a rest, is not a climb (2026-12-24: read as one, it stopped a team at 55% of a limit of 77). The
  cost: a session whose number changed only once in the last five minutes shows no climb, so a fast climb
  spread over sessions that answer rarely is seen late; the stop margin covers that case.

### 5. The flag and the hook

- `<run>/quota/state.json` holds the `level` (one of the four words), `since`, `until` (the reset time when
  known) and numbers. It holds no text. The record is the truth; the file is a copy that every watcher
  rewrites on each tick when it differs. When it was deleted or edited, the rewrite writes `tampered` in
  `quotaState` so the user sees it. The rewrite looks at what is there first (`lstat`): over a regular file it
  uses the atomic `rename`, so the hook never sees "missing" between a delete and a write; if a folder or a
  link is there, it removes that (`rmSync` recursive, the link and not its target) and writes the file,
  because `rename` over a folder would fail for good. `<run>/quota` itself must be a real folder (`lstat`); if
  it is not, the rein does not write there and tells the user. This is a safety net against a confused agent,
  not a barrier against a hostile one that shares the user's account.
- `dist/hooks/quota-guard.js` is a `PostToolBatch` hook in every member's and the lead's `--settings`. Its
  command line carries the absolute, quoted path of the flag and the member's name, and the `--settings`
  also sets them in `env`, which wins over the project's (as for telemetry in the tests of ADR 0012). A
  `REIN_QUOTA_STATE` set by a project cannot send the hook to a path with no file. The hook reads the flag
  with the same safe read as the watchers and:
  - missing, or level `ok` or `warn`: allows;
  - `checkpoint`: allows and prints `additionalContext` once per member and level (a marker in
    `<run>/quota/seen/`);
  - `stopped`: prints `{"decision":"block","reason":"…"}`;
  - unreadable or invalid: allows, and the watcher repairs the file within 15 s. A broken file must not lock
    a team that is under the limit.
- **The hook's texts live in the hook,** per level and per language. The file gives only the level, from a
  closed list, and validated numbers. The checkpoint path in the note is built from the member's name, not
  read from the file. Nothing a member can write reaches another agent through the hook.
- **`disableAllHooks`.** A user's `"disableAllHooks": true` turns off a hook that comes in `--settings`
  (tested). Setting it to false in our `--settings` would also turn on the hooks of a project that the user
  had switched off, with no notice. So the rein does not override it: with a limit on, `rein team` and
  `resume` stop with a message when any of those has `disableAllHooks: true` ("your settings turn all hooks
  off; the quota limit needs them"). The check reads the user's `settings.json`, the project's `settings.json`
  and `settings.local.json`, and the managed settings file. The same check stops with its own message
  for `allowManagedHooksOnly: true` in the managed file, which can make Claude Code ignore a hook from
  `--settings` (not tested: it needs a file in `/etc`; if the lab shows the hook still runs, the rule
  goes). A member that changes `disableAllHooks` later turns the guard
  off: the same limit as the flag.
- The members' `--settings` deny `Edit` and `Write` on `state.json`, the meter files, `watch/` and `seen/` one
  by one, and leave `checkpoints/` out, since a deny wins over an allow and the member must write its
  checkpoint. A `Bash` command can still write there; the rewrite and the checks above cover that. They also
  deny `Bash(rein team quota*)` (decision 7).
- One hook and one flag serve any decider. The turns-per-hour limit, still undecided, would be another
  `reason` in the same state, with the same stop, wake and resume. This ADR does not decide that limit.

### 6. Resuming

- **By the user, at once.** `rein team quota <run> --continue`, and the menu entry. It wakes the members and
  resets `resumes` to 0. From `stopped` it needs every window below its own `checkpoint` line (the same count
  as the rule 1 below, with the limits as they are now); if one is not, it refuses and names it (raise that
  limit first: `--limit 7d=70 --continue`), and the level goes to the one the numbers give. From
  `checkpoint` or `checkpointed` it wakes the members and the level stays `checkpointed`: the team works on,
  the hook allows, no new checkpoint note is given, and the level goes to `stopped` at the stop margin of
  the window, as always.
- **By the rein, when the window resets** (`resume: auto`). The lead's process resumes the team when all of the
  conditions below hold. A member's process does it when the lead's is not looking, that is, it left no mark
  in the last minute: it is gone, or it was opened before the team had a limit and so never watched
  (2026-12-24).
  1. every window that caused the stop has passed its `resetsAt`. A window "caused" it when its own level is
     `checkpoint` or higher; a window at `warn` or `ok` does not hold the team. So with 80% on `5h` and 60%
     on `7d`, a team stopped by `5h` comes back at the 5-hour reset if `7d` is below its checkpoint line,
     and a team held by `7d` stays stopped until that reset or the user's `--continue`;
  2. the wait, from the stop to the latest of those `resetsAt`, was at most `maxWaitHours`. This is known at
     the stop, and the notice says "will resume at 14:10" or "stays stopped: the reset is in 3 days";
  3. `resumes` is below `maxResumes`;
  4. the last automatic resume was more than 30 minutes ago (a team that spends a fresh window in minutes
     needs the user);
  5. a rein process of the team is up and looks: the lead's or, when the lead's does not look, a member's. A lead
     that never watched counts as absent, as one whose last mark is old does (2026-12-24).
  If any fails, the team stays in its held level (`stopped`, `checkpointed` or `checkpoint`), the hook goes on
  as that level says, and the notice says which condition failed. What the user sees at a reset that does
  not resume the team: `rein team status` and the hub show the window as "reset at 14:10, team still
  stopped: manual resume" (or: two resumes done; under 30 minutes since the last; wait over 6 h), and the
  pane message says the same once. When every condition holds and still no process resumed it, `rein team
  status` and `rein team quota` say so and give the `--continue` command. Nothing frees the team in silence:
  only the user's `--continue` (or `--off`, which acts as `--continue`) does. The first watcher to move
  `quotaState` from `checkpoint`, `checkpointed` or `stopped` to `resuming` under the lock does it; the others see it. In `resuming` the
  hook allows, and the next reading sets the level.
- **Safeguards.** The user is told at the stop (what will happen and when), and again at the resume. `resumes`
  counts up on each automatic resume and goes back to 0 only by an action of the user (`--continue`, a new
  limit, `--resume`). `--resume manual` and `--off` turn the automation off at any time, also while it waits.
  The first reading after a reset is not trusted as zero: when it arrives, the levels apply at once, and a
  team that is still high stops again (and counts the resume). The resume is on by default (the user's
  choice) and `--resume manual` turns it off.
- **Bringing members back.** Members whose session was closed (the hard brake, a reboot of one session) are
  started by the lead's process with the same steps `rein team resume` runs for members that are down
  (`planResume`, `planResumeSteps`, `src/team/resume.ts`), in the record's values, without the questions of
  ADR 0012 (account, network). If resume would ask one, the automatic resume does not start that member and
  tells the user to run `rein team resume`. The lead's process does this at its next look after an automatic
  resume, its own or one a member's process made while it was not looking. Without it nobody starts closed
  members: the member that resumed names them in its notice, and the user's `rein team resume` does it
  (2026-12-24).
- **Waking a member.** A stopped member is idle, and an idle session runs nothing. Each member's own process
  starts its turn with a new optional method, `SessionHost.send?(id, text): boolean`, like `stopIfExited?`:
  a host that does not have it answers "no" and the notice tells the user to run `--continue` where it
  works. The tmux host sends with the exact target (`=name`, as `tmux.ts` does), the text first
  (`send-keys -l -- text`) and `Enter` in a second call, once `capture-pane` shows the text in the input box:
  an Enter that arrives together with a text this long is taken for a line break of a paste, and nothing is
  sent (Claude Code 2.1.358, 2026-12-25). A member counts as woken only when the box is empty again; else it is
  named as not woken, and the next try presses only Enter. It types only after these checks, the last one just
  before the text:
  1. the member's live state is `idle`;
  2. `capture-pane` shows an empty input box (a draft or a question on screen means do not send);
  3. the user's `editorMode` is not `vim` (letters would be commands);
  4. the call comes from that member's own process, not from another's. This is the code's own statement,
     not a barrier: an agent can forge it. It is an extra layer, and checks 1 to 3 are the ones that count.

  If a check fails, the rein does not send and tells the user. The text is fixed ("The team may work again.
  If you wrote a checkpoint, read it. Then continue."). Typing is the fallback: before delivery 2,
  the lab looks for a way to hand a prompt to an idle session that does not type. The lead is not woken by
  the rein (it is in the user's terminal, and the rein does not type there): a member's message wakes it,
  and the notice tells the user.

### 7. What the user can do while stopped

`rein team quota <run>` shows level, each window with its percentage, limit and reset time, resumes left and
checkpoints. `--limit 5h=70` changes one window's limit and `--limit 70` all of them; `--margins a,b,c` (or
`--margins 7d=a,b,c`), `--resume auto|manual`, `--max-resumes N`, `--max-wait-hours N`, `--usd N` (not
built, decision 8), `--off` change the option (the watchers read the record at each tick, so the change counts within 15 s) and
`--continue` resumes now. Everything that loosens the options is refused inside a Claude Code session and with
no terminal: `--continue`; a higher `--limit` for any window, and a limit taken away from a window (`--limit
7d=`, or a `--quota` without it), which stops watching it; `--margins` that rise; a higher `--usd`,
`--max-resumes` or `--max-wait-hours`, and any later field of `options.quota` that raises what the team may
spend; `--off`; `--resume auto`. A lower value is allowed anywhere. The refusal is in the function that writes
`options.quota`, not in the command's arguments, so the menu and a saved team file (ADR 0010) cannot go around
it. The refusal is for changing the options of a run that exists. Creating a run (`rein team --quota 80`, or a
saved team with `quota`) sets the first values, is not loosening, and works inside a session and with no
terminal too (a script or a pipeline creates teams without one). This follows ADR 0012 for `resume` ("inside a
session" is `CLAUDECODE`, which a project cannot hide: `insideSession`, `src/connection.ts`). A stopped agent
that reads "run `--continue`" must not be able to run it. The user runs them in a terminal, or by the menu.
The rein tells the user so in the stop notice and in the docs: the `!` shortcut of the lead's session does not
work for these commands, so the user loosens a limit from another terminal. Commands that tighten (a lower
limit, `--resume manual`) work anywhere. Members' `--settings` also deny `Bash(rein team quota*)` as a second
layer. `env -u CLAUDECODE` goes around the first one, and `script -qc` gives a false terminal to an agent:
this stops a confused agent, not a hostile one that has the user's account.

**Added 2026-12-27.** On a team held at the checkpoint or stop level, a change of a limit or a margin is refused
where loosening is, a tighter one too. A held level stays only under the limit and margins it was reached under
(decision 3), so with no fresh reading a lower limit dropped it, and the next look woke the team with no person
involved. A person's change that drops a held level still frees the team and wakes it.

### 8. Accounts without a quota

**Not built yet (2026-12-24).** The meter reads `cost.total_cost_usd` and writes the team's sum in the samples
file (decision 9), but neither the `usd` ceiling nor the `spend` window exists: `limits` takes `5h` and `7d`
only. This is what keeps the ADR `partial`; it is delivery 4 of the plan. The dollars in detail, with members on
opencode: the note of 2026-12-26 at the end.

The meter has no `rate_limits` for an API key, a gateway or a cloud provider. Two sources, none of which
needs a key:

- **Dollars.** `usd` is a ceiling for the run. The team's spend is the sum, over every Claude session id seen
  in the meter files, of the highest `cost.total_cost_usd` seen for it (the status line resets that number
  with `/clear`, so the maximum per session id is kept; removed members' ids stay). It is an estimate at list
  prices, as the hub's (`mods/rein-hub/hooks/format.ts`). It is a window named `usd` whose limit is the
  ceiling itself (100%), with the same margins in % of it. There is no reset, so a stop on dollars is only
  lifted by the user: `--usd` higher and `--continue`.
- **The gateway's own limit.** Behind a Claude apps gateway with a limit, the JSON has
  `rate_limits.spend_limit.used_percentage` and `resets_at`. It is a window named `spend`, with its own limit
  (`--quota spend=80`, or the one `--quota 80` gives) and the same steps. When its period resets, `auto`
  applies as for the others.
- **Not done:** asking a gateway (LiteLLM's `/key/info`, say) for the budget. It needs the key and the
  gateway's address, and an address may come from the repository (ADR 0012). The status line already has what
  Claude Code got by its own account.

If a team has a `limit` but no reading arrives for 10 minutes (an API-key account, a window missing), the
notice says "no quota reading" once, and the team keeps running. A limit that never measures is shown, not
guessed.

### 9. Where it is set, and what the hub shows

- `rein team … --quota 5h=80,7d=60` (a limit per window; `--quota 80` gives every window the same one), with
  `--quota-usd`, `--quota-margins 10,5,2` (or `7d=15,8,3`) and `--quota-resume auto|manual`; a step in the
  menu of a new team that asks for the limit of each window; the same fields in a saved team file (ADR 0010).
  They go to `options.quota` through `createRun`.
- A running team: `rein team quota` (decision 7), with an entry in the menu. A team started without a limit
  has no meter, so setting one says "restart the sessions to measure" and offers `refresh`. A team that
  has a meter takes a new limit within 15 s.
- The hub: `HubSnapshot.quota?` with level, windows (each with its percentage, limit and reset time) and the
  checkpoint list. The band and the table show the level, and the existing "5h 44% · 7d 37%" part gets each
  window's limit ("5h 44/80% · 7d 37/60%"); a stopped team shows a line with the
  reset time, and one still held after it the recorded reason (2026-12-24). The hub reads the state; it decides
  nothing.
- **Calibration.** While a limit is set, the meter appends to `quota-samples.jsonl` in the rein's state
  folder, once per change: time, window, percentage, `resetsAt`, and the team's summed dollars. Numbers
  only, no names, paths or addresses, cut at 5 MB. After a few days of use, researcher-01 can fit points of
  the window per dollar, and the margins and the climb rule (decision 4) can be set from data. The rein does
  not convert dollars to percent; the account's own percentage is what it acts on.
- **Until there are data**, the defaults are the user's 10, 5 and 2, the climb rule in the stop delivery,
  and the hard brake. A user who runs a team of many members at once can raise the margins.

## Alternatives considered

- **The meter in the hub only.** It dies with the lead, refreshes only on the lead's own turns, and cannot
  act on members. It stays as the display.
- **A reading and a stop made only by messages** ("please stop at a checkpoint"). It depends on obedience and
  on the lead being alive. The hook is the enforcement; the note is a request.
- **A new background process (a daemon) for the whole team.** One more thing to start, stop, find and
  update, and it would need its own place to live between runs. The members' processes already live as long
  as the sessions, and the decision is the same function in each.
- **Stopping the sessions at the stop level** (`rein team stop`, then `resume`). It is simpler and spends
  nothing, and needs no hook, flag or typed text. The user chose the flag and the hook, and it keeps the
  conversation, the open dialogs and the warm part of the cache. It stays as the hard brake, and as an open
  question (below).
- **`UserPromptSubmit` with block.** It drops messages from other sessions without telling the sender (tested
  by researcher-01).
- **`permissions.deny` alone.** Claude keeps asking for tools and every call is denied: 663 calls in 25 s.
- **A `quota` read from the gateway with the user's key.** Breaks the rule of ADR 0012 and puts a key where
  the rein does not touch one.
- **Converting dollars to percent in the rein.** The relation is not public and changes with the plan. The
  rein acts on the percentage the account reports.

## Consequences

- **Easier:** the user sets a ceiling once and can leave. Every member saves its state before the stop. The
  same hook and flag serve the turns limit later.
- **Harder:**
  - A status line script and a hook in every member's `--settings`; a project's status line is replaced
    while the limit is on, and a user who turned all hooks off must turn the limit off or the setting on.
  - `launch()` gets a timer (`tick`), and `SessionHost` an optional `send?`: a keystroke path into a
    session, guarded by four checks and a fixed text.
  - The commands that loosen the limit do not work from inside a session, the user's `!` shortcut in the
    lead included: the user runs them in another terminal or by the menu.
  - A stopped member that receives a message still makes one or two model calls before the hook ends its turn.
  - The reading is one response old; an idle team shows its last number until `refreshInterval` runs, and
    the number itself does not change without a response.
- **One-way decisions:**
  - The field names `options.quota` and `quotaState` in the record. An older rein ignores them, and the
    team runs there without a limit.
  - `SessionHost.send?` in the host interface. A host that is not tmux (ADR 0002) leaves it out.
  - The `<run>/quota/` layout and the `LaunchHooks.tick` hook.
- **Not covered:** a member running outside rein; an account used in other places that spends the quota
  in the meantime (the meter sees it, but late); a hostile agent that has the user's account: it can rewrite
  the flag and the meter files faster than 15 s, run `env -u CLAUDECODE rein team quota --continue` (with
  `script -qc` for a terminal), or change
  `disableAllHooks`. The rein stops a confused agent and shows the rest to the user; it is not a barrier.

## Implementation plan

Each delivery goes to production alone. The files are in `src/` unless a path says otherwise; every text
is in both languages (`src/menu-texts.ts`, `blocks/<lang>/`) and the docs in `docs/en` and `docs/pt-BR` go
in the same commit (`teams.md`, `team-lifecycle.md`, `hub.md`). Tests are in `tests/`, mirroring `src/`.

1. **Measure and warn** (no hook, no stop). The author is developer-01.
   - **Files.**
     - New: `shared/quota.ts` (`quotaLevel`, the window and state types, the parsing of `--quota 5h=80,7d=60`
       and of the margins; milliseconds); `hooks/quota-meter.ts` (the status line script, built with the other
       hooks); `team/quota.ts` (the tick, the safe read, the notices, `rein team quota`); `team/quota-files.ts`
       (the meter, `watch/` and flag files: safe read, atomic write, repair).
     - Changed: `shared/run-record.ts` (`options.quota`, `quotaState`, no new record version);
       `launch.ts` (`LaunchHooks.tick`); `team/session-args.ts` and `team/lead-settings.ts` (the meter's
       `statusLine` and `refreshInterval`, only with a limit); `team/args.ts`, `team/start.ts`, `team/menu.ts`,
       `team/definition.ts` (the option, the menu step, the saved team); `team/commands.ts` (`status` shows
       level, windows and silent watchers); `team/resume.ts` (reads `quotaState` and tells the user);
       `menu-texts.ts`; `mods/rein-hub/hooks/data.ts`, `table.ts`, `format.ts` and `types/index.d.ts` (a quota
       line; the hub reads `src/shared/quota.ts` through the generated copy: never edit
       `mods/rein-hub/shared/`).
   - **Tests.**
     - `tests/team/quota-level.test.ts` (there is no `tests/shared/`): the user's example (80 gives 70, 75,
       78) and a limit per window (80 and 60); the highest window wins; margins rules (strictly decreasing,
       `limit − margins[0] ≥ 1`); a stale, missing or forged reading never lowers a level; the highest `pct`
       of fresh readings wins; seconds from the status line become milliseconds.
     - `tests/hooks/quota-meter.test.ts`: a fake stdin gives only numbers in the file; invalid input prints a
       fixed text; the user's status line is chained, killed with its process group after 2 s, and the
       project's is never run.
     - `tests/team/quota.test.ts`: a tick moves a team through `ok`, `warn` and `checkpoint` with fake
       readings; two ticks at once write the same level; a named pipe, a link and a folder in place of a
       meter or `watch/` file are ignored and shown; no watcher for 60 s is shown; a team without a limit
       has no timer, file, hook or setting; the function that writes `options.quota`, called
       directly, refuses `--continue`, a higher `--limit`, a limit taken from a window, a higher
       `--max-resumes` or `--max-wait-hours`, and `--off` inside a session (`CLAUDECODE`) and without a
       terminal, also from the menu and a saved team file, and accepts a lower value; a `#(…)`
       in a checkpoint file does not reach the pane message and every `#` is doubled; the socket and pane
       checks.
     - Snapshots and the docs structure test (`tests/docs-structure.test.ts`).
   - **Verify.** `npm run typecheck`, `npm test`, `npm run build`. By hand, once, with a real subscription:
     `rate_limits` arrives in the meter file (nobody can produce it here).
2. **Checkpoint and stop.**
   - **Files.** New: `hooks/quota-guard.ts` (the `PostToolBatch` hook with its texts per level and language).
     Changed: `team/lead-settings.ts` and `team/session-args.ts` (the hook, its path on the command line and
     in `env`, the denies one by one, `Bash(rein team quota*)`); `team/quota.ts` (the flag copy and its
     repair, `checkpoint` to `checkpointed`, the climb rule, the hard brake in the lead's process, the
     refusal at the start for `disableAllHooks` and `allowManagedHooksOnly`); `team/host.ts` and
     `team/tmux-host.ts` (`send?`); `team/commands.ts` (`rein team quota --continue`).
   - **Tests.** The hook prints only its own text and nothing of the file; the hook with a project path
     swapped in `env` still reads the right flag; the command lines quote paths with a space, a single quote
     and `$(…)` (`'\''`); a link to a folder with files in place of `state.json` is removed and the files
     stay; a deleted flag comes back and is marked `tampered`; `send?` with the exact target and the checks
     (not `idle`, a draft on screen, `editorMode: vim`, another member's process: none sends); the climb
     rule; a start with `disableAllHooks: true` stops with its message.
   - **Verify in the lab** with the real Claude Code and the fake API: the hook stops a busy member at the
     next tool batch; an idle member is woken once; a `#(…)` in a checkpoint does nothing; look for a way to
     hand a prompt to an idle session that does not type; test `allowManagedHooksOnly` if a managed file is
     possible.
3. **Resume by itself.**
   - **Files.** `team/quota.ts` (the reset logic, `resuming`, `resumes`, `maxWaitHours` at the stop, the
     30-minute rule, the notices); `team/resume.ts` (closed members brought back by the lead's process with
     no questions); the menu and `rein team quota --resume`.
   - **Tests.** With a clock that moves: a stop by `5h` comes back at its reset; one by `7d` with a wait of
     more than 6 hours stays stopped, and one with exactly 6 hours resumes; at a reset that does not resume
     (`--resume manual`, two resumes done, under 30 minutes) the level does not fall, the hook still blocks
     and the notice names the reason; it resumes twice and then asks for the user; `--resume manual` and
     `--off` stop it while it waits; a missing reading does not lower a level; a resume that would ask a
     question starts no member and tells the user.
4. **Dollars and the gateway's limit** (not built yet; deliveries 1 to 3 are). `shared/quota.ts` and the meter
   (`spend`, `usd`, the sum of the highest `cost.total_cost_usd` per session id); tests with fake readings and a `/clear` that resets the
   cost.
5. **The turns limit** (a separate ADR) uses the flag and the hook of delivery 2.

## What reviewer and security should check

- The hook and the state: who can write `<run>/quota/`, what a member can do with the files, what the
  repair and `tampered` leave open, that the hook prints only its own text, and the 500-character cut with
  the control and direction characters removed.
- Everything a member writes that the rein shows: no member text in a tmux format, in a hook text or in
  another agent's context.
- `SessionHost.send?`: the four checks, the exact target, and what happens in a pane with a question open.
- No key, address or token in any argument, file or message of this feature; the meter file and the samples
  file hold numbers only.
- The status line chain: the user's command runs only from the team folder's `settings.json`, with a
  timeout, and its output is shown, not parsed.
- The 15-second tick across processes: two in the same tick; the lock, the idempotent write, and that a level
  only goes down by the rules of decision 3.
- The refusal of the loosening commands inside a session, and what it leaves for the user.

## Decided after review

The questions of the first versions, with the answers of the user (passed on by the lead):

- **Which windows count?** Two limits, one per window (80% for 5 hours and 60% for the week, say), each with
  its own margins. The user chose this explicitly ("two different limits") on 2026-12-15. The team's level is
  the highest, and a resume waits for every window that held the team.
- **Close the sessions after the checkpoints?** No. The flag and the hook are the way; the hard brake
  closes only the member that does not stop.
- **Automatic resume at a reset.** On by default, with the safeguards of decision 6, and the user can turn
  it off.
- **The project's status line.** Replaced while a limit is on, and the user is told once at the start.
- **The hard brake.** Two minutes after the stop, by the lead's process.
- **The samples file.** In the rein's state folder, numbers only; the user can delete it.
- **Waking an idle member by typing.** Yes, a fixed text, with the four checks, from its own process, until
  the lab finds a way that does not type.
- **A start with `disableAllHooks: true`** (or `allowManagedHooksOnly: true`). Stops with a message; the rein
  does not override the user's setting.
- **The loosening commands refuse inside a session.** Yes. It costs the lead's `!` shortcut: the user loosens
  a limit from another terminal or by the menu, and the stop notice and the docs say so.
- **`checkpointed` is not a stop.** A state the hook allows, which `--continue` and the automatic resume
  accept, with the stop at each window's limit − 2 still in force. It was put to the user on 2026-12-15, who
  kept what they asked for (stop at limit − 2) and raised no objection.
- **The pane message of the lead.** Yes when the lead's terminal is in tmux, fixed text only.

## Note (2026-12-22): native Windows

The `PostToolBatch` hooks run node without a shell (ADR 0004, note of the same day) and keep failing open.
A status line has no such form, so it has to read the same in Git Bash and in PowerShell: it starts with a
bare `node`, puts every other word in single quotes and writes `-` for an empty one. A path with a quote or
a control character stops the start of a team with a limit. Without Git Bash the user's own status line is
not chained, since the meter runs it with `sh`.

## Note (2026-12-26): the dollar limit in detail

Proposed, not built. It completes section 8 for a team that also has members on opencode (ADR 0021), which cost money
and which the first design did not count. The `usd` ceiling, its margins in % and "only the user lifts it" stay as accepted.
It is off by default and advanced (ADR 0025): a team without it gets no file and no setting, and at most the one line at the start ("The option" below).

**What it promises.** rein warns, then stops the team, near an amount **as rein can count it**. It is an estimate, not a bill,
and not a wall: the calls already running end and are paid. A hard cap is the provider's own spend limit, and the docs say so first.

### Where each number comes from

Tried on 2026-12-26 with Claude Code 2.1.358 and opencode 2.6.7, fake models and no network, except where a source is named.

| | Claude Code | opencode |
|---|---|---|
| The number | `cost.total_cost_usd` of the status line, which the meter already reads | `cost` of the session, which the supervisor already reads |
| Helper agents | Included | **Not included.** Each is a session of its own (`GET /api/session?parentID=`), so rein adds them, at every depth. Today's hub shows too little for such a member |
| Prices | List prices, unless the company sets `modelPricing`; "may differ from your actual bill" (its docs) | The prices opencode has for the model, by provider |
| A stop and a resume | The same session goes on from its amount, also after a kill | The amount is in its database (ADR 0021) |
| `/clear` | A new session id, from zero | Not tried |
| A model with no known price | **A number all the same**: an unknown name was charged at some other model's price | Zero, with tokens used |
| How sure | Good on Anthropic's API at list price; too high with a discount; no meaning for another company's model | Good when the provider's price is known and current; else unknown |

### What counts

1. **Each session keeps its highest amount,** in `<run>/quota/spend/<member>.json`: by session id, the dollars and one mark, `subscription`,
   `unpriced` or `unknown`. The meter writes it for a Claude session, the supervisor for an opencode one. The meter's own file holds one session, so without
   this a `/clear` would forget what was spent. The team's sum is over every file, removed members included. A spent dollar does not get
   old: the ten-minute rule of the readings does not apply to it. No amount counts for more than the largest ceiling.
   - **A file holds 1 MiB,** some ten thousand sessions. Near that it takes no new session and marks itself full, for good; the sum is then
     shown as incomplete, and the lead is told once: the member's new sessions are not counted, so the team can spend more than the ceiling.
     The team is not stopped for it. Older sessions are **not** folded into one total: rein cannot tell that a session is finished, and an id
     that comes back (a resumed Claude session, or one id in two members' files) would count twice.
   - Two status lines that write at once can lose the last amount until the next reading. That is accepted.
2. **A Claude session on a claude.ai account counts nothing.** Claude Code gives it a dollar amount too, which nobody pays. The sign is in the
   reading: `five_hour` or `seven_day` was seen in that session; the docs give them to Pro, Max and Ultra only. Use bought beyond the plan is not
   seen. **The sign comes only with an answer,** and a resumed session shows its old amount before that. So a session starts as `unknown` and does not count. It
   counts, whole, once its amount has risen and the reading after that still has no window. A sign that comes later takes the session out.
   When no session of the team counts, the user is told once that the limit has nothing to measure, and to use `--quota 5h=80`.
3. **A session with no known price does not count, and rein says so.** These are an opencode session with tokens and zero cost, and a Claude session
   on an OpenAI gateway (`sessionCostKnown`). The member works; the user is told once, by its name; every place that shows the sum
   adds a `+` ("$4.10+ of $20"), as the hub does today. Refusing it would shut out local models, which are free. rein asks for no price.
4. **A gateway with the Anthropic API counts** at Claude's list prices. For a model name that is not Claude's the number means little; the docs say so.
5. **The amount of a session never goes down,** and a held level does not fall by itself, whatever a file says. The sum falls only when a session turns out to be on an
   account; `--continue` then frees a team held by it. The `spend` files get the deny rules of the others: this stops an accident, not a
   member that set out to cheat (decision 5). An isolated opencode member cannot reach them.

### When it warns and stops

- **The same levels and margins:** with 20 dollars and 10, 5, 2, the warning is at 18, the checkpoint at 19 and the stop at 19.60. The climb
  rule (decision 4) is on the team's sum here; the amount a session has when first seen is not a climb.
- **It can pass the ceiling** by what the running calls cost: one for each busy session and helper agent. With a ceiling of a few dollars, 2% is less than
  one long call, so the docs advise wider margins (`usd=30,20,10`) below 10 dollars.
- **It stops the whole team,** Claude members on an account included: one level, one flag, and a team half stopped sends messages to
  nobody.
- **Claude sessions** stop as today, by the hook, with the two-minute brake.
- **opencode members** have no such hook. Their supervisor runs the same tick as every other process of the team (decision 3), which it does not do today, so a team of
  only opencode members with its lead closed is watched too. At each beat it acts on the level of the `usd` window, not on the team's: at the stop of
  `5h` or `7d` they go on, as ADR 0021 says.
  - `checkpoint`: one message of rein asks it to commit and stop. It asks a member with a session running, and one that starts a turn later in the
    same stretch; an idle one counts as saved. It writes no checkpoint file.
  - `stopped`: no message is delivered (they wait in rein's folder), and the supervisor interrupts **every session its server runs, again at each
    beat until none runs**. Once is not enough (tried): interrupting the member leaves its helper running, and interrupting the helper
    wakes the member for one more call. In the trial two rounds ended all, with one extra call. A first message (`kickOff`) waits too, for a member added or brought back during the stop.
  - The brake: the lead's process closes the member when its server still runs any session two minutes after `usd` itself reached the stop (`windows.usd.since`). The supervisor writes how many run in the member's
    state file, whose `running` is of the member's own session only. It comes back by ADR 0021, step 2a.
  - After `--continue` (`wakeAt`) its supervisor sends it one line when it was asked to save or its turn was cut: the limit was raised, look at where you stopped, go on. When that fails it writes `notWoken`, as for the others.
- **Money has no reset,** so nothing resumes by itself: `--limit usd=40 --continue`, by a person outside a session. `--limit usd=` with a number below the sum is
  refused with the sum. The held reason `spent` is new beside `manual`, `resumes`, `recent` and `wait`.
- **No reading:** today's rule looks at the two windows only (`fresh` in `lookAt`), and would tell a team with only `usd` that nothing is read. With `usd` the notice comes for a busy session that should count and has shown no amount for ten minutes.

### The option

`options.quota.usd`, a number of dollars from 1 to 100,000 with at most two decimals, alone or with `limits`. It is written as a window's limit is: `--quota usd=20` or
`--quota 5h=80,usd=20` at the start, `rein team quota <run> --limit usd=40`, `--limit usd=` to take it away, `--margins usd=30,20,10`, and the same field in a
saved team. A bare `--quota 80` still means the two windows only. In the menu it is the same quota field, not a new step.

**This replaces `--quota-usd` (section 9) and `--usd` (sections 7 and 8),** which were accepted and never built: one form is less to learn, and two options fewer.
Decided on 2026-12-27 by the lead of the team, on the architect's recommendation, under the user's standing rule that the lead applies the
team's recommendation on product choices and reports it. The user can still object: step 4 has not started.

**The start names it for an Anthropic API key only** (same day, same rule). A new team on such a key, with no limit, gets one line in the start summary with
`rein team quota --limit usd=20`, until a limit was set once. With a gateway or a cloud provider the list prices may mean little, so nothing is said.

Raising it, taking it away or smaller margins is a loosening, refused inside a session (decision 7). In `quotaState` it is `windows.usd`: limit
100, `pct`, `spent`, `ceiling`, and no `resetsAt`; a held level is kept while the ceiling is the same.

### Steps

Each fits one commit. The option comes last, so no version has a limit that does not stop everybody.

1. **Two faults of today, useful alone.** An opencode member's cost includes its helpers' (`team/opencode/watch.ts`, `supervisor.ts`). And with an
   opencode member a team at `checkpoint` never becomes `checkpointed`, since the watcher asks Claude Code how that member is: leave it out for `5h` and `7d`
   (`stretchOf` in `team/quota-watch.ts`). Verify: a session with a helper and a helper of that one; a mixed team whose Claude members have all saved.
2. **Count.** `shared/quota.ts` (`usd` in the options and the state, the sum, the marks), `hooks/quota-meter.ts`, `team/quota-files.ts` (the `spend`
   files and their deny rule in `team/quota.ts`), `team/opencode/supervisor.ts`. Verify: `/clear`, a resume, a removed member, an account session, one that is resumed with an old amount
   and shows its windows only after an answer, an unpriced one, a deleted file.
3. **Hold an opencode member.** `team/opencode/supervisor.ts`, `delivery.ts`, `api.ts` (the `interrupt` route), `team/tell.ts`, and the hub's `mail.ts` and `waits.ts`, which
   know only Claude's stop; `team/quota-watch.ts` (the tick in the supervisor, the brake, the wake) and `shared/agent-state.ts` (how many sessions run). Verify with the real opencode and the fake model: a helper that runs, two rounds, no request after; a message sent
   during the stop arrives after `--continue`; an interrupted member with no message goes on, and one that saved at the checkpoint; a closed lead; a member added during the stop makes no request; a stop of `5h` closes no opencode member. security-01 reads this one.
4. **The option and what the user sees.** `team/quota-flags.ts`, `args.ts`, `menu.ts`, `definition.ts`, `quota.ts`, `quota-watch.ts`, `quota-verdict.ts`, the texts in both
   languages, `mcp/view.ts`, the hub's `quota.ts`, and `docs/en` and `docs/pt-BR`.
   - **`normalizeQuota` has to carry `usd` first.** Until this step it drops the field on purpose, and only `quotaOf` keeps what a record holds. A new team
     (`run-factory.ts`), a saved one (`definition.ts`), the menu and `applyQuotaChange`, which `rein team quota` uses, all go through it: without that, a change of
     `5h` on a running team would take its ceiling away unseen. It takes `usd` with no window limit too, checks its range and its margins, and `quotaOf`
     then needs no copy of its own.

   Verify: `rein team quota <run> --limit 5h=70` keeps the ceiling, and so does a save and a start of a team that has one, with `usd` alone; the levels at 18, 19 and 19.60; a loosening refused in a session; a team without the option has the
   same settings and files as before.

The gateway's own limit (`spend`, section 8) stays accepted and unbuilt until somebody with such a gateway asks: nobody here can try it.

### Open questions

- Stop the whole team, or only the sessions that cost money? Proposed answer: the whole team.
- Let a member with no known price work? Proposed answer: yes, told once and with the `+`.
- What does `/new`, typed by a person on an opencode member's screen, do to the count? Proposed answer: developer tries it in step 2; if it is a session
  with no parent, the supervisor counts every session its server ran.

### As built (2026-12-27, step 4)

What differs from the text above, or completes it:

- **One rule for a person's change.** A higher amount, or none, that leaves nothing holding the team frees it and wakes it, with no `--continue`, as
  a higher window limit does. The command's answer says that the members go on, or that the team stays held and by how much.
- **`--limit usd=N` is refused when its stop line is at or under the sum**, not only when the amount is under it.
- **The margins of a new team** are `--quota-margins usd=30,20,10`; `--margins` is for a running team.
- **A claude.ai plan** is said at the start, by the account's label, when every session is on it. There is no later notice that no session counts.
- **The `+`** and the one notice by name are for a model with no known price and for a file that is full or cannot be read, not for `subscription` or `unknown`.
- **A change of the amount** reaches the meter, the deny rules and the opencode supervisors of a running team that had none only when the sessions restart.
- **The hub** draws `$4.10/$20` after the windows, and no reset time for a stop on dollars.
- **A session with no amount** (in place of "a busy session ... for ten minutes"). One that has had a turn, seen at work at a look or by the call counter
  of its hook, and has shown no amount 90 seconds after, is named: the sum gets the `+`, `rein team status` and `rein team quota` say
  "count incomplete" with the names, the lead's pane says it once per session, and the lead's hook tells the lead how many there are. It does
  not stop the team, and the name goes once an amount comes. Not seen: a turn with no tool call that begins and ends between two looks.
- **An amount that stops** (2026-12-27): the meter keeps the time it saved each session's cost, and the guard hook notes
  the session's own tool batches beside it (not a subagent's, which draws no status line). Two batches with no new amount,
  a minute on, name the member; one batch can follow an amount, when a tool runs long. A member on opencode is named when
  its process could not read or write the cost for three minutes. Only the same session's next amount clears the name
  (amounts add up within a session), and a removed member keeps it. The marks are in `quota/seen/`, which the sessions are
  denied: this catches faults, not a member that writes false numbers. Not seen: a turn with no tool call after the status
  line died, hooks and status line both off, a new session that never showed an amount beside an earlier one that did, and a
  member's process that hangs.
  A failed read of an opencode member counts only when a cost was still to be read, so closing an idle one leaves no mark. A member already told of as showing no amount is not told of again (told by name).
- **Margins with no limit** are refused by `rein team quota`, at the start and from a team file; a limit taken away takes its margins along.

## Note (2026-12-27): the start says how to set a limit

The limit stays off by default. A new team whose lead runs on a claude.ai plan, with no limit, gets one line in the start
summary with the command that sets one. rein keeps that a limit was ever set, for any team of the machine, in
`quota-limit-set.json` of its state folder, and the line is then not said again, even after `--off`.

A lead on an Anthropic API key gets the same line with `--limit usd=20` (decided above, "The option"). It goes by the account the
team recorded at its start, the Claude Code folder's: a gateway, a cloud provider, an Anthropic token and a profile get no line.
