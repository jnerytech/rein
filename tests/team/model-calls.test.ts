import { mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTeamArgs } from '../../src/team/args.js';
import { printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas, validateTeam } from '../../src/team/definition.js';
import { writeCounter } from '../../src/hooks/model-calls-guard.js';
import { startTeam } from '../../src/team/launch.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { memberArgs } from '../../src/team/session-args.js';
import { overNow, setModelCalls, modelCallsText, showModelCalls, modelCallsOf, modelCallsSettings, modelCallsWatcher, turnsDir, writeLimits } from '../../src/team/model-calls.js';
import { hookLine } from '../fakes/machine.js';
import { fakePorts, inPipe } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0014: the limit in a team: the settings, the command, the lead's tick and the lines of status.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');
const PANE = '%3';

function team(extraEnv: NodeJS.ProcessEnv = {}, modelCalls?: object) {
  const base = realpathSync(tmpDir('rein-calls-team-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, ...extraEnv };
  const fake = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions, ask: () => true };
  startTeam({ ...teamFromPersonas(['developer']), ...(modelCalls ? { modelCalls } : {}) } as never, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const counter = (member: string, c: object) => writeCounter(turnsDir(RUN, env), member, { turn: 't1', calls: 1, ...c });
  return { base, env, fake, ports, run, counter };
}
const member = (t: ReturnType<typeof team>) => t.run().members[0]!.name;

describe('the model-call limit in a team', () => {
  it('puts the hook and the rule on the counters in every session, and denies the command only to a member', () => {
    const t = team();
    const settings = modelCallsSettings(t.run(), 'developer-01', t.env) as { hooks: { PostToolBatch: { hooks: { command: string }[] }[] }; permissions: { deny: string[] } };
    const command = hookLine(settings.hooks.PostToolBatch[0]!.hooks[0]!);
    expect(command).toMatch(/model-calls-guard\.js'? /);
    expect(command).toContain(` ${shWord(turnsDir(RUN, t.env))} developer-01`);
    expect(settings.permissions.deny).toEqual([`Edit(${absoluteRulePath(turnsDir(RUN, t.env))}/**)`, 'Bash(rein team calls*)', 'PowerShell(rein team calls*)']);
    expect((modelCallsSettings(t.run(), 'lead', t.env) as typeof settings).permissions.deny).toEqual([`Edit(${absoluteRulePath(turnsDir(RUN, t.env))}/**)`]);
    // It is in the command line of a member, next to nothing of the quota (the team has no quota limit).
    const argv = memberArgs(t.run(), t.run().members[0]!, catalog, undefined, undefined, t.ports).join(' ');
    expect(argv).toContain('model-calls-guard.js');
  });

  it('writes nothing when it only builds a command line', () => {
    const t = team();
    modelCallsSettings(t.run(), 'lead', t.env);
    expect(() => readFileSync(join(turnsDir(RUN, t.env), 'limits.json'))).toThrow();
  });

  it('leaves no temporary file when the limits cannot be written', () => {
    const t = team();
    mkdirSync(join(turnsDir(RUN, t.env), 'limits.json', 'inside'), { recursive: true });
    writeLimits(RUN, t.env, { warn: 1, stop: 2 });
    expect(readdirSync(turnsDir(RUN, t.env))).toEqual(['limits.json']);
  });

  it('counts from the defaults, and from the limit the team was started with', () => {
    expect(modelCallsOf(team().run())).toEqual({ warn: 100, stop: 200 });
    expect(modelCallsOf(team({}, { warn: 5, stop: 9 }).run())).toEqual({ warn: 5, stop: 9 });
    expect(modelCallsOf(team({}, { off: true }).run())).toBeUndefined();
  });

  it('tightens from anywhere and loosens only from a terminal', () => {
    const t = team();
    const limits = () => JSON.parse(readFileSync(join(turnsDir(RUN, t.env), 'limits.json'), 'utf8'));
    setModelCalls(t.run(), 'warn=100,stop=200', t.ports);
    expect(limits()).toEqual({ warn: 100, stop: 200 });
    const inSession = { ...t.ports, env: { ...t.env, CLAUDECODE: '1' } };
    const noTerminal = { ...t.ports, ask: undefined };
    setModelCalls(t.run(), 'warn=50,stop=100', t.ports);
    for (const ports of [inSession, noTerminal]) {
      for (const text of ['off', 'stop=101', 'warn=51']) expect(() => setModelCalls(t.run(), text, ports), text).toThrow(/would loosen the model-call limit/);
      setModelCalls(t.run(), 'warn=50,stop=100', ports);
      setModelCalls(t.run(), 'warn=50,stop=100', ports);
    }
    expect(limits()).toEqual({ warn: 50, stop: 100 });
    setModelCalls(t.run(), 'off', t.ports);
    expect(limits()).toEqual({ off: true });
    expect(modelCallsOf(t.run())).toBeUndefined();
    // From off, a session cannot turn it back to a looser number than nothing: any number is tighter.
    setModelCalls(t.run(), 'warn=300,stop=600', inSession);
    expect(limits()).toEqual({ warn: 300, stop: 600 });
    expect(() => setModelCalls(t.run(), 'warn=9,stop=3', t.ports)).toThrow(/below the stop/);
  });

  it('shows the limit and who passed the stop, in status and in calls', () => {
    const t = team();
    expect(modelCallsText(t.run(), t.ports).map(inPipe)).toEqual(['model calls in one turn: warning at 100, stop at 200']);
    t.counter(member(t), { over: NOW.getTime() });
    const lines = modelCallsText(t.run(), t.ports);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(new RegExp(`^${member(t)} passed the model-call stop at .*; its turn ended`));
    t.counter(member(t), { over: NOW.getTime(), paused: true, streak: 3 });
    expect(modelCallsText(t.run(), t.ports)[1]).toMatch(/is paused: it passed the model-call stop in 3 turns in a row/);
    printStatus(t.run(), t.ports);
    expect(t.fake.info.join('\n')).toContain('model calls in one turn: warning at 100, stop at 200');
    expect(t.fake.info.join('\n')).toContain('is paused');
    setModelCalls(t.run(), 'off', t.ports);
    expect(inPipe(modelCallsText(t.run(), t.ports)[0])).toBe('model calls in one turn: no limit');
    t.fake.info.length = 0;
    showModelCalls(t.run(), t.ports);
    expect(t.fake.info[0]).toContain(`To change the limit, for example:\n    rein team calls ${t.run().run} --max-model-calls warn=80,stop=150`);
  });

  it('ignores hostile files when it looks who is over', () => {
    const t = team();
    const dir = turnsDir(RUN, t.env);
    mkdirSync(dir, { recursive: true });
    for (const [name, text] of [['member-a;b.json', '{"turn":"a","calls":1,"over":5}'], ['member--x.json', '{"turn":"a","calls":1,"over":5}'], ['member-dev-1.json', 'nope'], ['member-dev-2.json', '{"turn":"a","calls":1,"over":-5}'], ['limits.json', '{"turn":"a","calls":1,"over":5}'], ['dev-3.json', '{"turn":"a","calls":1,"over":5}']] as const) {
      writeFileSyncIn(dir, name, text);
    }
    expect(overNow(t.run(), t.env)).toEqual({});
  });
});

describe('the lead tick', () => {
  const shown = () => {
    const out: string[] = [];
    return { out, display: (_pane: unknown, text: string) => void out.push(text) };
  };
  const tmux = { TMUX: '/tmp/sock,1,0', TMUX_PANE: PANE };

  it('says once, in the lead pane, that a member went over, and copies it into the record for the hub', () => {
    const t = team(tmux);
    const { out, display } = shown();
    const tick = modelCallsWatcher(RUN, 'lead', t.ports, display)!;
    tick();
    expect(out).toEqual([]);
    t.counter(member(t), { over: 1000, streak: 1 });
    tick();
    tick();
    expect(out).toEqual([`rein: ${member(t)} passed 200 model calls in one turn: a probable loop. It was told to stop and write to the lead.`]);
    expect(t.run().modelCallsOver).toEqual({ [member(t)]: { at: 1000 } });
    // A second pass of the stop, in a later turn, is said again.
    t.counter(member(t), { turn: 't2', over: 2000, streak: 2 });
    tick();
    expect(out).toHaveLength(2);
    // A turn that works again leaves the record.
    t.counter(member(t), { turn: 't3' });
    tick();
    expect(t.run().modelCallsOver).toBeUndefined();
  });

  it('says what was there already at start: nothing', () => {
    const t = team(tmux);
    t.counter(member(t), { over: 1000 });
    const { out, display } = shown();
    modelCallsWatcher(RUN, 'lead', t.ports, display)!();
    expect(out).toEqual([]);
    expect(t.run().modelCallsOver).toEqual({ [member(t)]: { at: 1000 } });
  });

  it('tells the person when a member is paused after three stops in a row', () => {
    const t = team(tmux);
    const { out, display } = shown();
    const tick = modelCallsWatcher(RUN, 'lead', t.ports, display)!;
    tick();
    t.counter(member(t), { over: 1000, streak: 3, paused: true });
    tick();
    // The paused turn has no `over` any more: the pause is not told again.
    t.counter(member(t), { turn: 't4', streak: 3, paused: true, pauseTurn: 't4' });
    tick();
    expect(out).toHaveLength(2);
    expect(out[1]).toBe(`rein: ${member(t)} passed the model-call stop in 3 turns in a row and is paused. Look at what it is doing before you call it again.`);
    expect(t.run().modelCallsOver).toEqual({ [member(t)]: { at: 0, paused: true } });
  });

  it('says that the lead itself went over, in its own words, and a member process says nothing', () => {
    const t = team(tmux);
    const { out, display } = shown();
    const tick = modelCallsWatcher(RUN, 'lead', t.ports, display)!;
    tick();
    t.counter('lead', { over: 1000 });
    tick();
    expect(out).toEqual(['rein: the lead passed 200 model calls in one turn: a probable loop. It was told to stop and tell you. Send a message to go on.']);
    expect(modelCallsWatcher(RUN, member(t), t.ports, display)).toBeUndefined();
  });

  it('keeps the limits file as the record says, and says nothing without a pane', () => {
    const t = team({}, { warn: 5, stop: 9 });
    const { out, display } = shown();
    const tick = modelCallsWatcher(RUN, 'lead', t.ports, display)!;
    tick();
    t.counter(member(t), { over: 1000 });
    tick();
    expect(JSON.parse(readFileSync(join(turnsDir(RUN, t.env), 'limits.json'), 'utf8'))).toEqual({ warn: 5, stop: 9 });
    expect(out).toEqual([]);
  });

  it('is part of the lead start, with no quota limit', () => {
    const t = team();
    expect(t.fake.execs[0]?.hooks?.tick).toBeTypeOf('function');
  });
});

describe('the options', () => {
  it('reads --max-model-calls at start and the calls command', () => {
    expect(parseTeamArgs(['--members', 'developer', '--max-model-calls', 'warn=10,stop=20'], {})).toMatchObject({ kind: 'start', modelCalls: { warn: 10, stop: 20 } });
    expect(parseTeamArgs(['--members', 'developer', '--max-model-calls=off'], {})).toMatchObject({ modelCalls: { off: true } });
    expect(() => parseTeamArgs(['--members', 'developer', '--max-model-calls', 'warn=10,stop=5'], {})).toThrow(/below the stop/);
    expect(parseTeamArgs(['calls'], {})).toEqual({ kind: 'calls', run: undefined });
    expect(parseTeamArgs(['calls', RUN, '--max-model-calls', 'stop=800'], {})).toEqual({ kind: 'calls', run: RUN, limit: 'stop=800' });
  });

  it('refuses nonsense in a saved team', () => {
    expect(() => validateTeam({ ...teamFromPersonas(['developer']), modelCalls: { warn: 9, stop: 2 } }, new Set(catalog.keys()))).toThrow(/below the stop/);
    expect(() => validateTeam({ ...teamFromPersonas(['developer']), modelCalls: { off: true } }, new Set(catalog.keys()))).not.toThrow();
  });
});

import { writeFileSync } from 'node:fs';
import { absoluteRulePath, shWord } from '../../src/claude-settings.js';
function writeFileSyncIn(dir: string, name: string, text: string): void {
  writeFileSync(join(dir, name), text);
}
