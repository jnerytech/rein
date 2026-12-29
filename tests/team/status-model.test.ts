/** `rein team status` says which sessions answer with another model than chosen, and how to go back. */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { runDir } from '../../src/team/registry.js';
import { startTeam } from '../../src/team/start.js';
import { statusMessage } from '../../src/team/status-view.js';
import { type Message, messageLines } from '../../src/message.js';
import { fakePorts } from '../fakes/ports.js';
import { write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-28T12:00:00Z');
const RUN = 'repo-team-01';
const plainText = (message: Message): string => messageLines(message, { width: undefined, colour: false, unicode: true }).join('\n');

afterEach(() => vi.unstubAllEnvs());

function status(sessions: object[], at = NOW.getTime()) {
  const base = realpathSync(tmpDir('rein-status-model-'));
  const cwd = join(base, 'repo');
  mkdirSync(cwd);
  mkdirSync(join(base, 'claude'));
  const env = { REIN_LANG: 'en', XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: join(base, 'claude') };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const ports = fakePorts(NOW, env);
  ports.ask = () => true;
  startTeam(teamFromPersonas(['tester', 'developer']), 'team', catalog, { cwd, interactive: true }, ports);
  write(join(runDir(RUN, ports.env), 'hub', 'status.json'), JSON.stringify({ version: 1, run: RUN, at, sessions }));
  return statusMessage(ports.runs.read(RUN), ports);
}

const FLAGGED = { name: 'tester-01', state: 'idle', model: 'claude-opus-4-8', chosenModel: 'opus' };
const BY_HAND = { name: 'developer-01', state: 'idle', model: 'claude-sonnet-5-6', chosenModel: 'opus', byHand: true };

describe('a session on another model', () => {
  it('is said in its row and under the table, with the way back; what the person typed only in the row', () => {
    const text = plainText(status([FLAGGED, BY_HAND]));
    expect(text).toContain('now claude-opus-4-8');
    expect(text).toContain('now claude-sonnet-5-6 (/model)');
    expect(text).toContain('tester-01 answers with claude-opus-4-8, not opus. To go back, type /model opus in it.');
    expect(text).toContain(`rein team attach tester-01 --run ${RUN}`);
    expect(text).not.toContain('developer-01 answers with');
  });

  it('is not said from a hub that stopped writing', () => {
    expect(plainText(status([FLAGGED], NOW.getTime() - 60_000))).not.toContain('opus-4-8');
  });
});
