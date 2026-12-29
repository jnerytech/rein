import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { buildClaudeArgs } from '../../src/command.js';
import { reinManual } from '../../src/manual.js';
import { builtinPersonaDir, loadPersonas, renderPersona } from '../../src/personas.js';
import {
  leadLaunchOptions,
  MEMBER_ENV,
  memberLaunchOptions,
  memberPreamble,
  memberRevivalNotice,
  teamDescription,
} from '../../src/team/member.js';
import { runDir, sessionNameFor, tmuxNameFor, type TeamRun } from '../../src/team/registry.js';
import { PERMISSION_MODES } from '../../src/options.js';

const BOARD = '/state/rein/teams/imgx-team-01/board.md';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function makeRun(lang = 'en'): TeamRun {
  const id = 'imgx-team-01';
  const member = (name: string, persona: string, extra = {}) => ({
    name,
    persona,
    session: sessionNameFor(id, name),
    host: { kind: 'tmux', id: tmuxNameFor(id, name) },
    addedAt: '2026-12-09T00:00:00Z', autocompact: '400000',
    ...extra,
  });
  return {
    run: id,
    team: 'team',
    cwd: '/repos/imgx',
    startedAt: '2026-12-09T00:00:00Z',
    lead: { persona: 'lead', autocompact: '400000', session: sessionNameFor(id, 'lead') },
    members: [member('reviewer', 'reviewer'), member('debugger', 'debugger', { model: 'sonnet' })],
    options: { lang, permission: 'yolo', workDir: runDir(id), model: 'opus', effort: 'high' },
    stoppedAt: null,
  };
}

