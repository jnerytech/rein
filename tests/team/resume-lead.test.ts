import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { resumeTeam, startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// `rein team resume` reopens the lead's own conversation, however the lead closed.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-11T12:00:00Z');

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('rein team resume of a lead that was open when rein planned', () => {
  it.each([true, false])('opens its saved conversation when it closed before rein got there, and says so (claude refreshes prompts: %s)', (refreshes) => {
    const base = realpathSync(tmpDir('rein-resume-lead-'));
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const fake: FakePorts = fakePorts(NOW, env);
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fake, runs, sessions };
    startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd }, ports);
    if (!refreshes) fake.unsupported.add('--system-prompt-snapshot');
    const run = runs.read('shop-team-01');
    fake.claude.save(cwd, run.lead.session, 'conversation-of-lead', NOW);
    fake.claude.live.set(run.lead.session, 'idle');
    // It closes while the members come back.
    const start = fake.host.start.bind(fake.host);
    for (const m of run.members) fake.host.stop(m.host!.id);
    fake.host.start = (...call) => {
      fake.claude.live.delete(run.lead.session);
      return start(...call);
    };
    fake.execs.length = 0;
    fake.info.length = 0;

    resumeTeam(run, catalog, { interactive: true }, ports);

    const args = fake.execs.at(-1)!.args;
    expect(args[args.indexOf('--resume') + 1]).toBe('conversation-of-lead');
    expect(args.includes('--system-prompt-snapshot')).toBe(refreshes);
    expect(fake.info.join('\n')).toContain('Resuming the lead');
    expect(fake.warnings.filter((w) => w.includes('cannot refresh the system prompt'))).toHaveLength(refreshes ? 0 : 1);
  });
});
