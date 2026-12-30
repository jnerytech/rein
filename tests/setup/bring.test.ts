/** The setup's part `bring` (ADR 0036, section 5): what a plan may name, what the person sees of it, and what their yes writes. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBringList } from '../../src/bring.js';
import { foundFor } from '../../src/bring-found.js';
import { setProjectIsolated } from '../../src/isolation.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import type { Part, Question } from '../../src/question-screen.js';
import { setupFacts } from '../../src/setup/facts.js';
import { previewPlan } from '../../src/setup/apply.js';
import { type PlanWorld, savePlan, type SetupPlan } from '../../src/setup/plan.js';
import { readPlanText } from '../../src/setup/plan-text.js';
import { reviewPlan, type ReviewPorts } from '../../src/setup/review.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

/** A repository, and a person with a guard, a server with a password and a skill. */
function world(): PlanWorld & { claude: string } {
  const base = tmpDir('rein-setup-bring-');
  const [cwd, claude] = [join(base, 'shop'), join(base, 'claude')];
  write(join(cwd, 'README.md'), 'shop\n');
  sh(cwd, 'init', '-q', '-b', 'main');
  sh(cwd, 'commit', '-q', '--allow-empty', '-m', 'one');
  write(join(claude, 'settings.json'), '{"env":{"MADE_UP_HOST":"h"},"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"sh -c true"}]}]}}');
  write(join(claude, '.claude.json'), JSON.stringify({ mcpServers: { db: { command: 'sh', env: { DB_PASSWORD: 'made-up-secret-123' } } } }));
  write(join(claude, 'skills/notes/SKILL.md'), '---\nname: notes\ndescription: Writes the notes\n---\nDo it.\n');
  return { cwd, catalog, claude, env: { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: claude, HOME: base } };
}

const PLAN = 'plan: 1\nkind: single\npermission: plan\n';
const part = (...things: object[]): string => `=== bring ===\n${things.map((thing) => JSON.stringify(thing)).join('\n')}\n`;
const guardOf = (at: PlanWorld) => foundFor(at.cwd, at.env).things.find((thing) => thing.isGuard)!;
const DB = { kind: 'server', name: 'db', why: 'the tests read from it' };
const NOTES = { kind: 'skill', name: 'notes', why: 'the README asks for notes' };

const problemsOf = (at: PlanWorld, text: string): string[] => {
  const read = readPlanText(PLAN + text, at);
  return 'problems' in read ? read.problems : [];
};

/** The screen of the draft `text`, answered with `answer`: its lines, and what was said after. */
async function review(at: PlanWorld, text: string, answer = 'later'): Promise<{ screen: string; said: string; kind: string }> {
  const read = readPlanText(PLAN + text, at);
  if ('problems' in read) throw new Error(read.problems.join('\n'));
  savePlan(read.plan, at);
  let screen = '';
  const said: unknown[] = [];
  const ports: ReviewPorts = {
    texts: MENU_TEXTS.en,
    starts: false,
    activeRuns: () => [],
    ask: <T extends string>({ parts }: Question<T>) => {
      screen = parts.flatMap((one: Part) => (typeof one === 'string' ? [one] : one.lines)).join(' ').replaceAll(/\s+/g, ' ');
      return Promise.resolve(answer as T);
    },
    show: (message) => void said.push(message),
  };
  const { kind } = await reviewPlan(at, ports);
  return { screen, said: JSON.stringify(said), kind };
}

