import { textsFor } from '../menu-texts.js';
import { UsageError } from '../args.js';
import { claudeBin } from '../launch.js';
import { isDown, memberState } from './commands.js';
import { memberHost, realPorts } from './ports.js';
import { activeMembers, hostOf, memberCwd, refuseOlder } from './registry.js';
import { leadExec, describePlan, runPlan } from './plan.js';
import { leadArgs, forwardedEnv, memberArgs, memberCommand, sessionResumeId, warnIfStalePrompt } from './session-args.js';
import { launchLead, printMembers, requireTrusted } from './start.js';
function liveStates(ports) {
    return {
        member: (m) => memberState(m, ports),
        lead: (session) => ports.claude.liveState(session),
    };
}
/**
 * Decides what to bring back. A member that is up, or still starting (its pane is alive), is kept so
 * that two processes never share a session; a stopped one is started; an exited one is restarted.
 */
export function planResume(run, states, ports = realPorts()) {
    const { member: stateOf, lead } = states ?? liveStates(ports);
    const leadState = lead(run.lead.session);
    return {
        lead: leadState ? { action: 'alive', state: leadState } : { action: 'open' },
        members: activeMembers(run).map((member) => {
            const state = stateOf(member);
            const action = !isDown(state) ? 'keep' : state === 'exited' ? 'restart' : 'start';
            return { member, state, action };
        }),
    };
}
export function checkPersonas(run, catalog) {
    for (const persona of [run.lead.persona, ...activeMembers(run).map((m) => m.persona)]) {
        if (!catalog.has(persona)) {
            throw new UsageError(`Team ${run.run} uses the persona "${persona}", which no longer exists. Available: ${[...catalog.keys()].join(', ')}.`);
        }
    }
}
/**
 * What to do with the lead once members are back: leave it (`alive`, open elsewhere), open
 * it here, or, without a terminal (e.g. a member running resume through its Bash tool, where
 * claude would hang the tool), say how to open it.
 */
export function leadStep(alive, interactive) {
    if (alive)
        return 'alive';
    return interactive ? 'open' : 'tell';
}
/** `PaneProbe` over a session host: a pane is dead unless its command runs. */
function hostPanes(host) {
    return {
        hasSession: (id) => host.probe(id) !== 'absent',
        isPaneDead: (id) => host.probe(id) !== 'running',
    };
}
function livePanes(host, ports) {
    return { ...hostPanes(host), live: (session) => ports.claude.liveState(session) !== undefined };
}
/**
 * Checked again right before killing an exited member's session: another `rein team resume` may
 * have restarted it since the plan was made, and its live pane must not be killed.
 */
export function stillExited(hostId, probe, host) {
    const panes = probe ?? hostPanes(host ?? realPorts().host);
    return !panes.hasSession(hostId) || panes.isPaneDead(hostId);
}
/** Whether a member's session is up: Claude reports it live, or its pane is running. */
export function alreadyUp(member, probe, ports) {
    const p = ports ?? realPorts();
    const panes = probe ?? livePanes(memberHost(member, p), p);
    return panes.live(member.session) || !stillExited(hostOf(member).id, panes);
}
function revivedList(resumed, fresh, t) {
    const parts = [resumed.length ? t.revivedResumed(resumed.join(', ')) : '', fresh.length ? t.revivedFresh(fresh.join(', ')) : ''];
    return parts.filter(Boolean).join(' · ') || t.noneRevived;
}
/**
 * The steps that bring back the members `decision` says are down: the run is marked resumed, an
 * exited member's session ends (only if still exited by then: another resume may have restarted
 * it) and each starts again. A member another rein brought up meanwhile is reported, not an error.
 */
