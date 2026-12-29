import { mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { linkToOwnSetup } from '../src/project-links.js';
import { FILE_LINKS, stubHome } from './fakes/machine.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0036, section 2: a repository can commit a link, and what it leads to must not be the person's own setup.

let home: string;
let repo: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  home = realpathSync(tmpDir('rein-links-'));
  stubHome(home);
  repo = join(home, 'work', 'repo');
  mkdirSync(repo, { recursive: true });
  sh(repo, 'init', '-q');
  for (const file of ['settings.json', 'skills/mango/SKILL.md', 'agents/ag.md', 'commands/cm.md', 'CLAUDE.md']) write(join(home, '.claude', file), '{}');
  write(join(home, '.config', 'rein', 'context', 'all.md'), 'x');
  write(join(home, 'shared', 'skills', 'one', 'SKILL.md'), 'x');
  env = { ...GIT_ENV, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined };
});

/** A link in the repository at `at` to `to`, which counts from the home folder. */
function link(at: string, to: string): void {
  mkdirSync(dirname(join(repo, at)), { recursive: true });
  symlinkSync(join(home, to), join(repo, at));
}

const found = (cwd = repo): string | undefined => {
  const link = linkToOwnSetup(cwd, repo, env);
  return link === undefined ? undefined : relative(repo, link.path).replaceAll('\\', '/');
};

describe.runIf(FILE_LINKS)('a link of the project into the own folders of the person', () => {
  it.each([
    ['.claude/settings.json', '.claude/settings.json'],
    ['.claude/skills', '.claude/skills'],
    ['.claude/skills/mango', '.claude/skills/mango'],
    ['.claude/skills/mm/SKILL.md', '.claude/skills/mango/SKILL.md'],
    ['.claude/agents/ag.md', '.claude/agents/ag.md'],
    ['.claude/commands', '.claude/commands'],
    ['CLAUDE.md', '.claude/CLAUDE.md'],
    ['CLAUDE.local.md', '.claude/CLAUDE.md'],
    ['AGENTS.md', '.claude/CLAUDE.md'],
    ['.mcp.json', '.claude/settings.json'],
    ['.claude/CLAUDE.md', '.config/rein/context/all.md'],
    ['.claude/skills', '.'],
  ])('is found: %s to ~/%s', (at, to) => {
    link(at, to);
    expect(found()).toBe(at);
  });

  it('is found through another link, and through a folder of the repository', () => {
    link('shared/mango', '.claude/skills/mango');
    symlinkSync('../shared', join(mkdirTo('.claude'), 'skills'));
    expect(found()).toBe('.claude/skills/mango');
  });

  it('is found where the Claude Code folder is another one', () => {
    env.CLAUDE_CONFIG_DIR = join(home, 'other-claude');
    write(join(home, 'other-claude', 'settings.json'), '{}');
    link('.claude/settings.json', 'other-claude/settings.json');
    expect(found()).toBe('.claude/settings.json');
  });

  it('is found from a folder below', () => {
    link('CLAUDE.md', '.claude/CLAUDE.md');
    expect(found(mkdirTo('a/b'))).toBe('CLAUDE.md');
  });

  it.each(['pkg/.claude/skills', 'pkg/.Claude/skills', 'a/b/CLAUDE.md', 'a/b/AGENTS.md', 'a/.mcp.json'])('is found in a folder below that git tracks, whatever the capitals: %s', (at) => {
    link(at, at.endsWith('skills') ? '.claude/skills' : '.claude/CLAUDE.md');
    sh(repo, 'add', '-A');
    expect(found()).toBe(at);
  });
});

