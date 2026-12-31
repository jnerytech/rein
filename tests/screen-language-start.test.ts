/** A start speaks the language of rein's screens, and gives the session what it did before (ADR 0009, note of 2026-12-30). */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepScreens } from '../src/menu-language.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { teamFromPersonas } from '../src/team/definition.js';
import { stopRun } from '../src/team/commands.js';
import { resumeTeam } from '../src/team/resume.js';
import { startTeam } from '../src/team/start.js';
import { stubHome } from './fakes/machine.js';
import { fakePorts } from './fakes/ports.js';
import { fakeProgram } from './fakes/program.js';
import { sh } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const started = vi.hoisted(() => [] as string[][]);
vi.mock('../src/launch.js', async (original) => ({ ...(await original<object>()), launch: (_bin: string, args: string[]) => void started.push(args) }));

const before = { cwd: process.cwd(), argv: process.argv, stdin: process.stdin.isTTY, out: process.stdout.isTTY, err: process.stderr.isTTY };
const isTty = (stream: NodeJS.ReadStream | NodeJS.WriteStream, value: boolean): void => void Object.defineProperty(stream, 'isTTY', { value, configurable: true });

function atTerminal(): void {
  // Under CI a start installs no memory, and says nothing of it.
  for (const name of ['CI', 'CLAUDECODE', 'REIN_TEAM_MEMBER', 'REIN_TEAM_RUN', 'REIN_LANG']) vi.stubEnv(name, '');
  for (const stream of [process.stdin, process.stdout, process.stderr]) isTty(stream, true);
}

afterEach(() => {
  process.chdir(before.cwd);
  process.argv = before.argv;
  isTty(process.stdin, before.stdin);
  isTty(process.stdout, before.out);
  isTty(process.stderr, before.err);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  started.length = 0;
});

/** A repository. `server`: with an MCP server nobody has said yes to, which a start asks about. */
function world(server = false) {
  const base = realpathSync(tmpDir('rein-screens-start-'));
  const [cwd, claude, config, state] = ['shop', 'claude', 'config', 'state'].map((name) => join(base, name)) as [string, string, string, string];
  mkdirSync(cwd);
  mkdirSync(claude);
  sh(cwd, 'init', '--quiet');
  if (server) writeFileSync(join(cwd, '.mcp.json'), '{"mcpServers":{"x":{"command":"sh"}}}');
  stubHome(join(base, 'home'));
  vi.stubEnv('XDG_CONFIG_HOME', config);
  vi.stubEnv('XDG_STATE_HOME', state);
  vi.stubEnv('CLAUDE_CONFIG_DIR', claude);
  return { base, cwd, claude, config, state };
}

/** With `/` for every run of `\`: JSON writes a path of Windows with two, or four inside JSON. */
const slashed = (text: string): string => text.replaceAll(/\\+/g, '/');

const same = (text: string, base: string): string => slashed(text).replaceAll(slashed(base), '<base>').replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\d{4}-\d\d-\d\d\/developer-\w+|prompts\/[\d-]+\.md|shop-[0-9a-f]{8}|rein-screens-start-\w+/g, '<id>');

async function startedPersona(keep: boolean): Promise<{ args: string; said: string }> {
  const at = world();
  if (keep) keepScreens({ XDG_CONFIG_HOME: at.config }, 'pt-BR');
  vi.stubEnv('REIN_CLAUDE_BIN', fakeProgram(join(at.base, 'bin'), '#!/usr/bin/env node\n'));
  process.chdir(at.cwd);
  process.argv = ['node', 'rein', '--developer'];
  atTerminal();
  const said: string[] = [];
  for (const way of ['log', 'error'] as const) vi.spyOn(console, way).mockImplementation((...words) => void said.push(words.join(' ')));
  started.length = 0;
  vi.resetModules();
  // Importing the command line runs it.
  await import('../src/cli.js');
  await vi.waitFor(() => expect(started).toHaveLength(1), { timeout: 10_000 });
  vi.restoreAllMocks();
  process.chdir(before.cwd);
  return { args: same(JSON.stringify(started[0]), at.base), said: said.join(' ').replaceAll(/\s+/g, ' ') };
}

describe('a start with a language kept for the screens', () => {
  it('says it in that language, and gives a persona the same arguments', async () => {
    const without = await startedPersona(false);
    const kept = await startedPersona(true);
    expect(kept.args).toBe(without.args);
    expect(without.said).toContain('no project context, isolated');
    expect(kept.said).toContain('sem contexto, isolada');
    expect(kept.said).toContain('O rein instalou a memória dele');
    expect(kept.said).not.toMatch(/stays out|no project context|rein installed/);
  });

  // A team named `pt-BR` is what one that was told none has to sound like.
  it('says of a team what it says of one told that language', () => {
    const said = (lang: string | undefined, keep: boolean): string => {
      const at = world(true);
      if (keep) keepScreens({ XDG_CONFIG_HOME: at.config }, 'pt-BR');
      const ports = fakePorts(new Date('2026-12-30T12:00:00Z'), { XDG_CONFIG_HOME: at.config, XDG_STATE_HOME: at.state, CLAUDE_CONFIG_DIR: at.claude });
      ports.host.inThisPane = false;
      const asked: string[] = [];
      ports.ask = ((question: string) => (asked.push(question), true)) as typeof ports.ask;
      const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
      const def = { ...teamFromPersonas(['tester']), repoOnly: true, quota: { limits: { '5h': 80 } }, ...(lang ? { lang } : {}) };
      const run = () => ports.runs.read('shop-team-01');
      atTerminal();
      startTeam(def, 'team', catalog, { cwd: at.cwd, interactive: true }, ports);
      stopRun(run(), ports);
      resumeTeam(run(), catalog, { interactive: true }, ports);
      return same([...ports.info, ...ports.warnings, ...asked].join('\n'), at.base);
    };
    const kept = said(undefined, true);
    expect(kept).toBe(said('pt-BR', false));
    expect(kept).toContain('A equipe shop-team-01 começou');
  });
});