export function planResumeSteps(run, decision, catalog, resumedAt, resumeIds, ports = realPorts()) {
    const steps = [
        {
            kind: 'update-run',
            run: run.run,
            describe: `team run ${run.run} resumed at ${resumedAt}`,
            change: (latest) => {
                latest.stoppedAt = null;
                latest.resumedAt = resumedAt;
            },
        },
    ];
    const bin = claudeBin(ports.env);
    for (const { member, state, action } of decision.members) {
        if (action === 'keep')
            continue;
        const hostId = hostOf(member).id;
        const id = resumeIds.get(member.name);
        if (action === 'restart')
            steps.push({ kind: 'stop-session', member, hostId, onlyIfExited: true });
        steps.push({
            kind: 'start-session',
            member,
            hostId,
            // The member process makes the same resume-or-new choice itself (sessionResumeId).
            spec: { cwd: memberCwd(run, member), argv: memberCommand(run.run, member.name), env: forwardedEnv(ports.env) },
            note: `${member.name}: ${action} (${state}), ${id ? `resuming session ${id}` : 'as a new session'}`,
            shows: () => ({ bin, args: memberArgs(run, member, catalog, id, undefined, ports), label: `${member.persona} persona + team preamble` }),
        });
    }
    return { steps };
}
/** `rein team resume`: brings back the members that are down, then reopens the lead here. */
export function resumeTeam(run, catalog, opts = {}, ports = realPorts()) {
    const { out } = ports;
    refuseOlder(run);
    checkPersonas(run, catalog);
    const decision = planResume(run, undefined, ports);
    const revive = decision.members.filter((p) => p.action !== 'keep');
    const resumeIds = new Map(revive.map((p) => [p.member.name, sessionResumeId(run, p.member, ports)]));
    const leadId = decision.lead.action === 'open' ? sessionResumeId(run, run.lead, ports) : undefined;
    const resumedAt = (opts.now ?? ports.now()).toISOString();
    const plan = planResumeSteps(run, decision, catalog, resumedAt, resumeIds, ports);
    if (leadId !== undefined || [...resumeIds.values()].some((id) => id !== undefined))
        warnIfStalePrompt(ports);
    if (opts.printCmd) {
        for (const { member, state, action } of decision.members)
            if (action === 'keep')
                out.info(`# ${member.name}: keep (${state})`);
        for (const line of describePlan(plan, ports))
            out.info(line);
        if (decision.lead.action === 'alive') {
            out.info(`# lead: already open (${decision.lead.state}); not opened again`);
        }
        else {
            const args = leadArgs(run, catalog, leadId, undefined, ports);
            const step = { ...leadExec(run, claudeBin(ports.env), args, ports.env, `${run.lead.persona} persona + team`), note: `lead, in this terminal (cd ${run.cwd}):` };
            for (const line of describePlan({ steps: [step] }, ports))
                out.info(line);
        }
        return;
    }
    if (revive.length) {
        ports.host.check?.();
        requireTrusted(run.cwd, ports);
    }
    const result = runPlan(plan, ports);
    run = result.run;
    const started = new Set(result.started);
    // Up already: kept from the start, or brought up by another rein since the plan was made.
    const upMeanwhile = new Set([...result.running, ...result.existed]);
    const kept = [
        ...decision.members.filter((p) => p.action === 'keep').map((p) => p.member.name),
        ...revive.filter((p) => upMeanwhile.has(p.member.name)).map((p) => p.member.name),
    ];
    const resumed = revive.filter((p) => started.has(p.member.name) && resumeIds.get(p.member.name)).map((p) => p.member.name);
    const fresh = revive.filter((p) => started.has(p.member.name) && !resumeIds.get(p.member.name)).map((p) => p.member.name);
    const t = textsFor(run.options.lang).launch;
    const summary = [
        kept.length ? t.kept(kept.join(', ')) : '',
        resumed.length ? t.resumed(resumed.join(', ')) : '',
        fresh.length ? t.startedFresh(fresh.join(', ')) : '',
    ].filter(Boolean);
    out.info(`\n◇  ${t.resumedTeam(run.run, summary.join(' · '))}\n`);
    if (activeMembers(run).length)
        printMembers(run, ports);
    // Checked again right before opening: another terminal may have reopened it meanwhile.
    const leadState = ports.claude.liveState(run.lead.session);
    const interactive = opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
    const step = leadStep(leadState !== undefined, interactive);
    if (step === 'alive') {
        out.info(`\n${t.leadAlreadyOpen(run.lead.session, leadState, revivedList(resumed, fresh, t))}`);
        return;
    }
    if (step === 'tell') {
        out.info(`\n${t.leadNotOpen(run.lead.session, revivedList(resumed, fresh, t))}`);
        out.info(t.openWith(`rein team resume ${run.run}`));
        return;
    }
    out.info(`\n└  ${leadId ? t.resumingLead : t.startingLead}\n`);
    ports.chdir(run.cwd);
    const note = { at: new Date(resumedAt), restarted: resumed, fresh };
    launchLead(run, leadArgs(run, catalog, leadId, note, ports), ports);
}
