/** What `rein team resume` decides of a team's isolation (ADR 0036, section 2, "Teams from before"). */
import { recordedTexts } from '../menu-language.js';
import { insideSession } from '../connection.js';
import { whyNotIsolated } from '../isolation.js';
import type { PersonaCatalog } from '../personas.js';
import { refused } from '../say.js';
import { folderEnv, teamFolder } from './account.js';
import type { TeamPorts } from './ports.js';
import { activeMembers, type TeamRun } from './registry.js';
import { onlyTheUsers, sessionsIn } from './repo-only.js';
import { isAnyoneUp } from './run-state.js';
import { claudeFolders } from './start-checks.js';

/** What a resume decides of a team's isolation (ADR 0036, "Teams from before"): made in memory, written with the resume. */
export interface IsolationAtResume {
  /** The run as this resume goes on with it. */
  run: TeamRun;
  /**
   * What the record gets, under its lock. A decision that another resume wrote meanwhile stands. Where the change has every
   * session read something else, who is up is looked at again there: with somebody up, nothing of it is written.
   */
  write?: (latest: TeamRun) => void;
  /** What is said before any session starts. */
  say?: string;
  /** What `--print-cmd` says it would decide. */
  would?: string;
  /** The team becomes isolated: said only once the record has it. */
  converts?: true;
}

/**
 * A team whose record holds no decision is isolated as a whole when nobody of it is up, unless the person or the project
 * said otherwise. One that became isolated at a resume may go back with `--with-my-setup`.
 */
export function decideAtResume(run: TeamRun, withMySetup: boolean, catalog: PersonaCatalog, ports: TeamPorts): IsolationAtResume {
  if (withMySetup && insideSession(ports.env)) throw refused((all) => all.isolation.resumeIsYours);
  return run.options.repoOnly === undefined ? firstDecision(run, withMySetup, catalog, ports) : onRecord(run, withMySetup, ports);
}

/** Whether the resume of a team with no decision on record would isolate it, for what a screen says before it. */
export function becomesIsolated(run: TeamRun, ports: TeamPorts): boolean {
  return run.options.repoOnly === undefined && whyNotIsolatedTeam(run, ports) === undefined && !isAnyoneUp(run, ports);
}

/** Why the team would not be isolated, asked of its own folder and Claude Code folder, not the terminal's. */
const whyNotIsolatedTeam = (run: TeamRun, ports: TeamPorts) =>
  whyNotIsolated({ cwd: run.cwd, env: folderEnv(ports.env, run.options.profile ?? teamFolder(ports.env)) });

/** A decision on record stands. Only a team that became isolated at a resume may take it back, with nobody of it up. */
function onRecord(run: TeamRun, withMySetup: boolean, ports: TeamPorts): IsolationAtResume {
  if (!withMySetup || !run.options.repoOnly) return { run };
  if (!run.options.isolatedLater) throw refused((all) => all.isolation.teamBeganIsolated(run.run));
  const stillDown = (latest: TeamRun): true => {
    if (isAnyoneUp(latest, ports)) throw refused((all) => all.isolation.teamCannotGoBack(run.run));
    return true;
  };
  stillDown(run);
  return { ...decided(run, keepOwnSetup, stillDown), would: recordedTexts(run.options).isolation.wouldGoBack };
}

/** For a record from before isolation, where nobody decided. */
function firstDecision(run: TeamRun, withMySetup: boolean, catalog: PersonaCatalog, ports: TeamPorts): IsolationAtResume {
  const t = recordedTexts(run.options).isolation;
  const keep = { ...decided(run, keepOwnSetup), would: t.wouldKeepOwn };
  if (withMySetup) return keep;
  const why = whyNotIsolatedTeam(run, ports);
  // With somebody up nothing changes: never half a team.
  if (isAnyoneUp(run, ports)) return why === undefined ? { run, say: t.teamStillUp(run.run) } : { run };
  if (why !== undefined) return why === 'own-folder' ? { ...keep, say: t.ownFolder } : keep;
  // The personas in a conversation go on: a member's and a removed member's, and none that the team may only recruit.
  const theirs = onlyTheUsers([run.lead.persona, ...run.members.map((m) => m.persona)], catalog);
  const isolate = (record: TeamRun): void => {
    Object.assign(record.options, { repoOnly: true, isolatedLater: true, ...(theirs.length > 0 ? { ownPersonas: theirs } : {}) });
  };
  // A member may have been added while the resume was asking: never half a team.
  const isolation = decided(run, isolate, (latest) => !isAnyoneUp(latest, ports));
  // Before anything is asked or written: what a session could not be given stops here, naming this run's way on.
  sessionsIn(ports, run.options.profile ?? teamFolder(ports.env), [run.cwd, ...claudeFolders(run, activeMembers(run), ports)], (all) => all.repoOnly.resumeWithSetup(run.run));
  return { ...isolation, say: t.teamConverted(run.run), would: t.wouldConvert, converts: true };
}

function keepOwnSetup({ options }: TeamRun): void {
  options.repoOnly = false;
  delete options.isolatedLater;
  delete options.ownPersonas;
}

/** `change` made on a copy of `run`, and on the record while it still says what was read here and `mayWrite` lets it. */
function decided(run: TeamRun, change: (record: TeamRun) => void, mayWrite: (latest: TeamRun) => boolean = () => true): IsolationAtResume {
  const next = structuredClone(run);
  change(next);
  return {
    run: next,
    write: (latest) => {
      if (latest.options.repoOnly === run.options.repoOnly && mayWrite(latest)) change(latest);
    },
  };
}
