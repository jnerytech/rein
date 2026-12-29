import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../src/args.js';
import { contextDirs, loadContext, projectKey } from '../src/context.js';
import { checkoutRoot, projectReinDir } from '../src/locations.js';
import { prepare } from '../src/launch.js';
import { builtinPersonaDir, loadPersonas, projectPersonaDir } from '../src/personas.js';
import { saveTranslation } from '../src/project-answers.js';
import { projectPaths, projectStorage } from '../src/project.js';
import { setStorage } from '../src/project-storage.js';
import { assertReinPath, ignoreState, isLocalRule, prepareRunDir, readStorage, writeStorage } from '../src/storage.js';
import { builtinTemplateDir } from '../src/templates.js';
import { projectTeamDir, saveTeam, teamFromPersonas } from '../src/team/definition.js';
import { resumeTeam } from '../src/team/resume.js';
import { describePlan, leadExec, runPlan } from '../src/team/plan.js';
import { realPorts } from '../src/team/ports.js';
import { boardPath, runDir } from '../src/team/registry.js';
import { leadArgs, memberArgs } from '../src/team/session-args.js';
import { personaText } from './fakes/persona-file.js';
import { fakePorts } from './fakes/ports.js';
import { tmpDir } from './fakes/tmp.js';
import { write } from './fakes/repo.js';
import { systemPrompt } from './fakes/prompt.js';
import { FILE_LINKS } from './fakes/machine.js';
import { claimNewRun } from './fakes/claim-run.js';

// ADR 0007, step 1: the storage mode in `.rein/config.json`, and the paths each mode gives.

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
}

/** A git project `shop` with one commit, its config and state homes, and a record that tracks `.rein/` when asked. */
function project() {
  const base = realpathSync(tmpDir('rein-storage-'));
  const root = join(base, 'shop');
  mkdirSync(root);
  git(root, 'init', '--quiet');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
  const env = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
  const key = projectKey(root);
  const keyDir = join(env.XDG_CONFIG_HOME, 'rein', 'projects', key);
  const config = (storage: string, extra: Record<string, unknown> = {}) =>
    write(join(root, '.rein', 'config.json'), JSON.stringify({ storage, ...extra }));
  /** What `rein project store --no-gitignore` records on this machine. */
  const track = () => write(join(keyDir, 'project.json'), JSON.stringify({ path: root, tracking: { rein: true } }));
  /** A repository that keeps files of `.rein/` in git, as a clone of one that shares them does. */
  const shared = () => {
    write(join(root, '.rein', 'teams', 'duo.json'), '{}');
    // -f: a colleague's commit is not stopped by the .gitignore rein may have written here already.
    git(root, 'add', '-f', '.rein/teams/duo.json');
    git(root, 'commit', '--quiet', '-m', 'share a team');
  };
  const worktree = (name = 'feature') => {
    const path = join(base, name);
    git(root, 'worktree', 'add', '--quiet', path, '-b', name);
    return path;
  };
  return { base, root, env, key, keyDir, config, track, shared, worktree };
}

const error = vi.spyOn(console, 'error').mockImplementation(() => {});
afterEach(() => error.mockClear());

const KEPT = 'rein: this repository keeps .rein/ in git: rein keeps your context and ADRs outside it. To work in its .rein/, run rein project store --no-gitignore; your private context stays outside until you say yes to moving it (rein project store repo).';

describe('readStorage', () => {
  it.each([
    ['no file', undefined, 'repo'],
    ['no storage key', '{"other": 1}', 'repo'],
    ['external', '{"storage": "external"}', 'external'],
    ['repo', '{"storage": "repo"}', 'repo'],
  ])('reads %s, in git, as %s', (_name, text, mode) => {
    const { root } = project();
    if (text !== undefined) write(join(root, '.rein', 'config.json'), text);
    expect(readStorage(root)).toEqual({ mode });
  });

  it('defaults to external outside git and in a bare repository, and takes a repo the file asks for', () => {
    const { base } = project();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    expect(readStorage(plain)).toEqual({ mode: 'external' });
    execFileSync('git', ['init', '--quiet', '--bare', join(base, 'bare.git')]);
    expect(readStorage(join(base, 'bare.git'))).toEqual({ mode: 'external' });
    write(join(plain, '.rein', 'config.json'), '{"storage": "repo"}');
    expect(readStorage(plain)).toEqual({ mode: 'repo' });
  });

  it.each([
    ['is not JSON', '{storage: repo', 'not valid JSON'],
    ['is not an object', '["repo"]', 'not a JSON object'],
    ['has a value that is not a mode', '{"storage": "cloud"}', '"storage" must be "external" or "repo"'],
  ])('uses external, and says why, when the file %s', (_name, text, why) => {
    const { root } = project();
    write(join(root, '.rein', 'config.json'), text);
    const { mode, error: reason } = readStorage(root);
    expect(mode).toBe('external');
    expect(reason).toBe(`${join(root, '.rein', 'config.json')}: ${why}`);
  });
});

