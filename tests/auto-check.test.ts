import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { soloNotice } from '../src/auto-check.js';
import { modeOf } from '../src/command.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// A single session in auto mode that goes through a gateway (src/auto-check.ts). Every key is a fake one.

const t = MENU_TEXTS.en;
const KEY = 'sk-FAKE-solo-auto-0123';

function world(vars: NodeJS.ProcessEnv = {}, profiles = '') {
  const base = tmpDir('rein-solo-auto-');
  const cwd = join(base, 'repo');
  const claude = join(base, 'claude');
  for (const dir of [cwd, claude, join(base, 'config', 'rein')]) mkdirSync(dir, { recursive: true });
  sh(cwd, 'init', '-q');
  if (profiles) writeFileSync(join(base, 'config', 'rein', 'profiles.env'), profiles, { mode: 0o600 });
  const env: NodeJS.ProcessEnv = { CLAUDE_CONFIG_DIR: claude, XDG_CONFIG_HOME: join(base, 'config'), ...vars };
  return { claude, said: (flags = {}, passthrough: string[] = [], saved?: string) => soloNotice(flags, saved, passthrough, cwd, env) };
}

describe('the mode of a single session', () => {
  it('is the one forwarded to claude, else rein\'s', () => {
    expect(modeOf('yolo', [])).toBe('yolo');
    expect(modeOf('yolo', ['--permission-mode', 'auto'])).toBe('auto');
    expect(modeOf('auto', ['--permission-mode=plan'])).toBe('plan');
    expect(modeOf('auto', ['--dangerously-skip-permissions'])).toBe('yolo');
    // After `--` everything is the prompt.
    expect(modeOf('yolo', ['--', '--permission-mode', 'auto'])).toBe('yolo');
  });
});

describe('a single session in auto mode', () => {
  it('says nothing with no address, and names the gateway of the terminal, of --settings and of the settings file', () => {
    expect(world().said()).toBeUndefined();
    expect(world({ ANTHROPIC_BASE_URL: 'https://shell.example.com' }).said()?.text(t)).toBe(t.connection.autoGateway('shell.example.com'));
    const flag = ['--settings', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://flag.example.com' } })];
    expect(world().said({}, flag)?.text(t)).toBe(t.connection.autoGateway('flag.example.com'));
    // The caller still needs them for claude.
    expect(flag).toHaveLength(2);
    const w = world();
    writeFileSync(join(w.claude, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://user.example.com' } }));
    expect(w.said()?.text(t)).toBe(t.connection.autoGateway('user.example.com'));
  });

  it('reads the profile named, saved or of the files, and refuses one of the OpenAI API', () => {
    const profiles = `REIN_CORP_GATEWAY_URL=https://corp.example.com\nREIN_CORP_GATEWAY_KEY=${KEY}\nREIN_NIM_GATEWAY_URL=https://nim.example.com/v1\nREIN_NIM_GATEWAY_KEY=${KEY}\nREIN_NIM_GATEWAY_API=openai\nREIN_NIM_MODEL_OPUS=big\n`;
    const w = world({}, profiles);
    expect(w.said({ name: 'corp' })).toMatchObject({ refused: false });
    expect(w.said({}, [], 'corp')?.text(t)).toBe(t.connection.autoGateway('corp.example.com'));
    expect(w.said({ name: 'nim' })).toMatchObject({ refused: true });
    expect(w.said({ name: 'nim' })?.text(t)).toBe(t.connection.autoOpenai('nim'));
    expect(w.said({ noEnv: true }, [], 'nim')).toBeUndefined();
    // A name no file has is refused by the start itself.
    expect(w.said({ name: 'nobody' })).toBeUndefined();
  });
});
