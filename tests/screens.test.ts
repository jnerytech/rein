import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messageLines, type Message } from '../src/message.js';
import { errorShown } from '../src/say.js';
import { MENU_TEXTS, type MenuTexts } from '../src/menu-texts.js';
import { RUN_SCHEMA_VERSION } from '../src/shared/run-record.js';
import { teamFromPersonas } from '../src/team/definition.js';
import { createRun } from '../src/team/run-factory.js';
import { showModelCalls } from '../src/team/model-calls.js';
import { showQuota } from '../src/team/quota.js';
import { refreshedMessage } from '../src/team/refresh.js';
import { setMessage } from '../src/team/set.js';
import { addedMessage, resumedMessage, startedMessage } from '../src/team/start-view.js';
import { statusMessage } from '../src/team/status-view.js';
import type { TeamPorts } from '../src/team/ports.js';
import type { TeamRun } from '../src/team/registry.js';
import { fakePorts } from './fakes/ports.js';
import { tmpDir } from './fakes/tmp.js';
import { copiesStay } from '../src/team/prune.js';
import type { SweepEntry } from '../src/team/sweep.js';
import { swept } from '../src/team/sweep-view.js';

const folder = (member: string) => join(homedir(), 'shop', '.rein', 'worktrees', 'shop-review-01', member);
const kept = (member: string, more: Partial<SweepEntry>): SweepEntry => ({
  member,
  path: folder(member),
  branch: `rein/shop-review-01/${member}`,
  base: 'main',
  outcome: 'kept',
  leaving: true,
  ...more,
});

/** What a sweep kept: every kind of row, and every command. */
const sweptAt = (texts: MenuTexts): Message[] =>
  swept(
    [
      kept('developer-01', { work: 'x', take: 'main', holds: { commits: 3, changed: 2, submodules: ['vendor'] }, submodule: true }),
      kept('developer-02', { work: 'x', holds: { head: { at: 'branch', name: 'release-2', commit: '9f8e7d6' } } }),
      kept('developer-03', { work: 'x', holds: { head: { at: 'tag', name: 'v2', commit: '9f8e7d6' } } }),
      kept('tech-writer-01', { work: 'x', holds: { head: { at: 'none', commit: '5c4d3e2' } } }),
      kept('tester-01', { work: 'x', holds: { head: { at: 'unknown' } } }),
      kept('devops-01', { away: true, note: texts.sweep.unmounted('/mnt/work') }),
      kept('reviewer-01', { note: texts.sweep.sessionOpen }),
    ],
    texts,
  ).warnings;

const NOW = new Date('2026-12-28T12:00:00Z');
const state = tmpDir('rein-screens-');

/** A dynamic team of three with worktrees, whose tester is down. */
function team(texts: MenuTexts): { run: TeamRun; ports: TeamPorts } {
  const ports = fakePorts(NOW, { HOME: state, XDG_STATE_HOME: state, XDG_CONFIG_HOME: state });
  const lang = texts === MENU_TEXTS.en ? 'en' : 'pt-BR';
  const run = createRun({ ...teamFromPersonas(['developer', 'reviewer', 'tester']), lang, dynamic: { max: 8 } }, 'review', '/srv/shop');
  run.options.worktrees = { base: 'main' };
  run.options.repoOnly = true;
  run.options.quota = { limits: { '5h': 80, '7d': 60 } };
  Object.assign(run.lead, { model: 'opus', effort: 'medium' });
  for (const member of run.members) Object.assign(member, { model: 'sonnet', effort: 'high' });
  ports.runs.claim(run);
  ports.claude.live.set(run.lead.session, 'idle');
  for (const [i, member] of run.members.slice(0, 2).entries()) {
    ports.host.start(member.host.id, { cwd: run.cwd, argv: ['claude'], env: {} });
    ports.claude.live.set(member.session, i ? 'idle' : 'busy');
  }
  ports.outdated.add(run.members[1]!.session);
  return { run, ports };
}

/** The first message `show` prints. */
function shown(texts: MenuTexts, show: (run: TeamRun, ports: TeamPorts) => void): Message {
  const { run, ports } = team(texts);
  const messages: Message[] = [];
  show(run, { ...ports, out: { ...ports.out, show: (message) => void messages.push(message) } });
  return messages[0]!;
}

