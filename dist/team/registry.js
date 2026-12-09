import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { UsageError } from '../args.js';
import { nextSessionName } from '../session-name.js';
import { writeJsonAtomic } from './definition.js';
export function stateDir(env = process.env) {
    const stateHome = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
    return join(stateHome, 'rein', 'teams');
}
export function sessionNameFor(run, member) {
    return `${run}-${member}`;
}
/** tmux session names cannot contain dots or colons. */
export function tmuxNameFor(run, member) {
    return `rein-${run}-${member}`.replace(/[.:]/g, '-');
}
export function writeRun(run, dir = stateDir()) {
    writeJsonAtomic(join(dir, `${run.run}.json`), run);
}
export function readRun(id, dir = stateDir()) {
    const path = join(dir, `${id}.json`);
    if (!existsSync(path))
        throw new UsageError(`No team run "${id}". See rein team list.`);
    return JSON.parse(readFileSync(path, 'utf8'));
}
export function listRuns(dir = stateDir()) {
    if (!existsSync(dir))
        return [];
    const runs = [];
    for (const file of readdirSync(dir)) {
        if (!file.endsWith('.json'))
            continue;
        try {
            runs.push(JSON.parse(readFileSync(join(dir, file), 'utf8')));
        }
        catch {
            // Half-written or foreign file; skip it.
        }
    }
    return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
/** `<folder>-<team>-NN`, one past the highest run number used for that base. */
export function nextRunId(cwd, team, dir = stateDir()) {
    const base = `${basename(cwd) || 'root'}-${team}`;
    return nextSessionName(base, listRuns(dir).map((r) => r.run));
}
/** Several teams run in this folder and none was named. */
export class AmbiguousRunError extends UsageError {
    runs;
    constructor(runs) {
        super(`Several teams are running here; pass --run with one of: ${runs.map((r) => r.run).join(', ')}.`);
        this.runs = runs;
    }
}
function sameProject(runCwd, cwd) {
    return cwd === runCwd || cwd.startsWith(`${runCwd}/`) || runCwd.startsWith(`${cwd}/`);
}
/**
 * The run a subcommand without `--run` means: the only active run for this folder,
 * else an error listing the candidates.
 */
export function resolveRun(id, cwd, isActive, dir = stateDir(), orLatest = false) {
    if (id)
        return readRun(id, dir);
    const here = listRuns(dir).filter((r) => sameProject(r.cwd, cwd));
    const active = here.filter(isActive);
    if (active.length === 1)
        return active[0];
    if (active.length === 0) {
        if (orLatest && here[0])
            return here[0];
        throw new UsageError('No running team for this folder. Start one with rein team.');
    }
    throw new AmbiguousRunError(active);
}