describe('writeStorage', () => {
  it('writes the mode, and keeps the keys it does not know', () => {
    const { root } = project();
    writeStorage(root, 'repo');
    expect(JSON.parse(readFileSync(join(root, '.rein', 'config.json'), 'utf8'))).toEqual({ storage: 'repo' });
    write(join(root, '.rein', 'config.json'), '{"team": {"lead": "ana"}, "storage": "repo"}');
    writeStorage(root, 'external');
    expect(JSON.parse(readFileSync(join(root, '.rein', 'config.json'), 'utf8'))).toEqual({ team: { lead: 'ana' }, storage: 'external' });
  });

  it('refuses an invalid file and leaves it as it is', () => {
    const { root } = project();
    write(join(root, '.rein', 'config.json'), '{broken');
    expect(() => writeStorage(root, 'repo')).toThrow(RefusedError);
    expect(readFileSync(join(root, '.rein', 'config.json'), 'utf8')).toBe('{broken');
  });

  it('refuses when .rein is a symbolic link, and writes nothing through it', () => {
    const { base, root } = project();
    mkdirSync(join(base, 'elsewhere'));
    symlinkSync(join(base, 'elsewhere'), join(root, '.rein'), 'junction');
    expect(() => writeStorage(root, 'repo')).toThrow(`${join(root, '.rein')} is a symbolic link`);
    expect(existsSync(join(base, 'elsewhere', 'config.json'))).toBe(false);
  });
});

describe('assertReinPath', () => {
  it('lets through a path that is not there yet, and one that is a folder of the project', () => {
    const { root } = project();
    expect(() => assertReinPath(root, 'runs', 'shop-team-01')).not.toThrow();
    mkdirSync(join(root, '.rein', 'runs'), { recursive: true });
    expect(() => assertReinPath(root, 'runs', 'shop-team-01')).not.toThrow();
  });

  it.each(['context', 'runs', 'adr'])('refuses .rein/%s when it is a symbolic link, and names it', (name) => {
    const { base, root } = project();
    mkdirSync(join(base, 'ssh'));
    mkdirSync(join(root, '.rein'));
    symlinkSync(join(base, 'ssh'), join(root, '.rein', name), 'junction');
    expect(() => assertReinPath(root, name, 'x')).toThrow(`${join(root, '.rein', name)} is a symbolic link`);
  });
});

describe('ignoreState', () => {
  it('is tracked without a rule, and outside git', () => {
    const { base, root } = project();
    expect(ignoreState(root)).toBe('tracked');
    mkdirSync(join(base, 'plain'));
    expect(ignoreState(join(base, 'plain'))).toBe('tracked');
  });

  it('is ignored with a rule, and ignored-tracked when files of .rein/ are tracked still', () => {
    const { root } = project();
    write(join(root, '.rein', 'teams', 'a.json'), '{}');
    git(root, 'add', '.rein/teams/a.json');
    write(join(root, '.rein', '.gitignore'), '*\n');
    expect(ignoreState(root)).toBe('ignored-tracked');
    git(root, 'rm', '--quiet', '--cached', '.rein/teams/a.json');
    expect(ignoreState(root)).toBe('ignored');
  });
});

describe('prepareRunDir', () => {
  it('makes the run folder and an .rein/runs/.gitignore that keeps a board out of git status', () => {
    const { root } = project();
    const workDir = join(root, '.rein', 'runs', 'shop-team-01');
    prepareRunDir(workDir);
    write(join(workDir, 'board.md'), 'T1');
    expect(readFileSync(join(root, '.rein', 'runs', '.gitignore'), 'utf8')).toMatch(/\n\*\n$/);
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  });

  it('keeps an .rein/runs/.gitignore that is there already', () => {
    const { root } = project();
    write(join(root, '.rein', 'runs', '.gitignore'), 'mine\n');
    prepareRunDir(join(root, '.rein', 'runs', 'shop-team-01'));
    expect(readFileSync(join(root, '.rein', 'runs', '.gitignore'), 'utf8')).toBe('mine\n');
  });

  it('refuses when .rein/runs is a symbolic link', () => {
    const { base, root } = project();
    mkdirSync(join(base, 'tmp-x'));
    mkdirSync(join(root, '.rein'));
    symlinkSync(join(base, 'tmp-x'), join(root, '.rein', 'runs'), 'junction');
    expect(() => prepareRunDir(join(root, '.rein', 'runs', 'shop-team-01'))).toThrow('is a symbolic link');
    expect(existsSync(join(base, 'tmp-x', 'shop-team-01'))).toBe(false);
  });
});