const REVIEWED = { added: 2, changed: 1, replaced: 7, names: ['ci-node', 'tests-of-the-hub', 'release', 'worktrees', 'tmux', 'docs', 'sonar'], discarded: 3, left: 1, undo: '2026-12-28', usd: 0.4, uncommitted: true, switchOff: true };

/*
 * Each converted screen in both languages (ADR 0032): at most 80 columns but for its commands, and the same parts with
 * the same number of rows and commands. A step adds its screens here.
 */
const SCREENS: [string, (texts: MenuTexts) => Message][] = [
  ['a team of an older rein that 0.56.0 resumes', (t) => t.teamErrors.olderRunShown('shop-old-01', 5)],
  ['a team of an older rein that no recent rein resumes', (t) => t.teamErrors.olderRunShown('shop-old-01', 1)],
  ['rein team status', (t) => statusMessage(team(t).run, team(t).ports)],
  ['rein team status with every program and profile column', (t) => {
    const { run, ports } = team(t);
    run.members[2]!.program = { name: 'opencode', session: 'ses_1' };
    run.members[2]!.model = 'openai/gpt-5.1';
    return statusMessage(run, ports);
  }],
  ['rein team status once new members share the folder', (t) => {
    const { run, ports } = team(t);
    run.options.worktrees = { base: 'main', newMembers: false };
    return statusMessage(run, ports);
  }],
  ['rein team status of a lead alone, with no worktrees', (t) => {
    const { run, ports } = team(t);
    run.members = [];
    delete run.options.worktrees;
    return statusMessage(run, ports);
  }],
  ['rein team set --no-worktrees', (t) => setMessage(team(t).run, { worktrees: false, lead: 'up' }, t.teamSet)],
  ['rein team set with a tier, a limit and busy members', (t) => {
    const { run } = team(t);
    const retuned = { was: 'medium' as const, members: [], lead: true, removed: [], unchanged: false, allPinned: false, missing: ['reviewer-01'] };
    const restarts = { restarted: ['reviewer-01'], busy: ['developer-01'], down: ['tester-01'], failed: [], rest: [] };
    return setMessage(run, { tier: { tier: 'low', retuned, restarts }, worktrees: true, max: { now: 2, was: 8 }, lead: 'up' }, t.teamSet);
  }],
  ['rein team refresh', (t) => refreshedMessage('shop-review-01', [
    { name: 'developer-01', outcome: { kind: 'restarted', done: t.refresh.sameConversation } },
    { name: 'reviewer-01', outcome: { kind: 'restarted', done: t.refresh.newConversation } },
    { name: 'tester-01', outcome: { kind: 'down', done: t.refresh.down } },
  ], t.refresh)],
  ['rein team quota', (t) => shown(t, showQuota)],
  ['rein team quota without a limit', (t) => shown(t, (run, ports) => showQuota({ ...run, options: { ...run.options, quota: undefined } }, ports))],
  ['rein team calls', (t) => shown(t, showModelCalls)],
  ['the start of a team', (t) => startedMessage(team(t).run, team(t).ports)],
  ['the start of a lead alone', (t) => startedMessage({ ...team(t).run, members: [] }, team(t).ports)],
  ['rein team resume', (t) => {
    const { run, ports } = team(t);
    const place = { path: '/srv/shop/.rein/worktrees/shop-review-01/x', branch: 'rein/x', base: 'main', leaving: false } as const;
    const swept = [{ ...place, member: 'developer-01', outcome: 'kept', work: t.sweep.commits(3, 'main') }, { ...place, member: 'reviewer-01', outcome: 'reset' }] as const;
    return resumedMessage(run, { kept: [], resumed: ['developer-01', 'reviewer-01'], fresh: ['tester-01'], swept, hasLead: true }, ports);
  }],
  ['rein team resume, with a member left down', (t) => resumedMessage(team(t).run, { kept: ['developer-01'], resumed: [], fresh: ['reviewer-01'], swept: [], hasLead: true, quota: t.quota.atLevel(t.quota.levels.warn) }, team(t).ports)],
  ['rein team add', (t) => addedMessage(team(t).run, { member: team(t).run.members[0]!, revived: false, resumes: false }, team(t).ports)],
  ['rein team add of a member that was removed', (t) => addedMessage(team(t).run, { member: team(t).run.members[1]!, revived: true, removedAt: '2026-12-28T10:00:00Z', resumes: true }, team(t).ports)],
  ['a stop with work that stays', (t) => sweptAt(t)[0]!],
  ['the folders rein did not change', (t) => sweptAt(t)[1]!],
  ['what stays after a team is deleted', (t) => copiesStay(['shop-old-01'], t)],
  ['a command with only stopped teams', (t) => t.commandErrors.teamStoppedShown('shop-review-01', 2, 'rein team sweep')],
  ['a command with no team at all', (t) => t.commandErrors.noTeamShown()],
  ['a resume with only teams that were stopped', (t) => t.commandErrors.stoppedOnlyShown(['shop-review-04', 'shop-review-03', 'shop-review-02', 'shop-review-01'])],
  ['a one-line error', (t) => errorShown(t.commandErrors.badEffort, true, t)],
  ['a stopped team that a command would start sessions in', (t) => t.commandErrors.stoppedShown('shop-review-01')],
  ['a member that was removed', (t) => t.commandErrors.removedShown('developer-01', 'shop-review-01')],
  ['the warning nobody accepted', (t) => t.commandErrors.bypassShown(join(homedir(), 'shop'), join(homedir(), '.claude'))],
  ['a memory review', (t) => t.memory.reviewed(REVIEWED)],
  ['a memory review that changed nothing', (t) => t.memory.reviewed({ added: 0, changed: 0, replaced: 0, discarded: 0, left: 0, usd: 0.03, uncommitted: false, switchOff: false, looked: { notes: 2, messages: 14, facts: 3 } })],
  ['a memory review with nothing to look at', (t) => t.memory.reviewed({ added: 0, changed: 0, replaced: 0, discarded: 0, left: 0, uncommitted: false, switchOff: false, looked: { notes: 0, messages: 0, facts: 0 } })],
  ['old memory skills', (t) => t.memory.skills.older(['.claude/skills/remember/SKILL.md', '.claude/skills/memory-curate/SKILL.md'])],
  ['edited memory skills', (t) => t.memory.skills.edited(['.claude/skills/remember/SKILL.md'])],
  ['a memory review that failed', (t) => t.memory.reviewFailed('claude ended with 3')],
  ['a memory review that waits for a yes to its cost', (t) => t.memory.reviewBilled(3)],
  ['the first start that looks after the memory', (t) => t.memory.looksAfter()],
  ['preferences that wait', (t) => t.memory.waiting(2)],
  ['preferences kept since the last start', (t) => t.memory.preference.keptSince({ day: '2026-12-28', names: ['short-answers', 'publish'] })],
  ['no preference that waits', (t) => t.memory.none([t.memory.holds.notYet('.rein/memory/'), t.memory.holds.add(true), t.memory.holds.preferences(2, '~/.config/rein/projects/shop-4f9d63e6/preferences')])],
  ['facts that wait for a yes', (t) => t.memory.facts.waiting(2)],
  ['facts that wait for a decision', (t) => t.memory.judge.waiting(2)],
  ['facts kept or taken out since the last start', (t) => t.memory.judge.keptSince({ day: '2026-12-28', count: 2, undo: ['2026-12-28-2', '2026-12-28'] })],
  ['facts kept that the curator would drop', (t) => t.memory.judge.stayedSince('2026-12-28', ['build', 'tests-of-the-hub'])],
  ['rein memory curate that did nothing', (t) => t.memory.curate.notRun(t.memory.curate.why.few(10, 14))],
  ['rein memory curate --on', (t) => t.memory.curate.on(true)],
  ['rein memory curate --off', (t) => t.memory.curate.off(false, false)],
  ['rein memory curate --off while every project is off', (t) => t.memory.curate.off(false, true)],
  ['rein memory curate --on while every project is off', (t) => t.memory.curate.offEverywhere()],
  ['rein memory curate --on --all-projects while this project is off', (t) => t.memory.curate.onWhereNotOff(true)],
  ['rein memory undo', (t) => t.memory.undo.done('2026-12-28', 2, 'facts/build.md, facts/tests-of-the-hub.md')],
  ['rein memory undo that took nothing back', (t) => t.memory.undo.nothing('2026-12-28', 'facts/build.md')],
  ['rein memory undo of a preference', (t) => t.memory.undo.preference('short-answers', true)],
  ['the first start that installs the memory', (t) => t.memory.install.done()],
  ['rein memory install', (t) => t.memory.install.written(['.claude/skills/remember/SKILL.md', '.claude/settings.local.json'], true)],
  ['rein memory install that left files', (t) => t.memory.install.left([['.claude/skills/remember/SKILL.md', t.memory.install.why.changed]])],
  ['a memory install that failed', (t) => t.memory.install.failed('ENOTDIR: not a directory')],
  ['rein memory uninstall', (t) => t.memory.install.removed(['.claude/settings.local.json'])],
  ['rein memory uninstall that left files', (t) => t.memory.install.stay([['.claude/settings.json', t.memory.install.why.tracked]])],
  ['rein memory install --all-projects', (t) => t.memory.install.everywhere()],
  ['rein memory uninstall --all-projects', (t) => t.memory.install.nowhere()],
  ['an older script of rein', (t) => t.memory.script.older('.claude/hooks/rein-memory.mjs')],
  ['an error that ends with the usage', (t) => errorShown(t.commandErrors.whichMember('rein team remove <member> [--run <run>]'), true, t)],
];

