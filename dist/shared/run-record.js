/**
 * The team run record (`<stateDir>/<run>.json`): its types and the one function every reader goes
 * through. Pure: no Node or DOM imports, only `./x.js` siblings, so the rein hub can use a copy.
 * See docs/adr/0001-versioned-run-record.md.
 */
/**
 * The version rein writes. Raise it only for a change an older reader would misread; a new optional
 * field does not raise it. Version 0 is a record without `schemaVersion` (rein up to 0.14.x).
 * Version 2 renamed `coordinator` to `lead` (ADR 0004); versions 0 and 1 are listed, not used.
 * Version 3 added where each member works (`RunMember.worktree`, ADR 0005): an older rein would start
 * a member in `run.cwd`, so it reads a version 3 record as newer. A version 2 record has no worktrees,
 * so it is read as it is: every member works in `run.cwd`.
 */
export const RUN_SCHEMA_VERSION = 3;
/** Why a record from before version 2 is refused (ADR 0004: no migration). */
export function olderRunMessage(run) {
    return `run ${run} is from an older rein; start a new team`;
}
/** A record written by a newer rein than this one: it can be read, but not written back. */
export class NewerRunError extends Error {
    run;
    version;
    constructor(run, version) {
        super(`run ${run} was written by a newer rein; upgrade rein`);
        this.run = run;
        this.version = version;
    }
}
function isObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** The fields this version knows, for a record from a newer rein (anything else is dropped). */
const KNOWN = {
    run: ['schemaVersion', 'run', 'team', 'cwd', 'startedAt', 'lead', 'members', 'options', 'stoppedAt', 'resumedAt'],
    lead: ['persona', 'session', 'model', 'effort', 'autocompact'],
    member: ['name', 'persona', 'session', 'tmux', 'host', 'model', 'effort', 'addedAt', 'removedAt', 'revivedAt', 'autocompact', 'worktree'],
    options: ['lang', 'permission', 'model', 'effort', 'tier', 'dynamic', 'autocompact', 'worktrees'],
    dynamic: ['max', 'allow', 'model', 'effort', 'autocompact'],
};
function pick(from, keys) {
    const out = {};
    for (const key of keys)
        if (from[key] !== undefined)
            out[key] = from[key];
    return out;
}
function knownFields(raw) {
    const options = pick(raw.options, KNOWN.options);
    if (isObject(options.dynamic))
        options.dynamic = pick(options.dynamic, KNOWN.dynamic);
    return {
        ...pick(raw, KNOWN.run),
        lead: pick(raw.lead, KNOWN.lead),
        members: raw.members.map((m) => pick(m, KNOWN.member)),
        options,
    };
}
/**
 * Reads a run record of any version: version 0 has no `schemaVersion`. Known versions keep every
 * field and come back at `RUN_SCHEMA_VERSION` in memory (the file is not touched). A newer version
 * is read leniently, known fields only, and marked `newer`. Throws on anything that is not a run
 * record (`listRuns` skips those).
 */
export function migrateRun(raw) {
    if (!isObject(raw) ||
        typeof raw.run !== 'string' ||
        typeof raw.startedAt !== 'string' ||
        !isObject(raw.options) ||
        !Array.isArray(raw.members) ||
        !raw.members.every(isObject)) {
        throw new Error('Not a rein team run record.');
    }
    const version = raw.schemaVersion ?? 0;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
        throw new Error(`Run ${raw.run} has an invalid schemaVersion.`);
    }
    if (version < 2) {
        // No migration (ADR 0004): read only as far as listing and stopping it go, under the new name.
        if (!isObject(raw.coordinator))
            throw new Error('Not a rein team run record.');
        const { coordinator, ...rest } = raw;
        return { ...rest, lead: coordinator, stoppedAt: raw.stoppedAt ?? null, schemaVersion: version, older: true };
    }
    if (!isObject(raw.lead))
        throw new Error('Not a rein team run record.');
    if (version > RUN_SCHEMA_VERSION) {
        // Lenient: the fields this version needs are not checked here. A v3 must keep every field a v2
        // reader shows or acts on (members[].session and members[].tmux above all: status, attach and
        // an emergency stop use them), or it must stop being readable by v2.
        return { ...knownFields(raw), stoppedAt: raw.stoppedAt ?? null, schemaVersion: version, newer: true };
    }
    return { ...raw, stoppedAt: raw.stoppedAt ?? null, schemaVersion: RUN_SCHEMA_VERSION };
}
/** Where a member's session runs: its `host`, or tmux under its `tmux` name in older records. */
export function hostOf(member) {
    return member.host ?? { kind: 'tmux', id: member.tmux };
}
/**
 * The folder a session of the team runs in: a member's worktree folder (ADR 0005), else `run.cwd`.
 * The lead has no worktree, so it keeps `run.cwd`. Trust, saved conversations and the hub's
 * transcripts all key on this folder.
 */
export function memberCwd(run, who) {
    return ('worktree' in who && who.worktree?.cwd) || run.cwd;
}
/** Members that were not removed with `rein team remove`. */
export function activeMembers(run) {
    return run.members.filter((m) => !m.removedAt);
}