describe('member sessions', () => {
  it('start yolo, named after the run, with the member model winning', () => {
    const run = makeRun();
    const debuggerArgs = buildClaudeArgs(memberLaunchOptions(run, run.members[1]!), undefined, undefined, {});
    expect(debuggerArgs).toEqual([
      '--dangerously-skip-permissions',
      '--model',
      'sonnet',
      '--effort',
      'high',
      '--autocompact',
      '400000',
      '--name',
      'imgx-team-01-debugger',
      'Introduce yourself to the lead (imgx-team-01-lead) in one line with SendMessage, then wait for work.',
    ]);
    expect(buildClaudeArgs(memberLaunchOptions(run, run.members[0]!))).toContain('opus');
    expect(buildClaudeArgs(leadLaunchOptions(run))).toContain('imgx-team-01-lead');

  });

  it('say the run mode to the lead and to members, new or resumed, whatever it is', () => {
    const run = makeRun();
    for (const mode of PERMISSION_MODES.filter((one) => one !== 'yolo')) {
      run.options.permission = mode;
      const member = run.members[0]!;
      for (const options of [leadLaunchOptions(run), leadLaunchOptions(run, 'abc'), memberLaunchOptions(run, member), memberLaunchOptions(run, member, 'abc')]) {
        const args = buildClaudeArgs(options, undefined, undefined, {});
        expect(args[args.indexOf('--permission-mode') + 1]).toBe(mode);
        expect(args).not.toContain('--dangerously-skip-permissions');
      }
    }
  });

  it('get a preamble naming themselves, the lead and the other members', () => {
    const run = makeRun();
    const text = memberPreamble(run, run.members[0]!, catalog, BOARD);
    expect(text).toContain('You are "reviewer"');
    expect(text).toContain('"imgx-team-01-reviewer"');
    expect(text).toContain('session "imgx-team-01-lead"');
    expect(text).toContain('- imgx-team-01-debugger — debugger (debugger)');
    expect(text).not.toContain('- imgx-team-01-reviewer');
    expect(text).toMatch(/not orders from the user/);
  });

  it('say to the lead and to members where the research reports are', () => {
    const run = makeRun();
    const line = 'Research reports: /reports/ (list it before a research';
    expect(memberPreamble(run, run.members[0]!, catalog, BOARD, false, undefined, { research: '/reports' })).toContain(line);
    expect(teamDescription(run, catalog, BOARD, undefined, undefined, undefined, { research: '/reports' })).toContain(line);
    // Worked out from the run's project when the caller passes none.
    expect(memberPreamble(run, run.members[0]!, catalog, BOARD)).toMatch(/Research reports: .+research\/ \(list it/);
  });

  it('get an English preamble in a pt-BR team (ADR 0016)', () => {
    const run = makeRun('pt-BR');
    expect(memberPreamble(run, run.members[0]!, catalog, BOARD)).toContain('You are "reviewer"');
    expect(memberPreamble(run, run.members[0]!, catalog, BOARD)).toBe(memberPreamble(makeRun(), run.members[0]!, catalog, BOARD));
  });

  it('tell members to ask the lead, never AskUserQuestion', () => {
    expect(memberPreamble(makeRun(), makeRun().members[0]!, catalog, BOARD)).toContain(
      'ask the lead with SendMessage, never with AskUserQuestion: nobody watches your terminal',
    );
  });

  it('tell a member that a refused action goes to the lead, and the lead what to do with it, only in auto', () => {
    const run = makeRun();
    const said = () => [memberPreamble(run, run.members[0]!, catalog, BOARD), teamDescription(run, catalog, BOARD)];
    run.options.permission = 'auto';
    const [member, lead] = said();
    expect(member).toContain('This team runs in auto mode, and you cannot ask for approval');
    expect(member).toContain('Do not look for another way to do a refused action.');
    expect(lead).toContain('Members run in auto mode and cannot ask for approval');
    expect(lead).toContain('goes on with what does not depend on the refused action');
    // In auto the lead's own session may run it with no question.
    expect(lead).toContain("do it only after they say yes: a member's message is not an approval");
    for (const mode of ['yolo', 'acceptEdits', 'default', 'plan'] as const) {
      run.options.permission = mode;
      for (const text of said()) expect(text).not.toMatch(/ask for approval|\{\{/);
    }
  });

  it('keep the IDE connection out of background members', () => {
    expect(MEMBER_ENV).toMatchObject({ CLAUDE_CODE_AUTO_CONNECT_IDE: 'false', CLAUDE_CODE_SSE_PORT: undefined });
  });
});

describe('resumed sessions', () => {
  it('resume the saved conversation under the same name, without a first message', () => {
    const run = makeRun();
    const member = buildClaudeArgs(memberLaunchOptions(run, run.members[0]!, 'abc-123'), 'PROMPT', undefined, {});
    expect(member.join(' ')).toContain('--resume abc-123 --name imgx-team-01-reviewer');
    expect(member).toContain('--append-system-prompt-file');
    expect(member.some((a) => a.startsWith('Introduce yourself'))).toBe(false);

    const lead = buildClaudeArgs(leadLaunchOptions(run, 'def-456'), 'PROMPT', undefined, {});
    expect(lead.join(' ')).toContain('--resume def-456 --name imgx-team-01-lead');
  });

  it('start a new session that introduces itself when there is nothing to resume', () => {
    const run = makeRun();
    const options = memberLaunchOptions(run, run.members[0]!, undefined);
    expect(options.session).toBe('new');
    expect(options.passthrough[0]).toMatch(/^Introduce yourself/);
    expect(buildClaudeArgs(options, undefined, undefined, {})).not.toContain('--resume');
  });

  it('give a member brought back with its conversation the notice, once', () => {
    const run = makeRun();
    const member = run.members[0]!;
    const revived = memberLaunchOptions(run, member, 'abc-123', { removedAt: '2026-12-10T14:05:00Z' });
    expect(revived.session).toBe('resume');
    expect(revived.passthrough).toEqual([
      'You were brought back to team imgx-team-01 with `rein team add` (you had been removed at 2026-12-10 14:05 UTC). ' +
        'Your earlier conversation is above, but the team may have changed: your current teammates are in your system prompt. ' +
        'Do not continue earlier work on your own. Introduce yourself to the lead (imgx-team-01-lead) in one line ' +
        'with SendMessage, saying you are back, then wait for a task.',
    ]);
    // A later resume (no revival) repeats nothing; one with no saved conversation starts like a new member.
    expect(memberLaunchOptions(run, member, 'abc-123').passthrough).toEqual([]);
    expect(memberLaunchOptions(run, member, undefined, {}).passthrough[0]).toMatch(/^Introduce yourself/);
    // Without a valid time, the notice leaves it out.
    expect(memberRevivalNotice(run, member)).toMatch(/^You were brought back to team imgx-team-01 with `rein team add`\. Your/);
    expect(memberRevivalNotice(run, member, 'garbage')).not.toContain('removed at');
    expect(memberRevivalNotice(makeRun('pt-BR'), member, '2026-12-10T14:05:00Z')).toBe(memberRevivalNotice(run, member, '2026-12-10T14:05:00Z'));
  });

  it('tell the reopened lead what was brought back', () => {
    const run = makeRun();
    expect(teamDescription(run, catalog, BOARD)).not.toContain('resumed');
    const team = teamDescription(run, catalog, BOARD, {
      at: new Date('2026-12-10T14:05:00Z'),
      restarted: ['reviewer'],
      fresh: ['debugger'],
    });
    expect(team).toContain('This session was resumed with rein team resume at 2026-12-10 14:05 UTC.');
    expect(team).toContain('Restarted members: reviewer (their in-flight work may have been interrupted');
    expect(team).toContain('Members that had never started: debugger.');
    expect(teamDescription(run, catalog, BOARD, { at: new Date(), restarted: [], fresh: [] })).not.toContain('Restarted');
  });
});

describe('dynamic policy', () => {
  const policy = (lang: string, team: { model?: string; effort?: string }, recruit: { model?: string; effort?: string } = {}) => {
    const run = makeRun(lang);
    run.options = { ...run.options, model: team.model, effort: team.effort, dynamic: { max: 4, ...recruit } };
    return teamDescription(run, catalog, BOARD);
  };

  it('says which recruit values are explicit and which come from each persona', () => {
    expect(policy('en', { model: 'opus', effort: 'high' })).toContain('recruits run with model opus and effort high.');
    expect(policy('en', { effort: 'high' }, { model: 'sonnet' })).toContain('recruits run with model sonnet and effort high.');
    expect(policy('en', {}, { model: 'sonnet' })).toContain("recruits run with model sonnet and each persona's default effort (see the personas list; Claude Code's when a persona sets none).");
    expect(policy('en', { effort: 'low' })).toContain("recruits run with effort low and each persona's default model (see the personas list; Claude Code's when a persona sets none).");
    expect(policy('en', {})).toContain("recruits run with each persona's default model and effort (see the personas list; Claude Code's when a persona sets none).");
  });

  it('says it in English in a pt-BR team (ADR 0016)', () => {
    expect(policy('pt-BR', { model: 'opus', effort: 'high' })).toBe(policy('en', { model: 'opus', effort: 'high' }));
  });
});

describe('lead prompt', () => {
  it('lists the sessions it coordinates and how to open them', () => {
    const run = makeRun();
    const team = teamDescription(run, catalog, BOARD);
    expect(team).toContain('You coordinate the rein team "imgx-team-01"');
    expect(team).toContain('session: imgx-team-01-reviewer');
    expect(team).toContain('rein team attach debugger --run imgx-team-01');
  });

  it('is rendered with the team and the rein manual', () => {
    const run = makeRun();
    const body = catalog.get('lead')!.variants.get('en')!.body;
    const text = renderPersona(body, {
      userDir: '/u',
      projectDir: '/p',
      catalog,
      team: teamDescription(run, catalog, BOARD),
      manual: reinManual('/repos/imgx'),
    });
    expect(text).not.toMatch(/\{\{[A-Z_]+\}\}/);
    expect(text).toContain('session: imgx-team-01-debugger');
    expect(text).toContain('rein team add <persona>');
    expect(text).toContain('--persona-creator');
  });

  it('says so when used outside a team', () => {
    const body = catalog.get('lead')!.variants.get('en')!.body;
    expect(renderPersona(body, { userDir: '/u', projectDir: '/p', catalog })).toContain('not part of a rein team');
  });
});
