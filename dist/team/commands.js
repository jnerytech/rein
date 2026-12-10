import { UsageError } from '../args.js';
import { timeAgo } from '../session-name.js';
import { tuningCell } from '../personas.js';
import { deriveMemberState } from '../shared/member-state.js';
import { listTeams } from './definition.js';
import { realPorts } from './ports.js';
import { activeMembers, fsRunStore, listRuns, resolveResumableRun, resolveRun, runsHere, } from './registry.js';
/** A member's state: `removed`, else Claude's own session status when it is up, else what its host says. */
export function memberState(member, ports = realPorts()) {
    if (member.removedAt)
        return 'removed';
    // Asked in this order so a live session costs no host call.
    const live = ports.claude.liveState(member.session);
    if (live)
        return live;
    return deriveMemberState({ removed: false, probe: ports.host.probe(member.tmux) });
}
/** A member in one of these states is down: `rein team resume` brings it back. */
export function isDown(state) {
    return state === 'stopped' || state === 'exited';
}
/** Something to bring back: the coordinator is not open, or a member is down. */
export function isResumable(run, ports = realPorts()) {
    return (ports.claude.liveState(run.coordinator.session) === undefined ||
        activeMembers(run).some((m) => isDown(memberState(m, ports))));
}
/** This folder's teams that `rein team resume` could bring back without naming them, newest first. */
export function resumableHere(cwd = process.cwd()) {
    return runsHere(cwd).filter((r) => !r.stoppedAt && isResumable(r));
}
/** "coordinator not running · 2/3 members down · 3 h ago", for the menu and the run picker. */
export function resumeHint(run, now = new Date(), ports = realPorts()) {
    const parts = [];
    if (ports.claude.liveState(run.coordinator.session) === undefined)
        parts.push('coordinator not running');
    const active = activeMembers(run);
    const down = active.filter((m) => isDown(memberState(m, ports))).length;
    if (down)
        parts.push(`${down}/${active.length} member${active.length === 1 ? '' : 's'} down`);
    parts.push(timeAgo(new Date(run.startedAt), now));
    return parts.join(' · ');
}
/** The run `rein team resume` means (see `resolveResumableRun`). */
export function resolveResumable(id, fromEnv, cwd = process.cwd()) {
    return resolveResumableRun(id, cwd, (r) => isResumable(r), undefined, fromEnv);
}
/** A run counts as active until stopped, while its coordinator or any member is still up. */
export function isRunActive(run, ports = realPorts()) {
    if (run.stoppedAt)
        return false;
    return (ports.claude.liveState(run.coordinator.session) !== undefined ||
        activeMembers(run).some((m) => ports.host.probe(m.tmux) !== 'absent'));
}
/** The run a subcommand means; `orLatest` falls back to this folder's latest run (for status). */
export function resolveActiveRun(id, orLatest = false, cwd = process.cwd()) {
    return resolveRun(id, cwd, (r) => isRunActive(r), undefined, orLatest);
}
export function printStatus(run, ports = realPorts()) {
    const coordinator = ports.claude.liveState(run.coordinator.session) ?? 'not running';
    ports.out.info(`Team ${run.run} in ${run.cwd}${run.stoppedAt ? ` (stopped ${run.stoppedAt})` : ''}`);
    if (run.options.dynamic)
        ports.out.info(`  dynamic · ${activeMembers(run).length}/${run.options.dynamic.max} active members`);
    const width = Math.max('coordinator'.length, ...run.members.map((m) => m.name.length));
    const sessionWidth = Math.max(run.coordinator.session.length, ...run.members.map((m) => m.session.length));
    // What each session runs with, by the launch rule (memberLaunchOptions): its recorded values, else
    // the team's (runs from before persona defaults recorded nothing per session).
    const tuning = (s) => tuningCell({ model: s.model ?? run.options.model, effort: s.effort ?? run.options.effort });
    const tuningWidth = Math.max(tuning(run.coordinator).length, ...run.members.map((m) => tuning(m).length));
    const cells = (name, s) => `  ${name.padEnd(width)}  ${s.session.padEnd(sessionWidth)}  ${tuning(s).padEnd(tuningWidth)}`;
    ports.out.info(`${cells('coordinator', run.coordinator)}  ${coordinator}`);
    for (const m of run.members) {
        const state = m.removedAt ? `removed ${timeAgo(new Date(m.removedAt))}` : memberState(m, ports);
        const attach = m.removedAt ? '' : `  ${ports.host.attachHint(m.tmux)}`;
        ports.out.info(`${cells(m.name, m)}  ${state.padEnd(8)}${attach}`.trimEnd());
    }
    if (run.stoppedAt || isResumable(run, ports))
        ports.out.info(`Resume with: rein team resume ${run.run}`);
}
/**
 * Marks the run stopped and kills its members' tmux sessions. A record written by a newer rein is
 * not changed (this rein cannot write it back), but its sessions are still killed: a stop must work.
 */
