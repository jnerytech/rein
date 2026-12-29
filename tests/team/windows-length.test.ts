/**
 * How long the command line of a team's session is on Windows, which takes 32,767 characters: most of it is the rules
 * of `--settings`, each with a path. With every path at 120 characters it stays under three quarters of that, so that
 * longer folders and more rules still fit (ADR 0003, section 5).
 */
import { chmodSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { realGit } from '../../src/git-port.js';
import { withMcpFile, withPromptFile, withSettingsFile } from '../../src/launch.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { leadArgs, memberArgs } from '../../src/team/session-args.js';
import { stubHome } from '../fakes/machine.js';
import { fakePorts } from '../fakes/ports.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const MOST = 24_000;
/** A path of Windows of `length` characters: `C:\abcdefghi\abcdefghi\…`. */
const pathOf = (length: number): string => `C:\\${'abcdefghi\\'.repeat(20)}`.slice(0, length - 1) + 'x';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** An argument as Windows wants it on a command line. */
const quoted = (arg: string): string => (arg !== '' && !/[\s"]/.test(arg) ? arg : `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`);

/** The command line of `args` as claude would be started with them, with each path under `roots` at least `pathLength` long, and how many paths `args` have. */
function windowsLine(args: string[], roots: readonly string[], files: string, pathLength: number): { length: number; paths: number } {
  const long = pathOf(pathLength);
  // What goes in a file is one path on the line.
  const argv = withMcpFile(withSettingsFile(withPromptFile(args, files).args, files).args, files).args;
  const path = new RegExp(`(?:${[...roots, files].map((root) => root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})[^\\s"'()]*`, 'g');
  // Counted before anything goes in a file: it says that the form rein writes a path in is still found.
  const paths = args.join('\n').match(path)?.length ?? 0;
  const stretched = argv.map((arg) => {
    // In JSON a backslash is written twice.
    const stand = arg.startsWith('{') ? long.replaceAll('\\', '\\\\') : long;
    return arg.replace(path, (found) => (found.length < stand.length ? stand : found));
  });
  // The program's own path is the first word.
  return { length: [long, ...stretched].map(quoted).join(' ').length, paths };
}

function world(home: string, definition: object, pathLength: number) {
  const base = realpathSync(tmpDir('rein-length-'));
  const cwd = join(base, home, 'shop');
  mkdirSync(cwd, { recursive: true });
  sh(cwd, 'init', '-q', '-b', 'main');
  sh(cwd, 'commit', '-q', '--allow-empty', '-m', 'start');
  stubHome(join(base, home));
  vi.stubEnv('XDG_STATE_HOME', join(base, home, 'state'));
  vi.stubEnv('XDG_CONFIG_HOME', join(base, home, 'config'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: join(base, home) };
  write(join(base, home, 'config', 'rein', 'profiles.env'), 'REIN_A_GATEWAY_URL=https://a.example.com/v1\nREIN_A_GATEWAY_KEY=sk-FAKE-a-0123456789\n');
  chmodSync(join(base, home, 'config', 'rein', 'profiles.env'), 0o600);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fakePorts(new Date('2026-12-29T12:00:00Z'), env), runs, sessions, git: realGit(env) };
  const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
  startTeam({ ...teamFromPersonas(['developer']), lang: 'en', ...definition }, 'team', catalog, { cwd }, ports);
  const run = runs.read('shop-team-01');
  const onWindows: TeamPorts = { ...ports, platform: 'win32' };
  const roots = [base, fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, ''), dirname(process.execPath)];
  const files = join(base, 'files');
  // What reads the system's name by itself is told the same; a gateway profile is not read so.
  const asWindows = <T>(args: () => T): T => {
    if ('profile' in definition) return args();
    const real = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...real, value: 'win32' });
    try {
      return args();
    } finally {
      Object.defineProperty(process, 'platform', real);
    }
  };
  return {
    member: windowsLine(asWindows(() => memberArgs(run, run.members[0]!, catalog, undefined, undefined, onWindows)), roots, files, pathLength),
    lead: windowsLine(asWindows(() => leadArgs(run, catalog, undefined, undefined, onWindows)), roots, files, pathLength),
  };
}

const QUOTA = { quota: { limits: { '5h': 80, '7d': 80 } } };
const ISOLATED = { ...QUOTA, repoOnly: true };
const GATEWAY = { profile: { name: 'a', members: {} } };

describe.runIf(process.platform === 'linux')('the command line of a team on Windows', () => {
  it.each([
    ['as a team starts', {}, 'jose', 120, MOST],
    ['with a quota limit', QUOTA, 'jose', 120, MOST],
    ['with a quota limit and a gateway profile', { ...QUOTA, ...GATEWAY }, 'jose', 120, MOST],
    ['isolated', ISOLATED, 'jose', 120, MOST],
    ['isolated, with a gateway profile', { ...ISOLATED, ...GATEWAY }, 'jose', 120, MOST],
    ['isolated, with an accent in the folders', ISOLATED, 'José', 120, MOST],
    ['isolated, with paths of 200 characters, which passes 24,000 and stays under 32,000', ISOLATED, 'jose', 200, 32_000],
  ])('%s', (_what, definition, home, pathLength, most) => {
    for (const { length, paths } of Object.values(world(home, definition, pathLength))) {
      // A form rein comes to write paths in must not leave them as short as a test's.
      expect(paths).toBeGreaterThan(30);
      expect(length).toBeLessThanOrEqual(most);
    }
  });

  // Too long for Windows today: an accent in the folders adds about half to the rules. Once it fits, this goes red:
  // then it is one more row above. Only the length is asserted, so that nothing else keeps it failing.
  it.fails('isolated, with an accent in the folders and paths of 200 characters, stays under 32,000', () => {
    const { member } = world('José', ISOLATED, 200);
    expect(member.length).toBeLessThanOrEqual(32_000);
  });
});
