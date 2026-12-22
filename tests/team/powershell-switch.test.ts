import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAccountVar } from '../../src/connection.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0012, section 10: a team does not take from the terminal what can change its account. `CLAUDE_CODE_USE_POWERSHELL_TOOL`
// turns on a tool, not a provider, and a person on Windows may well export it.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

function start(extra: NodeJS.ProcessEnv) {
  const base = realpathSync(tmpDir('rein-pswitch-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, ...extra };
  const fake = fakePorts(new Date('2026-12-22T12:00:00Z'), env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam(teamFromPersonas(['developer']), 'team', catalog, { cwd }, ports);
  return fake;
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('a terminal that turns the PowerShell tool on', () => {
  it('opens a team', () => {
    expect(start({ CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' }).execs).toHaveLength(1);
  });

  it('is the only CLAUDE_CODE_USE_ name let through', () => {
    for (const name of ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_GATEWAY', 'CLAUDE_CODE_USE_POWERSHELL_TOOL_X', 'CLAUDE_CODE_USE_CCR_V2']) {
      expect(isAccountVar(name), name).toBe(true);
    }
    expect(() => start({ CLAUDE_CODE_USE_BEDROCK: '1' })).toThrow();
    expect(() => start({ CLAUDE_CODE_USE_POWERSHELL_TOOL: '1', CLAUDE_CODE_USE_GATEWAY: '1' })).toThrow(/CLAUDE_CODE_USE_GATEWAY/);
  });
});
