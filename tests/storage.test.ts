import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../src/args.js';
import { checkoutRoot, contextDirs, loadContext, projectKey, projectReinDir } from '../src/context.js';
import { prepare } from '../src/launch.js';
import { builtinPersonaDir, loadPersonas, projectPersonaDir } from '../src/personas.js';
import { projectPaths, projectStorage } from '../src/project.js';
import { assertReinPath, ignoreState, prepareRunDir, readStorage, writeStorage } from '../src/storage.js';
import { projectTeamDir, teamFromPersonas } from '../src/team/definition.js';
import { claimNewRun } from '../src/team/launch.js';
import { leadExec, runPlan } from '../src/team/plan.js';
import { boardPath, runDir } from '../src/team/registry.js';
import { leadArgs, memberArgs } from '../src/team/session-args.js';
import { personaText } from './fakes/persona-file.js';
import { fakePorts } from './fakes/ports.js';

// ADR 0007, step 1: the storage mode in `.rein/config.json`, and the paths each mode gives.

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' });
}

/** A git project `shop` with one commit, its config and state homes, and a record that accepts `repo` when asked. */
function project() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-storage-')));
  const root = join(base, 'shop');
  mkdirSync(root);
  git(root, 'init', '--quiet');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', 'init');
  const env = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
  const key = projectKey(root);
  const keyDir = join(env.XDG_CONFIG_HOME, 'rein', 'projects', key);
  const config = (storage: string, extra: Record<string, unknown> = {}) =>
    write(join(root, '.rein', 'config.json'), JSON.stringify({ storage, ...extra }));
  /** What `rein project store repo` records on this machine. */
  const accept = (seen = 'repo') => write(join(keyDir, 'project.json'), JSON.stringify({ path: root, storageSeen: seen }));
  const worktree = (name = 'feature') => {
    const path = join(base, name);
    git(root, 'worktree', 'add', '--quiet', path, '-b', name);
    return path;
  };
  return { base, root, env, key, keyDir, config, accept, worktree };
}

const error = vi.spyOn(console, 'error').mockImplementation(() => {});
afterEach(() => error.mockClear());

const ASK = 'rein: this repository asks to keep rein files in .rein/ (.rein/config.json). Run rein project store repo to accept.';

describe('readStorage', () => {
  it.each([
    ['no file', undefined, 'external'],
    ['no storage key', '{"other": 1}', 'external'],
    ['external', '{"storage": "external"}', 'external'],
    ['repo', '{"storage": "repo"}', 'repo'],
  ])('reads %s as %s', (_name, text, mode) => {
    const { root } = project();
    if (text !== undefined) write(join(root, '.rein', 'config.json'), text);
    expect(readStorage(root)).toEqual({ mode });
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
    symlinkSync(join(base, 'elsewhere'), join(root, '.rein'));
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
    symlinkSync(join(base, 'ssh'), join(root, '.rein', name));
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
    symlinkSync(join(base, 'tmp-x'), join(root, '.rein', 'runs'));
    expect(() => prepareRunDir(join(root, '.rein', 'runs', 'shop-team-01'))).toThrow('is a symbolic link');
    expect(existsSync(join(base, 'tmp-x', 'shop-team-01'))).toBe(false);
  });
});

