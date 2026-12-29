import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalizedError } from '../../src/errors.js';
import { textsFor } from '../../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { leadSessionId } from '../../src/team/lead-place.js';
import { resumeTeam, type ResumeOptions } from '../../src/team/resume.js';
import { startTeam } from '../../src/team/start.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0027: `rein team` and `rein team resume` from a terminal outside tmux open the lead in tmux.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-25T12:00:00Z');
const RUN = 'repo-team-01';
const LEAD = leadSessionId(RUN);
const team = teamFromPersonas(['tester']);

/** A project with its own Claude Code folder, and fakes whose terminal is in no tmux pane. */
function world(env: NodeJS.ProcessEnv = {}, settings?: object) {
  const base = realpathSync(tmpDir('rein-lead-start-'));
  const cwd = join(base, 'repo');
  const folder = join(base, 'claude');
  mkdirSync(cwd);
  mkdirSync(folder);
  if (settings) writeFileSync(join(folder, 'settings.json'), JSON.stringify(settings));
  const ports: FakePorts = fakePorts(NOW, { REIN_LANG: 'en', XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: folder, ...env });
  ports.host.inThisPane = false;
  ports.ask = () => true;
  const said = () => [...ports.info, ...ports.warnings].join('\\n');
  const start = (opts: { interactive?: boolean; printCmd?: boolean } = { interactive: true }, def = team) => startTeam(def, 'team', catalog, { cwd, ...opts }, ports);
  const resume = (opts: ResumeOptions = { interactive: true }) => resumeTeam(ports.runs.read(RUN), catalog, opts, ports);
  /** What is said and started from here on. */
  const forget = () => {
    ports.info.length = 0;
    ports.warnings.length = 0;
    ports.execs.length = 0;
    ports.host.starts.length = 0;
    ports.host.attached.length = 0;
  };
  const leadStarts = () => ports.host.starts.filter((s) => s.id === LEAD);
  return { base, cwd, folder, ports, said, start, resume, forget, leadStarts };
}

afterEach(() => {
  process.exitCode = undefined;
});

describe('a start', () => {
  it('opens the lead in tmux, after the members, with the first start told to its process', () => {
    const w = world();
    w.start();
    expect(w.ports.host.starts.map((s) => s.id)).toEqual(['rein-repo-team-01-tester-01', LEAD]);
    expect(w.leadStarts()[0]!.spec.argv.slice(2)).toEqual(['team', 'lead-session', RUN, '--first']);
    expect(w.ports.host.attached).toEqual([LEAD]);
    expect(w.ports.execs).toEqual([]);
    expect(w.said()).toContain('The lead goes on in tmux.');
  });

  it.each([
    ['REIN_LEAD_TMUX=off', { REIN_LEAD_TMUX: 'off' }, undefined, { interactive: true }],
    ['no terminal', {}, undefined, { interactive: false }],
    ['a cloud provider', {}, { env: { CLAUDE_CODE_USE_BEDROCK: '1' } }, { interactive: true }],
  ])('runs the lead in this terminal with %s', (_what, env, settings, opts) => {
    const w = world(env, settings);
    w.start(opts);
    expect(w.leadStarts()).toEqual([]);
    expect(w.ports.execs).toHaveLength(1);
    expect(w.ports.warnings.join('\\n').includes('runs in this terminal, not in tmux')).toBe(settings !== undefined);
  });

  it.each([
    ['terminal', false, { REIN_LEAD_TMUX: 'off' }],
    ['pane', true, {}],
  ])('tells the hub of a lead that runs here where that is: a %s', (place, inThisPane, env) => {
    const w = world(env);
    w.ports.host.inThisPane = inThisPane;
    w.start();
    expect(w.ports.execs[0]!.hooks!.env).toMatchObject({ REIN_LEAD_PLACE: place });
  });

  it('shows the lead in tmux with --print-cmd, with what runs in it and the attach', () => {
    const w = world();
    w.start({ printCmd: true });
    const lines = w.ports.info;
    const at = lines.findIndex((line) => line.startsWith(`fake start ${LEAD} `));
    expect(lines[at]).toContain('team lead-session');
    expect(lines[at + 1]).toContain('#   which runs: ');
    expect(lines.slice(at + 2)).toEqual(['# then, in this terminal:', `fake attach ${LEAD}`]);
    expect(w.ports.host.starts).toEqual([]);
  });
});