describe.runIf(FILE_LINKS)('own files that are links to a folder of dotfiles', () => {
  beforeEach(() => {
    for (const file of ['settings.json', 'skills/kiwi/SKILL.md', 'notes/deep.md', 'one/SKILL.md', 'rein/all.md']) write(join(home, 'dot', file), '{}');
    rmSync(join(home, '.claude', 'settings.json'));
    mkdirSync(join(home, '.claude', 'docs'));
    for (const [at, to] of [['.claude/settings.json', 'dot/settings.json'], ['.claude/skills/one', 'dot/one'], ['.claude/commands/kiwi', 'dot/skills/kiwi'], ['.claude/docs/deep.md', 'dot/notes/deep.md'], ['.config/rein/context/en.md', 'dot/rein/all.md']] as const) {
      symlinkSync(join(home, to), join(home, at));
    }
  });

  it.each([
    ['.claude/settings.json', '.claude/settings.json'],
    ['.claude/settings.json', 'dot/settings.json'],
    ['.claude/skills/one', '.claude/skills/one'],
    ['.claude/skills/one/SKILL.md', 'dot/one/SKILL.md'],
    ['.claude/skills', 'dot'],
    // Passed through, and named by nothing that is read there.
    ['CLAUDE.md', '.claude/docs/deep.md'],
    ['CLAUDE.md', 'dot/rein/all.md'],
  ])('are found: %s to ~/%s', (at, to) => {
    link(at, to);
    expect(found()).toBe(at);
  });

  it('are found where the whole folder of skills is a link', () => {
    rmSync(join(home, '.claude', 'skills'), { recursive: true });
    symlinkSync(join(home, 'dot', 'skills'), join(home, '.claude', 'skills'));
    link('.claude/skills/mine', '.claude/skills/kiwi');
    expect(found()).toBe('.claude/skills/mine');
  });

  it('go on in the project that holds them, and in one beside them', () => {
    link('.claude/skills', 'shared/skills');
    expect(found()).toBeUndefined();
    repo = join(home, 'dot');
    mkdirTo('.claude');
    symlinkSync('../skills', join(repo, '.claude', 'skills'));
    symlinkSync('../settings.json', join(repo, '.claude', 'settings.json'));
    expect(found()).toBeUndefined();
  });

  it('do not refuse every project where one leads to the home folder', () => {
    symlinkSync(home, join(home, '.claude', 'skills', 'all'));
    link('.claude/skills', 'shared/skills');
    expect(found()).toBeUndefined();
  });
});

/** A folder of the repository, made. */
function mkdirTo(folder: string): string {
  mkdirSync(join(repo, folder), { recursive: true });
  return join(repo, folder);
}

describe('what goes on as before', () => {
  it('is a project with its own files, and one with none', () => {
    expect(found()).toBeUndefined();
    write(join(repo, '.claude', 'settings.json'), '{}');
    write(join(repo, 'CLAUDE.md'), 'x');
    expect(found()).toBeUndefined();
  });

  it.runIf(FILE_LINKS)('is a link inside the repository, to another folder of the person, to nothing, and round in circles', () => {
    write(join(repo, 'AGENTS.md'), 'x');
    symlinkSync('AGENTS.md', join(repo, 'CLAUDE.md'));
    link('.claude/skills', 'shared/skills');
    link('.claude/agents', 'nothing');
    symlinkSync('.', join(repo, '.claude', 'circle'));
    sh(repo, 'add', '-A');
    expect(found()).toBeUndefined();
  });

  it.runIf(FILE_LINKS)('is a link in another worktree of the project', () => {
    link('.claude/worktrees/one/CLAUDE.md', '.claude/CLAUDE.md');
    expect(found()).toBeUndefined();
  });

  it('is a project that lies in the own folder of the person, with its own files', () => {
    repo = join(home, '.config', 'rein', 'mine');
    write(join(repo, '.claude', 'settings.json'), '{}');
    expect(found()).toBeUndefined();
  });

  it('is the home folder as the project, with the Claude Code folder elsewhere: nothing there is a link', () => {
    repo = home;
    env.CLAUDE_CONFIG_DIR = join(home, 'other-claude');
    expect(found()).toBeUndefined();
  });
});
