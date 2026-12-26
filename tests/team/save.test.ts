import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { runTeam } from '../../src/team/index.js';
import { write, sh } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const saved = { ...process.env };
const folder = process.cwd();

beforeEach(() => {
  process.env.XDG_CONFIG_HOME = tmpDir('rein-config-');
  process.env.XDG_STATE_HOME = tmpDir('rein-state-');
  // A machine with no claude, such as GitHub's, starts no team.
  process.env.REIN_CLAUDE_BIN = process.execPath;
});
afterEach(() => {
  process.chdir(folder);
  process.env = { ...saved };
  vi.restoreAllMocks();
});

/** A folder to run in: a git repository, or not, with `.rein/config.json` when it chooses a mode. */
function startIn(kind: 'git' | 'plain' | 'external'): string {
  const dir = tmpDir('rein-project-');
  if (kind !== 'plain') sh(dir, 'init', '-q');
  if (kind === 'external') write(join(dir, '.rein', 'config.json'), '{"storage":"external"}');
  process.chdir(dir);
  return dir;
}

const userFile = (name: string) => join(process.env.XDG_CONFIG_HOME!, 'rein', 'teams', `${name}.json`);
const said: string[] = [];
const save = (...flags: string[]) => {
  said.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
  return runTeam(['--members', 'reviewer', '--print-cmd', '--save', 'mine', ...flags], catalog);
};

describe('rein team --save', () => {
  it('saves nothing when the team would not start', async () => {
    startIn('plain');
    await expect(runTeam(['--members', 'nope', '--save', 'broken'], catalog)).rejects.toThrow(/Unknown persona "nope"/);
    await expect(runTeam(['--dynamic', '--members', 'tester,reviewer', '--max', '1', '--save', 'broken'], catalog)).rejects.toThrow(
      /above its dynamic limit of 1/,
    );
    expect(existsSync(userFile('broken'))).toBe(false);
  });

  it('says why in the language the team would start in, however it was asked for', async () => {
    startIn('plain');
    const unknown = /Persona desconhecida "nope"/;
    await expect(runTeam(['--members', 'nope', '--lang', 'pt-BR'], catalog)).rejects.toThrow(unknown);
    // Marked as already worded, so the line that points to --help comes in the user's language.
    await expect(runTeam(['--members', 'nope', '--pt'], catalog)).rejects.toMatchObject({ localized: expect.any(Function) });
    await expect(runTeam(['--dynamic', '--allow', 'nope', '--pt'], catalog)).rejects.toThrow(unknown);
    // As `rein --pt team` passes it on.
    await expect(runTeam(['--members', 'nope'], catalog, 'pt-BR')).rejects.toThrow(unknown);
    vi.stubEnv('REIN_LANG', 'pt-BR');
    await expect(runTeam(['--members', 'nope'], catalog)).rejects.toThrow(unknown);
  });

  it("keeps the recruits' window of --recruit-autocompact", async () => {
    startIn('plain');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await runTeam(['--dynamic', '--recruit-autocompact', '200k', '--print-cmd', '--save', 'mine'], catalog);
    expect(JSON.parse(readFileSync(userFile('mine'), 'utf8'))).toMatchObject({ dynamic: { autocompact: '200k' } });
  });

  it("goes to the project's .rein/teams in a git project, by default", async () => {
    const dir = startIn('git');
    await save();
    expect(existsSync(join(dir, '.rein', 'teams', 'mine.json'))).toBe(true);
    expect(existsSync(userFile('mine'))).toBe(false);
    // Git ignores it: the folder carries its own .gitignore.
    expect(sh(dir, 'status', '--porcelain')).toBe('');
    // It is where it goes by default: no warning that only this machine has it.
    expect(said.join('\n')).not.toMatch(/only this machine/);
    // Asked for with --project, it is a team to share, so git leaving it out is said.
    await save('--project');
    expect(said.join('\n')).toMatch(/only this machine/);
  });

  it('goes to the user folder outside git, and in external mode', async () => {
    for (const kind of ['plain', 'external'] as const) {
      const dir = startIn(kind);
      await save();
      expect(existsSync(userFile('mine')), kind).toBe(true);
      expect(existsSync(join(dir, '.rein', 'teams', 'mine.json')), kind).toBe(false);
      process.chdir(folder);
      write(userFile('mine'), '');
    }
  });

  it('--user saves in the user folder even in a git project', async () => {
    const dir = startIn('git');
    await save('--user');
    expect(existsSync(userFile('mine'))).toBe(true);
    expect(existsSync(join(dir, '.rein', 'teams', 'mine.json'))).toBe(false);
  });

  it('--project saves in the project outside git too, as before', async () => {
    const dir = startIn('plain');
    await save('--project');
    expect(existsSync(join(dir, '.rein', 'teams', 'mine.json'))).toBe(true);
  });

  it('refuses --user and --project together, and either without --save', async () => {
    startIn('git');
    await expect(runTeam(['--members', 'reviewer', '--save', 'mine', '--user', '--project'], catalog)).rejects.toThrow(/either --project or --user/);
    await expect(runTeam(['--members', 'reviewer', '--user'], catalog)).rejects.toThrow(/--user only applies together with --save/);
  });
});
