import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { activeMembers, hostOf, migrateRun } from '../../src/shared/run-record.js';
import { attachMember, printList, printStatus, removeMember, stopRun } from '../../src/team/commands.js';
import { isRunActive, memberState } from '../../src/team/run-state.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, resumeTeam, runMemberSession } from '../../src/team/launch.js';
import { teamDescription } from '../../src/team/member.js';
import { stateDir, writeRun, type TeamRun } from '../../src/team/registry.js';
import { FakeHost } from '../fakes/fake-host.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { claimNewRun } from '../fakes/claim-run.js';

const BOARD = '/state/rein/teams/imgx-team-01/board.md';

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
  const home = tmpDir('rein-host-record-');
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
      'session host kind termix needs a newer run record (a schema version above 7)',
    );
    expect(ports.runs.records.size).toBe(0);
  });

  it('hostOf: an older record runs in tmux under its tmux name', () => {
    const m = { name: 'a-01', persona: 'a', session: 's', tmux: 'rein-x-a-01', addedAt: '' };
    expect(hostOf(m)).toEqual({ kind: 'tmux', id: 'rein-x-a-01' });
    expect(hostOf({ ...m, host: { kind: 'termix', id: 'tab-3' } })).toEqual({ kind: 'termix', id: 'tab-3' });
  });

  it('the lead is told how to open each member, from its host', () => {
    const ports = fakePorts(NOW);
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, ports);
    expect(teamDescription(run, catalog, BOARD, undefined, ports.host)).toContain('fake attach rein-imgx-team-01-tester-01');
  });

  it('list shows older runs apart from the resumable ones, since resume refuses them', () => {
    const raw = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'runs', FIXTURES[0]!), 'utf8'));
    const cwd = raw.cwd as string;
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(join(stateDir(), `${raw.run}.json`), JSON.stringify({ ...raw, stoppedAt: null }));
    const current = claimNewRun(teamFromPersonas(['tester']), 'team', cwd, {}, fakePorts(NOW));
    writeRun(current);
    const ports = fakePorts(NOW);

    printList(new Set(['tester']), cwd, ports);

    const resumable = ports.info.indexOf('\nResumable here:');
    const older = ports.info.findIndex((line) => line.startsWith('\nFrom an older rein here'));
    expect(ports.info[resumable + 1]).toMatch(new RegExp(`^  ${current.run} .*rein team resume ${current.run}$`));
    expect(ports.info[older]).toBe('\nFrom an older rein here (resume refuses them; start a new team, and rein team prune deletes them):');
    expect(ports.info[older + 1]).toMatch(new RegExp(`^  ${raw.run}  started `));
    // Only under its own heading, never as resumable.
    expect(ports.info.filter((line) => line.includes(raw.run))).toHaveLength(1);
  });

  describe.each(FIXTURES)('a record from rein 0.12–0.14 (%s)', (name) => {
    it('status lists it with its tmux names; stop ends them without writing the record', () => {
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
      expect(ports.info.at(-1)).toBe('(from an older rein; start a new team)');

      expect(stopRun(ports.runs.read(run.run), ports)).toBe(active.length);
      expect(ports.host.sessions.size).toBe(0);
      expect(ports.warnings).toEqual([`rein: run ${run.run} was written by an older rein; stopped its sessions without updating the record`]);
    });

    it('resume, add, attach and a member session refuse it: start a new team (ADR 0004)', () => {
      const ports = fakePorts(NOW);
      const run = fixture(name);
      ports.runs.put({ ...run, stoppedAt: null });
      const refused = `run ${run.run} is from an older rein; start a new team`;
      expect(() => resumeTeam(ports.runs.read(run.run), catalog, { interactive: true }, ports)).toThrow(refused);
      expect(() => addMember(ports.runs.read(run.run), 'tester', {}, catalog, NOW, ports)).toThrow(refused);
      expect(() => attachMember(ports.runs.read(run.run), activeMembers(run)[0]!.name, ports)).toThrow(refused);
      expect(() => runMemberSession(run.run, activeMembers(run)[0]!.name, catalog, undefined, ports)).toThrow(refused);
      expect(ports.host.starts).toEqual([]);
      expect(ports.execs).toEqual([]);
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
      expect(ports.info.find((l) => l.includes('tester-01'))).toContain('unknown   (tab-1: session host termix is not available in this rein)');

      expect(stopRun(run, ports)).toBe(1);
      expect(ports.warnings).toEqual(['rein: tester-01 was not stopped: session host termix is not available in this rein']);
      expect(removeMember(ports.runs.read(run.run), 'tester-01', undefined, {}, NOW, ports).removedAt).toBe(NOW.toISOString());
    });

    it('the lead is told it cannot be opened from here', () => {
      const { ports, run } = termixRun();
      const team = teamDescription(run, catalog, BOARD, undefined, ports.host);
      expect(team).toContain('(tab-1: session host termix is not available in this rein)');
      expect(team).toContain('fake attach rein-imgx-team-01-reviewer-01');
    });

    it('a pt-BR team\'s lead is told it in English', () => {
      const { ports, run } = termixRun();
      const team = teamDescription({ ...run, options: { ...run.options, lang: 'pt-BR' } }, catalog, BOARD, undefined, ports.host);
      expect(team).toContain('(tab-1: session host termix is not available in this rein)');
    });

    it('resume brings back the rest and opens the lead', () => {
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
