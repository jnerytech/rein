---
id: "0008"
title: "Run record version 4, without reading older records"
status: accepted
implementation: done
date: 2026-12-11
related: ["0001", "0002", "0004", "0005", "0007"]
supersedes: []
superseded-by: null
refs: ["src/shared/run-record.ts", "src/team/registry.ts", "src/team/run-factory.ts", "src/team/commands.ts", "src/team/prune.ts", "mods/rein-hub/hooks/data.ts"]
---
# ADR 0008: Run record version 4, without reading older records

## Context

The run record (`<stateDir>/<run>.json`, ADR 0001) is at version 3. Each version kept the older
shapes readable, so every reader still handles them:

- **Versions 0 and 1** keep the lead under `coordinator`. `migrateRun` renames it and marks the record
  `older` (`src/shared/run-record.ts:190-196`). `commands.ts:61-75, 156, 166, 184, 274-285` and
  `registry.ts:70-79` each branch on `older`.
- **`member.tmux`** is written next to `member.host` "so older rein versions can stop, attach and
  resume" (`run-record.ts:29-34`, ADR 0002 decision 4). `hostOf` falls back to it (`run-record.ts:205`).
  `run-factory.ts:43-45` writes both.
- **Auto-compact fallbacks:** a session without its own `autocompact` uses `options.autocompact`, a
  rule for runs from before 0.13 (`run-record.ts:43-47, 97-102`). The hub repeats it
  (`mods/rein-hub/hooks/data.ts:126, 139`).
- **`workDir`** is optional: a run without it uses `<stateDir>/<run>/` (`registry.ts:31-34`).
- **The newer-record rule** constrains every later version: "a v3 must keep every field a v2 reader
  shows or acts on (`members[].session` and `members[].tmux` above all)" (`run-record.ts:200-203`).

The project has no users yet, and its context says breaking changes need no aliases or migration
(board D75: the user chose version 4 now, without migration). Every shape kept today is code that
each new field has to respect (ADR 0005's version 3 needed extra rules for this). Removing them gets
more expensive once people have runs on disk.

## Decision

1. **Version 4 is the only version rein reads as a team.** `RUN_SCHEMA_VERSION = 4`.
   - A record below 4 is **older**.
   - A record above 4 is **newer**, read leniently and never written, as ADR 0001 decided. The
     hub can lag behind the CLI, so this rule stays.
2. **The schema of version 4.** Required fields are marked; nothing is filled from another field.

   ```ts
   interface TeamRun {
     schemaVersion: 4;                 // required, written by every write
     run: string; team: string; cwd: string; startedAt: string;
     stoppedAt: string | null;
     resumedAt?: string;
     lead: { persona: string; session: string; model?: string; effort?: string; autocompact: string };
     members: RunMember[];
     options: {
       lang: string; permission: RunPermission; model?: string; effort?: string; tier?: RunTier;
       dynamic?: { max: number; allow?: string[]; model?: string; effort?: string; autocompact?: string };
       autocompact?: string;           // the window for sessions added later; not a fallback
       worktrees?: { base: string };
       workDir: string;                // required: absolute, fixed at the start (ADR 0007)
     };
   }
   interface RunMember {
     name: string; persona: string; session: string;
     host: { kind: string; id: string };   // required; `tmux` is gone
     model?: string; effort?: string;
     addedAt: string; removedAt?: string; revivedAt?: string;
     autocompact: string;                   // required: resolved when the member is created
     worktree?: { root: string; cwd: string; branch: string };
   }
   ```

   - **Dropped:** `member.tmux`; the `coordinator` path; `hostOf`'s fallback (`member.host` is read
     directly); the session fallback to `options.autocompact`; the "no `workDir`" path.
   - `options.autocompact` stays, with one meaning only: the window given to members added later.
3. **No migration.** No rein code reads a version 0–3 record as a team. `migrateRun` checks the
   version before anything else:
   - below 4, it returns a **stub** with only `run`, `cwd`, `startedAt`, `stoppedAt`,
     `schemaVersion` and `older: true`. It reads no other field, so the old shapes leave the code;
   - a record without `run` or `startedAt` is still "not a run record", as today.
4. **What each command does with an older record:**
   - `list` and `status`: one line, "run X is from an older rein (record version N): prune it with
     `rein team prune X`". No members are shown.
   - `stop`, `resume`, `add`, `remove`, `refresh`, `attach`, `sweep`: refused (exit 2) with the same
     sentence. rein no longer knows its sessions' hosts, so it cannot stop them. The message says to
     close the old tmux sessions by hand (`tmux ls`), since `rein-…` names are easy to spot.
   - `prune`: deletes the record, its lock and `<stateDir>/<run>/`. It cannot check whether the old
     team still runs, so prune asks for confirmation (`--yes` without a terminal), as for any run.
     It leaves worktrees and branches alone. It lists what is left, for the user to remove by hand:
     `<stateDir>/worktrees/<run>/` and the branches `rein/<run>/*` (`git worktree remove`,
     `git branch -D`). It also leaves a `workDir` inside the repository, because the stub does not
     carry it.
   - The hub shows nothing for an older run: `migrateRun` returns the stub, and the hub skips it.