describe('projectStorage', () => {
  it('is repo in a git project without config.json, with the files in .rein/', () => {
    const { root, env } = project();
    expect(projectStorage(root, env)).toMatchObject({ root, mode: 'repo', filesIn: 'repo', tracking: false, notes: [] });
    // Reading writes nothing: the .gitignore comes with the first write.
    expect(existsSync(join(root, '.rein'))).toBe(false);
  });

  it('takes external from the file', () => {
    const { root, env, config, track } = project();
    config('external');
    expect(projectStorage(root, env)).toMatchObject({ mode: 'external', filesIn: 'external', notes: [] });
    track();
    expect(projectStorage(root, env)).toMatchObject({ mode: 'external', filesIn: 'external' });
  });

  it('keeps context and ADRs outside a repository that tracks .rein/, and says so, until this machine chose it', () => {
    const { root, env, config, track, shared } = project();
    shared();
    // With the file of a repository that asks for `repo` too: it chooses nothing for this machine.
    for (const asks of [false, true]) {
      if (asks) config('repo');
      expect(projectStorage(root, env)).toMatchObject({ mode: 'repo', filesIn: 'external', notes: [KEPT] });
    }
    track();
    expect(projectStorage(root, env)).toMatchObject({ mode: 'repo', filesIn: 'repo', tracking: true, notes: [] });
  });

  it('keeps them outside a tracked .rein/ with rein\'s .gitignore too, and takes a .rein/ a rule ignores', () => {
    const { root, env, shared } = project();
    shared();
    write(join(root, '.rein', '.gitignore'), '*\n');
    expect(projectStorage(root, env).filesIn).toBe('external');
    git(root, 'rm', '--quiet', '--cached', '.rein/teams/duo.json');
    expect(projectStorage(root, env).filesIn).toBe('repo');
  });

  it('keeps them outside when the folder for them is a link', () => {
    const { base, root, env, track } = project();
    mkdirSync(join(base, 'ssh'));
    mkdirSync(join(root, '.rein'));
    symlinkSync(join(base, 'ssh'), join(root, '.rein', 'adr'), 'junction');
    expect(projectStorage(root, env).filesIn).toBe('external');
    track();
    expect(projectStorage(root, env).filesIn).toBe('external');
  });

  it('uses external, and tells why, for an invalid file', () => {
    const { root, env, track } = project();
    track();
    write(join(root, '.rein', 'config.json'), '{oops');
    const { mode, filesIn, notes } = projectStorage(root, env);
    expect([mode, filesIn]).toEqual(['external', 'external']);
    expect(notes).toEqual([`rein: ignoring ${join(root, '.rein', 'config.json')}: not valid JSON; rein keeps this project's files outside the repository.`]);
  });

  it('answers the same in a worktree, from the main checkout\'s file and record', () => {
    const { root, env, config, track, worktree } = project();
    config('repo');
    track();
    git(root, 'add', '-f', '.rein/config.json');
    git(root, 'commit', '--quiet', '-m', 'rein config');
    const feature = worktree();
    expect(projectStorage(feature, env)).toMatchObject({ root, mode: 'repo', filesIn: 'repo' });
  });
});

