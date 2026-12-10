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
/** Several teams run (or could be resumed) in this folder and none was named. */
export class AmbiguousRunError extends UsageError {
    runs;
    constructor(runs, what = 'running') {
        const are = what === 'running' ? 'are running' : 'can be resumed';
        super(`Several teams ${are} here; pass --run with one of: ${runs.map((r) => r.run).join(', ')}.`);
        this.runs = runs;
    }
}
function sameProject(runCwd, cwd) {
    return cwd === runCwd || cwd.startsWith(`${runCwd}/`) || runCwd.startsWith(`${cwd}/`);
}
/** Runs of this folder (or a folder above or below it), newest first. */
export function runsHere(cwd, dir = stateDir()) {
    return listRuns(dir).filter((r) => sameProject(r.cwd, cwd));
}
/**
 * The run a subcommand without `--run` means: the only active run for this folder,
 * else an error listing the candidates.
 */
export function resolveRun(id, cwd, isActive, dir = stateDir(), orLatest = false) {
    if (id)
        return readRun(id, dir);
    const here = runsHere(cwd, dir);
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
/**
 * The run `rein team resume` means: a run named with `<run>`/`--run` (even a stopped one), else the
 * session's own team (`fromEnv`, from $REIN_TEAM_RUN) unless it was stopped, else the only run of
 * this folder that is not stopped and has something to bring back. Several → `AmbiguousRunError`.
 */
export function resolveResumableRun(id, cwd, isResumable, dir = stateDir(), fromEnv) {
    if (id)
        return readRun(id, dir);
    const nothing = (stopped) => new UsageError(stopped.length
        ? `Nothing to resume here. Stopped teams: ${stopped.join(', ')} — resume one with rein team resume <run>.`
        : 'Nothing to resume here.');
    if (fromEnv) {
        // A stop is an intent to end the team; only naming it reopens it.
        const own = readRun(fromEnv, dir);
        if (own.stoppedAt)
            throw nothing([own.run]);
        return own;
    }
    const here = runsHere(cwd, dir);
    const candidates = here.filter((r) => !r.stoppedAt && isResumable(r));
    if (candidates.length === 1)
        return candidates[0];
    if (candidates.length > 1)
        throw new AmbiguousRunError(candidates, 'resumable');
    throw nothing(here.filter((r) => r.stoppedAt).map((r) => r.run));
}
