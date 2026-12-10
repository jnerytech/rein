import { describe, expect, it } from 'vitest';
import { coordinatorStep, planResume, stillExited, type SessionStates } from '../../src/team/launch.js';
import { sessionNameFor, tmuxNameFor, type TeamRun } from '../../src/team/registry.js';

function makeRun(memberNames: string[]): TeamRun {
  const id = 'imgx-team-01';
  return {
    run: id,
    team: 'team',
    cwd: '/repos/imgx',
    startedAt: '2026-12-09T00:00:00Z',
    coordinator: { persona: 'coordinator', session: sessionNameFor(id, 'coordinator') },
    members: memberNames.map((name) => ({
      name,
      persona: 'tester',
      session: sessionNameFor(id, name),
      tmux: tmuxNameFor(id, name),
      addedAt: '2026-12-09T00:00:00Z',
    })),
    options: { lang: 'en', permission: 'yolo' },
    stoppedAt: null,
  };
}

function states(members: Record<string, string>, coordinator?: string): SessionStates {
  return { member: (m) => members[m.name]!, coordinator: () => coordinator };
}

describe('planResume', () => {
  it('keeps live and starting members, starts stopped ones and restarts exited ones', () => {
    const run = makeRun(['idle-01', 'busy-01', 'starting-01', 'exited-01', 'stopped-01']);
    const plan = planResume(
      run,
      states({ 'idle-01': 'idle', 'busy-01': 'busy', 'starting-01': 'starting', 'exited-01': 'exited', 'stopped-01': 'stopped' }),
    );
    expect(plan.members.map((p) => [p.member.name, p.action])).toEqual([
      ['idle-01', 'keep'],
      ['busy-01', 'keep'],
      ['starting-01', 'keep'],
      ['exited-01', 'restart'],
      ['stopped-01', 'start'],
    ]);
    expect(plan.coordinator).toEqual({ action: 'open' });
  });

  it('leaves a coordinator that is open elsewhere alone', () => {
    const plan = planResume(makeRun(['tester-01']), states({ 'tester-01': 'stopped' }, 'idle'));
    expect(plan.coordinator).toEqual({ action: 'alive', state: 'idle' });
    expect(plan.members[0]!.action).toBe('start');
  });
});

describe('coordinatorStep', () => {
  it('opens the coordinator only in a terminal, and never a second time', () => {
    expect(coordinatorStep(true, true)).toBe('alive');
    expect(coordinatorStep(true, false)).toBe('alive');
    expect(coordinatorStep(false, true)).toBe('open');
    // E.g. a member running resume through its Bash tool: claude would hang the tool.
    expect(coordinatorStep(false, false)).toBe('tell');
  });
});

describe('stillExited', () => {
  const probe = (has: boolean, dead: boolean) => ({ hasSession: () => has, isPaneDead: () => dead });

  it('does not kill a pane another resume brought back meanwhile', () => {
    expect(stillExited('t', probe(true, true))).toBe(true);
    expect(stillExited('t', probe(true, false))).toBe(false);
    // Gone already: start it (tmux's duplicate-session check covers a concurrent start).
    expect(stillExited('t', probe(false, false))).toBe(true);
  });
});
