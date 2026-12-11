import { UsageError } from '../args.js';
import { claudeBin } from '../launch.js';
import { timeAgo } from '../session-name.js';
import { memberState } from './commands.js';
import { memberHost, realPorts } from './ports.js';
import { activeMembers, hostOf, memberCwd, refuseOlder } from './registry.js';
import { alreadyUp } from './resume.js';
import { catalogTuning, limitError, newMember, NO_TUNING } from './run-factory.js';
import { describePlan, existsError, runPlan } from './plan.js';
import { forwardedEnv, memberArgs, memberCommand, sessionResumeId, warnIfStalePrompt } from './session-args.js';
import { requireTrusted } from './start.js';
/**
 * Resolves the target of `rein team add`: an exact member name first (member names end in -NN,
 * personas do not), then a persona. A persona with one removed member brings it back, since its
 * context is what a long-lived member is for; with several, rein lists them instead of choosing.
 */
export function resolveAddTarget(run, target, opts, personas, stateOf = (m) => memberState(m), now = new Date()) {
    const exact = run.members.find((m) => m.name === target);
    if (exact) {
        if (opts.fresh) {
            throw new UsageError(`--new starts a new member; pass a persona (rein team add ${exact.persona} --new), not the member ${target}.`);
        }
        if (opts.name) {
            throw new UsageError(`--name names a new member; pass a persona (rein team add ${exact.persona} --name ${opts.name}), not the member ${target}.`);
        }
        if (!exact.removedAt)
            throw new UsageError(`${target} is already in team ${run.run} (${stateOf(exact)}).`);
        return { kind: 'revive', member: exact };
    }
    if (!personas.has(target)) {
        throw new UsageError(`Unknown persona or member "${target}". Personas: ${[...personas].join(', ')}.`);
    }
    if (opts.fresh || opts.name)
        return { kind: 'new', persona: target };
    const removed = run.members.filter((m) => m.persona === target && m.removedAt);
    if (removed.length === 0)
        return { kind: 'new', persona: target };
    if (removed.length === 1)
        return { kind: 'revive', member: removed[0] };
    const list = removed.map((m) => `${m.name} (removed ${timeAgo(new Date(m.removedAt), now)})`).join(', ');
    throw new UsageError(`Team ${run.run} has several removed ${target} members: ${list}. ` +
        `Bring one back with rein team add <name>, or start a new one with rein team add ${target} --new.`);
}
/**
 * Resolves `rein team add` against `run` and records the result in it: a new member pushed, or a
 * removed one active again. Bringing back ignores the allowed personas (it joined legitimately)
 * but not the limit, which is the cost control.
 */
export function recordAdd(run, target, opts, personas, now = new Date(), tuningOf = NO_TUNING, ports = realPorts()) {
    const resolved = resolveAddTarget(run, target, opts, personas, (m) => memberState(m, ports), now);
    if (resolved.kind === 'new') {
        const added = newMember(run, resolved.persona, opts.name, now, tuningOf, ports.host.kind, ports.env, opts.autocompact);
        run.members.push(added);
        return { member: added, revived: false };
    }
    const member = resolved.member;
    if (!personas.has(member.persona)) {
        throw new UsageError(`${member.name} uses the persona "${member.persona}", which no longer exists.`);
    }
    const max = run.options.dynamic?.max;
    if (max !== undefined && activeMembers(run).length >= max)
        throw limitError(run, max);
    // Refused before the record changes: a member in a host this rein lacks could not be started.
    memberHost(member, ports);
    const removedAt = member.removedAt;
    delete member.removedAt;
    member.revivedAt = now.toISOString();
    const replacedWindow = member.autocompact;
    const windowChanged = opts.autocompact !== undefined;
    if (opts.autocompact !== undefined)
        member.autocompact = opts.autocompact;
    return { member, revived: true, removedAt, windowChanged, replacedWindow };
}
/**
 * What starts the member `recordAdd` just recorded: for one brought back, first the end of a
 * leftover session (a removal whose stop failed: nothing legitimate runs there), then its session,
 * told it is back.
 */
