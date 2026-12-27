/** A team's start and resume install rein's memory in the repository, before any session opens (ADR 0026, section 4). */
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import type { TeamRun } from '../../src/team/registry.js';
import { stubHome } from '../fakes/machine.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

/** Whether the files were there as each team's sessions were about to open. */
const seen: boolean[] = [];
let root = '';
let home = '';
const installed = () => existsSync(join(root, '.claude', 'settings.local.json'));

vi.mock('../../src/team/start.js', async (original) => ({ ...(await original<typeof import('../../src/team/start.js')>()), startTeam: () => void seen.push(installed()) }));
vi.mock('../../src/team/resume.js', async (original) => ({ ...(await original<typeof import('../../src/team/resume.js')>()), resumeTeam: () => void seen.push(installed()) }));
vi.mock('../../src/team/add-opencode.js', async (original) => ({ ...(await original<typeof import('../../src/team/add-opencode.js')>()), checkOpencodeResume: async () => new Map() }));
vi.mock('../../src/team/context-offer.js', () => ({ offerSetup: async () => undefined, offerUpdate: async () => undefined }));

const { carryOutChoice, runTeam } = await import('../../src/team/index.js');
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const before = process.cwd();

beforeEach(() => {
  const base = realpathSync(tmpDir('rein-team-memory-'));
  root = join(base, 'shop');
  write(join(root, 'README.md'), 'shop\n');
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'add', '.');
  sh(root, 'commit', '-q', '-m', 'start');
  home = join(base, 'home');
  stubHome(home);
  write(join(home, '.claude', 'settings.json'), '{"skipDangerousModePermissionPrompt":true}');
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  vi.stubEnv('CI', '');
  vi.stubEnv('REIN_CLAUDE_BIN', process.execPath);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.chdir(root);
  seen.length = 0;
});

afterEach(() => {
  process.chdir(before);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a team's", () => {
  it('start from the command line', async () => {
    await runTeam(['--members', 'tester', '--name', 'forge'], catalog, 'en');
    expect(seen).toEqual([true]);
  });

  it('start that names a persona rein does not have installs nothing', async () => {
    await expect(runTeam(['--members', 'nobody', '--name', 'forge'], catalog, 'en')).rejects.toThrow('nobody');
    expect(installed()).toBe(false);
  });

  // The menu's start and the command's are told what Claude Code would ask before anything is made, said or asked.
  it.each([
    ['whose warning about skipped checks nobody accepted', '.claude/settings.json', '{}', /nobody has accepted/],
    ['in a folder that is not trusted', '.claude.json', '{"projects":{}}', /has not trusted/],
  ])('start %s saves, names and installs nothing', async (_, file, text, says) => {
    write(join(home, file), text);
    await expect(runTeam(['--members', 'tester', '--save', 'forge', '--project'], catalog, 'en')).rejects.toThrow(says);
    await expect(runTeam(['--members', 'tester'], catalog, 'en')).rejects.toThrow(says);
    await expect(carryOutChoice({ kind: 'start', confirmed: true, def: teamFromPersonas(['tester']), name: 'forge' } as never, catalog, 'en')).rejects.toThrow(says);
    expect(console.error).not.toHaveBeenCalled();
    expect(sh(root, 'status', '--porcelain', '--ignored')).toBe('');
    expect(seen).toEqual([]);
  });

  it('start from the menu', async () => {
    await carryOutChoice({ kind: 'start', confirmed: true, def: teamFromPersonas(['tester']), name: 'forge' } as never, catalog, 'en');
    expect(seen).toEqual([true]);
  });

  it('resume', async () => {
    const run = { run: 'repo-team-01', cwd: root, options: { lang: 'en' } } as unknown as TeamRun;
    await carryOutChoice({ kind: 'resume', run } as never, catalog, 'en');
    expect(seen).toEqual([true]);
  });
});
