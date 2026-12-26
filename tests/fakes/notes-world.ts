/** The project and the two teams the tests of the team's notes start from. */
import { mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { forgetGitPlaces, keepGitPlaces } from '../../src/locations.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { writeNote, type NoteRequest } from '../../src/team/notes.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts, type FakePorts } from './ports.js';
import { sh } from './repo.js';
import { tmpDir } from './tmp.js';

export const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
export const NOW = new Date('2026-12-23T12:00:00Z');
export const RUN = 'shop-team-01';
export const OTHER = 'shop-team-02';

/** A repository with two teams: a devops, a developer and a reviewer the record says runs on opencode, then a developer. */
export function world() {
  const base = realpathSync(tmpDir('rein-team-notes-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '--quiet');
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  // As the command keeps them: nothing changes which repository a folder is in while the teams start, and it is most of
  // what a test here costs. Dropped before the test's own steps, which may.
  keepGitPlaces();
  startTeam({ ...teamFromPersonas(['devops', 'developer', 'reviewer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  startTeam({ ...teamFromPersonas(['developer']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  forgetGitPlaces();
  runs.update(RUN, (latest) => {
    latest.members[2]!.program = { name: 'opencode', session: 'ses_1' };
  });
  /** Marks every session of a run as open, or as gone. */
  const live = (id: string, up = true) => {
    const run = runs.read(id);
    for (const { session } of [run.lead, ...run.members]) {
      if (up) fake.claude.live.set(session, 'idle');
      else fake.claude.live.delete(session);
    }
    if (!up) fake.host.sessions.clear();
  };
  live(RUN);
  live(OTHER);
  /** The ports of a command run inside a session of `id`: `lead`, or a member. */
  const inside = (name: string, id = RUN): TeamPorts => {
    const run = runs.read(id);
    const session = name === 'lead' ? run.lead.session : run.members.find((m) => m.name === name)!.session;
    const claude = fake.claude.liveSessions().find((s) => s.name === session)?.id;
    const own = name === 'reviewer-01' ? { REIN_TEAM_MEMBER: name } : { CLAUDE_CODE_SESSION_ID: claude };
    return { ...ports, env: { ...env, REIN_TEAM_RUN: id, ...own } };
  };
  const folder = join(cwd, '.rein', 'memory');
  const note = (name: string) => readFileSync(join(folder, `${name}.md`), 'utf8');
  const index = () => readFileSync(join(folder, 'MEMORY.md'), 'utf8');
  const files = () => readdirSync(folder).filter((name) => name.endsWith('.md') && name !== 'MEMORY.md').sort();
  const as = (who: string, request: Partial<NoteRequest> & { text: string }, id = RUN) =>
    writeNote({ description: 'what was learned', source: 'a test', ...request }, inside(who, id));
  /** The code of the refusal of a note, or what was done. */
  const code = (who: string, request: Partial<NoteRequest> & { text: string }, id = RUN) => {
    try {
      return as(who, request, id);
    } catch (err) {
      return (err as { code?: string }).code;
    }
  };
  return { base, cwd, env, ports, fake, runs, live, inside, folder, note, index, files, as, code };
}
