import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { activeMembers, hostOf, migrateRun } from '../../src/shared/run-record.js';
import { attachMember, isRunActive, memberState, printStatus, removeMember, stopRun } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, claimNewRun, resumeTeam } from '../../src/team/launch.js';
import { teamDescription } from '../../src/team/member.js';
import type { TeamRun } from '../../src/team/registry.js';
import { FakeHost } from '../fakes/fake-host.js';
import { fakePorts } from '../fakes/ports.js';

// Same guard as scenarios.test.ts: only fakes, never real tmux or Claude Code's files.
vi.mock('../../src/team/tmux.js', () => {
  const reached = () => {
    throw new Error('a test reached tmux');
  };
  const names = ['hasTmux', 'requireTmux', 'hasSession', 'newSessionArgs', 'remainOnExitArgs', 'newDetachedSession', 'isPaneDead', 'killSession', 'attachSession'];
  return { ...Object.fromEntries(names.map((n) => [n, reached])), attachCommand: (name: string) => `tmux attach -t ${name}` };
});
vi.mock('../../src/claude-store.js', async (original) => ({
  ...(await original<object>()),
  fsClaudeStore: () => {
    throw new Error("a test reached Claude Code's files");
  },
}));

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const FIXTURES = ['v0-0.12-static.json', 'v0-0.13-dynamic.json', 'v0-0.14-removed-revived.json'];

beforeAll(() => {
  const home = mkdtempSync(join(tmpdir(), 'rein-host-record-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'claude'));
});
afterAll(() => vi.unstubAllEnvs());

function fixture(name: string): TeamRun {
  return migrateRun(JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'runs', name), 'utf8')));
}

