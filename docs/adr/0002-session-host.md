---
id: "0002"
title: "`SessionHost`: where member sessions run"
status: accepted
implementation: done
date: 2026-12-10
related: ["0001", "0004", "0008"]
supersedes: []
superseded-by: null
refs: [".archive/plans/architecture-roadmap.md (steps 5, 7a and 7b)"]
---
# ADR 0002: `SessionHost`: where member sessions run

## Context

Team members run in detached tmux sessions, and tmux leaks into much more than one adapter:

- the run record stores `RunMember.tmux`;
- the coordinator's system prompt contains `tmux attach -t …` (`teamDescription`, the manual);
- member states (`starting`, `exited`) are tmux semantics (`remain-on-exit`, `pane_dead`);
- `src/team/launch.ts` and `src/team/commands.ts` call `hasSession`, `newDetachedSession`,
  `isPaneDead` and `killSession` directly;
- the tmux session name doubles as a lock: `new-session` fails with "duplicate session", which is how
  concurrent `add` and `resume` avoid starting a member twice.

IDEAS.md asks for members in Termix tabs and for teams in print mode (scripts, CI). Neither fits
without touching the domain code. Without tmux there are no teams at all.

## Decision

1. A port:

   ```ts
   export type HostProbe = 'running' | 'exited' | 'absent';
   export interface SessionHost {
     readonly kind: string;                         // 'tmux'
     /** Starts argv detached. 'exists' when a session with this id is already there: never a second one. */
     start(id: string, spec: { cwd: string; argv: string[]; env: Record<string, string> }): 'started' | 'exists';
     probe(id: string): HostProbe;
     stop(id: string): boolean;
     /** Opens the session in this terminal; returns the exit code. */
     attach(id: string): number;
     /** One line telling a person (or the coordinator) how to open it, e.g. `tmux attach -t rein-x`. */
     attachHint(id: string): string;
     /** The commands `start` runs, one argv per command, for --print-cmd. Must be exactly what start executes. */
     describeStart(id: string, spec: { cwd: string; argv: string[]; env: Record<string, string> }): string[][];
   }
   ```

   `TmuxHost` is the only implementation now, built from today's `src/team/tmux.ts` behaviour.
2. **The exclusivity contract lives on the port.** `start` must be atomic per id. tmux gets this from
   "duplicate session"; any future host must provide it too, or must not be offered. The orchestrator
   keeps relying on `'exists'`, as it does today.
3. **The domain speaks in `HostProbe`.** A member's state is derived from the record, Claude's live
   session and the probe: `running` without a live Claude session is `starting`, `exited` is `exited`,
   `absent` is `stopped`. The state names users see do not change.
4. **Record (additive, schema version stays 1, see ADR 0001).** `RunMember.host?: { kind: string; id:
   string }`. Readers use `hostOf(member) = member.host ?? { kind: 'tmux', id: member.tmux }`. While
   the kind is `tmux`, rein keeps writing `tmux` as well, so older rein versions can still stop, attach
   and resume a run started by a newer one. Dropping `tmux` would need schema version 2.
5. The kind is chosen per run, and every session of a run uses that one host. Only `tmux` exists, so
   this decision adds no flag or setting.
6. Text that tells someone how to open a member (`teamDescription`, `rein team status`, the start
   summary, the manual) comes from `attachHint`, not from hard-coded tmux strings.

## Alternatives considered

- **Keep tmux and run it inside a Termix tab:** cheap for Termix. It does nothing for print/CI or for
  portability, and tmux stays spread through the domain.
- **A rein daemon that supervises member processes:** covers every host and could also own a task
  board. It adds a long-lived process, IPC and a lifecycle of its own, with no current need (YAGNI).
  Nothing here rules it out later: it would be one more `SessionHost`.
- **Abstract only the commands and keep `RunMember.tmux`:** leaves the stored data tied to tmux, so
  every future host would need its own ad-hoc field.

## Consequences

- A Termix host, or a headless host for print/CI, becomes a new class plus a `kind` value. The domain
  and the orchestrator do not change.
- Tests can use a `FakeHost` instead of real tmux, which enables scenario tests of
  start/add/remove/resume/stop.
- `--print-cmd` and execution share `describeStart`/`start`, so they cannot diverge.
- **One-way:** the `host` field and the `start` exclusivity contract.
- The `tmux` field is kept as a mirror for now: a little redundancy in exchange for downgrade safety.

## Notes (2026-12-11)

- "Coordinator" in this ADR is the lead (renamed by ADR 0004).
- Decision 4 said dropping `tmux` "would need schema version 2". Version 2 and 3 were since used for
  other changes (ADR 0001, notes). ADR 0008 (accepted) drops `tmux` in version 4 and makes `host`
  required.
- The port in `src/team/host.ts` grew since this ADR: `check?`, `stopIfExited?` and `describeStop`,
  and `HostProbe` moved to `src/shared/host-probe.ts`. The decisions are unchanged.

## Note (2026-12-26)

The `tmux` mirror is gone, and `hostOf` with it: `host` is required, and readers use `member.host` (ADR 0008).

## Note (2026-12-29): which tmux server

A user can have more than one tmux server (`-L`, `-S`, `TMUX_TMPDIR`), and a command asks the one of the terminal it is typed in. Until
0.65.0, `rein team stop` typed in another one found no session, counted each as ended, and said that the team was stopped while it went on.

- **`TmuxHost` writes down the socket of the server it starts a session on,** one file for each session in rein's state folder
  (`src/team/tmux-server.ts`), and asks that server from then on, whatever terminal the command is typed in. A session that starts again
  does so there while the socket is there, else on the terminal's. `rein team prune` deletes the file with the team.
- **In the host, not in the run's record:** every use of a session goes through the host by the session's name, so no command has to know
  of servers, and a member that starts again elsewhere has its place right without a second write to the record.
- **The path is not trusted:** it is used only when it is a socket, no link, and the user's own. What closes a member or a lead is still the command its pane was started with. This contains nobody: a member's own code runs as the user, could change the file, and so make rein miss that session. It could already do as much without it.
- **Alive and not found is not stopped:** where a session is not found and Claude Code has it open, asked also in the team's own Claude
  Code folder, the team stays marked as running, `rein team stop` says who goes on and where to type it, and ends with 1, and `rein team prune` does not delete it. This is what a team started before this note gets. rein does not look for its server: it would be a guess.
- **A lead alone** that is not found is said to be open, as before (ADR 0027, section 4), and the team is marked stopped: rein cannot tell one in a terminal from one on another server.
