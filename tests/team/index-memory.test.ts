/** A team's start and resume install rein's memory in the repository, before any session opens (ADR 0026, section 4). */
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { realPorts } from '../../src/team/ports.js';
import type { RunMember, TeamRun } from '../../src/team/registry.js';
import { requireCanStart } from '../../src/team/start-checks.js';
import { claudeKey } from '../fakes/claude-key.js';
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
  write(join(home, '.claude.json'), JSON.stringify({ projects: { [claudeKey(root)]: { hasTrustDialogAccepted: true } } }));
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

  const fromMenu = () => carryOutChoice({ kind: 'start', confirmed: true, def: teamFromPersonas(['tester']), name: 'forge' } as never, catalog, 'en');
  // Native Windows has no company policy file that rein knows, so there it cannot tell whether the warning was accepted.
  const WINDOWS = process.platform === 'win32';

  // The menu's start and the command's are told what Claude Code would ask before anything is made, said or asked.
  const refusesEveryStart = async (file: string, text: string, says: RegExp) => {
    write(join(home, file), text);
    await expect(runTeam(['--members', 'tester', '--save', 'forge', '--project'], catalog, 'en')).rejects.toThrow(says);
    await expect(runTeam(['--members', 'tester'], catalog, 'en')).rejects.toThrow(says);
    await expect(fromMenu()).rejects.toThrow(says);
    expect(console.error).not.toHaveBeenCalled();
    expect(sh(root, 'status', '--porcelain', '--ignored')).toBe('');
    expect(seen).toEqual([]);
  };
  it.skipIf(WINDOWS)('start whose warning about skipped checks nobody accepted saves, names and installs nothing', () =>
    refusesEveryStart('.claude/settings.json', '{}', /nobody has accepted/),
  );
  it('start in a folder that is not trusted saves, names and installs nothing', () => refusesEveryStart('.claude.json', '{"projects":{}}', /has not trusted/));

  it.runIf(WINDOWS)('start where rein cannot tell whether the warning was accepted warns, and goes on', async () => {
    write(join(home, '.claude', 'settings.json'), '{}');
    await runTeam(['--members', 'tester'], catalog, 'en');
    await fromMenu();
    expect(seen).toEqual([true, true]);
    // `startTeam` is faked here: this is the check it makes before it opens a session, which is what warns.
    const run = { run: 'shop-team-01', cwd: root, options: { lang: 'en', permission: 'yolo' } } as unknown as TeamRun;
    requireCanStart(run, [{ name: 'tester-01' } as RunMember], realPorts(), ['program', 'places', 'host']);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('cannot tell whether'));
  });

  it('start from the menu', async () => {
    await fromMenu();
    expect(seen).toEqual([true]);
  });

  it('resume', async () => {
    const run = { run: 'repo-team-01', cwd: root, options: { lang: 'en', repoOnly: false } } as unknown as TeamRun;
    await carryOutChoice({ kind: 'resume', run } as never, catalog, 'en');
    expect(seen).toEqual([true]);
  });
});