describe('projectStorage', () => {
  it('is external without .rein/config.json, and with one that says external', () => {
    const { root, env, config } = project();
    expect(projectStorage(root, env)).toMatchObject({ root, configured: 'external', mode: 'external', notes: [] });
    config('external');
    expect(projectStorage(root, env)).toMatchObject({ configured: 'external', mode: 'external', notes: [] });
  });

  it('uses external for a repo the machine has not accepted, and says so', () => {
    const { root, env, config, accept } = project();
    config('repo');
    expect(projectStorage(root, env)).toMatchObject({ configured: 'repo', mode: 'external', notes: [ASK] });
    // An acceptance of another mode accepts nothing.
    accept('external');
    expect(projectStorage(root, env)).toMatchObject({ configured: 'repo', mode: 'external' });
  });

  it('uses repo once the machine accepted it, and keeps it when the file gains keys or is reformatted', () => {
    const { root, env, config, accept } = project();
    config('repo');
    accept();
    expect(projectStorage(root, env)).toMatchObject({ configured: 'repo', mode: 'repo', notes: [] });
    config('repo', { team: 'shop', note: 'by a teammate' });
    expect(projectStorage(root, env).mode).toBe('repo');
    write(join(root, '.rein', 'config.json'), '{\n\t"note": "x",\n\t"storage":   "repo"\n}\n');
    expect(projectStorage(root, env).mode).toBe('repo');
  });

  it('does not use repo when the machine accepted it but the file no longer asks', () => {
    const { root, env, config, accept } = project();
    config('external');
    accept();
    expect(projectStorage(root, env)).toMatchObject({ configured: 'external', mode: 'external' });
  });

  it('uses external, and tells why, for an invalid file', () => {
    const { root, env, accept } = project();
    accept();
    write(join(root, '.rein', 'config.json'), '{oops');
    const { mode, notes } = projectStorage(root, env);
    expect(mode).toBe('external');
    expect(notes).toEqual([`rein: ignoring ${join(root, '.rein', 'config.json')}: not valid JSON; rein keeps this project's files outside the repository.`]);
  });

  it('answers the same in a worktree, from the main checkout\'s file and record', () => {
    const { root, env, config, accept, worktree } = project();
    config('repo');
    accept();
    git(root, 'add', '-f', '.rein/config.json');
    git(root, 'commit', '--quiet', '-m', 'rein config');
    const feature = worktree();
    expect(projectStorage(feature, env)).toMatchObject({ root, mode: 'repo' });
  });
});

