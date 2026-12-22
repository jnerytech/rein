import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runTeam } from '../../src/team/index.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0020, section 3: `rein team status --json` is for scripts, and for a person who copies it from the screen.

const isTTY = process.stdout.isTTY;
const columns = process.stdout.columns;
const show = (tty: boolean, width: number) => {
  Object.defineProperty(process.stdout, 'isTTY', { value: tty, configurable: true });
  Object.defineProperty(process.stdout, 'columns', { value: width, configurable: true });
};
afterEach(() => {
  show(isTTY, columns);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('rein team status --json in a narrow terminal', () => {
  it('stays JSON', async () => {
    const state = tmpDir('rein-status-');
    const teams = join(state, 'rein', 'teams');
    mkdirSync(teams, { recursive: true });
    writeFileSync(join(teams, 'shop-team-01.json'), JSON.stringify({ schemaVersion: 5, run: 'shop-team-01', team: 'team', cwd: state, startedAt: '2026-12-22T09:00:00.000Z', lead: { persona: 'lead', session: 'shop-team-01-lead-01' }, members: [], options: { lang: 'en' }, stoppedAt: '2026-12-22T10:00:00.000Z' }));
    vi.stubEnv('XDG_STATE_HOME', state);
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
    show(true, 30);
    await runTeam(['status', 'shop-team-01', '--json'], new Map());
    expect(JSON.parse(lines.join('\n'))).toMatchObject({ teams: [{ name: 'shop-team-01', figures: { note: expect.stringMatching(/hub/) } }] });
  });
});
