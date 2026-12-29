/** `rein team attach` with no name opens the lead of the team that runs here: the command as a whole, with tmux stood in. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { runTeam } from '../../src/team/index.js';
import { leadSessionId } from '../../src/team/lead-place.js';
import { realPorts } from '../../src/team/ports.js';
import type { TeamRun } from '../../src/team/registry.js';
import { TmuxHost } from '../../src/team/tmux-host.js';
import { claimNewRun } from '../fakes/claim-run.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const savedEnv = { ...process.env };
const savedCwd = process.cwd();
const savedTty = [process.stdin.isTTY, process.stdout.isTTY] as const;
/** The tmux sessions that run, by name. */
const up = new Set<string>();
let attached: string[];
let said: string;

function setTerminal(isTerminal: boolean): void {
  process.stdin.isTTY = isTerminal;
  process.stdout.isTTY = isTerminal;
}

beforeEach(() => {
  process.env.XDG_STATE_HOME = tmpDir('rein-state-');
  process.env.CLAUDE_CONFIG_DIR = tmpDir('rein-claude-');
  process.env.REIN_LANG = 'en';
  delete process.env.REIN_TEAM_RUN;
  process.chdir(tmpDir('rein-attach-'));
  setTerminal(true);
  up.clear();
  attached = [];
  said = '';
  vi.spyOn(TmuxHost.prototype, 'probe').mockImplementation((id) => (up.has(id) ? 'running' : 'absent'));
  vi.spyOn(TmuxHost.prototype, 'startCommands').mockImplementation((id) => [`node cli.js team lead-session ${id.replace(/^rein-/, '').replace(/-lead-01$/, '')}`]);
  vi.spyOn(TmuxHost.prototype, 'attach').mockImplementation((id) => (attached.push(id), 0));
  for (const method of ['log', 'error'] as const) vi.spyOn(console, method).mockImplementation((...words) => void (said += `${words.join(' ')}\n`));
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...savedEnv };
  process.chdir(savedCwd);
  [process.stdin.isTTY, process.stdout.isTTY] = savedTty;
  process.exitCode = undefined;
});

/** A team of this folder; `lead` says whether its tmux session runs, `members` whether theirs do. */
function team({ lead = true, members = true } = {}): TeamRun {
  const run = claimNewRun(teamFromPersonas(['developer']), 'team', process.cwd(), {}, realPorts());
  if (lead) up.add(leadSessionId(run.run));
  if (members) for (const member of run.members) up.add(member.host.id);
  return run;
}

const attach = (...args: string[]) => runTeam(['attach', ...args], catalog);

describe('rein team attach with no name', () => {
  it('opens the lead of the team that runs in this folder', async () => {
    const run = team();
    await attach();
    expect(attached).toEqual([leadSessionId(run.run)]);
    expect(process.exitCode).toBe(0);
  });

  it('says there is none where no team runs', async () => {
    await expect(attach()).rejects.toThrow('No running team for this folder');
  });

  it('asks which of two, and says their names where it cannot ask', async () => {
    const [one, two] = [team(), team()];
    setTerminal(false);
    await expect(attach()).rejects.toThrow(new RegExp(`${two.run}, ${one.run}|${one.run}, ${two.run}`));
    expect(attached).toEqual([]);
  });

  it('gives the command that starts a closed lead again, and starts nothing', async () => {
    const run = team({ lead: false });
    await expect(attach()).rejects.toThrow(`rein team resume ${run.run}`);
    expect(attached).toEqual([]);
  });

  it('opens the lead of the session it is typed in, from any folder', async () => {
    const run = team();
    team();
    process.env.REIN_TEAM_RUN = run.run;
    process.chdir(tmpDir('rein-elsewhere-'));
    await attach();
    expect(attached).toEqual([leadSessionId(run.run)]);
  });

  it('with no terminal, as in a pipe or an agent shell, says how to open it and moves no screen', async () => {
    team();
    setTerminal(false);
    await attach();
    expect(attached).toEqual([]);
    expect(process.exitCode).toBe(1);
    expect(said).toContain('this is not a terminal');
    // rein was started in another folder here, so the command names the team.
    expect(said).toContain('    rein team attach lead --run ');
  });
});
