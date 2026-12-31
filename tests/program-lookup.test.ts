import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { lookUpOnPathOnly } from '../src/program-lookup.js';
import { folderEnv } from '../src/team/account.js';
import { tmuxEnv } from '../src/team/tmux.js';
import { POSIX_MODES } from './fakes/machine.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// On Windows, rein has a program named without a folder looked up in PATH only, before it starts any.

const NAME = 'NoDefaultCurrentDirectoryInExePath';
const src = fileURLToPath(new URL('../src', import.meta.url));
const source = (file: string): string => readFileSync(join(src, file), 'utf8');

describe('looking programs up on PATH only', () => {
  it('is set on Windows, keeps a value that is there, and touches nothing elsewhere', () => {
    const windows: NodeJS.ProcessEnv = {};
    lookUpOnPathOnly('win32', windows);
    expect(windows).toEqual({ [NAME]: '1' });
    const own: NodeJS.ProcessEnv = { [NAME]: '0' };
    lookUpOnPathOnly('win32', own);
    expect(own).toEqual({ [NAME]: '0' });
    for (const platform of ['linux', 'darwin'] as const) {
      const env: NodeJS.ProcessEnv = {};
      lookUpOnPathOnly(platform, env);
      expect(env).toEqual({});
    }
  });

  it('is the first import of the command line, and imports nothing itself', () => {
    expect(source('cli.ts').split('\n').find((line) => line.startsWith('import '))).toBe("import './program-lookup.js';");
    expect(source('program-lookup.ts')).not.toMatch(/^(import|export .* from) /m);
  });

  it('stays in the environment rein builds for claude and for tmux', () => {
    const env = { [NAME]: '1', PATH: '/bin' };
    expect(tmuxEnv(env)[NAME]).toBe('1');
    expect(folderEnv(env, { name: 'default' } as never)[NAME]).toBe('1');
  });

  // A new file that starts programs is looked at: rein's own process must have the switch before it does.
  it('knows every file that starts programs', () => {
    const files = (readdirSync(src, { recursive: true }) as string[])
      .filter((file) => file.endsWith('.ts') && /from '(node:)?child_process'|import\('(node:)?child_process'\)|require\('(node:)?child_process'\)/.test(source(file)))
      .map((file) => file.split(sep).join('/'))
      .sort();
    expect(files).toEqual([
      'claude-call.ts',
      'claude-cli.ts',
      'claude-settings.ts',
      'context-command.ts',
      'hooks/api-key.ts',
      'hooks/env-key.ts',
      'hooks/quota-meter.ts',
      'launch.ts',
      'locations.ts',
      'mcp/team-tools.ts',
      'memory/background.ts',
      'memory/curator.ts',
      'report.ts',
      'secret-run.ts',
      'setup/commit.ts',
      'setup/plugin.ts',
      'team/names.ts',
      'team/opencode/binary.ts',
      'team/opencode/channel.ts',
      'team/opencode/consent.ts',
      'team/opencode/isolation.ts',
      'team/opencode/login.ts',
      'team/opencode/process.ts',
      'team/opencode/repository.ts',
      'team/opencode/server.ts',
      'team/opencode/supervisor.ts',
      'team/pane-resume.ts',
      'team/quota-watch.ts',
      'team/tmux.ts',
      'update-notice.ts',
    ]);
  });
});

/**
 * Runs `src/hooks/<hook>` as a process that takes itself for one on `platform`, and returns the value the switch had each
 * time the hook started a program.
 */
function switchAtEachStart(hook: string, args: string[], platform: string, input = ''): string[] {
  const dir = tmpDir('rein-lookup-');
  const seen = join(dir, 'seen');
  const preload = join(dir, 'preload.mjs');
  writeFileSync(
    preload,
    `import cp from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });
registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); } catch (err) {
    if (specifier.endsWith('.js')) return next(specifier.slice(0, -3) + '.ts', context);
    throw err;
  }
} });
for (const name of ['spawn', 'spawnSync']) {
  const real = cp[name];
  cp[name] = (...args) => { appendFileSync(${JSON.stringify(seen)}, (process.env.${NAME} ?? 'unset') + '\\n'); return real(...args); };
}
syncBuiltinESMExports();
`,
  );
  const env: NodeJS.ProcessEnv = { ...GIT_ENV };
  delete env[NAME];
  const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', pathToFileURL(preload).href, join(src, 'hooks', hook), ...args], { encoding: 'utf8', env, input });
  expect(run.error).toBeUndefined();
  return existsSync(seen) ? readFileSync(seen, 'utf8').split('\n').filter(Boolean) : [];
}

describe('the hooks that run alone', () => {
  const projectKey = (): string[] => {
    const root = tmpDir('rein-lookup-repo-');
    sh(root, 'init', '-q');
    const file = join(root, '.env.local');
    write(file, 'REIN_GATEWAY_URL=https://gateway.example.com/v1\nREIN_GATEWAY_KEY=sk-FAKE-key\n');
    chmodSync(file, 0o600);
    return [file, 'https://gateway.example.com:443', 'env'];
  };
  const ownHelper = (): string[] => {
    const file = join(tmpDir('rein-lookup-helper-'), 'settings.json');
    writeFileSync(file, JSON.stringify({ apiKeyHelper: 'exit 0' }));
    return [file, ''];
  };
  const statusLine = (): { args: string[]; input: string } => {
    const base = tmpDir('rein-lookup-meter-');
    write(join(base, 'profile', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo mine' } }));
    const input = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 10, resets_at: 4102444800 } } });
    return { args: [join(base, 'quota'), 'lead', '5h=80', join(base, 'profile')], input };
  };

  it.each(['win32', 'linux'])('have the switch before they start a program on %s only', (platform) => {
    const expected = platform === 'win32' ? '1' : 'unset';
    const meter = statusLine();
    const starts = {
      // Windows reports every file as writable by others: a hook that takes itself for Linux there refuses the key file and starts nothing.
      ...(platform === 'linux' && !POSIX_MODES ? {} : { 'env-key.ts': switchAtEachStart('env-key.ts', projectKey(), platform) }),
      'api-key.ts': switchAtEachStart('api-key.ts', ownHelper(), platform),
      'quota-meter.ts': switchAtEachStart('quota-meter.ts', meter.args, platform, meter.input),
    };
    for (const [hook, seen] of Object.entries(starts)) {
      expect(seen.length, `${hook} started nothing`).toBeGreaterThan(0);
      expect([...new Set(seen)], hook).toEqual([expected]);
    }
  });
});
