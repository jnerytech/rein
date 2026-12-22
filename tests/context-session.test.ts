import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { guidedContextSession } from '../src/context-session.js';
import { textsFor } from '../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { startProfileSession } from '../src/profile-session.js';
import { tmpDir } from './fakes/tmp.js';
import { fakeProgram } from './fakes/program.js';

// ADR 0018: the guided context session opens in the profile's gateway, never in the user's own account. A fake claude writes what it got.

const KEY = 'sk-FAKE-guided-key-0123456789';
const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const here = process.cwd();

afterEach(() => {
  vi.unstubAllEnvs();
  process.chdir(here);
});

/** A repository in a home of its own, entered, with a fake claude and a user profile file when `profile` is true. */
function world(profile: boolean) {
  const base = realpathSync(tmpDir('rein-guided-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  execFileSync('git', ['-C', cwd, 'init', '--quiet']);
  const out = join(base, 'claude-got.json');
  const fake = join(base, 'claude');
  fakeProgram(fake, `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify({ args: process.argv.slice(2), env: process.env }));\n`);
  const env = { HOME: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), REIN_CLAUDE_BIN: fake, REIN_LANG: 'en', ANTHROPIC_API_KEY: 'sk-FAKE-personal' };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  if (profile) {
    mkdirSync(join(base, 'config', 'rein'), { recursive: true });
    writeFileSync(join(base, 'config', 'rein', 'profiles.env'), `REIN_GATEWAY_URL=http://127.0.0.1:9/v1\nREIN_GATEWAY_KEY=${KEY}\nREIN_KEY_MODE=token\n`, { mode: 0o600 });
  }
  process.chdir(cwd);
  const got = () => JSON.parse(readFileSync(out, 'utf8')) as { args: string[]; env: Record<string, string> };
  const picked = () => startProfileSession({ cwd, env: process.env, flags: {}, passthrough: [], texts: textsFor('en'), say: () => {} });
  return { got, picked };
}

describe('the guided context session', () => {
  it('opens claude in the profile: its address in --settings and its key in the environment, not in the arguments', async () => {
    const w = world(true);
    const result = await guidedContextSession(['all'], catalog, 'en', w.picked);
    expect(result.end).toEqual({ code: 0 });
    const { args, env } = w.got();
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string> };
    expect(settings.env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:9/v1');
    // The personal key of the terminal is fixed empty in --settings, which wins over the environment.
    expect(settings.env.ANTHROPIC_API_KEY).toBe('');
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(KEY);
    expect(JSON.stringify(args)).not.toContain(KEY);
  });

  it('is as it was with no profile: the address of a gateway is fixed empty and there is no token', async () => {
    const w = world(false);
    expect((await guidedContextSession(['all'], catalog, 'en')).end).toEqual({ code: 0 });
    const { args, env } = w.got();
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string> };
    expect(settings.env.ANTHROPIC_BASE_URL).toBe('');
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  });

  it('asks for the profile once the session starts, and a refusal stops it before claude runs', async () => {
    const w = world(true);
    const refuse = () => {
      throw new Error('profile refused');
    };
    await expect(guidedContextSession(['all'], catalog, 'en', refuse)).rejects.toThrow('profile refused');
    expect(() => w.got()).toThrow();
  });
});