describe('a resume', () => {
  /** A team whose lead runs in tmux, as a start left it; Claude Code says nothing of it, as with another account folder. */
  function started(env: NodeJS.ProcessEnv = {}) {
    const w = world(env);
    w.start();
    w.forget();
    return w;
  }

  it('opens the lead that runs, and brings back the members that are down', () => {
    const w = started();
    w.ports.host.stop('rein-repo-team-01-tester-01');
    w.resume();
    expect(w.ports.host.starts.map((s) => s.id)).toEqual(['rein-repo-team-01-tester-01', LEAD]);
    expect(w.ports.host.probe(LEAD)).toBe('running');
    expect(w.ports.host.attached).toEqual([LEAD]);
    expect(w.ports.execs).toEqual([]);
    expect(w.said()).toContain('Opening the lead');
  });

  it('opens it also with REIN_LEAD_TMUX=off: a second claude on the conversation is never started', () => {
    const w = started();
    w.ports.env.REIN_LEAD_TMUX = 'off';
    w.resume();
    expect(w.ports.host.attached).toEqual([LEAD]);
    expect(w.ports.execs).toEqual([]);
  });

  it('in a terminal of another Claude Code folder, stops and says both ways to the lead that runs', () => {
    const w = started();
    const other = join(w.base, 'other');
    mkdirSync(other);
    w.ports.env.CLAUDE_CONFIG_DIR = other;
    const stop = (): string => {
      try {
        w.resume();
      } catch (err) {
        return (err as LocalizedError).localized(textsFor('en'));
      }
      return '';
    };
    const running = stop();
    expect(running).toContain(`export CLAUDE_CONFIG_DIR=${w.folder}`);
    expect(running).toContain(`rein team attach lead --run ${RUN}`);
    expect(w.ports.host.attached).toEqual([]);
    w.ports.host.exit(LEAD);
    expect(stop()).toContain(`export CLAUDE_CONFIG_DIR=${w.folder}`);
    expect(stop()).not.toContain('attach lead');
  });

  it('says how to open it without a terminal', () => {
    const w = started();
    w.resume({ interactive: false });
    expect(w.said()).toContain(`rein team attach lead --run ${RUN}`);
    expect(w.ports.host.attached).toEqual([]);
    expect(w.ports.execs).toEqual([]);
  });

  it('closes what is left of a lead that ended and starts it again, told what was resumed', () => {
    const w = started();
    w.ports.host.stop('rein-repo-team-01-tester-01');
    w.ports.host.exit(LEAD);
    w.resume();
    const argv = w.leadStarts()[0]!.spec.argv;
    expect(argv).toContain('--resumed');
    expect(argv).toContain('tester-01');
    expect(argv).not.toContain('--first');
    expect(w.ports.host.probe(LEAD)).toBe('running');
    expect(w.ports.host.attached).toEqual([LEAD]);
  });

  it('closes it too when the next one runs in this terminal', () => {
    const w = started();
    w.ports.host.exit(LEAD);
    w.ports.env.REIN_LEAD_TMUX = 'off';
    w.resume();
    expect(w.ports.host.probe(LEAD)).toBe('absent');
    expect(w.ports.execs).toHaveLength(1);
  });

  it.each(['idle', 'shell'])('leaves alone a lead that is open in a terminal, and says it idle (%s)', (status) => {
    const w = started();
    w.ports.host.stop(LEAD);
    w.ports.claude.live.set(w.ports.runs.read(RUN).lead.session, status);
    w.resume();
    expect(w.said()).toContain('is already open (idle)');
    expect(w.leadStarts()).toEqual([]);
    expect(w.ports.execs).toEqual([]);
  });

  it('opens no session of the name that runs something else', () => {
    const w = started();
    w.ports.host.stop(LEAD);
    w.ports.host.start(LEAD, { cwd: w.cwd, argv: ['bash'], env: {} });
    expect(() => w.resume()).toThrow(`tmux kill-session -t =${LEAD}`);
    expect(w.ports.host.attached).toEqual([]);
    expect(w.ports.execs).toEqual([]);
  });

  it('shows the attach for a lead that runs, with --print-cmd', () => {
    const w = started();
    w.resume({ printCmd: true });
    expect(w.ports.info).toContain('# lead: runs in tmux; then, in this terminal:');
    expect(w.ports.info).toContain(`fake attach ${LEAD}`);
  });
});