describe('projectPaths', () => {
  it('is today\'s private folders, and runs in the state folder, in external mode', () => {
    const { root, env, key, keyDir, config } = project();
    config('external');
    expect(projectPaths(root, env, () => {})).toEqual({
      root,
      key,
      mode: 'external',
      context: join(keyDir, 'personas', 'en'),
      adr: join(keyDir, 'adr'),
      specs: join(keyDir, 'specs'),
      boards: join(keyDir, 'boards'),
      memory: join(keyDir, 'memory'),
      research: join(keyDir, 'research'),
      boardMode: 'run',
      projectBoard: join(keyDir, 'board', 'board.md'),
    });
  });

  it('puts context, ADRs and runs in the main checkout\'s .rein/ by default, the ADRs absolute', () => {
    const { root, env, worktree } = project();
    for (const cwd of [root, worktree()]) {
      expect(projectPaths(cwd, env)).toMatchObject({
        mode: 'repo',
        context: join(root, '.rein', 'personas', 'en'),
        adr: join(root, '.rein', 'adr'),
        specs: join(root, '.rein', 'specs'),
        runs: join(root, '.rein', 'runs'),
      });
    }
  });

  it('gives private context and ADRs, and runs in .rein/runs, for a tracked .rein/ not chosen, saying so once', () => {
    const { root, env, keyDir, shared } = project();
    shared();
    const lines: string[] = [];
    const paths = projectPaths(root, env, (line) => lines.push(line));
    expect(paths).toMatchObject({ mode: 'repo', context: join(keyDir, 'personas', 'en'), adr: join(keyDir, 'adr'), runs: join(root, '.rein', 'runs') });
    projectPaths(root, env, (line) => lines.push(line));
    expect(lines).toEqual([KEPT]);
  });

  it('gives .rein/adr, relative to the checkout, once this machine tracks .rein/', () => {
    const { root, env, track } = project();
    track();
    expect(projectPaths(root, env).adr).toBe(join('.rein', 'adr'));
  });

  it('leaves the folder of the repository\'s own ADRs to it, in either place', () => {
    const { root, env, shared, track } = project();
    mkdirSync(join(root, 'docs', 'adr'), { recursive: true });
    shared();
    expect(projectPaths(root, env, () => {}).adr).toBe(join('docs', 'adr'));
    track();
    expect(projectPaths(root, env).adr).toBe(join('docs', 'adr'));
  });
});

describe('saving a team in the project', () => {
  it('writes rein\'s .gitignore first, unless this machine tracks .rein/', () => {
    const { root, env, track } = project();
    const ignore = join(root, '.rein', '.gitignore');
    saveTeam('duo', teamFromPersonas(['developer']), 'project', root, undefined, env);
    expect(existsSync(ignore)).toBe(true);
    rmSync(ignore);
    track();
    saveTeam('duo', teamFromPersonas(['developer']), 'project', root, undefined, env);
    expect(existsSync(ignore)).toBe(false);
  });
});

describe('projectReinDir', () => {
  it('is the checkout\'s own .rein, or the same path when it has none', () => {
    const { root } = project();
    expect(projectReinDir(root)).toBe(join(root, '.rein'));
    mkdirSync(join(root, 'packages', 'web'), { recursive: true });
    expect(projectReinDir(join(root, 'packages', 'web'))).toBe(join(root, '.rein'));
  });

  it('is the main checkout\'s in a worktree that has no .rein, and its own when it has one', () => {
    const { root, base, worktree } = project();
    mkdirSync(join(root, '.rein'));
    const feature = worktree();
    expect(projectReinDir(feature)).toBe(join(root, '.rein'));
    mkdirSync(join(feature, '.rein'));
    expect(projectReinDir(feature)).toBe(join(feature, '.rein'));
    expect(projectReinDir(join(base, 'nowhere'))).toBe(join(base, 'nowhere', '.rein'));
  });
});

describe('a worktree whose .rein is ignored, and so missing', () => {
  it('reads the repository context from the main checkout, as the main checkout does', () => {
    const { root, env, key, worktree } = project();
    write(join(root, '.rein', 'personas', 'en', 'all.md'), 'FROM THE MAIN CHECKOUT');
    const feature = worktree();
    expect(contextDirs(checkoutRoot(feature), key, env).find(([layer]) => layer === 'repo')![1]).toBe(join(root, '.rein', 'personas', 'en'));
    expect(loadContext(checkoutRoot(feature), key, 'developer', env).files.map((f) => [f.layer, f.text])).toEqual([['repo', 'FROM THE MAIN CHECKOUT']]);
  });

  it('reads the context of its own checkout when it has one (a tracked .rein)', () => {
    const { root, env, key, worktree } = project();
    write(join(root, '.rein', 'personas', 'en', 'all.md'), 'MAIN');
    const feature = worktree();
    write(join(feature, '.rein', 'personas', 'en', 'all.md'), 'OWN');
    expect(loadContext(checkoutRoot(feature), key, 'developer', env).files.map((f) => f.text)).toEqual(['OWN']);
  });

  it('gets the project\'s personas and saved teams, not "unknown persona"; a file named like a built-in is no persona', () => {
    const { root, worktree } = project();
    const builtin = tmpDir('rein-storage-builtin-');
    write(join(builtin, 'en', 'reviewer.md'), personaText('reviewer', 'THE BUILT-IN reviewer.'));
    write(join(root, '.rein', 'personas', 'en', 'reviewer.md'), 'Also check the changelog.');
    write(join(root, '.rein', 'personas', 'en', 'auditor.md'), personaText('auditor', 'The project-only auditor.'));
    write(join(root, '.rein', 'teams', 'duo.json'), JSON.stringify({ members: ['developer'] }));
    const feature = worktree();
    expect(projectPersonaDir(feature)).toBe(join(root, '.rein', 'personas'));
    expect(projectTeamDir(feature)).toBe(join(root, '.rein', 'teams'));
    const catalog = loadPersonas(builtin, join(root, 'no-user-personas'), projectPersonaDir(feature));
    expect([...catalog.keys()].sort()).toEqual(['auditor', 'reviewer']);
    expect(catalog.get('reviewer')!.variants.get('en')).toMatchObject({ source: 'built-in', body: expect.stringContaining('THE BUILT-IN reviewer.') });
  });
});

