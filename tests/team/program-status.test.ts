/** `rein team status`, with and without `--json`, for a member on another program: its state file (ADR 0021, section 3). */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { teamView } from '../../src/mcp/view.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { AGENT_STATE_VERSION } from '../../src/shared/agent-state.js';
import { printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { HAS_PROC, sleeper } from '../fakes/stopped.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-23T12:00:00Z');

function team() {
  const base = realpathSync(tmpDir('rein-program-status-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam({ ...teamFromPersonas(['developer', 'devops']), lang: 'en' }, 'team', catalog, { cwd }, ports);
  for (const member of runs.read(RUN).members) fake.claude.live.set(member.session, 'idle');
  const onOpencode = () =>
    runs.update(RUN, (latest) => {
      latest.members[0]!.program = { name: 'opencode', session: 'ses_1' };
      latest.members[0]!.model = 'openai/gpt-5.1';
    });
  const folder = join(env.XDG_STATE_HOME!, 'rein', 'teams', RUN, 'agents');
  const state = (more: object) => {
    mkdirSync(folder, { recursive: true });
    const file = { version: AGENT_STATE_VERSION, run: RUN, member: 'developer-01', at: NOW.getTime(), state: 'busy', supervisor: { pid: 2_147_483_000 }, ...more };
    writeFileSync(join(folder, 'developer-01.json'), JSON.stringify(file));
  };
  const lines = () => {
    fake.info.length = 0;
    printStatus(runs.read(RUN), ports);
    return linesOf(fake.info);
  };
  const row = (name: string) => lines().find((line) => line.startsWith(`    ${name} `))!;
  const view = () => teamView(runs.read(RUN), ports);
  return { ports, runs, fake, onOpencode, state, lines, row, view };
}

const WAITING = { state: 'waiting', stateSince: NOW.getTime() - 90_000, waitingFor: 'rate-limit', retryAt: NOW.getTime() + 40_000, model: 'openai/gpt-5.1', effort: 'high' };

describe('the status of a team with a member on another program', () => {
  it('names the program of each session, and the other member by its account, model and why it waits', () => {
    const t = team();
    t.onOpencode();
    t.state(WAITING);
    expect(t.row('developer-01')).toMatch(/developer-01 {2}waiting \(rate limit · 40s\) +openai\/gpt-5\.1·high +opencode +opencode: openai +\S+developer-01/);
    expect(t.row('devops-01')).toMatch(/devops-01 +idle +\S+ +claude +– /);
    expect(t.row('lead')).toMatch(/lead +not running +\S+ +claude /);
  });

  it('keeps the columns in line beside a long state, and counts a long wait in minutes', () => {
    const t = team();
    t.onOpencode();
    t.state({ ...WAITING, retryAt: NOW.getTime() + 572_000 });
    expect(t.row('developer-01')).toContain('waiting (rate limit · 10m)');
    const column = (name: string) => t.row(name).indexOf('  rein team attach ');
    expect(column('developer-01')).toBeGreaterThan(0);
    expect(column('devops-01')).toBe(column('developer-01'));
  });

  it('gives the same as data, with no figure the file does not give', () => {
    vi.stubEnv('TZ', 'UTC');
    const t = team();
    t.onOpencode();
    t.state({ ...WAITING, contextTokens: 12_000, outTokens: 50, costUsd: 0 });
    const [lead, developer, devops] = t.view().sessions;
    expect([lead!.program, devops!.program]).toEqual(['claude', 'claude']);
    expect(developer).toEqual({
      name: 'developer-01',
      persona: 'developer',
      program: 'opencode',
      state: 'waiting',
      since: '2026-12-23T11:58:30+00:00',
      waitingFor: 'rate-limit',
      retryAt: '2026-12-23T12:00:40+00:00',
      model: 'openai/gpt-5.1',
      effort: 'high',
      contextTokens: 12_000,
      costUnknown: true,
    });
    // A provider's refusal is no wait for the user, and keeps its own reason.
    expect(t.view().stateMeanings).toHaveProperty('waiting');
    vi.unstubAllEnvs();
  });

  it('shows a member whose file is stale as exited, and one with a broken file as starting', () => {
    const t = team();
    t.onOpencode();
    t.state({ state: 'idle' });
    expect(t.row('developer-01')).toContain('  idle');
    t.state({ at: NOW.getTime() - 3_600_000, state: 'idle' });
    // A file from before the member was added says nothing of it.
    expect(t.view().sessions[1]!.state).toBe('starting');
    t.ports.runs.update(RUN, (latest) => {
      latest.members[0]!.addedAt = new Date(NOW.getTime() - 7_200_000).toISOString();
    });
    expect(t.view().sessions[1]!.state).toBe('exited');
    expect(t.row('developer-01')).toContain('  exited');
    t.state({ state: 'no such state' });
    expect(t.view().sessions[1]!.state).toBe('starting');
  });

  it('shows as idle a session whose turn ended with a command of its own still running, as the hub does', () => {
    const t = team();
    const member = t.runs.read(RUN).members[1]!;
    for (const session of [t.runs.read(RUN).lead.session, member.session]) t.fake.claude.live.set(session, 'shell');
    for (const name of ['lead', member.name]) expect(t.row(name)).toMatch(/ idle /);
    expect(t.lines().join('\n')).not.toContain('shell');
    expect(t.view().sessions.map((session) => session.state)).not.toContain('shell');
  });

  it('shows a team without one as before', () => {
    const t = team();
    expect(t.lines().join('\n')).not.toMatch(/claude +–|opencode/);
    expect(t.view().sessions.every((session) => !('program' in session))).toBe(true);
  });
});

describe.skipIf(!HAS_PROC)('the status of a member whose process is frozen', () => {
  it('says stuck and how to let it go on, for a member on another program too', () => {
    const t = team();
    t.onOpencode();
    const supervisor = sleeper();
    try {
      t.state({ state: 'idle', stateSince: NOW.getTime() - 90_000, supervisor: { pid: supervisor.pid, start: supervisor.start } });
      expect(t.row('developer-01')).toContain('  idle');
      expect(t.lines().join('\n')).not.toContain('stuck');
      supervisor.freeze();
      expect(t.row('developer-01')).toContain('  stuck');
      expect(t.lines().join('\n')).toContain(`  developer-01 is stuck: its process is stopped and does nothing. To let it go on:\n    kill -CONT ${supervisor.pid}`);
      expect(t.view().sessions[1]).toMatchObject({ state: 'stuck' });
      expect(t.view().sessions[1]).not.toHaveProperty('since');
      expect(t.view().stateMeanings.stuck).toContain('SIGCONT');
      supervisor.goOn();
      expect(t.row('developer-01')).toContain('  idle');
    } finally {
      supervisor.end();
    }
  });

  it('gives the pid of a stuck Claude member and lead, in the language of the team', () => {
    const t = team();
    const member = t.runs.read(RUN).members[1]!;
    t.fake.claude.live.set(t.runs.read(RUN).lead.session, 'idle');
    t.fake.claude.live.set(member.session, 'stuck');
    const pid = t.fake.claude.liveSessions().find((s) => s.name === member.session)!.pid;
    t.runs.update(RUN, (latest) => {
      latest.options.lang = 'pt-BR';
    });
    expect(t.row(member.name)).toContain('  stuck');
    expect(t.lines().join('\n')).toContain(`  ${member.name} está travado: o processo está parado e não faz nada. Para deixá-lo continuar:\n    kill -CONT ${pid}`);
    // Up, so nothing to resume.
    expect(t.lines().join('\n')).not.toContain('rein team resume');
  });
});
