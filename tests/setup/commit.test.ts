/** The commit a yes to a setup may make, and the team it stops first (ADR 0033, section 9). */
import { SKILL_FILES } from '../../src/memory/install.js';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { keepScreens, keptScreens } from '../../src/menu-language.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { type Part, type Question } from '../../src/question-screen.js';
import { previewPlan } from '../../src/setup/apply.js';
import { COMMIT_MESSAGE, commitFiles, commitPlan } from '../../src/setup/commit.js';
import { contextPath, hasPlan, type PlanWorld, savePlan, type SetupPlan } from '../../src/setup/plan.js';
import { readPlanText } from '../../src/setup/plan-text.js';
import { reviewPlan, type ReviewPorts } from '../../src/setup/review.js';
import { projectPrivateDir } from '../../src/project.js';
import { prepareSelfIgnored, writeReinIgnore } from '../../src/storage.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const KEY = `ghp_${'c2'.repeat(12)}`;
const PLAN = 'plan: 1\nfiles: repo\ngit: yes\nspecs: yes\n=== all ===\nKeep the shop open.\n';

function world({ isStarted = true } = {}): PlanWorld {
  const base = tmpDir('rein-commit-');
  const cwd = join(base, 'work', 'shop');
  write(join(cwd, 'README.md'), 'shop\n');
  sh(cwd, 'init', '-q', '-b', 'main');
  sh(cwd, 'config', 'user.name', 't');
  sh(cwd, 'config', 'user.email', 't@t');
  if (isStarted) {
    sh(cwd, 'add', 'README.md');
    sh(cwd, 'commit', '-q', '-m', 'start');
  }
  return { cwd, catalog, env: { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: join(base, 'claude'), HOME: base, PATH: process.env.PATH } };
}

const planOf = (text: string, at: PlanWorld): SetupPlan => {
  const read = readPlanText(text, at);
  if ('problems' in read) throw new Error(read.problems.join('\n'));
  return read.plan;
};
/** `.rein/` as rein makes it in a repository, so that a file of theirs in it is one git sees. */
function prepareReinFolder(at: PlanWorld): void {
  writeReinIgnore(at.cwd);
}

const linesOf = (parts: readonly Part[]): string => parts.flatMap((part) => (typeof part === 'string' ? [part] : part.lines)).join(' ').replaceAll(/\s+/g, ' ');

async function review(at: PlanWorld, text: string, answers: string[], more: Partial<ReviewPorts> = {}) {
  if (text) savePlan(planOf(text, at), at);
  const screens: string[] = [];
  const options: string[][] = [];
  const said: string[] = [];
  const ports: ReviewPorts = {
    texts: MENU_TEXTS.en,
    starts: true,
    keepTexts: true,
    activeRuns: () => [],
    ask: <T extends string>(question: Question<T>) => {
      // With `/` wherever it runs: the screen writes a path as the system does.
      screens.push(linesOf(question.parts).replaceAll('\\', '/'));
      options.push(question.options.map((option) => option.label));
      return Promise.resolve((answers.shift() ?? 'later') as T);
    },
    show: (message) => void said.push(JSON.stringify(message)),
    ...more,
  };
  const got = await reviewPlan(at, ports);
  return { got, screens, options, said: said.join('\n') };
}

const log = (at: PlanWorld): string[] => sh(at.cwd, 'log', '--format=%s').trim().split('\n');
const committed = (at: PlanWorld): string[] => sh(at.cwd, '-c', 'core.quotePath=false', 'show', '--root', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean).sort();
const staged = (at: PlanWorld): string => sh(at.cwd, 'diff', '--cached', '--name-only').trim();
const locked = (at: PlanWorld): boolean => existsSync(join(at.cwd, '.git', 'index.lock'));