const shape = ({ mark, rows, text, next }: Message) => ({ mark, rows: rows?.length ?? 0, text: text?.length ?? 0, next: next?.map((one) => one.commands.length) ?? [] });

describe.each(SCREENS)('the screen of %s', (_, screen) => {
  it('has the same shape in English and in Portuguese', () => {
    expect(shape(screen(MENU_TEXTS['pt-BR']))).toEqual(shape(screen(MENU_TEXTS.en)));
  });

  it.each(['en', 'pt-BR'] as const)('fits 80 and 50 columns in %s, but for the commands', (lang) => {
    const message = screen(MENU_TEXTS[lang]);
    const commands = message.next?.flatMap((one) => one.commands) ?? [];
    for (const width of [80, 50]) {
      const lines = messageLines(message, { width, colour: false, unicode: true });
      // A path longer than the line is alone on it, whole, as a command is.
      const isWhole = (line: string): boolean => commands.includes(line.trim()) || /^\S+$/.test(line.trim());
      expect(lines.filter((line) => [...line].length > width && !isWhole(line))).toEqual([]);
      // Each command is alone on its line, whole.
      for (const command of commands) expect(lines.map((line) => line.trim())).toContain(command);
    }
  });
});

it('says in status where members work, whatever the team has, and offers worktrees only where the folder can have them', () => {
  const t = MENU_TEXTS.en;
  const said = (change: (run: TeamRun) => void): string => {
    const { run, ports } = team(t);
    change(run);
    return messageLines(statusMessage(run, ports), { width: 80, colour: false, unicode: true }).join(' ').replaceAll(/\s+/g, ' ');
  };
  expect(said(() => {})).toMatch(/Each member that writes code works in its own folder \(git worktree\) under \S+shop-review-01, made from main\. .*rein team set --no-worktrees --run shop-review-01/);
  expect(said((run) => void (run.options.worktrees = { base: 'main', newMembers: false }))).toMatch(/New members work in \/srv\/shop\. Members that already have their own folder .* keep it\. .*rein team set --worktrees --run shop-review-01/);
  const none = (run: TeamRun): void => void delete run.options.worktrees;
  expect(said(none)).toContain('All members work in /srv/shop.');
  // The fake git says the folder is in no repository.
  expect(said(none)).not.toContain('--worktrees');
  expect(said((run) => void (run.members = []))).toContain('Each member that writes code will work in its own folder');
});

