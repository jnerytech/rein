/** rein's own files are no uncommitted work of the user's where the project shows `.rein/` to git (ADR 0026, section 1). */
import { readFileSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasUncommittedWork, installMemory, SCRIPT_PATH, SKILL_FILES } from '../../src/memory/install.js';
import { git, sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const SHARED = '.claude/settings.json';
const SKILL = SKILL_FILES[0]![0];

/** A repository that lets git see `.rein/`, with `settings` committed where given, and rein's memory installed. */
function sandbox(settings?: object) {
  const base = realpathSync(tmpDir('rein-own-changes-'));
  const root = join(base, 'shop');
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: join(base, 'claude') };
  write(join(root, '.rein', '.gitignore'), '# mine\n');
  if (settings) write(join(root, SHARED), `${JSON.stringify(settings)}\n`);
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'add', '.');
  sh(root, 'commit', '-q', '-m', 'start');
  const install = () => installMemory(root, { env, asked: true });
  return {
    root,
    install,
    mine: (cwd = root) => hasUncommittedWork(cwd, git, env),
    change: (path: string, text: string) => write(join(root, path), text),
    json: () => JSON.parse(readFileSync(join(root, SHARED), 'utf8')) as Record<string, unknown>,
  };
}

const USERS = { permissions: { allow: ['Bash(ls)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] } };

describe('uncommitted work of the user', () => {
  it.each([
    ['new files and a new settings file', undefined],
    ["rein's entry in a committed settings file of the user's", USERS],
  ])('is not what rein wrote: %s', (_, settings) => {
    const t = sandbox(settings);
    expect(t.mine()).toBe(false);
    t.install();
    expect(sh(t.root, 'status', '--porcelain')).not.toBe('');
    expect(t.mine()).toBe(false);
  });

  it("is not the memory's files either", () => {
    const t = sandbox();
    t.change('.rein/memory/.gitignore', '*\n!.gitignore\n!facts/\n');
    t.change('.rein/memory/facts/one.md', 'one\n');
    expect(t.mine()).toBe(false);
  });

  it.each([
    ['a file of theirs', (t: ReturnType<typeof sandbox>) => t.change('a.txt', 'a')],
    ['a file of theirs in .claude/', (t: ReturnType<typeof sandbox>) => t.change('.claude/commands/go.md', 'go')],
    ['a file of theirs in .rein/', (t: ReturnType<typeof sandbox>) => t.change('.rein/notes.md', 'note')],
    ["a skill of rein's that they changed", (t: ReturnType<typeof sandbox>) => t.change(SKILL, 'mine\n')],
    ['the script, changed', (t: ReturnType<typeof sandbox>) => t.change(SCRIPT_PATH, '// mine\n')],
    ['a setting of theirs beside the entry', (t: ReturnType<typeof sandbox>) => t.change(SHARED, JSON.stringify({ ...t.json(), model: 'x' }))],
    ['a settings file they emptied', (t: ReturnType<typeof sandbox>) => t.change(SHARED, '{}\n')],
    ['a settings file they broke', (t: ReturnType<typeof sandbox>) => t.change(SHARED, '{')],
  ])('is %s', (_, make) => {
    const t = sandbox(USERS);
    t.install();
    make(t);
    expect(t.mine()).toBe(true);
  });

  it('is a setting of theirs that is staged and then taken back from the file', () => {
    const t = sandbox(USERS);
    t.install();
    const installed = readFileSync(join(t.root, SHARED), 'utf8');
    t.change(SHARED, JSON.stringify({ ...t.json(), model: 'x' }));
    sh(t.root, 'add', SHARED);
    t.change(SHARED, installed);
    expect(t.mine()).toBe(true);
  });

  it('is a file rein wrote that they then deleted, once committed', () => {
    const t = sandbox();
    t.install();
    sh(t.root, 'add', '.claude');
    sh(t.root, 'commit', '-q', '-m', 'memory');
    expect(t.mine()).toBe(false);
    rmSync(join(t.root, SKILL));
    expect(t.mine()).toBe(true);
  });
});