const hook = (at: PlanWorld, name: string, script: string): void => {
  const path = join(at.cwd, '.git', 'hooks', name);
  write(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
};

/** A project whose files are written and not yet committed, and the files by their full path. */
function written(at: PlanWorld, ...names: string[]): string[] {
  return names.map((name) => {
    write(join(at.cwd, name), `${name}\n`);
    return join(at.cwd, name);
  });
}

describe('the commit', () => {
  it('is offered with the count and the branch, and has the files the screen named and no other', async () => {
    const at = world();
    write(join(at.cwd, 'mine.txt'), 'mine\n');
    sh(at.cwd, 'add', 'mine.txt');
    const { got, screens, options, said } = await review(at, PLAN, ['commit']);
    expect(got.kind).toBe('applied');
    expect(options[0]).toContain('Apply it and commit these 2 files on main');
    expect(screens[0]).toContain('Git will see 2 files: .rein/config.json, .rein/personas/en/all.md');
    expect(committed(at)).toEqual(['.rein/config.json', '.rein/personas/en/all.md']);
    expect(log(at)[0]).toBe(COMMIT_MESSAGE);
    expect(staged(at)).toBe('mine.txt');
    expect(said).toContain('Committed 2 files on main');
    expect(said).not.toContain('git commit');
  });

  it('is not made with the plain yes', async () => {
    const at = world();
    await review(at, PLAN, ['apply']);
    expect(log(at)).toEqual(['start']);
  });

  it('is the first commit of a repository, and pushes nothing to a remote that would take it', async () => {
    const at = world({ isStarted: false });
    const remote = tmpDir('rein-remote-');
    sh(remote, 'init', '-q', '--bare');
    sh(at.cwd, 'remote', 'add', 'origin', remote);
    sh(at.cwd, 'config', 'push.default', 'current');
    await review(at, PLAN, ['commit']);
    expect(log(at)).toEqual([COMMIT_MESSAGE]);
    expect(committed(at)).not.toContain('README.md');
    expect(sh(remote, 'for-each-ref')).toBe('');
  });

  it('takes a name with a space, an accent and a star as it is', async () => {
    const at = world();
    // Windows has no `*` in a name; `[` is read as a pattern too.
    const starred = process.platform === 'win32' ? '[a].md' : '*.md';
    const files = written(at, 'a b.md', 'ação.md', starred);
    write(join(at.cwd, 'other.md'), 'other\n');
    const done = await commitFiles(at, { files });
    expect(done).toMatchObject({ kind: 'done', count: 3, added: [], out: [] });
    expect(committed(at)).toEqual([starred, 'a b.md', 'ação.md']);
  });

  it('runs the hooks of the person, and says what one of them added', async () => {
    const at = world();
    hook(at, 'pre-commit', 'echo extra > extra.txt && git add extra.txt');
    const { said } = await review(at, PLAN, ['commit']);
    expect(said).toContain('A hook of yours added to the commit: extra.txt');
  });

  it('is not made when a hook refuses it, and leaves the index as it was', async () => {
    const at = world();
    write(join(at.cwd, 'mine.txt'), 'mine\n');
    sh(at.cwd, 'add', 'mine.txt');
    hook(at, 'pre-commit', 'echo "no, says the hook" >&2; exit 1');
    const { got, said } = await review(at, PLAN, ['commit']);
    expect(got.kind).toBe('applied');
    expect(said).toContain('rein made no commit');
    expect(said).toContain('no, says the hook');
    expect(log(at)).toEqual(['start']);
    expect(staged(at)).toBe('mine.txt');
    expect(locked(at)).toBe(false);
    expect(existsSync(contextPath(at, { layer: 'repo', name: 'all' }))).toBe(true);
  });

  it('is given up when a hook does not end, and leaves no lock, or names the one Windows leaves', async () => {
    const at = world();
    const isWindows = process.platform === 'win32';
    // There the hook lives on after git is ended, and holds the folder until it is done.
    hook(at, 'pre-commit', isWindows ? 'sleep 4' : 'sleep 20');
    const files = written(at, 'one.md');
    const from = Date.now();
    const done = await commitFiles(at, { files }, { limitMs: 1500, graceMs: 1000 });
    expect(Date.now() - from).toBeLessThan(10_000);
    expect(done).toMatchObject({ kind: 'failed', isSlow: true });
    expect(log(at)).toEqual(['start']);
    // Windows ends git with no chance to take its lock out, so nothing is reset under it.
    if (isWindows) return void expect(done).toMatchObject({ lock: join(at.cwd, '.git', 'index.lock') });
    expect(done).not.toHaveProperty('lock');
    expect(staged(at)).toBe('');
    expect(locked(at)).toBe(false);
  });

  it('leaves out a file that got a key after the screen, and names it', async () => {
    const at = world();
    const [clean, keyed] = written(at, 'clean.md', 'keyed.md') as [string, string];
    write(keyed, `token ${KEY}\n`);
    const done = await commitFiles(at, { files: [clean, keyed] });
    expect(done).toMatchObject({ kind: 'done', count: 1, out: [{ path: keyed, why: 'secret' }] });
    expect(JSON.stringify(done)).not.toContain(KEY);
    expect(committed(at)).toEqual(['clean.md']);
  });

  it('keeps out a file git has with changes of the person, and says so', async () => {
    const at = world();
    write(contextPath(at, { layer: 'repo', name: 'all' }), 'Old.\n');
    sh(at.cwd, 'add', '-f', '.rein/personas/en/all.md');
    sh(at.cwd, 'commit', '-q', '-m', 'old');
    write(contextPath(at, { layer: 'repo', name: 'all' }), 'Old, and a change of mine.\n');
    const path = contextPath(at, { layer: 'repo', name: 'all' });
    expect(commitPlan(at, [path])).toEqual({ why: 'changes' });
    const other = written(at, 'new.md')[0]!;
    expect(commitPlan(at, [path, other])).toEqual({ branch: 'main', files: [other], out: [path] });
  });

  it('shows whole a file that git does not have yet and the plan rewrites', async () => {
    const at = world();
    const before = Array.from({ length: 30 }, (_, i) => `Rule number ${i}.`).join('\n');
    write(contextPath(at, { layer: 'repo', name: 'all' }), `${before}\n`);
    savePlan(planOf(`plan: 1\nfiles: repo\ngit: yes\n=== all ===\n${before}\nOne more.\n`, at), at);
    const { screens } = await review(at, '', ['later']);
    expect(screens[0]).toContain('git does not have this file yet');
    expect(screens[0]).toContain('Rule number 15.');
  });

  it.each<[string, (at: PlanWorld) => PlanWorld | void, string]>([
    ['detached', (at) => void sh(at.cwd, 'checkout', '-q', '--detach'), 'no branch is checked out'],
    ['busy', (at) => write(join(at.cwd, '.git', 'MERGE_HEAD'), `${sh(at.cwd, 'rev-parse', 'HEAD')}`), 'a merge, a rebase'],
    ['identity', (at) => void (sh(at.cwd, 'config', '--unset', 'user.email'), sh(at.cwd, 'config', 'user.useConfigOnly', 'true')), 'no name or e-mail'],
    ['env', (at) => write(join(at.cwd, '.env', 'inside'), 'a folder, so it cannot be read\n'), 'cannot read the .env'],
    [
      'worktree',
      (at) => {
        const tree = join(tmpDir('rein-tree-'), 'tree');
        sh(at.cwd, 'worktree', 'add', '-q', '-b', 'side', tree);
        return { ...at, cwd: tree };
      },
      'from a worktree',
    ],
  ])('is not offered, and says why: %s', async (why, set, words) => {
    const first = world();
    const at = set(first) ?? first;
    expect(commitPlan(at, written(at, 'new.md'))).toEqual({ why });
    expect(MENU_TEXTS.en.setup.noCommit[why as 'busy']).toContain(words);
    expect(MENU_TEXTS['pt-BR'].setup.noCommit[why as 'busy']).toBeTruthy();
  });

  it('is said on the screen in place of the row', async () => {
    const at = world();
    sh(at.cwd, 'checkout', '-q', '--detach');
    const { screens, options } = await review(at, PLAN, ['later']);
    expect(screens[0]).toContain('rein makes no commit here: no branch is checked out.');
    expect(options[0]!.join(' ')).not.toContain('commit');
  });

  it('is offered in Portuguese', () => {
    const t = MENU_TEXTS['pt-BR'].setup;
    expect(t.applyCommit(4, 'main', 'team')).toBe('Aplicar, commitar estes 4 arquivos no main e iniciar a equipe');
    expect(t.applyCommit(1, 'main', undefined)).toBe('Aplicar e commitar este arquivo no main');
  });
});

describe('a team that runs', () => {
  const runs = (goesOn = false) => {
    const stopped: string[] = [];
    let going = ['shop-build'];
    return {
      stopped,
      ports: {
        activeRuns: () => going,
        stop: (run: string) => {
          stopped.push(run);
          if (!goesOn) going = [];
          return Promise.resolve();
        },
      },
    };
  };
  const resume = 'To go on with shop-build: rein team resume shop-build';

  it('stands in the way where rein cannot stop it, as in a restart', () => {
    const at = world();
    expect(previewPlan(planOf(PLAN, at), at, { texts: MENU_TEXTS.en, activeRuns: () => ['shop-build'] })).toHaveProperty('reason');
  });

  it.each(['later', 'delete'])('is not stopped for "%s", and the screen says it would be', async (answer) => {
    const at = world();
    const team = runs();
    const { screens, said } = await review(at, PLAN, [answer], team.ports);
    expect(screens[0]).toContain('Stops the team shop-build first. Its conversations stay; to go on: rein team resume shop-build');
    expect(team.stopped).toEqual([]);
    expect(said).not.toContain(resume);
  });

  it('is stopped once after the yes, and how to go on with it is said', async () => {
    const at = world();
    const team = runs();
    const { got, said } = await review(at, PLAN, ['apply'], team.ports);
    expect(got.kind).toBe('applied');
    expect(team.stopped).toEqual(['shop-build']);
    expect(said).toContain(resume);
    expect(existsSync(contextPath(at, { layer: 'repo', name: 'all' }))).toBe(true);
  });

  it('that does not stop leaves the draft whole and nothing written', async () => {
    const at = world();
    const team = runs(true);
    const { got, said } = await review(at, PLAN, ['apply'], team.ports);
    expect(got.kind).toBe('stopped');
    expect(said).toContain('shop-build did not stop');
    expect(said).toContain(resume);
    expect(hasPlan(at)).toBe(true);
    expect(existsSync(join(at.cwd, '.rein'))).toBe(false);
  });

  it('has the line to resume it also when git refuses the commit', async () => {
    const at = world();
    hook(at, 'pre-commit', 'exit 1');
    const { said } = await review(at, PLAN, ['commit'], runs().ports);
    expect(said).toContain('rein made no commit');
    expect(said).toContain(resume);
  });

  it('is not stopped by a plan that changes nothing of where the files are', async () => {
    const at = world();
    await review(at, PLAN, ['apply']);
    const team = runs();
    const { screens } = await review(at, `${PLAN}And closed on Sundays.\n`, ['apply'], team.ports);
    expect(screens[0]).not.toContain('Stops the team');
    expect(team.stopped).toEqual([]);
    expect(readFileSync(contextPath(at, { layer: 'repo', name: 'all' }), 'utf8')).toContain('Sundays');
    expect(relative(at.cwd, contextPath(at, { layer: 'repo', name: 'all' }))).toBe(join('.rein', 'personas', 'en', 'all.md'));
  });
});

describe('what the commit counts', () => {
  it('does not count the file of the specs folder that goes when the specs are shown', async () => {
    const at = world();
    writeReinIgnore(at.cwd);
    prepareSelfIgnored(at.cwd, 'specs');
    write(join(at.cwd, '.rein', 'specs', 'one.md'), 'spec\n');
    const { screens } = await review(at, PLAN, ['later']);
    expect(screens[0]).toContain('.rein/specs/one.md');
    expect(screens[0]).not.toContain('.rein/specs/.gitignore');
  });
});

describe('what is said once the commit is made', () => {
  // The files of a project kept outside, brought in: what a project of an older rein does.
  const outside = (): PlanWorld => {
    const at = world();
    write(join(at.cwd, '.rein', 'config.json'), '{"storage":"external"}');
    write(join(projectPrivateDir(at.cwd, at.env), 'personas', 'en', 'all.md'), 'Run the tests.\n');
    return at;
  };

  it.each([
    ['commit', false],
    ['apply', true],
  ])('with the answer %s, what speaks of a commit to come is there: %s', async (answer, isThere) => {
    const { said } = await review(outside(), 'plan: 1\nfiles: repo\ngit: yes\n', [answer, 'yes']);
    expect(said).toContain('moved');
    for (const line of ['before you commit', 'the next commit takes']) expect(said.includes(line), line).toBe(isThere);
  });

  it('names what installs /remember where git would see it, and only there', async () => {
    const install = 'rein memory install';
    expect((await review(world(), PLAN, ['commit'])).said).toContain(install);
    expect((await review(world(), PLAN.replace('git: yes', 'git: no').replace('specs: yes\n', ''), ['apply'])).said).not.toContain(install);
    const has = world();
    for (const [path] of SKILL_FILES) write(join(has.cwd, path), 'theirs\n');
    expect((await review(has, PLAN, ['apply'])).said).not.toContain(install);
  });
});

describe('what goes into the commit and what stays out', () => {
  it('takes the private files the person said yes to move, and says the number with them', async () => {
    const at = world();
    const own = join(projectPrivateDir(at.cwd, at.env), 'personas', 'en', 'developer.md');
    write(own, 'Run the tests.\n');
    const { screens, said } = await review(at, PLAN, ['commit', 'yes']);
    expect(screens[1]).toContain('which then has');
    expect(sh(at.cwd, 'show', '--root', '--name-only', '--format=', 'HEAD')).toContain('.rein/personas/en/developer.md');
    expect(sh(at.cwd, 'status', '--porcelain', '-uall')).toBe('');
    expect(said).not.toContain('git commit');
  });

  it('keeps the steps to commit while a file rein moved is not in the commit', async () => {
    const at = world();
    // A character git's text check takes for a broken one leaves the file out.
    write(join(projectPrivateDir(at.cwd, at.env), 'personas', 'en', 'developer.md'), 'Run the tests.\uFFFD\n');
    const { said } = await review(at, PLAN, ['commit', 'yes']);
    expect(sh(at.cwd, 'log', '--name-only', '--format=%s')).not.toContain('developer.md');
    expect(said).toContain('git commit');
  });

  it.each([
    ['.mcp.json', 'server'],
    ['CLAUDE.md', 'claude-md'],
  ])('leaves out an %s of theirs that git does not have and a copy is only added to', async (_, kind) => {
    const at = world();
    const claude = at.env.CLAUDE_CONFIG_DIR!;
    write(join(claude, 'CLAUDE.md'), 'Answer briefly.\n');
    write(join(claude, '.claude.json'), JSON.stringify({ mcpServers: { db: { command: 'sh' } } }));
    const target = kind === 'server' ? join(at.cwd, '.mcp.json') : join(at.cwd, '.rein', 'personas', 'en', 'all.md');
    write(target, kind === 'server' ? '{"mcpServers": {"mine": {"command": "my-own-tool"}}}\n' : 'A draft of mine.\n');
    if (kind === 'claude-md') prepareReinFolder(at);
    const bring = JSON.stringify({ kind, name: kind === 'server' ? 'db' : 'CLAUDE.md', for: 'everyone', why: 'it is needed' });
    const { screens } = await review(at, `plan: 1\nfiles: repo\ngit: yes\n=== bring ===\n${bring}\n`, ['commit']);
    expect(screens[0]).toContain('Stays out of the commit');
    expect(sh(at.cwd, 'status', '--porcelain', '-uall')).toContain(relative(at.cwd, target).replaceAll('\\', '/'));
  });

  it('says a personal line an all.md of theirs already has, and keeps the steps to commit it', async () => {
    const at = world();
    write(join(at.env.CLAUDE_CONFIG_DIR!, 'CLAUDE.md'), 'Answer briefly.\n');
    prepareReinFolder(at);
    write(join(at.cwd, '.rein', 'personas', 'en', 'all.md'), 'Ask someone@example.org.\n');
    write(join(projectPrivateDir(at.cwd, at.env), 'personas', 'en', 'developer.md'), 'Run the tests.\n');
    const bring = JSON.stringify({ kind: 'claude-md', name: 'CLAUDE.md', for: 'everyone', why: 'it is needed' });
    const { screens, said } = await review(at, `plan: 1\nfiles: repo\ngit: yes\n=== bring ===\n${bring}\n`, ['commit', 'yes']);
    expect(screens[0]).toContain('all.md, line 1: it has an e-mail address');
    expect(said).toContain('git commit');
  });
});

describe('the language rein keeps after a setup', () => {
  const PORTUGUESE = 'plan: 1\nconversation: pt-BR\nfiles: repo\ngit: no\n=== all ===\nKeep the shop open.\n';
  const spoken = { texts: MENU_TEXTS.en, keepTexts: false };

  it('is that of the conversation, once the plan is applied, and nothing in the repository changes for it', async () => {
    const at = world();
    const before = await review(at, PORTUGUESE, ['later'], spoken);
    expect(before.screens).toHaveLength(1);
    expect(keptScreens(at.env)).toBeUndefined();
    const { said } = await review(at, PORTUGUESE, ['apply'], spoken);
    expect(said).toContain('As telas do rein ficam em Português (Brasil)');
    expect(keptScreens(at.env)).toEqual({ lang: 'pt-BR', chosen: false });
    expect(sh(at.cwd, 'status', '--porcelain')).not.toContain('config.json');
  });

  it.each<[string, Partial<ReviewPorts>, boolean]>([
    ['rein was told a language, so the screen was in that one', { keepTexts: true }, false],
    ['the person chose one in Project settings', { keepTexts: false }, true],
  ])('is left as it is where %s', async (_, ports, isChosen) => {
    const at = world();
    if (isChosen) keepScreens(at.env, 'en', true);
    const { said } = await review(at, PORTUGUESE, ['apply'], { texts: MENU_TEXTS.en, ...ports });
    expect(said).not.toContain('telas do rein');
    expect(keptScreens(at.env)).toEqual(isChosen ? { lang: 'en', chosen: true } : undefined);
  });
});