describe('projectPaths', () => {
  it('is today\'s private folders without .rein/config.json', () => {
    const { root, env, key, keyDir } = project();
    expect(projectPaths(root, env, () => {})).toEqual({
      root,
      key,
      mode: 'external',
      context: join(keyDir, 'context'),
      adr: join(keyDir, 'adr'),
    });
  });

  it('stays private, and says why once, while a repo is not accepted', () => {
    const { root, env, config, keyDir } = project();
    config('repo');
    const lines: string[] = [];
    const paths = projectPaths(root, env, (line) => lines.push(line));
    expect(paths).toMatchObject({ mode: 'external', adr: join(keyDir, 'adr') });
    expect(paths.runs).toBeUndefined();
    projectPaths(root, env, (line) => lines.push(line));
    expect(lines).toEqual([ASK]);
  });

  it('puts context in .rein/context of the main checkout and runs in .rein/runs, in repo mode', () => {
    const { root, env, config, accept, worktree } = project();
    config('repo');
    accept();
    for (const cwd of [root, worktree()]) {
      expect(projectPaths(cwd, env)).toMatchObject({
        mode: 'repo',
        context: join(root, '.rein', 'context'),
        runs: join(root, '.rein', 'runs'),
      });
    }
  });

  it('gives .rein/adr, relative to the checkout, while .rein/ is tracked', () => {
    const { root, env, config, accept } = project();
    config('repo');
    accept();
    expect(projectPaths(root, env).adr).toBe(join('.rein', 'adr'));
  });

  it('gives the main checkout\'s .rein/adr, absolute, while .rein/ is ignored', () => {
    const { root, env, config, accept, worktree } = project();
    config('repo');
    accept();
    write(join(root, '.rein', '.gitignore'), '*\n');
    expect(projectPaths(worktree(), env).adr).toBe(join(root, '.rein', 'adr'));
  });

  it('leaves the folder of the repository\'s own ADRs to it, in repo mode', () => {
    const { root, env, config, accept, keyDir } = project();
    mkdirSync(join(root, 'docs', 'adr'), { recursive: true });
    expect(projectPaths(root, env).adr).toBe(join(keyDir, 'adr'));
    config('repo');
    accept();
    expect(projectPaths(root, env).adr).toBe(join('docs', 'adr'));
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
    write(join(root, '.rein', 'context', 'all.md'), 'FROM THE MAIN CHECKOUT');
    const feature = worktree();
    expect(contextDirs(checkoutRoot(feature), key, env).find(([layer]) => layer === 'repo')![1]).toBe(join(root, '.rein', 'context'));
    expect(loadContext(checkoutRoot(feature), key, 'developer', env).files.map((f) => [f.layer, f.text])).toEqual([['repo', 'FROM THE MAIN CHECKOUT']]);
  });

  it('reads the context of its own checkout when it has one (a tracked .rein)', () => {
    const { root, env, key, worktree } = project();
    write(join(root, '.rein', 'context', 'all.md'), 'MAIN');
    const feature = worktree();
    write(join(feature, '.rein', 'context', 'all.md'), 'OWN');
    expect(loadContext(checkoutRoot(feature), key, 'developer', env).files.map((f) => f.text)).toEqual(['OWN']);
  });

  it('gets the project\'s personas and saved teams, not "unknown persona" and not the built-in', () => {
    const { root, worktree } = project();
    const builtin = mkdtempSync(join(tmpdir(), 'rein-storage-builtin-'));
    write(join(builtin, 'en', 'reviewer.md'), personaText('reviewer', 'THE BUILT-IN reviewer.'));
    write(join(root, '.rein', 'personas', 'en', 'reviewer.md'), personaText('reviewer', 'THE PROJECT reviewer.'));
    write(join(root, '.rein', 'personas', 'en', 'auditor.md'), personaText('auditor', 'The project-only auditor.'));
    write(join(root, '.rein', 'teams', 'duo.json'), JSON.stringify({ members: ['developer'] }));
    const feature = worktree();
    expect(projectPersonaDir(feature)).toBe(join(root, '.rein', 'personas'));
    expect(projectTeamDir(feature)).toBe(join(root, '.rein', 'teams'));
    const catalog = loadPersonas(builtin, join(root, 'no-user-personas'), projectPersonaDir(feature));
    expect([...catalog.keys()].sort()).toEqual(['auditor', 'reviewer']);
    expect(catalog.get('reviewer')!.variants.get('en')!.body).toContain('THE PROJECT reviewer.');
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
      const dir = mkdtempSync(join(tmpdir(), 'rein-storage-personas-'));
      for (const name of ['developer', 'lead']) {
        write(join(dir, 'en', `${name}.md`), personaText(name, `The ${name} persona.\n\n{{TEAM}}\n\nADRs: {{ADR_DIR}}`));
      }
      return dir;
    })(),
    '/nonexistent',
  );
  const prompt = (args: string[]) => args[args.indexOf('--append-system-prompt') + 1]!;

  it('records the run folder in the state folder without a config, and keeps the board there', () => {
    const { root, env } = project();
    const { run, ports } = team(root, env);
    expect(run.options.workDir).toBe(runDir(run.run, env));
    expect(boardPath(run, ports.env)).toBe(join(runDir(run.run, env), 'board.md'));
  });

  it('uses the state folder for a record without workDir', () => {
    const { env } = project();
    const old = { run: 'shop-team-01', options: { lang: 'en', permission: 'yolo' as const } };
    expect(boardPath(old, env)).toBe(join(runDir('shop-team-01', env), 'board.md'));
  });

  it('puts the board in the main checkout\'s .rein/runs/<run>, the same path for the lead and each member, in repo mode', () => {
    const { root, env, config, accept } = project();
    config('repo');
    accept();
    const { run, ports } = team(root, env);
    const board = join(root, '.rein', 'runs', run.run, 'board.md');
    expect(run.options.workDir).toBe(join(root, '.rein', 'runs', run.run));
    expect(boardPath(run, ports.env)).toBe(board);
    expect(prompt(memberArgs(run, run.members[0]!, catalog, undefined, undefined, ports))).toContain(`Task board: ${board}`);
    expect(prompt(leadArgs(run, catalog, undefined, undefined, ports))).toContain(`Task board: ${board}`);
  });

  it('makes the folder with its .gitignore when the lead starts, and git status shows no board', () => {
    const { root, env, config, accept } = project();
    config('repo');
    accept();
    const { run, ports } = team(root, env);
    runPlan({ steps: [leadExec(run, 'claude', [], env)] }, ports);
    write(join(run.options.workDir!, 'board.md'), 'T1');
    write(join(run.options.workDir!, 'specs', 'SP-01.md'), 'spec');
    expect(readFileSync(join(root, '.rein', 'runs', '.gitignore'), 'utf8')).toMatch(/\n\*\n$/);
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).not.toContain('runs');
  });

  it('makes the work folder a run recorded elsewhere than the state folder with the others, on resume', () => {
    const { root, env } = project();
    const { run } = team(root, env);
    const moved = { ...run, options: { ...run.options, workDir: join(root, 'old-state', run.run) } };
    const ports = fakePorts(undefined, env);
    runPlan({ steps: [leadExec(moved, 'claude', [], env)] }, ports);
    expect(ports.mkdirs).toContain(moved.options.workDir);
  });

  it('does not move a running team\'s board when the mode changes later', () => {
    const { root, env, config, accept } = project();
    config('repo');
    accept();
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
    ] as const)('is the run\'s own board and specs for the lead and the pm in %s mode', (mode, inRepo) => {
      const { root, env, config, accept } = project();
      if (inRepo) {
        config('repo');
        accept();
      }
      const { run, ports, board } = started(root, env);
      expect(board).toBe(join(inRepo ? join(root, inRepo) : dirname(runDir(run.run, env)), run.run, 'board.md'));
      const lead = prompt(leadArgs(run, builtin, undefined, undefined, ports));
      expect(lead).toContain(`the pm keeps the board in \`${board}\`; read it`);
      const pm = prompt(memberArgs(run, run.members[0]!, builtin, undefined, undefined, ports));
      expect(pm).toContain(`you keep the board in \`${board}\`, because the lead reads it`);
      expect(pm).toContain(`in \`${join(dirname(board), 'specs')}/\`, named \`SP-NN-<slug>.md\``);
      expect(pm).not.toContain('outside the repository');
      for (const text of [lead, pm]) {
        expect(text).not.toContain('$XDG_STATE_HOME');
        expect(text).not.toContain('{{');
      }
    });

    it('is the same board in the team text and in the persona, in pt-BR too', () => {
      const { root, env, config, accept } = project();
      config('repo');
      accept();
      const ports = fakePorts(undefined, env);
      const run = claimNewRun({ ...teamFromPersonas(['pm']), lang: 'pt-BR' }, 'team', root, {}, ports);
      const board = boardPath(run, ports.env);
      expect(prompt(leadArgs(run, builtin, undefined, undefined, ports))).toContain(`o pm mantém o board em \`${board}\`; leia-o`);
      expect(prompt(memberArgs(run, run.members[0]!, builtin, undefined, undefined, ports))).toContain(`você mantém o board em \`${board}\`, porque`);
    });

    it.each([
      ['en', "the pm keeps the board in the team's `board.md` file; read it", 'in the `specs/` folder next to the board, named `SP-NN-<slug>.md`'],
      ['pt-BR', 'o pm mantém o board em `board.md`, na pasta da equipe; leia-o', 'em `specs/`, ao lado do board, com o nome `SP-NN-<slug>.md`'],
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

  it('refuses to start when .rein/runs is a symbolic link, and claims no run', () => {
    const { root, env, base, config, accept } = project();
    config('repo');
    accept();
    mkdirSync(join(base, 'ssh'));
    symlinkSync(join(base, 'ssh'), join(root, '.rein', 'runs'));
    const ports = fakePorts(undefined, env);
    expect(() => claimNewRun(teamFromPersonas(['developer']), 'team', root, {}, ports)).toThrow(`${join(root, '.rein', 'runs')} is a symbolic link`);
    expect(ports.runs.list()).toEqual([]);
  });

  it('renders {{ADR_DIR}} as today\'s private folder, and as the paths of repo mode once accepted', () => {
    const { root, env, keyDir, config, accept } = project();
    const adr = () => prompt(prepare(catalog, { persona: 'developer', lang: 'en', permission: 'yolo', session: 'new', passthrough: [] }, { cwd: root, env }));
    expect(adr()).toContain(`ADRs: ${join(keyDir, 'adr')}`);
    config('repo');
    expect(adr()).toContain(`ADRs: ${join(keyDir, 'adr')}`);
    accept();
    expect(adr()).toContain(`ADRs: ${join('.rein', 'adr')}`);
    write(join(root, '.rein', '.gitignore'), '*\n');
    expect(adr()).toContain(`ADRs: ${join(root, '.rein', 'adr')}`);
  });
});
