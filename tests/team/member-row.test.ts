import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_STATE_VERSION, agentStatePath } from '../../src/shared/agent-state.js';
import type { HostSpec } from '../../src/team/host.js';
import { openState } from '../../src/team/member-row.js';
import { pruneEntry } from '../../src/team/prune.js';
import { stateDir, type RunMember, type TeamRun } from '../../src/team/registry.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

const RUN = 'shop-01';

/** A run with one member on opencode, and its state file as `text`, or as its supervisor `pid` would write it. */
function setup({ pid, text }: { pid?: number; text?: string } = {}) {
  const env = { XDG_STATE_HOME: tmpDir('rein-alive-') };
  const ports = fakePorts(undefined, env);
  const member = { name: 'dev-01', persona: 'developer', session: 'ses-dev-01', host: { kind: 'tmux', id: 'dev-01' }, addedAt: '2026-12-23T00:00:00Z', program: { name: 'opencode', session: 'ses_1' } } as unknown as RunMember;
  const run = { schemaVersion: 7, run: RUN, team: 'shop', cwd: env.XDG_STATE_HOME, startedAt: '2026-12-23T00:00:00Z', stoppedAt: null, lead: { persona: 'lead', session: 'lead' }, options: { workDir: env.XDG_STATE_HOME }, members: [member] } as unknown as TeamRun;
  if (pid !== undefined || text !== undefined) {
    const path = agentStatePath(stateDir(env), RUN, 'dev-01');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text ?? JSON.stringify({ version: AGENT_STATE_VERSION, run: RUN, member: 'dev-01', at: Date.now(), state: 'busy', supervisor: { pid } }));
  }
  return { ports, run, member, open: () => openState(run, member, ports), pane: () => ports.host.start('dev-01', {} as HostSpec) };
}

describe('whether a member on another program is open', () => {
  it('is what its state file says while its pane runs', () => {
    const s = setup({ pid: process.pid });
    s.pane();
    expect(s.open()).toBe('busy');
  });

  it('is open while a process of it runs, though its pane is gone, and its run is not pruned', () => {
    const left = spawn('sleep', ['600']);
    try {
      const s = setup({ pid: left.pid! });
      expect(s.open()).toBe('unknown');
      expect(pruneEntry(s.run, s.ports).state).toBe('running');
    } finally {
      left.kill('SIGKILL');
    }
  });

  it('is closed with no pane and no process', () => {
    expect(setup().open()).toBeUndefined();
    const ended = setup({ pid: 2 ** 22 - 1 });
    expect(ended.open()).toBeUndefined();
    expect(pruneEntry(ended.run, ended.ports).state).toBe('resumable');
  });

  it('counts what cannot be told as open: a state file that cannot be read, a host this rein lacks', () => {
    expect(setup({ text: 'not json' }).open()).toBe('unknown');
    const s = setup();
    Object.assign(s.member, { host: { kind: 'another', id: 'x' } });
    expect(s.open()).toBe('unknown');
  });
});
