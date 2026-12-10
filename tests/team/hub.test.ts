import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { hubDir, hubPluginArgs } from '../../src/team/hub.js';
import { coordinatorArgs, createRun, memberArgs, recordSessionAutocompact } from '../../src/team/launch.js';
import { readRun, writeRun } from '../../src/team/registry.js';
import { readSessionRecord } from '../../src/team/session-record.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

describe('rein hub', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'rein-state-'));
    delete process.env.REIN_HUB;
    delete process.env.REIN_AUTOCOMPACT;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it('ships next to rein', () => {
    expect(existsSync(join(hubDir(), '.claude-plugin', 'plugin.json'))).toBe(true);
  });

  it('is loaded by the coordinator only, at start and on resume', () => {
    const run = createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx');
    const plugin = ['--plugin-dir', hubDir()];
    const started = coordinatorArgs(run, catalog, undefined);
    expect(started.join('\n')).toContain(plugin.join('\n'));
    expect(coordinatorArgs(run, catalog, 'abc-123').join('\n')).toContain(['--resume', 'abc-123'].join('\n'));
    expect(coordinatorArgs(run, catalog, 'abc-123').join('\n')).toContain(plugin.join('\n'));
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
    expect(coordinatorArgs(run, catalog, undefined)).not.toContain('--plugin-dir');
  });

  it('records the auto-compact window the sessions start with', () => {
    expect(createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx').options.autocompact).toBe('256000');
    process.env.REIN_AUTOCOMPACT = '500000';
    expect(createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx').options.autocompact).toBe('500000');
    process.env.REIN_AUTOCOMPACT = 'off';
    expect(createRun(teamFromPersonas(['tester']), 'team', '/repos/imgx').options.autocompact).toBe('off');
  });

  it('records each session its own window when it starts, leaving the others as they were', () => {
    const run = createRun(teamFromPersonas(['tester', 'reviewer']), 'team', '/repos/imgx');
    writeRun(run);
    recordSessionAutocompact(run.run, null, {}, {});
    recordSessionAutocompact(run.run, 'tester-01', {}, {});
    recordSessionAutocompact(run.run, 'reviewer-01', {}, {});
    // A later resume with auto-compact off restarts only the coordinator and the reviewer.
    recordSessionAutocompact(run.run, null, {}, { REIN_AUTOCOMPACT: 'off' });
    recordSessionAutocompact(run.run, 'reviewer-01', {}, { REIN_AUTOCOMPACT: 'off' });
    // In each session's own file (rein 0.15+), not in the run record.
    const saved = readRun(run.run);
    const own = (session: string): string | undefined => readSessionRecord(run.run, session)?.autocompact;
    expect(own(saved.coordinator.session)).toBe('off');
    expect(saved.members.map((m) => [m.name, own(m.session)])).toEqual([
      ['tester-01', '256000'],
      ['reviewer-01', 'off'],
    ]);
    // The team-wide value stays the one of its start.
    expect(saved.options.autocompact).toBe('256000');
    // A run that cannot be read or locked does not keep the session from starting.
    expect(() => recordSessionAutocompact('missing-run-01', null, {}, {})).not.toThrow();
  });
});
