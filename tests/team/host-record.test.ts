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
import { pruneRuns } from '../../src/team/prune.js';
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

  it('list shows older runs apart from the resumable ones, stopped or not', () => {
    const raw = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'runs', FIXTURES[0]!), 'utf8'));
    const cwd = raw.cwd as string;
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(join(stateDir(), `${raw.run}.json`), JSON.stringify({ ...raw, stoppedAt: NOW.toISOString() }));
    const current = claimNewRun(teamFromPersonas(['tester']), 'team', cwd, {}, fakePorts(NOW));
    writeRun(current);
    const ports = fakePorts(NOW);

    printList(new Set(['tester']), cwd, ports);

    const resumable = ports.info.indexOf('\nResumable here:');
    const older = ports.info.findIndex((line) => line.startsWith('\nFrom an older rein here'));
    expect(ports.info[resumable + 1]).toMatch(new RegExp(`^  ${current.run} .*rein team resume ${current.run}$`));
    expect(ports.info[older]).toBe('\nFrom an older rein here (rein team prune deletes them; close any tmux session they left by hand):');
    expect(ports.info[older + 1]).toMatch(new RegExp(`^  ${raw.run}  started `));
    // Only under its own heading, never as resumable.
    expect(ports.info.filter((line) => line.includes(raw.run))).toHaveLength(1);
  });

  describe.each(FIXTURES)('a record from rein 0.12–0.14 (%s)', (name) => {
    const refusal = (run: TeamRun) => `run ${run.run} is from an older rein (record version 0): close any tmux session it left by hand (tmux ls), then rein team prune ${run.run}`;

    it('status says it in one line, and nothing of the record is acted on', () => {
      const ports = fakePorts(NOW);
      const run = fixture(name);
      ports.runs.put(run);

      printStatus(run, ports);

      expect(ports.info).toEqual([refusal(run)]);
      expect(activeMembers(run)).toEqual([]);
    });

    it('stop, resume, add, attach and a member session refuse it (ADR 0008)', () => {
      const ports = fakePorts(NOW);
      const run = fixture(name);
      ports.runs.put({ ...run, stoppedAt: null });
      expect(() => stopRun(ports.runs.read(run.run), ports)).toThrow(refusal(run));
      expect(() => resumeTeam(ports.runs.read(run.run), catalog, { interactive: true }, ports)).toThrow(refusal(run));
      expect(() => addMember(ports.runs.read(run.run), 'tester', {}, catalog, NOW, ports)).toThrow(refusal(run));
      expect(() => attachMember(ports.runs.read(run.run), 'tester', ports)).toThrow(refusal(run));
      expect(() => runMemberSession(run.run, 'tester', catalog, undefined, ports)).toThrow(refusal(run));
      expect(ports.host.starts).toEqual([]);
      expect(ports.execs).toEqual([]);
    });

    it('prune deletes it, its project folder gone or not', () => {
      const ports = fakePorts(NOW);
      const run = fixture(name);
      ports.runs.put(run);
      ports.folderExists = () => false;

      expect(pruneRuns([run], ports)).toEqual([run.run]);

      expect(ports.runs.records.size).toBe(0);
    });
  });
});
