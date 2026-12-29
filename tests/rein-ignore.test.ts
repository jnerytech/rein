import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ignoreReinDir } from '../src/project.js';
import { setStorage } from '../src/project-storage.js';
import { contextTarget, prepareContextFile, runContext, type ContextTarget } from '../src/context-command.js';
import { personaNewLaunch, personaTarget, preparePersonaDir } from '../src/persona-new.js';
import { prepare } from '../src/launch.js';
import { loadPersonas } from '../src/personas.js';
import { notesFolder } from '../src/project.js';
import { ignoreFileOf, ignoreWorktrees, keepsOut, prepareRunDir, prepareSelfIgnored, SELF_IGNORED_FOLDERS, writeNew, writeReinIgnore } from '../src/storage.js';
import { saveTeam, teamFromPersonas } from '../src/team/definition.js';
import { tmpDir } from './fakes/tmp.js';

/** Looks around just before the text of a file is written: what another rein, running meanwhile, would see. */
const writing = vi.hoisted(() => ({ look: undefined as ((text: string) => void) | undefined }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      const look = writing.look;
      writing.look = undefined;
      look?.(String(args[1]));
      fs.writeFileSync(...args);
    },
  };
});

/**
 * Whatever rein makes in `.rein/` stays out of `git status` and is ignored by `.rein/.gitignore` (or by
 * the `.gitignore` of its own folder), in both storage modes. The files are made through the functions
 * that make them; a file Claude writes in a folder rein prepared is written here by hand.
 */
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

/** `asked`: the repository itself asks for `external` in a tracked `.rein/config.json`, as a clone of it does: there is no `.rein/.gitignore` yet. */
function sandbox(mode: 'repo' | 'external' | 'asked') {
  const base = realpathSync(tmpDir('rein-ignore-'));
  const root = join(base, 'shop');
  mkdirSync(root);
  git(root, 'init', '--quiet');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
  const env = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
  if (mode === 'external') setStorage(root, 'external', { activeRuns: () => [], env });
  if (mode === 'asked') {
    put(join(root, '.rein', 'config.json'), '{"storage":"external"}\n');
    git(root, 'add', '.rein/config.json');
    git(root, 'commit', '--quiet', '-m', 'ask for external storage');
  }
  return { root, env };
}

/** Writes a file, and its folders, as Claude or the user would. */
function put(path: string, text = 'x\n'): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const catalog = loadPersonas(undefined, tmpDir('rein-ignore-personas-'));
const personas = new Set(catalog.keys());