export function stopRun(run, ports = realPorts()) {
    let latest = run;
    if (run.newer) {
        ports.out.warn(`rein: run ${run.run} was written by a newer rein; stopped its sessions without updating the record`);
    }
    else {
        // Marked stopped under the lock first, so a concurrent add is either seen here or refused after.
        latest = ports.runs.update(run.run, (r) => {
            r.stoppedAt = ports.now().toISOString();
        }).run;
    }
    let stopped = 0;
    for (const m of latest.members)
        if (ports.host.stop(m.tmux))
            stopped++;
    return stopped;
}
function single(items) {
    return items.length === 1 ? items[0] : undefined;
}
/**
 * The member a command names: its exact name (removed ones included, so commands can say so), else
 * the only active member with that persona or base name (`rein team attach architect`).
 */
export function findMember(run, memberName) {
    const exact = run.members.find((m) => m.name === memberName);
    if (exact)
        return exact;
    const byPersona = activeMembers(run).filter((m) => m.name.replace(/-\d+$/, '') === memberName || m.persona === memberName);
    const member = single(byPersona);
    if (member)
        return member;
    if (byPersona.length > 1) {
        throw new UsageError(`"${memberName}" matches ${byPersona.map((m) => m.name).join(', ')}; pick one.`);
    }
    if (/^coordinator(-\d+)?$/.test(memberName)) {
        throw new UsageError(`The coordinator is not a member; stop the whole team with rein team stop ${run.run}.`);
    }
    const names = activeMembers(run).map((m) => m.name);
    throw new UsageError(`Team ${run.run} has no member "${memberName}". Members: ${names.join(', ') || '(none)'}.`);
}
export function attachMember(run, memberName, ports = realPorts()) {
    const member = findMember(run, memberName);
    if (member.removedAt)
        throw new UsageError(`${member.name} was removed from team ${run.run}.`);
    if (ports.host.probe(member.tmux) === 'absent') {
        throw new UsageError(`${memberName} is not running (tmux session ${member.tmux} is gone).`);
    }
    return ports.host.attach(member.tmux);
}
/**
 * `rein team remove`: drops a member from the team. The record is written before its session is
 * killed, since a member removing itself dies with its session.
 */
export function removeMember(run, memberName, kill, opts = {}, now, ports = realPorts()) {
    // A registry folder of its own (tests); otherwise the ports' one.
    const runs = opts.dir !== undefined ? fsRunStore(opts) : ports.runs;
    const removedAt = (now ?? ports.now()).toISOString();
    const { result: member } = runs.update(run.run, (latest) => {
        const found = findMember(latest, memberName);
        if (found.removedAt)
            throw new UsageError(`${found.name} was already removed from team ${run.run}.`);
        found.removedAt = removedAt;
        return found;
    });
    (kill ?? ((tmux) => ports.host.stop(tmux)))(member.tmux);
    return member;
}
/** `rein team list`; teams that cannot start, checked against `personas`, say why. */
export function printList(personas, cwd = process.cwd(), ports = realPorts()) {
    const saved = listTeams(cwd, undefined, personas);
    ports.out.info('Saved teams:');
    if (saved.length === 0)
        ports.out.info('  (none) — create one with rein team, or --save <name>');
    for (const team of saved) {
        if (team.error) {
            ports.out.info(`  ${team.name} (${team.source})  invalid: ${team.error}`);
            continue;
        }
        const members = team.def.members.map((m) => m.name).join(', ') || '(none)';
        ports.out.info(`  ${team.name} (${team.source})  ${team.def.dynamic ? 'dynamic  ' : ''}members: ${members}`);
    }
    const running = listRuns().filter((r) => isRunActive(r, ports));
    ports.out.info('\nRunning teams:');
    if (running.length === 0)
        ports.out.info('  (none)');
    for (const run of running) {
        const coordinator = ports.claude.liveState(run.coordinator.session) ? '' : '  (coordinator not running)';
        ports.out.info(`  ${run.run}  ${run.cwd}  members: ${activeMembers(run).map((m) => m.name).join(', ') || '(none)'}${coordinator}`);
    }
    // Not stopped, yet nothing is up (e.g. after a reboot): only resume can bring these back.
    const resumable = runsHere(cwd).filter((r) => !r.stoppedAt && !isRunActive(r, ports));
    if (resumable.length) {
        ports.out.info('\nResumable here:');
        for (const run of resumable) {
            ports.out.info(`  ${run.run}  started ${timeAgo(new Date(run.startedAt))}  rein team resume ${run.run}`);
        }
    }
}