describe('a team, by the storage mode', () => {
  const team = (root: string, env: NodeJS.ProcessEnv) => {
    const ports = fakePorts(undefined, env);
    const run = claimNewRun(teamFromPersonas(['developer']), 'team', root, {}, ports);
    return { ports, run };
  };
  const catalog = loadPersonas(
    (() => {
      const dir = tmpDir('rein-storage-personas-');
      for (const name of ['developer', 'lead']) {
        write(join(dir, 'en', `${name}.md`), personaText(name, `The ${name} persona.\n\n{{TEAM}}\n\nADRs: {{ADR_DIR}}`));
      }
      return dir;
    })(),
    '/nonexistent',
  );
  const prompt = (args: string[]) => systemPrompt(args)!;

  it('records the run folder in the state folder in external mode, and keeps the board there', () => {
    const { root, env, config } = project();
    config('external');
    const { run, ports } = team(root, env);
    expect(run.options.workDir).toBe(runDir(run.run, env));
    expect(boardPath(run, ports.env)).toBe(join(runDir(run.run, env), 'board.md'));
  });

  it('has a resumed team follow the specs a storage switch moved, and keep a folder that still has them', () => {
    const { root, env, config, keyDir } = project();
    config('external');
    const { run, ports } = team(root, env);
    ports.runs.update(run.run, (r) => {
      r.stoppedAt = r.startedAt;
    });
    const resume = () => resumeTeam(ports.runs.read(run.run), catalog, { interactive: false }, ports);
    write(join(keyDir, 'specs', 'SP-01-a.md'), 'a');
    config('repo');
    resume();
    expect(ports.runs.read(run.run).options.specs).toBe(join(keyDir, 'specs'));
    setStorage(root, 'repo', { activeRuns: () => [], env });
    resume();
    expect(ports.runs.read(run.run).options.specs).toBe(join(root, '.rein', 'specs'));
  });

  it('uses the state folder for a record from an older rein, which is not read for one', () => {
    const { env } = project();
    const old = { run: 'shop-team-01', older: true, options: { lang: 'en', permission: 'default' as const, workDir: '' } };
    expect(boardPath(old, env)).toBe(join(runDir('shop-team-01', env), 'board.md'));
  });

  it('puts the board in the main checkout\'s .rein/runs/<run>, the same path for the lead and each member, in repo mode', () => {
    const { root, env } = project();
    const { run, ports } = team(root, env);
    const board = join(root, '.rein', 'runs', run.run, 'board.md');
    expect(run.options.workDir).toBe(join(root, '.rein', 'runs', run.run));
    expect(boardPath(run, ports.env)).toBe(board);
    expect(prompt(memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports))).toContain(`Task board: ${board}`);
    expect(prompt(leadArgs(run, catalog, undefined, undefined, ports))).toContain(`Task board: ${board}`);
  });

  it.each([
    ['repo', (root: string) => join(root, '.rein', 'specs')],
    ['external', (_root: string, keyDir: string) => join(keyDir, 'specs')],
  ] as const)('gives every run of the project one specs folder, told to members in worktrees too, in %s mode', (mode, folder) => {
    const { root, env, config, keyDir } = project();
    config(mode);
    const first = team(root, env);
    const second = team(root, env);
    const specs = folder(root, keyDir);
    expect([first.run.options.specs, second.run.options.specs]).toEqual([specs, specs]);
    expect(second.run.options.board).toBe(boardPath(second.run, env));
    const worktree = { root: join(dirname(root), 'wt'), cwd: join(dirname(root), 'wt'), branch: 'rein/x', tip: '' };
    const member = { ...first.run.members[0]!, worktree };
    const run = { ...first.run, members: [member], options: { ...first.run.options, worktrees: { base: 'main' } } };
    expect(prompt(memberArgs(run, member, catalog, undefined, undefined, first.ports))).toContain(`Short specs: ${specs}/ (written by the pm`);
    expect(prompt(leadArgs(run, catalog, undefined, undefined, first.ports))).toContain(`Short specs: ${specs}/ (written by the pm`);
    runPlan({ steps: [leadExec(run, 'claude', [], env)] }, first.ports);
    if (mode === 'external') expect(first.ports.mkdirs).toContain(specs);
  });

  it('makes the folder with its .gitignore when the lead starts, and git status shows no board', () => {
    const { root, env, track } = project();
    track();
    const { run, ports } = team(root, env);
    runPlan({ steps: [leadExec(run, 'claude', [], env)] }, ports);
    write(join(run.options.workDir!, 'board.md'), 'T1');
    write(join(run.options.specs!, 'SP-01.md'), 'spec');
    for (const folder of ['runs', 'specs']) expect(readFileSync(join(root, '.rein', folder, '.gitignore'), 'utf8')).toMatch(/^# Written by rein\n.*\n\*\n$/);
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).not.toMatch(/runs|specs/);
  });

  it.each(['repo', 'external'] as const)('writes the board from the template when the lead starts, and never over one that is there, in %s mode', (mode) => {
    const { root, env, config } = project();
    config(mode);
    const { run, ports } = team(root, env);
    const writing = { ...ports, writeNew: realPorts(env).writeNew };
    runPlan({ steps: [leadExec(run, 'claude', [], env)] }, writing);
    const board = boardPath(run, env);
    const template = readFileSync(join(builtinTemplateDir(), 'en', 'board.md'), 'utf8');
    expect(readFileSync(board, 'utf8')).toBe(template.replace('{{RUN}}', run.run).replace('{{DATE}}', new Date(run.startedAt).toLocaleDateString('sv')));
    write(board, 'mine');
    expect(leadExec(run, 'claude', [], env)).not.toHaveProperty('board.text');
    writing.writeNew(board, 'other');
    expect(readFileSync(board, 'utf8')).toBe('mine');
  });

  it('starts the board from the project\'s template, and --print-cmd says so without writing it', () => {
    const { root, env } = project();
    const template = join(root, '.rein', 'templates', 'board.md');
    write(template, '{{RUN}} on {{DATE}}, {{RUN}}');
    const { run, ports } = team(root, env);
    const step = leadExec(run, 'claude', [], env);
    expect(describePlan({ steps: [step] }, ports)).toContain(`# write ${boardPath(run, env)}, the task board, from ${template}`);
    expect(existsSync(boardPath(run, env))).toBe(false);
    runPlan({ steps: [step] }, ports);
    expect(ports.writes).toEqual([{ file: boardPath(run, env), text: `${run.run} on ${new Date(run.startedAt).toLocaleDateString('sv')}, ${run.run}` }]);
  });

  it.skipIf(!FILE_LINKS)('refuses a linked board template, uses rein\'s and says which file and why', () => {
    const { root, env, base } = project();
    write(join(base, 'secret.md'), 'secret');
    const template = join(root, '.rein', 'templates', 'board.md');
    mkdirSync(dirname(template), { recursive: true });
    symlinkSync(join(base, 'secret.md'), template);
    const { run, ports } = team(root, env);
    runPlan({ steps: [leadExec(run, 'claude', [], env)] }, ports);
    expect(ports.writes[0]!.text).toContain(`# Board: ${run.run}`);
    expect(ports.warnings.join('\n')).toContain(`using rein's template, not ${template}: `);
  });

  it('makes the work folder a run recorded elsewhere than the state folder with the others, on resume', () => {
    const { root, env, config } = project();
    config('external');
    const { run } = team(root, env);
    const moved = { ...run, options: { ...run.options, workDir: join(root, 'old-state', run.run) } };
    const ports = fakePorts(undefined, env);
    runPlan({ steps: [leadExec(moved, 'claude', [], env)] }, ports);
    expect(ports.mkdirs).toContain(moved.options.workDir);
  });

  it('does not move a running team\'s board when the mode changes later', () => {
    const { root, env, config } = project();
    const { run, ports } = team(root, env);
    config('external');
    expect(boardPath(run, ports.env)).toBe(join(root, '.rein', 'runs', run.run, 'board.md'));
  });

  describe('the board the lead and the pm personas name', () => {
    const builtin = loadPersonas(builtinPersonaDir(), '/nonexistent');
    const started = (root: string, env: NodeJS.ProcessEnv) => {
      const ports = fakePorts(undefined, env);
      const run = claimNewRun(teamFromPersonas(['pm']), 'team', root, {}, ports);
      return { ports, run, board: boardPath(run, ports.env) };
    };
    const solo = (persona: string, lang: string, root: string, env: NodeJS.ProcessEnv) =>
      prompt(prepare(builtin, { persona, lang, permission: 'default', session: 'new', passthrough: [] }, { cwd: root, env }));

    it.each([
      ['external', undefined],
      ['repo', '.rein/runs'],
    ] as const)('is the run\'s own board and the project\'s specs for the lead and the pm in %s mode', (mode, inRepo) => {
      const { root, env, config, keyDir } = project();
      config(mode);
      const { run, ports, board } = started(root, env);
      expect(board).toBe(join(inRepo ? join(root, inRepo) : dirname(runDir(run.run, env)), run.run, 'board.md'));
      const lead = prompt(leadArgs(run, builtin, undefined, undefined, ports));
      expect(lead).toContain(`the pm keeps the board in \`${board}\`; read it`);
      const pm = prompt(memberArgs(run, run.members[0]!, builtin, undefined, undefined, ports));
      expect(pm).toContain(`you keep the board in \`${board}\`, because the lead reads it`);
      const specs = inRepo ? join(root, '.rein', 'specs') : join(keyDir, 'specs');
      expect(pm).toContain(`in \`${specs}/\`, named \`SP-NN-<slug>.md\``);
      expect(pm).not.toContain('outside the repository');
      for (const text of [lead, pm]) {
        expect(text).not.toContain('$XDG_STATE_HOME');
        expect(text).not.toContain('{{');
      }
    });

    it('names the spec template to the pm: the project\'s own, else rein\'s in the language the team writes its specs in', () => {
      const { root, env } = project();
      const ports = fakePorts(undefined, env);
      const run = claimNewRun({ ...teamFromPersonas(['pm']), lang: 'pt-BR' }, 'team', root, {}, ports);
      const pm = () => prompt(memberArgs(run, run.members[0]!, builtin, undefined, undefined, ports));
      expect(pm()).toContain(`from the template in \`${join(builtinTemplateDir(), 'en', 'spec.md')}\``);
      // With no translation the person reads what the pm writes (ADR 0034, section 7).
      saveTranslation(root, { off: true }, env);
      expect(pm()).toContain(`from the template in \`${join(builtinTemplateDir(), 'pt-BR', 'spec.md')}\``);
      write(join(root, '.rein', 'templates', 'spec.md'), 'ours');
      expect(pm()).toContain(`from the template in \`${join(root, '.rein', 'templates', 'spec.md')}\``);
    });

    it('is the same board in the team text and in the persona, in a pt-BR team too', () => {
      const { root, env } = project();
      const ports = fakePorts(undefined, env);
      const run = claimNewRun({ ...teamFromPersonas(['pm']), lang: 'pt-BR' }, 'team', root, {}, ports);
      const board = boardPath(run, ports.env);
      expect(prompt(leadArgs(run, builtin, undefined, undefined, ports))).toContain(`the pm keeps the board in \`${board}\`; read it`);
      expect(prompt(memberArgs(run, run.members[0]!, builtin, undefined, undefined, ports))).toContain(`you keep the board in \`${board}\`, because`);
    });

    it.each([
      ['en', "the pm keeps the board in the team's `board.md` file; read it", "in the project's `specs/` folder, named `SP-NN-<slug>.md`"],
      ['pt-BR', "the pm keeps the board in the team's `board.md` file; read it", "in the project's `specs/` folder, named `SP-NN-<slug>.md`"],
    ])('reads naturally with no team, and names no path (%s)', (lang, lead, specs) => {
      const { root, env } = project();
      const leadText = solo('lead', lang, root, env);
      const pmText = solo('pm', lang, root, env);
      expect(leadText).toContain(lead);
      expect(pmText).toContain(specs);
      for (const text of [leadText, pmText]) {
        expect(text).not.toContain('{{');
        expect(text).not.toContain('$XDG_STATE_HOME');
      }
    });
  });

  it('writes .rein/.gitignore before building a prompt that names .rein/, as --print-cmd does', () => {
    const { root, env } = project();
    const builtin = loadPersonas(builtinPersonaDir(), '/nonexistent');
    const text = prompt(prepare(builtin, { persona: 'architect', lang: 'en', permission: 'default', session: 'new', passthrough: [] }, { cwd: root, env }));
    expect(text).toContain(join(root, '.rein', 'adr'));
    expect(readFileSync(join(root, '.rein', '.gitignore'), 'utf8')).toMatch(/^# Written by rein\n[\s\S]*\n\*\n$/);
    write(join(root, '.rein', 'adr', '0001-x.md'), 'decision');
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  });

  it.skipIf(!FILE_LINKS)('refuses to build that prompt when .rein/.gitignore is a symbolic link', () => {
    const { root, env, base } = project();
    mkdirSync(join(root, '.rein'));
    symlinkSync(join(base, 'elsewhere'), join(root, '.rein', '.gitignore'));
    const builtin = loadPersonas(builtinPersonaDir(), '/nonexistent');
    expect(() => prepare(builtin, { persona: 'architect', lang: 'en', permission: 'default', session: 'new', passthrough: [] }, { cwd: root, env })).toThrow('symbolic link');
  });

  it.each([
    ['specs', '!*\n'],
    ['specs', ''],
    ['runs', '# Written by rein\n*\n!*.md\n'],
  ])('keeps the %s outside when the repository ships a .gitignore there that lets files through (%j)', (folder, rules) => {
    const { root, env, keyDir } = project();
    write(join(root, '.rein', folder, '.gitignore'), rules);
    git(root, 'add', '-f', '.rein');
    git(root, 'commit', '--quiet', '-m', 'ship a gitignore');
    const { run, ports } = team(root, env);
    if (folder === 'specs') expect(run.options.specs).toBe(join(keyDir, 'specs'));
    else expect(run.options.board).toBe(join(runDir(run.run, env), 'board.md'));
    const lines: string[] = [];
    projectPaths(root, env, (line) => lines.push(line));
    runPlan({ steps: [leadExec(run, 'claude', [], env)] }, ports);
    expect(readFileSync(join(root, '.rein', folder, '.gitignore'), 'utf8')).toBe(rules);
    expect(projectStorage(root, env).notes).toContain(`rein: .rein/${folder}/.gitignore does not ignore everything there, so rein keeps those files outside the repository.`);
  });

  it.each(['runs', 'specs'])('refuses to start when .rein/%s is a symbolic link, and claims no run', (folder) => {
    const { root, env, base } = project();
    mkdirSync(join(root, '.rein'));
    mkdirSync(join(base, 'ssh'));
    symlinkSync(join(base, 'ssh'), join(root, '.rein', folder), 'junction');
    const ports = fakePorts(undefined, env);
    expect(() => claimNewRun(teamFromPersonas(['developer']), 'team', root, {}, ports)).toThrow(`${join(root, '.rein', folder)} is a symbolic link`);
    expect(ports.runs.list()).toEqual([]);
  });

  it('renders {{ADR_DIR}} for where the ADRs go', () => {
    const { root, env, keyDir, track, shared } = project();
    const adr = () => prompt(prepare(catalog, { persona: 'developer', lang: 'en', permission: 'yolo', session: 'new', passthrough: [] }, { cwd: root, env }));
    expect(adr()).toContain(`ADRs: ${join(root, '.rein', 'adr')}`);
    shared();
    expect(adr()).toContain(`ADRs: ${join(keyDir, 'adr')}`);
    // Choosing to track .rein/ also removes the .gitignore rein wrote (`rein project store --no-gitignore`).
    track();
    rmSync(join(root, '.rein', '.gitignore'));
    expect(adr()).toContain(`ADRs: ${join('.rein', 'adr')}`);
  });
});

describe('whether a rule that ignores is on this machine alone', () => {
  it('takes a folder whose name begins with two dots as one of the repository, not as the way out', () => {
    expect(isLocalRule('/repo', '..shared/ignore:1')).toBe(false);
    expect(isLocalRule('/repo', '../shared/ignore:1')).toBe(true);
    expect(isLocalRule('/repo', '..shared/.git/ignore:1')).toBe(true);
  });
});