const cli = join(import.meta.dirname, '..', 'dist', 'cli.js');

/** The built CLI on a record of an older rein, through a pipe. */
function refused(args: string[], version: number) {
  const base = tmpDir('rein-screen-');
  const teams = join(base, 'rein', 'teams');
  mkdirSync(teams, { recursive: true });
  writeFileSync(join(teams, 'shop-old-01.json'), JSON.stringify({ run: 'shop-old-01', schemaVersion: version, cwd: base, startedAt: '2026-12-01T10:00:00.000Z' }));
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: base,
    env: { PATH: process.env.PATH!, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: base, XDG_STATE_HOME: base },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

describe.skipIf(!existsSync(cli))('the refusal of a team of an older rein, from the command line', () => {
  const screen = [
    'rein: This rein cannot open team shop-old-01: an older version made it.',
    '',
    '  Nothing is lost. (Record version 5.)',
    '',
    '  To keep working with it, go back to the older version:',
    '    npm install -g @jnerytech/rein@0.56.0',
    '    rein team resume shop-old-01',
    '',
    '  Or, to move it to this version, follow this guide:',
    '    https://github.com/jnerytech/rein/blob/main/docs/en/migrate-team.md',
    '',
    '  Only if you no longer need it: close any tmux session it left (tmux ls lists them), then delete its record for good:',
    '    rein team prune shop-old-01',
  ].join('\n');

  it('is shown in its parts on stderr, with the exit code of a refusal and no line about the help', () => {
    const run = refused(['team', 'resume', 'shop-old-01'], 5);
    expect([run.status, run.stdout, run.stderr]).toEqual([2, '', `${screen}\n`]);
  });

  it('is what status says, on stdout', () => {
    const run = refused(['team', 'status', 'shop-old-01'], 5);
    expect([run.status, run.stdout, run.stderr]).toEqual([0, `${screen.replace('rein: ', '')}\n`, '']);
  });
});

describe('a one-line error in a terminal', () => {
  const shownAs = (text: string, help = true): Message => errorShown(text, help, MENU_TEXTS.en);

  it('ends with the usage on a line of its own, or the command that shows it', () => {
    expect(shownAs('Which member? Usage: rein team remove <member>')).toEqual({
      mark: 'failed',
      title: 'Which member?',
      next: [{ say: 'Usage:', commands: ['rein team remove <member>'] }],
    });
    expect(shownAs('--max must be a whole number.')).toEqual({ mark: 'failed', title: '--max must be a whole number.', next: [{ say: 'For usage, run:', commands: ['rein help all'] }] });
    // A help the message already names is the only one, on its line.
    expect(shownAs('Unknown option --bogus. See rein team --help.').next).toEqual([{ say: 'Usage:', commands: ['rein team --help'] }]);
    // A refusal of a command used right points at no help.
    expect(shownAs('Nothing was changed.', false)).toEqual({ mark: 'failed', title: 'Nothing was changed.', next: [] });
  });

  it('keeps a text that is only a usage line whole', () => {
    expect(shownAs('Usage: rein note [<subject>] < <file>. The first line is the description.').title).toBe('Usage: rein note [<subject>] < <file>. The first line is the description.');
  });
});

describe.skipIf(!existsSync(cli))('a command with only a stopped team, from the command line', () => {
  it('gives the command on a line of its own, without a line about the help', () => {
    const base = tmpDir('rein-screen-');
    const teams = join(base, 'rein', 'teams');
    mkdirSync(teams, { recursive: true });
    const record = { run: 'shop-review-01', team: 'review', schemaVersion: RUN_SCHEMA_VERSION, cwd: base, host: 'tmux', startedAt: '2026-12-01T10:00:00.000Z', stoppedAt: '2026-12-02T10:00:00.000Z', options: { lang: 'en' }, lead: { persona: 'lead', session: 'rein-shop-review-01-lead-01', autocompact: 'off' }, members: [] };
    writeFileSync(join(teams, 'shop-review-01.json'), JSON.stringify(record));
    const env = { PATH: process.env.PATH!, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: base, XDG_STATE_HOME: base };
    const ran = spawnSync(process.execPath, [cli, 'team', 'sweep'], { cwd: base, env, encoding: 'utf8', timeout: 60_000 });
    expect(ran.stderr.split('\n').filter(Boolean)).toEqual([
      'rein: No team is running in this folder.',
      '  Team shop-review-01 is stopped.',
      '  To run this on the stopped team:',
      '    rein team sweep --run shop-review-01',
      '  To bring it back:',
      '    rein team resume shop-review-01',
    ]);
    expect(ran.status).toBe(2);
  });
});