export function planAdd(run, added, catalog, ports = realPorts()) {
    const { member, revived, removedAt } = added;
    const host = memberHost(member, ports);
    const hostId = hostOf(member).id;
    const steps = [];
    if (revived && host.probe(hostId) !== 'absent') {
        steps.push({ kind: 'stop-session', member, hostId, note: `${member.name}: end the leftover ${host.kind} session ${hostId}` });
    }
    const revival = revived ? { removedAt } : undefined;
    steps.push({
        kind: 'start-session',
        member,
        hostId,
        spec: { cwd: memberCwd(run, member), argv: memberCommand(run.run, member.name, revived ? (removedAt ?? '') : undefined), env: forwardedEnv(ports.env) },
        note: `${member.name} (${member.persona}): ${revived ? 'brought back' : 'new member'}, ${host.kind} session ${hostId}`,
        shows: () => ({
            bin: claudeBin(ports.env),
            args: memberArgs(run, member, catalog, undefined, revival, ports),
            label: `${member.persona} persona + team preamble`,
        }),
    });
    return { steps };
}
/**
 * `rein team add --print-cmd`: what `addMember` would run, resolved against a copy of the record
 * (the name a new member gets may still change if another add runs first). Writes nothing.
 */
export function describeAdd(run, target, opts, catalog, now, ports = realPorts()) {
    const latest = structuredClone(ports.runs.read(run.run));
    const added = recordAdd(latest, target, opts, new Set(catalog.keys()), now ?? ports.now(), catalogTuning(catalog, ports), ports);
    return [`# record: ${added.revived ? `${added.member.name} active again` : `new member ${added.member.name}`} in team run ${run.run}`, ...describePlan(planAdd(latest, added, catalog, ports), ports)];
}
/**
 * `rein team add`: a new member, or a removed one brought back with its conversation. Resolved,
 * checked and recorded under the run's lock against the record on disk, so concurrent adds cannot
 * both pass the limit or overwrite each other; the session starts outside the lock.
 */
export function addMember(run, target, opts, catalog, now, ports = realPorts()) {
    refuseOlder(run);
    const at = now ?? ports.now();
    ports.host.check?.();
    requireTrusted(run.cwd, ports);
    const tuningOf = catalogTuning(catalog, ports);
    const { result } = ports.runs.update(run.run, (latest) => recordAdd(latest, target, opts, new Set(catalog.keys()), at, tuningOf, ports));
    const { member, revived, removedAt } = result;
    // One brought back resumes its conversation: with an older claude it keeps its old prompt.
    if (revived && sessionResumeId(run, member, ports) !== undefined)
        warnIfStalePrompt(ports);
    const { existed } = runPlan(planAdd(run, result, catalog, ports), ports);
    if (existed.length) {
        // A concurrent `rein team resume` started the member just brought back: it is up, only without
        // the notice, so keep it.
        if (revived && alreadyUp(member, undefined, ports)) {
            return { member, revived, removedAt, resumes: sessionResumeId(run, member, ports) !== undefined };
        }
        // Some other process owns a session with this name: never record a member pointing at it.
        ports.runs.update(run.run, (latest) => {
            if (!revived) {
                latest.members = latest.members.filter((m) => m.name !== member.name);
                return;
            }
            const back = latest.members.find((m) => m.name === member.name);
            back.removedAt = removedAt;
            delete back.revivedAt;
            if (!result.windowChanged)
                return;
            if (result.replacedWindow === undefined)
                delete back.autocompact;
            else
                back.autocompact = result.replacedWindow;
        });
        throw existsError(memberHost(member, ports), hostOf(member).id, `${member.name} was not ${revived ? 'brought back' : 'added'}`);
    }
    return { member, revived, removedAt, resumes: revived && sessionResumeId(run, member, ports) !== undefined };
}