describe('host in the run record', () => {
  it('a new record names its host and mirrors the id in tmux', () => {
    const ports = fakePorts(NOW);
    const run = claimNewRun(teamFromPersonas(['tester', 'reviewer']), 'team', CWD, {}, ports);
    for (const m of ports.runs.read(run.run).members) {
      expect(m.host).toEqual({ kind: 'tmux', id: `rein-imgx-team-01-${m.name}` });
      expect(m.tmux).toBe(m.host!.id);
    }
    const { member } = addMember(run, 'developer', {}, catalog, NOW, ports);
    expect(member.host).toEqual({ kind: 'tmux', id: 'rein-imgx-team-01-developer-01' });
    expect(member.tmux).toBe(member.host!.id);
    expect(ports.host.starts.map((s) => s.id)).toEqual([member.host!.id]);
  });

  it('a host other than tmux needs a newer run record', () => {
    const ports = fakePorts(NOW);
    ports.host = new FakeHost('termix');
    expect(() => claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, ports)).toThrow(
      'session host kind termix needs a newer run record (schema version 2)',
    );
    expect(ports.runs.records.size).toBe(0);
  });

  it('hostOf: an older record runs in tmux under its tmux name', () => {
    const m = { name: 'a-01', persona: 'a', session: 's', tmux: 'rein-x-a-01', addedAt: '' };
    expect(hostOf(m)).toEqual({ kind: 'tmux', id: 'rein-x-a-01' });
    expect(hostOf({ ...m, host: { kind: 'termix', id: 'tab-3' } })).toEqual({ kind: 'termix', id: 'tab-3' });
  });

  it('the coordinator is told how to open each member, from its host', () => {
    const ports = fakePorts(NOW);
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, ports);
    expect(teamDescription(run, catalog, undefined, ports.host)).toContain('fake attach rein-imgx-team-01-tester-01');
  });

  describe.each(FIXTURES)('a record from rein 0.12–0.14 (%s)', (name) => {
    it('status, attach and stop use its tmux names', () => {
      const ports = fakePorts(NOW);
      const run = fixture(name);
      ports.runs.put(run);
      const active = activeMembers(run);
      for (const m of active) ports.host.start(m.tmux, { cwd: run.cwd, argv: ['claude'], env: {} });

      printStatus(run, ports);
      for (const m of active) {
        expect(memberState(m, ports)).toBe('starting');
        expect(ports.info.some((line) => line.includes(m.name) && line.includes(`fake attach ${m.tmux}`))).toBe(true);
      }

      expect(attachMember(run, active[0]!.name, ports)).toBe(0);
      expect(ports.host.attached).toEqual([active[0]!.tmux]);

      expect(stopRun(ports.runs.read(run.run), ports)).toBe(active.length);
      expect(ports.host.sessions.size).toBe(0);
    });

    it('resume restarts its members under their tmux names', () => {
      const ports = fakePorts(NOW);
      const run = fixture(name);
      ports.runs.put({ ...run, stoppedAt: null });
      resumeTeam(ports.runs.read(run.run), catalog, { interactive: true }, ports);
      expect(ports.host.starts.map((s) => s.id)).toEqual(activeMembers(run).map((m) => m.tmux));
    });
  });

  describe('a member in a host this rein does not have', () => {
    function termixRun() {
      const ports = fakePorts(NOW);
      const run = claimNewRun(teamFromPersonas(['tester', 'reviewer']), 'team', CWD, {}, ports);
      ports.runs.update(run.run, (r) => {
        r.members[0]!.host = { kind: 'termix', id: 'tab-1' };
      });
      ports.host.start('rein-imgx-team-01-reviewer-01', { cwd: CWD, argv: ['claude'], env: {} });
      return { ports, run: ports.runs.read(run.run) };
    }

    it('attach is a UsageError, not a crash', () => {
      const { ports, run } = termixRun();
      expect(() => attachMember(run, 'tester-01', ports)).toThrow(UsageError);
      expect(() => attachMember(run, 'tester-01', ports)).toThrow('session host termix is not available in this rein');
    });

    it('status shows it as unknown, and stop warns and stops the rest', () => {
      const { ports, run } = termixRun();
      expect(memberState(run.members[0]!, ports)).toBe('unknown');
      expect(isRunActive(run, ports)).toBe(true);
      printStatus(run, ports);
      expect(ports.info.find((l) => l.includes('tester-01'))).toContain('unknown   (termix session tab-1; this rein cannot open it)');

      expect(stopRun(run, ports)).toBe(1);
      expect(ports.warnings).toEqual(['rein: tester-01 runs in session host termix, which this rein cannot stop']);
      expect(removeMember(ports.runs.read(run.run), 'tester-01', undefined, {}, NOW, ports).removedAt).toBe(NOW.toISOString());
    });

    it('the coordinator is told it cannot be opened from here', () => {
      const { ports, run } = termixRun();
      const team = teamDescription(run, catalog, undefined, ports.host);
      expect(team).toContain('(termix session tab-1; this rein cannot open it)');
      expect(team).toContain('fake attach rein-imgx-team-01-reviewer-01');
    });

    it('resume brings back the rest and opens the coordinator', () => {
      const { ports, run } = termixRun();
      ports.host.stop('rein-imgx-team-01-reviewer-01');
      resumeTeam(run, catalog, { interactive: true }, ports);
      expect(ports.host.starts.at(-1)!.id).toBe('rein-imgx-team-01-reviewer-01');
      expect(ports.host.starts.some((s) => s.id === 'tab-1')).toBe(false);
      expect(ports.execs).toHaveLength(1);
    });

    it('add refuses to bring it back before changing the record', () => {
      const { ports, run } = termixRun();
      ports.runs.update(run.run, (r) => {
        r.members[0]!.removedAt = NOW.toISOString();
      });
      const before = ports.runs.read(run.run);
      expect(() => addMember(before, 'tester-01', {}, catalog, NOW, ports)).toThrow('session host termix is not available in this rein');
      expect(ports.runs.read(run.run)).toEqual(before);
      expect(ports.host.starts.map((s) => s.id)).toEqual(['rein-imgx-team-01-reviewer-01']);
    });
  });
});
