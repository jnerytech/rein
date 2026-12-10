import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { runTeam } from '../../src/team/index.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const saved = { ...process.env };

beforeEach(() => {
  process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), 'rein-config-'));
  process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'rein-state-'));
});
afterEach(() => {
  process.env = { ...saved };
});

describe('rein team --save', () => {
  it('saves nothing when the team would not start', async () => {
    const file = join(process.env.XDG_CONFIG_HOME!, 'rein', 'teams', 'broken.json');
    await expect(runTeam(['--members', 'nope', '--save', 'broken'], catalog)).rejects.toThrow(/Unknown persona "nope"/);
    await expect(runTeam(['--dynamic', '--members', 'tester,reviewer', '--max', '1', '--save', 'broken'], catalog)).rejects.toThrow(
      /above its dynamic limit of 1/,
    );
    expect(existsSync(file)).toBe(false);
  });
});