beforeAll(() => {
  // A global gitignore of this machine must not hide a gap.
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_SYSTEM', '/dev/null');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => vi.unstubAllEnvs());

describe.each(['repo', 'external', 'asked'] as const)('what rein makes in .rein/, in %s mode', (mode) => {
  const made: Record<string, (root: string, env: NodeJS.ProcessEnv) => string[]> = {
    'context (rein context new, repository layer)': (root, env) => {
      const target: ContextTarget = contextTarget(root, 'developer', 'repo', env);
      prepareContextFile(root, target, env);
      return [put(target.path)];
    },
    'a repository persona (rein persona new --repo)': (root, env) => {
      const target = personaTarget(root, 'repo', env);
      preparePersonaDir(target, env);
      return [put(join(target.dir, 'en', 'analyst.md')), put(join(target.dir, 'pt-BR', 'analyst.md'))];
    },
    'a project persona written by rein --persona-creator': (root, env) => {
      prepare(catalog, { persona: 'persona-creator', lang: 'en', permission: 'default', session: 'new', passthrough: [] }, { cwd: root, env });
      return [put(join(root, '.rein', 'personas', 'en', 'tester.md'))];
    },
    'your private context, promoted into the repository (rein context promote)': (root, env) => {
      const target = contextTarget(root, 'developer', 'project', env);
      prepareContextFile(root, target, env);
      put(target.path);
      runContext(['promote', 'developer'], personas, root, env, () => {}, true);
      return [join(root, '.rein', 'personas', 'en', 'developer.md')];
    },
    'the storage choice (rein project store, config.json)': (root, env) => {
      // A repository that asks for external storage tracks this file itself.
      if (mode === 'asked') return [];
      setStorage(root, 'repo', { activeRuns: () => [], env });
      return [join(root, '.rein', 'config.json')];
    },
    'the task board of a run (.rein/runs/<run>/)': (root) => {
      const run = join(root, '.rein', 'runs', 'rein-test-01');
      prepareRunDir(run);
      return [put(join(run, 'board.md'))];
    },
    'a saved team of the project': (root, env) => [saveTeam('duo', teamFromPersonas(['developer']), 'project', root, undefined, env)],
    'a team session launched in the project': (root, env) => {
      prepare(catalog, { persona: 'developer', lang: 'en', permission: 'default', session: 'new', passthrough: [] }, { cwd: root, env });
      return [put(join(root, '.rein', 'templates', 'spec.md')), ...(mode === 'repo' ? [put(join(root, '.rein', 'adr', '0001-x.md'))] : [])];
    },
    ...Object.fromEntries(
      SELF_IGNORED_FOLDERS.map((folder) => [
        `.rein/${folder}/ (its own .gitignore)`,
        (root: string, env: NodeJS.ProcessEnv) => {
          // The memory lets git see its reviewed facts, so `.rein/.gitignore` is what hides it, as a team's notes have it.
          if (folder === 'memory') ignoreReinDir(root, env);
          return [put(join(prepareSelfIgnored(root, folder), 'file.md'))];
        },
      ]),
    ),
  };

  it.each(Object.keys(made))('%s: git does not see it', (kind) => {
    const { root, env } = sandbox(mode);
    const files = made[kind]!(root, env);
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    for (const file of files) {
      const rule = git(root, 'check-ignore', '-v', '--no-index', relative(root, file)).split('\t')[0]!;
      expect(rule, file).toMatch(/^\.rein\/(\.gitignore|[a-z]+\/\.gitignore):\d+:/);
    }
  });

  it('a persona folder that comes after the .gitignore is covered by it', () => {
    const { root, env } = sandbox(mode);
    prepareContextFile(root, contextTarget(root, 'all', 'repo', env), env);
    const file = put(join(root, '.rein', 'personas', 'en', 'late.md'));
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    expect(git(root, 'check-ignore', '-v', relative(root, file))).toContain('.rein/.gitignore');
  });
});

describe('the creator session for a new persona', () => {
  it('has the folder made ready before Claude writes there', () => {
    const { root, env } = sandbox('repo');
    const { target } = personaNewLaunch({ place: 'project' }, personas, 'en', root, env);
    preparePersonaDir(target, env);
    put(join(target.dir, 'en', 'x.md'));
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  });
});

describe("a .gitignore of rein's appears with its text, never empty first", () => {
  afterEach(() => {
    writing.look = undefined;
  });

  /** What `seen` answers while `write` is writing its file. */
  function during<T>(write: () => void, seen: () => T): T[] {
    const answers: T[] = [];
    writing.look = () => answers.push(seen());
    write();
    return answers;
  }

  it('the notes folder stays the same while another rein writes its .gitignore', () => {
    const { root, env } = sandbox('repo');
    const answers = during(
      () => prepareSelfIgnored(root, 'memory'),
      () => notesFolder({ cwd: root, options: {} }, env),
    );
    expect(answers).toEqual([join(root, '.rein', 'memory')]);
  });

  it.each(SELF_IGNORED_FOLDERS)('.rein/%s is never seen as letting git in', (folder) => {
    const { root } = sandbox('repo');
    expect(during(() => prepareSelfIgnored(root, folder), () => keepsOut(join(root, '.rein', folder)))).toEqual([true]);
  });

  it('.rein/.gitignore is never seen as edited by the user', () => {
    const { root } = sandbox('repo');
    expect(during(() => writeReinIgnore(root), () => ignoreFileOf(root))).toEqual(['none']);
    expect(ignoreFileOf(root)).toBe('rein');
  });

  it("the folder of the members' worktrees too", () => {
    const { root } = sandbox('repo');
    const folder = join(root, 'worktrees');
    mkdirSync(folder);
    expect(during(() => ignoreWorktrees(folder), () => keepsOut(folder))).toEqual([true]);
  });

  it('writes over nothing, leaves no temporary file, and works where the disk has no hard links', () => {
    const folder = tmpDir('rein-ignore-new-');
    const file = join(folder, '.gitignore');
    const noLinks = (): never => {
      throw Object.assign(new Error('no hard links here'), { code: 'EPERM' });
    };
    expect(writeNew(file, 'mine\n', noLinks)).toBe(true);
    expect(writeNew(file, 'another\n')).toBe(false);
    expect(writeNew(file, 'another\n', noLinks)).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe('mine\n');
    expect(writeNew(join(folder, 'second'), 'text\n')).toBe(true);
    expect(readdirSync(folder).sort()).toEqual(['.gitignore', 'second']);
  });
});

describe('a .gitignore is read as git reads it', () => {
  const ALL = ['*\n', '*', '*   \n', '*\r\n', '*\r', '* \r\n', '# why\n*\n', '\uFEFF*\n', '*\n !secret\n'];
  const NOT_ALL = [' *\n', '\t*\n', '*\t\n', '*\\ \n', '*\u00A0\n', '*\f\n', '*\r\r\n', '*\r \n', '#*\n', '*\n!secret\n', '*\n!secret \r\n'];

  it.each([...ALL, ...NOT_ALL])('%j', (text) => {
    const root = tmpDir('rein-ignore-lines-');
    execFileSync('git', ['init', '-q', root]);
    const folder = join(root, 'folder');
    mkdirSync(folder);
    writeFileSync(join(folder, 'secret'), 'x');
    writeFileSync(join(folder, '.gitignore'), text);
    const seen = execFileSync('git', ['-C', root, 'status', '--porcelain', '-uall'], { encoding: 'utf8' }).includes('folder/secret');
    expect({ keepsOut: keepsOut(folder), gitSees: seen }).toEqual({ keepsOut: ALL.includes(text), gitSees: !ALL.includes(text) });
  });
});
