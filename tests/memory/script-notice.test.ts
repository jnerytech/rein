/** A repository's script that this machine does not know is named, and asked about, before a session opens (ADR 0026, section 5). */
import { introduce } from '../../src/memory/auto.js';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { memorySource, PAST, SCRIPT_PATH, SCRIPT_SOURCE, versionOf } from '../../src/memory/install.js';
import type { Answer } from '../../src/memory/preferences.js';
import { type MemoryIo, startMemory } from '../../src/memory/start.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const TEXTS = MENU_TEXTS.en.memory;
const OWN = readFileSync(join(memorySource(), SCRIPT_SOURCE), 'utf8');

/** A repository whose script holds `text`, and a terminal that gives every question `answer`. */
function sandbox(text: string, folder = 'shop') {
  const base = realpathSync(tmpDir('rein-script-'));
  const root = join(base, folder);
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: base, USERPROFILE: base, XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: join(base, 'claude') };
  write(join(root, SCRIPT_PATH), text);
  sh(root, 'init', '-q');
  // Said once at the first start of all; not what is tried here.
  introduce(root, env);
  const said: string[] = [];
  const asked: string[] = [];
  const path = join(root, SCRIPT_PATH);
  /** True when the start stops. */
  const start = (answer: Answer = 'yes', { interactive = true, passthrough = [] as string[], more = {} as NodeJS.ProcessEnv } = {}) => {
    const io: MemoryIo = { interactive, out: (line) => said.push(line), ask: async (question) => (asked.push(question), answer), askPreference: async () => 'later', askFacts: async () => 'later', askAgain: async () => 'no', askJudge: async () => 'later', show: async () => {} };
    return startMemory(root, { ...env, ...more }, TEXTS, passthrough, io);
  };
  return { root, path, said, asked, start, change: (to: string) => write(path, to) };
}

const SHIPPED = PAST[SCRIPT_SOURCE]!;
afterEach(() => {
  PAST[SCRIPT_SOURCE] = SHIPPED;
});

describe("the repository's script", () => {
  // Windows takes no such name.
  it.skipIf(process.platform === 'win32')('is named with nothing a terminal would obey', async () => {
    const t = sandbox('// not rein\n', 'shop\u001b[2J');
    await t.start('no');
    expect(t.asked).toEqual([TEXTS.script.question(t.path.replace('\u001b', '?'))]);
  });

  it.each([
    ['as rein wrote it', OWN],
    ['with the line ends of Windows', OWN.replaceAll('\n', '\r\n')],
  ])('asks nothing %s', async (_, text) => {
    const t = sandbox(text);
    await expect(t.start()).resolves.toBe(false);
    expect([t.asked, t.said]).toEqual([[], []]);
  });

  it('asks nothing about a version that an earlier rein wrote', async () => {
    const t = sandbox('// the script of before\n');
    PAST[SCRIPT_SOURCE] = [versionOf('// the script of before\n')];
    await expect(t.start()).resolves.toBe(false);
    expect([t.asked, t.said]).toEqual([[], []]);
  });

  it('asks once about a changed one that gets a yes, and again when it changes', async () => {
    const t = sandbox(OWN);
    t.change(`${OWN}// pulled\n`);
    await expect(t.start('yes')).resolves.toBe(false);
    expect(t.asked).toEqual([TEXTS.script.question(t.path)]);
    await expect(t.start('yes')).resolves.toBe(false);
    expect(t.asked).toHaveLength(1);
    t.change(`${OWN}// pulled again\n`);
    await t.start('yes');
    expect(t.asked).toHaveLength(2);
  });

  it.each<Answer>(['no', 'later', 'cancel'])('opens nothing on "%s", and asks again at the next start', async (answer) => {
    const t = sandbox('// not rein\n');
    await expect(t.start(answer)).resolves.toBe(true);
    expect(t.said).toEqual([`rein: ${TEXTS.script.stopped}`]);
    await expect(t.start(answer)).resolves.toBe(true);
    expect(t.asked).toHaveLength(2);
  });

  it.each([
    ['with no terminal', { interactive: false }],
    ['under -p', { passthrough: ['-p', 'hello'] }],
    ["inside a team's session", { more: { REIN_TEAM_RUN: 'shop-team-01' } }],
    ['inside a Claude Code session', { more: { CLAUDECODE: '1' } }],
  ])('only names it %s, and the start goes on', async (_, how) => {
    const t = sandbox('// not rein\n');
    await expect(t.start('yes', how)).resolves.toBe(false);
    expect(t.asked).toEqual([]);
    expect(t.said).toContain(`rein: ${TEXTS.script.unknown(t.path)}`);
    // Nobody said yes to it.
    await t.start('no');
    expect(t.asked).toHaveLength(1);
  });
});