describe('the part bring of a plan', () => {
  it('names only what the person has, each thing once, for whom rein can', () => {
    const at = world();
    const guard = guardOf(at);
    expect(problemsOf(at, part(DB, NOTES, { kind: guard.kind, name: guard.name, why: 'it guards the shell' }))).toEqual([]);
    for (const [wrong, said] of [
      [part({ ...DB, name: 'other' }), 'The person has no server "other"'],
      [part({ kind: guard.kind, name: guard.name, for: 'everyone', why: 'w' }), 'for the person alone'],
      [part(DB, DB), 'twice'],
      [part({ ...DB, why: `use ghp_${'a'.repeat(36)}` }), 'looks like a key'],
      [part({ ...DB, command: 'sh' }), 'Each line is one thing'],
      ['=== bring ===\nserver db\n', 'Each line is one thing'],
    ] as const) expect(problemsOf(at, wrong).join('\n'), said).toContain(said);
    expect(setProjectIsolated(at.cwd, at.env, false)).toBe(true);
    expect(problemsOf(at, part(DB))).toEqual([expect.stringContaining('leave the part out')]);
  });

  it('tells the setup what could come in, with no definition and no value', () => {
    const at = world();
    const facts = setupFacts(at, { version: '1.0.0', lang: 'en', runningTeams: () => [], hasTmux: () => true }) as { isolation: { isolated: boolean; things: { kind: string; guard: boolean; everyone: boolean }[] } };
    expect(facts.isolation.isolated).toBe(true);
    expect(facts.isolation.things.map(({ kind, guard, everyone }) => [kind, guard, everyone])).toEqual(expect.arrayContaining([['hook', true, false], ['server', false, true], ['skill', false, true]]));
    expect(JSON.stringify(facts)).not.toContain('made-up-secret-123');
    expect(JSON.stringify(facts)).not.toContain('sh -c true');
  });

  it('is shown in rein\'s words with the model\'s reason, and a yes writes it and answers the first-start screen', async () => {
    const at = world();
    const guard = guardOf(at);
    const text = part({ kind: guard.kind, name: guard.name, why: 'it guards the shell' }, DB, NOTES);
    const later = await review(at, text);
    for (const line of ['Isolated yes', 'Your guards, which come into this project:', `${guard.kind} ${guard.shown}: before each command`, 'Claude says: it guards the shell', 'Also into this project', 'server db', 'Claude says: the tests read from it', 'Your yes also answers what comes in here', 'these variables of yours pass: MADE_UP_HOST']) expect(later.screen).toContain(line);
    expect(later.screen.indexOf('Your guards')).toBeLessThan(later.screen.indexOf('server db'));
    expect(later.screen).not.toContain('stays out: it stops protecting');
    expect(readBringList(at.cwd, at.env).answered).toBe(false);
    expect((await review(at, text, 'apply')).kind).toBe('applied');
    const list = readBringList(at.cwd, at.env);
    expect(list.answered).toBe(true);
    expect(list.items.map((item) => [item.kind, item.name, item.for]).toSorted()).toEqual([[guard.kind, guard.name, 'me'], ['server', 'db', 'me'], ['skill', 'notes', 'me']].toSorted());
    expect(list.left).toEqual([]);
  });

  it('with no part brings the guards alone, as Enter on the first-start screen does', async () => {
    const at = world();
    const { screen, kind } = await review(at, '', 'apply');
    expect(screen).toContain(`hook ${guardOf(at).shown}: before each command`);
    expect(screen).not.toContain('server db');
    expect(kind).toBe('applied');
    expect(readBringList(at.cwd, at.env)).toMatchObject({ answered: true, left: [] });
    expect(readBringList(at.cwd, at.env).items.map((item) => item.kind)).toEqual(['hook']);
  });

  it('says above the answers that a guard it leaves out stops protecting', async () => {
    const at = world();
    const { screen } = await review(at, part(DB), 'apply');
    expect(screen).toContain(`Your guard hook ${guardOf(at).shown} (before each command) stays out: it stops protecting in this project.`);
    expect(readBringList(at.cwd, at.env).left.map((left) => left.kind)).toEqual(['hook']);
  });

  it('for everyone, shows the text that goes before the yes writes it into the repository', async () => {
    const at = world();
    const target = join(at.cwd, '.claude/skills/notes/SKILL.md');
    const { screen } = await review(at, part({ ...NOTES, for: 'everyone' }));
    for (const line of ['for everyone: written to', 'Do it.', 'rein looks only for known key formats', 'Everyone who has the repository gets:']) expect(screen).toContain(line);
    expect(existsSync(target)).toBe(false);
    await review(at, part({ ...NOTES, for: 'everyone' }), 'apply');
    expect(readFileSync(target, 'utf8')).toContain('Do it.');
  });

  it('refuses at save a copy that rein would not write, while the session can still correct the plan', () => {
    const at = world();
    write(join(at.claude, 'skills/notes/more.md'), `ghp_${'a'.repeat(36)}\n`);
    expect(problemsOf(at, part({ ...NOTES, for: 'everyone' })).join()).toContain('holds a key');
    expect(problemsOf(at, part(NOTES))).toEqual([]);
  });

  it('for everyone, points at what looks personal in the text', async () => {
    const at = world();
    write(join(at.claude, 'skills/notes/SKILL.md'), '---\nname: notes\ndescription: d\n---\nWrite to someone@example.org.\n');
    const { screen } = await review(at, part({ ...NOTES, for: 'everyone' }));
    expect(screen).toContain('SKILL.md:5');
  });

  it('judges a CLAUDE.md for everyone by where the plan puts the files of the project', async () => {
    const claude = part({ kind: 'claude-md', name: 'CLAUDE.md', for: 'everyone', why: 'the team wants short answers' });
    for (const [git, goes] of [['yes', true], ['no', false]] as const) {
      const at = world();
      write(join(at.claude, 'CLAUDE.md'), 'Answer briefly.\n');
      // Kept outside the repository now, with rein's folder left out by git.
      write(join(at.cwd, '.rein/.gitignore'), '# Written by rein\n*\n');
      const read = readPlanText(`${PLAN}files: repo\ngit: ${git}\n${claude}`, at);
      expect('problems' in read ? read.problems : [], git).toEqual([]);
      const preview = previewPlan((read as { plan: SetupPlan }).plan, at, { activeRuns: () => [], texts: MENU_TEXTS.en });
      expect('reason' in preview ? preview.reason : 'shown', git).toContain(goes ? 'shown' : 'git would leave');
    }
  });

  it('changes nothing of an answer given before, but adds what it names', async () => {
    const at = world();
    await review(at, part(DB), 'apply');
    expect((await review(at, '', 'later')).screen).not.toContain('Claude says');
    await review(at, part(NOTES), 'apply');
    const list = readBringList(at.cwd, at.env);
    expect(list.items.map((item) => item.kind).toSorted()).toEqual(['server', 'skill']);
    expect(list.left.map((left) => left.kind)).toEqual(['hook']);
  });
});
