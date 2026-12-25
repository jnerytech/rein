import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { hubDir, hubPluginArgs } from '../../src/team/hub.js';
import { leadArgs, createRun, memberArgs } from '../../src/team/launch.js';
import { fsSessionRecords } from '../../src/team/ports.js';
import { readRun, stateDir, writeRun } from '../../src/team/registry.js';
import { readSessionRecord } from '../../src/team/session-record.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

describe('rein hub', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.XDG_STATE_HOME = tmpDir('rein-state-');
    delete process.env.REIN_HUB;
    delete process.env.REIN_AUTOCOMPACT;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it('ships next to rein', () => {
    expect(existsSync(join(hubDir(), '.claude-plugin', 'plugin.json'))).toBe(true);
  });

  it('is loaded by the lead only, at start and on resume', () => {
    const run = createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx');
    const plugin = ['--plugin-dir', hubDir()];
    const started = leadArgs(run, catalog, undefined);
    expect(started.join('\n')).toContain(plugin.join('\n'));
    expect(leadArgs(run, catalog, 'abc-123').join('\n')).toContain(['--resume', 'abc-123'].join('\n'));
    expect(leadArgs(run, catalog, 'abc-123').join('\n')).toContain(plugin.join('\n'));
    expect(memberArgs(run, run.members[0]!, catalog, undefined)).not.toContain('--plugin-dir');
    expect(memberArgs(run, run.members[0]!, catalog, 'abc-123')).not.toContain('--plugin-dir');
  });

  it('is left out with REIN_HUB=off or when the mod is missing', () => {
    expect(hubPluginArgs({}, '/pkg/mods/rein-hub', () => true)).toEqual(['--plugin-dir', '/pkg/mods/rein-hub']);
    expect(hubPluginArgs({ REIN_HUB: 'off' }, '/pkg/mods/rein-hub', () => true)).toEqual([]);
    expect(hubPluginArgs({ REIN_HUB: 'OFF ' }, '/pkg/mods/rein-hub', () => true)).toEqual([]);
    expect(hubPluginArgs({}, '/pkg/mods/rein-hub', () => false)).toEqual([]);
    process.env.REIN_HUB = 'off';
    const run = createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx');
    expect(leadArgs(run, catalog, undefined)).not.toContain('--plugin-dir');
  });

  it('records the auto-compact window the sessions start with', () => {
    const windows = () => {
      const run = createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx');
      return [run.lead.autocompact, run.members[0]!.autocompact];
    };
    expect(windows()).toEqual(['400000', '400000']);
    process.env.REIN_AUTOCOMPACT = '500000';
    expect(windows()).toEqual(['500000', '500000']);
    process.env.REIN_AUTOCOMPACT = 'off';
    expect(windows()).toEqual(['off', 'off']);
  });

  /** What the process of a session records as it starts, with the environment it has. */
  const record = (id: string, member: string | null, env: NodeJS.ProcessEnv): void => {
    const run = readRun(id);
    const session = member === null ? run.lead : run.members.find((m) => m.name === member)!;
    fsSessionRecords(stateDir(), env).record(id, session.session);
  };

  it('records each session its own window when it starts, leaving the others as they were', () => {
    const run = createRun(teamFromPersonas(['tester', 'reviewer']), 'team', '/repos/imgx');
    writeRun(run);
    record(run.run, null, {});
    record(run.run, 'tester-01', {});
    record(run.run, 'reviewer-01', {});
    // A later resume from a shell with auto-compact off restarts only the lead and the reviewer:
    // each keeps the window it was created with.
    record(run.run, null, { REIN_AUTOCOMPACT: 'off' });
    record(run.run, 'reviewer-01', { REIN_AUTOCOMPACT: 'off' });
    // In each session's own file (rein 0.15+), not in the run record.
    const saved = readRun(run.run);
    const own = (session: string): string | undefined => readSessionRecord(run.run, session)?.autocompact;
    expect(own(saved.lead.session)).toBe('400000');
    expect(saved.members.map((m) => [m.name, own(m.session)])).toEqual([
      ['tester-01', '400000'],
      ['reviewer-01', '400000'],
    ]);
    // A run that cannot be read or locked does not keep the session from starting.
    expect(() => fsSessionRecords(stateDir(), {}).record('missing-run-01', 'missing')).not.toThrow();
  });
});
