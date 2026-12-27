import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';
import { fakeProgram } from './fakes/program.js';

// ADR 0018, step 2, end to end: the built rein, a fake claude that writes what it got, a fake key, nothing on a network.
// Skipped until `npm run build` has made dist/.

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const KEY = 'sk-FAKE-e2e-key-0123456789';

/** Every file under `dir`, with its text. */
function everything(dir: string): Array<[string, string]> {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): Array<[string, string]> => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? everything(path) : entry.isFile() ? [[path, readFileSync(path, 'utf8')]] : [];
  });
}

function world() {
  const base = tmpDir('rein-profile-e2e-');
  const cwd = join(base, 'repo');
  mkdirSync(cwd);
  sh(cwd, 'init', '-q');
  const out = join(base, 'claude-got.json');
  const fake = fakeProgram(join(base, 'claude'), `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify({ args: process.argv.slice(2), env: process.env }));\n`);
  const userFile = join(base, 'config', 'rein', 'profiles.env');
  mkdirSync(join(base, 'config', 'rein'), { recursive: true });
  const env = { PATH: process.env.PATH!, HOME: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), REIN_CLAUDE_BIN: fake, REIN_LANG: 'en', REIN_GATEWAY_KEY: KEY };
  const rein = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8' });
  const profile = (extra = '') => {
    writeFileSync(userFile, `REIN_GATEWAY_URL=http://127.0.0.1:9/v1\nREIN_GATEWAY_KEY=${KEY}\n${extra}`, { mode: 0o600 });
  };
  const got = () => JSON.parse(readFileSync(out, 'utf8')) as { args: string[]; env: Record<string, string> };
  return { base, cwd, env, rein, profile, got };
}

describe.skipIf(!existsSync(cli))('rein with a profile of the .env files', () => {
  it('runs claude with the address and the helper in --settings, and the key nowhere it could be read', () => {
    const w = world();
    w.profile();
    const run = w.rein('--print-cmd');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('env-key.js');
    expect(run.stdout).toContain('key: set, read from');
    expect(run.stdout + run.stderr).not.toContain(KEY);

    const real = w.rein('--print', 'hi');
    expect(real.status).toBe(0);
    expect(real.stderr).toContain('your claude.ai login is not used');
    const { args, env } = w.got();
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string>; apiKeyHelper: string };
    expect(settings.env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:9/v1');
    expect(settings.apiKeyHelper).toContain('env-key.js');
    expect(JSON.stringify(args)).not.toContain(KEY);
    expect(JSON.stringify(env)).not.toContain(KEY);
    expect(Object.keys(env).filter((name) => /^REIN_.*GATEWAY_KEY$/.test(name))).toEqual([]);
    expect(real.stdout + real.stderr).not.toContain(KEY);
    // Whatever rein wrote under the state and config folders holds no key either, apart from the user's own file.
    const written = everything(w.base).filter(([path]) => !path.endsWith('profiles.env') && !path.endsWith('claude-got.json') && !path.endsWith('/claude'));
    expect(written.filter(([, text]) => text.includes(KEY)).map(([path]) => path)).toEqual([]);
  });

  it('says before claude starts that auto mode may not work through the gateway, and does not start with one of the OpenAI API', () => {
    const w = world();
    w.profile();
    for (const mode of [['--mode', 'auto'], ['--permission-mode', 'auto']]) {
      const run = w.rein(...mode, '--print', 'hi');
      expect(run.status).toBe(0);
      expect(run.stderr).toContain("auto mode needs a safety check made by Anthropic's server, and 127.0.0.1");
    }
    expect(w.rein('--mode', 'plan', '--print', 'hi').stderr).not.toContain('auto mode');
    rmSync(join(w.base, 'claude-got.json'));
    w.profile('REIN_GATEWAY_API=openai\nREIN_MODEL_OPUS=big\n');
    const refused = w.rein('--mode', 'auto', '--print', 'hi');
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('auto mode does not work with profile');
    expect(existsSync(join(w.base, 'claude-got.json'))).toBe(false);
  });

  it('token mode hands the key to claude in its environment and leaves it out of the arguments', () => {
    const w = world();
    w.profile('REIN_KEY_MODE=token\n');
    expect(w.rein('--print', 'hi').status).toBe(0);
    const { args, env } = w.got();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(KEY);
    expect(JSON.stringify(args)).not.toContain(KEY);
    expect(JSON.parse(args[args.indexOf('--settings') + 1]!).apiKeyHelper).toBe('');
  });

  it('--no-env runs as before, and an unknown --profile stops with the names that exist', () => {
    const w = world();
    w.profile();
    expect(w.rein('--no-env', '--print', 'hi').status).toBe(0);
    expect(JSON.parse(w.got().args[w.got().args.indexOf('--settings') + 1]!).env.ANTHROPIC_BASE_URL).toBe('');
    const unknown = w.rein('--profile', 'nope', '--print', 'hi');
    expect(unknown.status).not.toBe(0);
    expect(unknown.stderr).toContain('Profiles: env');
    expect(unknown.stderr).not.toContain(KEY);
  });
});
