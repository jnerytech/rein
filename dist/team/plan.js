import { textsFor } from '../menu-texts.js';
import { UsageError } from '../args.js';
import { formatCommand } from '../command.js';
import { leadEnv, leadWritableDir } from './lead-settings.js';
import { memberHost } from './ports.js';
import { runDir } from './registry.js';
import { RUN_ENV } from './session-args.js';
/** The run id a `claim` wanted was taken by another rein meanwhile: plan again with the next id. */
export class ClaimTakenError extends Error {
    run;
    constructor(run) {
        super(`Team run ${run} was taken by another rein.`);
        this.run = run;
    }
}
/** A session is already there under the id rein wanted; tells how to end it, in the host's own terms. */
export function existsError(host, id, what) {
    const stop = host.describeStop(id).map(([bin, ...args]) => formatCommand(bin, args)).join(' && ');
    return new UsageError(`A ${host.kind} session named ${id} already exists, so ${what}. Close it (${stop}) and run the command again.`);
}
/**
 * The step that turns this terminal into the lead: the run id and the folder its guard lets it
 * write in (from `env`, rein's own environment) go in its environment.
 */
export function leadExec(run, bin, args, env, label) {
    const writable = leadWritableDir(run.cwd, env);
    return {
        kind: 'exec-lead',
        run: run.run,
        session: run.lead.session,
        lang: run.options.lang,
        bin,
        args,
        env: { [RUN_ENV]: run.run, ...leadEnv(writable) },
        dirs: [writable, runDir(run.run, env)],
        label,
    };
}
function isRemoved(member, run) {
    return Boolean(run?.members.find((m) => m.name === member.name)?.removedAt);
}
/**
 * Runs the steps in order. When a plan with a `claim` fails at a session (already there, or the host
 * throws), it stops the sessions it started and removes the record it claimed, then rethrows.
 */
export function runPlan(plan, ports) {
    const result = { started: [], existed: [], running: [] };
    const startedIds = [];
    let claimed;
    const skip = new Set();
    const undo = () => {
        if (claimed === undefined)
            return;
        for (const { host, id } of startedIds)
            host.stop(id);
        ports.runs.remove(claimed);
    };
    for (const step of plan.steps) {
        switch (step.kind) {
            case 'claim':
                if (!ports.runs.claim(step.run))
                    throw new ClaimTakenError(step.run.run);
                claimed = step.run.run;
                break;
            case 'update-run':
                result.run = ports.runs.update(step.run, step.change).run;
                break;
            case 'stop-session': {
                if (isRemoved(step.member, result.run))
                    break;
                const host = memberHost(step.member, ports);
                if (step.onlyIfExited && host.probe(step.hostId) === 'running') {
                    skip.add(step.member.name);
                    result.running.push(step.member.name);
                    break;
                }
                host.stop(step.hostId);
                break;
            }
            case 'start-session': {
                if (skip.has(step.member.name) || isRemoved(step.member, result.run))
                    break;
                let host;
                let outcome;
                try {
                    host = memberHost(step.member, ports);
                    outcome = host.start(step.hostId, step.spec);
                    if (outcome === 'exists' && step.ifExists !== undefined)
                        throw existsError(host, step.hostId, step.ifExists);
                }
                catch (err) {
                    undo();
                    throw err;
                }
                if (outcome === 'started') {
                    startedIds.push({ host, id: step.hostId });
                    result.started.push(step.member.name);
                }
                else {
                    result.existed.push(step.member.name);
                }
                break;
            }
            case 'say':
                for (const line of step.lines)
                    ports.out.info(line);
                break;
            case 'exec-lead': {
                for (const dir of step.dirs)
                    ports.mkdir(dir);
                ports.sessions.record(step.run, step.session);
                ports.exec(step.bin, step.args, {
                    env: step.env,
                    onExit: () => {
                        const t = textsFor(step.lang).launch;
                        ports.out.info(`\nrein: ${t.stillRunning(step.run)}`);
                        ports.out.info(`      ${t.seeAndStop(step.run)}`);
                    },
                });
                break;
            }
        }
    }
    return result;
}
/** What `runPlan` would do, as shell commands and `#` comments; it runs and writes nothing. */
export function describePlan(plan, ports) {
    const lines = [];
    const commands = (cmds) => {
        for (const [bin, ...args] of cmds)
            lines.push(formatCommand(bin, args));
    };
    for (const step of plan.steps) {
        switch (step.kind) {
            case 'claim':
                lines.push(`# record team run ${step.run.run} in the team registry`);
                break;
            case 'update-run':
                lines.push(`# record: ${step.describe}`);
                break;
            case 'stop-session': {
                const host = memberHost(step.member, ports);
                lines.push(`# ${step.note ?? `${step.member.name}: stop ${host.kind} session ${step.hostId}`}${step.onlyIfExited ? ' (only if it has exited)' : ''}`);
                commands(host.describeStop(step.hostId));
                break;
            }
            case 'start-session': {
                const host = memberHost(step.member, ports);
                lines.push(`# ${step.note ?? `${step.member.name}: ${host.kind} session ${step.hostId}`}`);
                commands(host.describeStart(step.hostId, step.spec));
                const shown = step.shows?.();
                if (shown)
                    lines.push(`#   which runs: ${formatCommand(shown.bin, shown.args, shown.label)}`);
                break;
            }
            case 'say':
                break;
            case 'exec-lead': {
                for (const dir of step.dirs)
                    lines.push(`# make ${dir}`);
                lines.push(`# ${step.note ?? 'lead, in this terminal:'}`);
                const env = Object.entries(step.env).map(([key, value]) => `${key}=${formatCommand(value, [])}`);
                lines.push([...env, formatCommand(step.bin, step.args, step.label, 'lead guard')].join(' '));
                break;
            }
        }
    }
    return lines;
}
