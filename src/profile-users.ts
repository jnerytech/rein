/**
 * Who uses a profile (ADR 0018, note of 2026-12-26): the projects whose private record names it, for their sessions or for a
 * team of theirs, and the teams that are not stopped and have a session on it. Asked before a profile is removed.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { byCode } from './by-code.js';
import { plain, readPlain } from './fs-util.js';
import { comparable } from './locations.js';
import { type ProjectRecord, readRecords } from './project.js';
import { stateDir } from './run-paths.js';
import { migrateRun } from './shared/run-record.js';

export interface ProfileUsers {
  /** The folders of the projects, or the name of one whose folder is not known. */
  projects: string[];
  /** The names of the teams. */
  teams: string[];
}

/** A run record is far smaller; a file that is not one is not read whole. */
const MAX_RECORD_BYTES = 16 * 1024 * 1024;

/** Whether a project's record names the profile: for its sessions, or for one of its teams. The record is read as a file anyone may have changed. */
function namesProfile(record: ProjectRecord, name: string): boolean {
  if (record.profile === name) return true;
  const teams: unknown[] = typeof record.teamProfiles === 'object' && record.teamProfiles !== null ? Object.values(record.teamProfiles) : [];
  return teams.some((choice) => {
    const { default: team, byMember } = (choice ?? {}) as { default?: unknown; byMember?: unknown };
    return team === name || (typeof byMember === 'object' && byMember !== null && Object.values(byMember).includes(name));
  });
}

/** The teams that are not stopped, each with its folder, that have a session on the profile. A file that is no team's record is left out. */
function teamsOn(name: string, env: NodeJS.ProcessEnv): { run: string; cwd: string }[] {
  const dir = stateDir(env);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) => {
      try {
        const run = migrateRun(JSON.parse(readPlain(join(dir, file), MAX_RECORD_BYTES).toString('utf8')));
        const uses = !run.stoppedAt && [run.lead, ...run.members.filter((member) => !member.removedAt)].some((session) => session.gateway === name);
        return uses && run.run === file.slice(0, -'.json'.length) ? [{ run: run.run, cwd: run.cwd }] : [];
      } catch {
        return [];
      }
    });
}

/** Who uses the profile `name`; with `root`, the profile of that project's own file, which no other project reads. */
export function profileUsers(name: string, env: NodeJS.ProcessEnv, root?: string): ProfileUsers {
  const here = (folder: string | undefined): boolean => root === undefined || (folder !== undefined && comparable(folder) === comparable(root));
  const projects = [...readRecords(env)].filter(([, record]) => here(record.path) && namesProfile(record, name)).map(([key, record]) => plain(record.path ?? record.name ?? key));
  const teams = teamsOn(name, env).filter((team) => here(team.cwd)).map((team) => plain(team.run));
  return { projects: [...new Set(projects)].toSorted(byCode), teams: teams.toSorted(byCode) };
}
