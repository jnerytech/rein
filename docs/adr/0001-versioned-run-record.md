---
id: "0001"
title: "Versioned run record, shared with the rein hub"
status: accepted
implementation: done
date: 2026-12-10
related: ["0002", "0004", "0005", "0008"]
supersedes: []
superseded-by: null
refs: [".archive/plans/architecture-roadmap.md (step 4)"]
---
# ADR 0001: Versioned run record, shared with the rein hub

## Context

`$XDG_STATE_HOME/rein/teams/<run>.json` (the run record) is read by two programs that are built and
loaded differently:

- the rein CLI (`src/team/registry.ts`, Node, compiled by `tsc` to `dist/`);
- the rein hub mod (`mods/rein-hub/hooks/data.ts`), which Claude Code loads inside its own engine. The
  hub has no Node and reads files through `$.fs`.

Today the record has no version, and its type is written twice: `TeamRun` in `registry.ts`, and a
hand-copied subset in `data.ts:10-40`. Compatibility is tracked in comments ("rein 0.13+"). The two
copies have drifted once already: the hub showed recruit tuning for a dynamic team's starting members.
The hub also re-implements `encodeProjectDir`, `parseProcStart` and the state-dir lookup.

The record also mixes two kinds of data. Control data (members, removals, stop) is written under the
run lock. Telemetry (each session's auto-compact window, written by every session process when it
starts) contends for that same lock: a resume of 8 members makes 8 locked writes.

Upcoming work (worktree per member, a session host other than tmux, a task board) will change the
record again.

### Can the hub import code from `src/`?

No. Checked with Claude Code 2.1.345 on a copy of `mods/rein-hub`:

| Attempt | `claude plugin validate` |
|---|---|
| `import … from '../../../src/shared/probe'` | `cannot import "../../../src/shared/probe" (from hooks/format.ts): it is outside the plugin's folder` |
| a symlink `mods/rein-hub/shared -> ../../src/shared` | `cannot import "../shared/probe" … no such file under <plugin folder>`; `shared is a link that was not followed` |
| a real copy at `mods/rein-hub/shared/probe.ts` | passes; `claude plugin test` 17/17 |
| a copy that imports a sibling as `'./probe.js'` (NodeNext style) | passes; the loader maps `.js` to the `.ts` file |

The plugin-authoring reference says the same thing: a module loads "every file it imports **from the
plugin**".

## Decision

1. **Version field.** `TeamRun` gains `schemaVersion: number`. Records without it are version 0, which
   covers every run written up to 0.14.x. rein writes `1` (now `3`; see "Later versions" below). The version is raised only for a change that
   an older reader would misread. A new optional field does not raise it.
2. **One reader.** Every read (`readRun`, `listRuns`, the hub) goes through a pure
   `migrateRun(raw: unknown): TeamRun`, which fills defaults for older versions. If a record is newer
   than the reader knows, it is read leniently (known fields only), and rein refuses to write it back
   with `run <id> was written by a newer rein; upgrade rein`. Records are never rewritten just to
   upgrade them: a record moves to the current version the next time it is changed under the lock.
3. **Shared code.** The record types and the pure functions both sides need live in `src/shared/*.ts`:
   - `migrateRun`;
   - effective model and effort;
   - deriving a member's state;
   - `encodeProjectDir`, `parseProcStart` and `parseAutocompact`.

   These files have no Node or DOM imports and import only each other, with `.js` specifiers.
4. **Copied into the mod.** `npm run sync:hub` (`scripts/sync-hub-shared.mjs`) copies `src/shared/*.ts`
   to `mods/rein-hub/shared/`, adding a one-line "generated, do not edit" header. `build` runs it. A
   vitest test fails when a copy differs from its source (the header is ignored), and when a copy has
   no source left. The copies are committed, because the mod folder is what Claude Code and npm ship.
5. **Per-session files.** Data that a session process writes about itself goes to
   `<stateDir>/<run>/sessions/<session>.json` (`{ schemaVersion, session, startedAt, autocompact }`).
   Each file has one writer and is written atomically, with no lock. `<run>.json` stays the control
   record. The hub reads the session file first and falls back to the record's fields for older runs.
   `listRuns` already skips anything that is not `*.json`, so older rein versions ignore the folder.

## Alternatives considered

- **Hub imports `src/shared` directly:** refused by the plugin loader (evidence above).
- **Symlink inside the mod:** also refused by the loader. Links also break under npm pack and on
  Windows checkouts.
- **Shared code lives in the mod and the CLI imports it:** `tsconfig.build.json` has `rootDir: src`, so
  this would move `dist/` layout and ship hub-specific files in the CLI's tree. The CLI is the main
  program, so it should own the source.
- **JSON Schema plus a validator:** a new dependency, plus types and a schema to keep in sync. The pure
  `migrateRun` with fixture tests covers the same ground.
- **Keep the telemetry in `<run>.json`:** keeps the lock contention, and every future self-reported
  field (worktree state, board status) would add to it.

## Consequences

- A record format change becomes a tested migration in one place, used by both readers. The hub and
  the CLI cannot drift silently.
- Session processes stop taking the run lock at start.
- There is one generated folder (`mods/rein-hub/shared/`) and one build step to remember. The equality
  test catches a forgotten sync in CI and in `prepublishOnly`.
- **One-way:** once records carry `schemaVersion`, every later rein version must keep reading versions
  0 and 1. The per-session folder layout is also a long-lived contract with the hub.
- Runs started by older rein keep working: version 0 is migrated on read, and the hub falls back to the
  record's fields.

## Later versions (notes, 2026-12-11)

The mechanism above is unchanged; the number moved:

- **Version 2** renamed `coordinator` to `lead` (ADR 0004). Versions 0 and 1 are read as `older`:
  listed and stopped, not resumed.
- **Version 3** added `RunMember.worktree` (ADR 0005). A version 2 record is read as it is.
- `RUN_SCHEMA_VERSION` in `src/shared/run-record.ts:15` is the number in force.
- ADR 0008 (accepted) replaces the "keep reading versions 0 and 1" consequence with version 4 and
  no reading of older records.
- `$XDG_STATE_HOME` follows the rule recorded in ADR 0003's notes (board D77): the variable when it
  is set, else `os.homedir()` + `.local/state`.

**Amended (2026-12-14):** the copies are no longer in git (user decision). This replaces "The copies
are committed" in §4 and the equality test in the consequences.

- `npm test`, `npm run test:hub`, `npm run build` and `npm pack` generate `mods/rein-hub/shared/` with
  `sync:hub`. The mod folder that npm ships still holds the copies.
- The test that compared each copy with its source gave way to a test of the sync script
  (`tests/shared-sync.test.ts`).
