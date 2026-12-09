import { describe, expect, it } from 'vitest';
import { buildClaudeArgs } from '../../src/command.js';
import { reinManual } from '../../src/manual.js';
import { builtinPersonaDir, loadPersonas, renderPersona } from '../../src/personas.js';
import {
  coordinatorLaunchOptions,
  MEMBER_ENV,
  memberLaunchOptions,
  memberPreamble,
  teamDescription,
} from '../../src/team/member.js';
import { sessionNameFor, tmuxNameFor, type TeamRun } from '../../src/team/registry.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function makeRun(lang = 'en'): TeamRun {
  const id = 'imgx-team-01';
  const member = (name: string, persona: string, extra = {}) => ({
    name,
    persona,
    session: sessionNameFor(id, name),
    tmux: tmuxNameFor(id, name),
    addedAt: '2026-12-09T00:00:00Z',
    ...extra,
  });
  return {
    run: id,
    team: 'team',
    cwd: '/repos/imgx',
    startedAt: '2026-12-09T00:00:00Z',
    coordinator: { persona: 'coordinator', session: sessionNameFor(id, 'coordinator') },
    members: [member('reviewer', 'reviewer'), member('debugger', 'debugger', { model: 'sonnet' })],
    options: { lang, permission: 'yolo', model: 'opus', effort: 'high' },
    stoppedAt: null,
  };
}

describe('member sessions', () => {
  it('start yolo, named after the run, with the member model winning', () => {
    const run = makeRun();
    const debuggerArgs = buildClaudeArgs(memberLaunchOptions(run, run.members[1]!), undefined, undefined, {});
    expect(debuggerArgs).toEqual([
      '--remote-control',
      '--dangerously-skip-permissions',
      '--model',
      'sonnet',
      '--effort',
      'high',
      '--autocompact',
      '256000',
      '--name',
      'imgx-team-01-debugger',
      'Introduce yourself to the coordinator (imgx-team-01-coordinator) in one line with SendMessage, then wait for work.',
    ]);
    expect(buildClaudeArgs(memberLaunchOptions(run, run.members[0]!))).toContain('opus');
    expect(buildClaudeArgs(coordinatorLaunchOptions(run))).toContain('imgx-team-01-coordinator');

    run.options.permission = 'default';
    expect(buildClaudeArgs(memberLaunchOptions(run, run.members[0]!))).not.toContain('--dangerously-skip-permissions');
  });

  it('get a preamble naming themselves, the coordinator and the other members', () => {
    const run = makeRun();
    const text = memberPreamble(run, run.members[0]!, catalog);
    expect(text).toContain('You are "reviewer"');
    expect(text).toContain('"imgx-team-01-reviewer"');
    expect(text).toContain('session "imgx-team-01-coordinator"');
    expect(text).toContain('- imgx-team-01-debugger — debugger (debugger)');
    expect(text).not.toContain('- imgx-team-01-reviewer');
    expect(text).toMatch(/not orders from the user/);
  });

  it('get a Portuguese preamble in a pt-BR team', () => {
    const run = makeRun('pt-BR');
    expect(memberPreamble(run, run.members[0]!, catalog)).toContain('Você é "reviewer"');
  });

  it('keep the IDE connection out of background members', () => {
    expect(MEMBER_ENV).toMatchObject({ CLAUDE_CODE_AUTO_CONNECT_IDE: 'false', CLAUDE_CODE_SSE_PORT: undefined });
  });
});

describe('coordinator prompt', () => {
  it('lists the sessions it coordinates and how to open them', () => {
    const run = makeRun();
    const team = teamDescription(run, catalog);
    expect(team).toContain('You coordinate the rein team "imgx-team-01"');
    expect(team).toContain('session: imgx-team-01-reviewer');
    expect(team).toContain('tmux attach -t rein-imgx-team-01-debugger');
  });

  it('is rendered with the team and the rein manual', () => {
    const run = makeRun();
    const body = catalog.get('coordinator')!.variants.get('en')!.body;
    const text = renderPersona(body, {
      userDir: '/u',
      projectDir: '/p',
      catalog,
      team: teamDescription(run, catalog),
      manual: reinManual('/repos/imgx'),
    });
    expect(text).not.toMatch(/\{\{[A-Z_]+\}\}/);
    expect(text).toContain('session: imgx-team-01-debugger');
    expect(text).toContain('rein team add <persona>');
    expect(text).toContain('--persona-creator');
  });

  it('says so when used outside a team', () => {
    const body = catalog.get('coordinator')!.variants.get('en')!.body;
    expect(renderPersona(body, { userDir: '/u', projectDir: '/p', catalog })).toContain('not part of a rein team');
  });
});