5. **One-way door, taken on purpose.** A version 4 record is read by rein ≤ 0.32 as newer
   (read-only), so an older rein can list it but not change it. The reverse is not possible: rein with
   version 4 cannot resume a version 3 team. This is accepted while rein has no users (D75).

## Alternatives considered

- **Keep version 3 and its fallbacks:** no work now. Every new field keeps paying for 0.13–0.30
  shapes, and the cost rises with each user who has runs on disk.
- **Version 4 with a one-time migration on read:** keeps old teams resumable. It moves the
  compatibility code into a migrator that must be kept and tested, which is the code this ADR
  removes. The user chose no migration (D75).
- **Refuse older records entirely (not even list or prune them):** simplest, but leaves files that
  only `rm` can clean up, and `rein team list` would hide them. The stub costs a few lines and keeps
  prune as the cleanup path.

## Consequences

- **Easier:** one record shape in rein and in the hub. `hostOf`, `isOlder` and the autocompact
  fallbacks go away, along with their tests. A future version 5 only has to keep what a version 4
  reader acts on.
- **Harder:** a team started with rein ≤ 0.32 cannot be resumed after the update. Every team running
  when the update lands, this one included, must be finished first or started again.
- **Session records** (`<run>/sessions/*.json`, ADR 0001 decision 5) keep their own version and are
  not changed. The hub's fallback from a session file to the record's `autocompact` stays: it covers a
  session that has not written its file yet, not an old record.
- **Order with the other refactors (board):** this change touches `registry.ts`, `commands.ts` and
  `run-factory.ts`, which wave 1 (B1, B2) is changing. Do it after wave 1. It does not depend on
  R2 (`locations.ts`) or R3 (splitting `project.ts`), but it touches `registry.ts` as R2 does: do
  it before R2, so R2 moves less code. Do it before R5 (required ports), so R5 is written against
  one shape.

## Implementation plan

1. **The record (one PR).**
   - In `src/shared/run-record.ts`: version 4, the types above, `migrateRun` with the stub, `hostOf`
     removed. Then `npm run sync:hub`.
   - In `src/team/run-factory.ts`: write `host` only, resolve `autocompact` for every session, and
     always write `workDir`.
   - `registry.ts`, `commands.ts`, `prune.ts` and the hub's `data.ts` use the stub and the required
     fields.
   - Tests:
     - a version 3 fixture is listed as older, refused by `resume` and pruned;
     - a version 5 fixture is read-only;
     - a new run's record has no `tmux` and has `workDir` and every `autocompact`;
     - the hub skips a version 3 file.
   - Verify: `npm run typecheck`, `npm test`, `npm run build`, and hub tests.
2. **Docs, in the same PR.**
   - README "Teams": one line saying a team from rein ≤ 0.32 is pruned, not resumed.
   - ADR 0001 and 0002 notes point here (already done).
3. **Release note.** Before installing, finish the running teams with the old rein. After
   installing, `rein team list` shows what is left to prune.

## Open questions

- Should `prune` of an older record also remove `<stateDir>/worktrees/<run>/` when every worktree
  there is clean? Proposed answer: no. The stub knows no branches or base, so rein cannot tell merged
  from unmerged work, and ADR 0005 never deletes work it cannot check.
- Should `options.autocompact` also become required, resolved at the start, so a recruit does not
  depend on the environment of whoever runs `rein team add`? Proposed answer: no, not in this ADR. It
  changes behaviour, not just shape. Raise it on its own if it bites.

## Note (2026-12-26)

Built, with version **7** as the only one rein reads as a team: other decisions used 4, 5 and 6 first (ADR 0012, ADR 0018,
ADR 0005 section 9.3), and 7 is the one of ADR 0021. Read "version 4" here as "the version rein writes" (`RUN_SCHEMA_VERSION`).
What differs from the text above:

- The stub also has an empty lead, an empty list of members and default options, so the types stay whole. None of it comes
  from the file.
- The hub does not skip an older run: it shows no rows and says why, with the sentence of the other commands.
- The offer to move an old run's board and specs into `.rein/` on resume is gone too (`src/team/adopt-repo.ts`).
- A record of version 7 with no Claude Code folder or no proxies stops the command (ADR 0012, note of 2026-12-26). `resume` no
  longer asks about it.

## Note (2026-12-28)

"Prune it" alone cost teams: a user who updated with a stopped team followed the line and deleted the only thing that could
bring it back. A record of version 2 to 6 is still resumed by rein 0.56.0, so its refusal says that first, then where the
migration guide is, and names `prune` last, with what it deletes. `list` points at `status` for that line, and the question of
`prune` names the runs that can still be resumed. Versions 0 and 1 keep the short sentence. There is still no migration of
records.
