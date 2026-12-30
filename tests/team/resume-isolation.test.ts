/** A team from before isolation, at its resume (ADR 0036, section 2, "Teams from before"): converted whole or not at all. */
import { mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setProjectIsolated } from '../../src/isolation.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { addMember } from '../../src/team/add.js';
import { teamFromPersonas, type TeamDef } from '../../src/team/definition.js';
import { refreshMembers, resumeTeam, startTeam } from '../../src/team/launch.js';
import type { TeamRun } from '../../src/team/registry.js';
import { catalogFor, catalogForAdd } from '../../src/team/repo-only.js';
import { becomesIsolated, decideAtResume } from '../../src/team/resume-isolation.js';
import { isAnyoneUp } from '../../src/team/run-state.js';
import { FILE_LINKS, stubHome } from '../fakes/machine.js';
import { fakePorts, linesOf, type FakePorts } from '../fakes/ports.js';
import { sh, write } from '../fakes/repo.js';
import { tmpDir } from '../fakes/tmp.js';

afterEach(() => vi.unstubAllEnvs());

const NOW = new Date('2026-12-29T12:00:00Z');
const RUN = 'shop-team-01';
const OPENCODE = { name: 'opencode', session: 'ses_1', opened: true } as never;
const persona = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\n${name}\n`;

/** A team as a rein from before recorded it, with nobody of it up, in a repository of a home with personas of the person's own. */
function oldTeam(def: Partial<TeamDef> = {}) {
  const base = realpathSync(tmpDir('rein-resume-isolation-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  sh(cwd, 'init', '-q');
  stubHome(base);
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  const env: NodeJS.ProcessEnv = { HOME: base, XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
  const mine = join(base, 'config', 'rein', 'personas');
  for (const name of ['mine', 'gone', 'later']) write(join(mine, 'en', `${name}.md`), persona(name));
  const catalog = loadPersonas(builtinPersonaDir(), mine);
  const ports = fakePorts(NOW, env);
  startTeam({ ...teamFromPersonas(['developer', 'tester']), lang: 'en', ...def }, 'team', catalog, { cwd }, ports);
  change(ports, (run) => void delete run.options.repoOnly);
  allDown(ports);
  ports.info.length = 0;
  ports.warnings.length = 0;
  return { base, cwd, env, catalog, ports, settings: join(base, '.claude', 'settings.json') };
}

const change = (ports: FakePorts, how: (run: TeamRun) => void): void => void ports.runs.update(RUN, how);
const read = (ports: FakePorts): TeamRun => ports.runs.read(RUN);
const allDown = (ports: FakePorts): void => ports.host.sessions.clear();
const said = (ports: FakePorts): string => linesOf([...ports.info, ...ports.warnings]).join('\n');

type Old = ReturnType<typeof oldTeam>;

/** `rein team resume`, with no terminal: the decision, then the resume that writes it. */
function resume(t: Old, withMySetup = false, ports: FakePorts = t.ports, printCmd = false) {
  const isolation = decideAtResume(read(ports), withMySetup, t.catalog, ports);
  resumeTeam(isolation.run, t.catalog, { isolation, interactive: false, printCmd }, ports);
  return isolation;
}

const CONVERTED = 'This team began before rein kept your own setup out';
const BACK = `rein team stop ${RUN}, then rein team resume ${RUN} --with-my-setup`;

describe('a record with no decision, and nobody of the team up', () => {
  it('is isolated whole, keeps its conversations, and says so once with the way back', () => {
    const t = oldTeam();
    // How many sessions had started when each message was shown.
    const shownAfter: [string, number][] = [];
    const show = t.ports.out.show.bind(t.ports.out);
    t.ports.out.show = (message) => {
      shownAfter.push([JSON.stringify(message), t.ports.host.starts.length]);
      show(message);
    };
    const started = t.ports.host.starts.length;
    resume(t);
    expect(t.ports.host.starts.length).toBeGreaterThan(started);
    expect(shownAfter.find(([message]) => message.includes(CONVERTED))?.[1]).toBe(started);
    expect(read(t.ports).options).toMatchObject({ repoOnly: true, isolatedLater: true });
    expect(read(t.ports).options).not.toHaveProperty('ownPersonas');
    expect(said(t.ports).split(CONVERTED)).toHaveLength(2);
    expect(said(t.ports)).toContain(BACK);
  });

  it('converts a team with a member on opencode that is down', () => {
    const t = oldTeam();
    change(t.ports, (run) => void (run.members[0]!.program = OPENCODE));
    resume(t);
    expect(read(t.ports).options.repoOnly).toBe(true);
    expect(read(t.ports).members[0]!.program).toEqual(OPENCODE);
  });

  it('waits for Enter after the notice, once and before any session starts, only where a person can answer', () => {
    const t = oldTeam();
    const asked: [string, string, number][] = [];
    const started = t.ports.host.starts.length;
    const leftOut = () => said(t.ports).split('Your own setup is left out').length - 1;
    let readBeforeEnter = 0;
    t.ports.ask = (question, hint) => {
      asked.push([question, hint, t.ports.host.starts.length]);
      // The notice is the last thing said, under what stays out, so a long list cannot push it off the screen.
      const [list, notice] = ['Your own setup is left out', CONVERTED].map((text) => said(t.ports).indexOf(text));
      readBeforeEnter = list! >= 0 && notice! > list! ? leftOut() : 0;
      return false;
    };
    resume(t);
    expect(asked).toEqual([['Press Enter when you have read this.', 'Enter', started]]);
    // What stays out is read with the notice, and is not said again after the wait.
    expect(readBeforeEnter).toBe(1);
    expect(leftOut()).toBe(1);
    allDown(t.ports);
    resume(t);
    allDown(t.ports);
    resume(t, true);
    expect(asked).toHaveLength(1);
    const shown = oldTeam();
    shown.ports.ask = () => {
      throw new Error('--print-cmd asks nothing');
    };
    resume(shown, false, shown.ports, true);
  });

  it('is said to become isolated before the resume, unless it goes on with the person\'s setup', () => {
    const t = oldTeam();
    expect(becomesIsolated(read(t.ports), t.ports)).toBe(true);
    t.ports.claude.live.set(read(t.ports).lead.session, 'idle');
    expect(becomesIsolated(read(t.ports), t.ports)).toBe(false);
    t.ports.claude.live.clear();
    expect(setProjectIsolated(t.cwd, t.env, false)).toBe(true);
    expect(becomesIsolated(read(t.ports), t.ports)).toBe(false);
    change(t.ports, (run) => void (run.options.repoOnly = false));
    expect(becomesIsolated(read(t.ports), t.ports)).toBe(false);
  });

  it('writes nothing until the resume does, so a screen that is left and a refusal leave the team as it was', () => {
    const t = oldTeam();
    const before = read(t.ports);
    const isolation = decideAtResume(read(t.ports), false, t.catalog, t.ports);
    expect(isolation.run.options.repoOnly).toBe(true);
    expect(read(t.ports)).toEqual(before);
    t.ports.claude.untrusted.add(t.cwd);
    expect(() => resumeTeam(isolation.run, t.catalog, { isolation, interactive: false }, t.ports)).toThrow();
    expect(read(t.ports)).toEqual(before);
    expect(said(t.ports)).not.toContain(CONVERTED);
  });

  it('keeps the personas that are in a conversation, and none that the team may only recruit', () => {
    const t = oldTeam({ ...teamFromPersonas(['mine', 'gone']), dynamic: { allow: ['later'] } });
    change(t.ports, (run) => void (run.members[1]!.removedAt = NOW.toISOString()));
    resume(t);
    expect(read(t.ports).options.ownPersonas).toEqual(['mine', 'gone']);
    expect([...catalogFor(read(t.ports), t.catalog).keys()]).not.toContain('later');
    // It comes in by the person's own `add`, and a session's is refused.
    expect([...catalogForAdd(read(t.ports), 'later', t.catalog, t.env).keys()]).toContain('later');
    expect(() => catalogForAdd(read(t.ports), 'later', t.catalog, { ...t.env, CLAUDECODE: '1' })).toThrow('rein team add later');
  });

  it('goes back with --with-my-setup, and no later resume converts it again', () => {
    const t = oldTeam(teamFromPersonas(['mine']));
    resume(t);
    allDown(t.ports);
    expect(resume(t).write).toBeUndefined();
    expect(read(t.ports).options.repoOnly).toBe(true);
    allDown(t.ports);
    resume(t, true);
    expect(read(t.ports).options.repoOnly).toBe(false);
    expect(read(t.ports).options).not.toHaveProperty('isolatedLater');
    expect(read(t.ports).options).not.toHaveProperty('ownPersonas');
    allDown(t.ports);
    t.ports.info.length = 0;
    t.ports.warnings.length = 0;
    expect(resume(t).write).toBeUndefined();
    expect(read(t.ports).options.repoOnly).toBe(false);
    expect(said(t.ports)).not.toContain(CONVERTED);
  });

  it('keeps the person\'s setup where they say so, and records it', () => {
    const t = oldTeam();
    resume(t, true);
    expect(read(t.ports).options.repoOnly).toBe(false);
    expect(read(t.ports).options).not.toHaveProperty('isolatedLater');
    expect(said(t.ports)).not.toContain(CONVERTED);
  });

  it('keeps the person\'s setup where the project is set to "Not isolated", and records it', () => {
    const t = oldTeam();
    expect(setProjectIsolated(t.cwd, t.env, false)).toBe(true);
    resume(t);
    expect(read(t.ports).options.repoOnly).toBe(false);
    expect(said(t.ports)).not.toContain(CONVERTED);
  });

  it('keeps the person\'s setup where the folder\'s `.claude` is their own, and says why', () => {
    const t = oldTeam();
    change(t.ports, (run) => void (run.cwd = t.base));
    resume(t);
    expect(read(t.ports).options.repoOnly).toBe(false);
    expect(said(t.ports)).toContain('so the session starts with your own setup');
  });

  it('leaves a decision that another resume wrote meanwhile', () => {
    const t = oldTeam();
    const isolation = decideAtResume(read(t.ports), false, t.catalog, t.ports);
    change(t.ports, (run) => void (run.options.repoOnly = false));
    resumeTeam(isolation.run, t.catalog, { isolation, interactive: false }, t.ports);
    expect(read(t.ports).options.repoOnly).toBe(false);
    expect(said(t.ports)).not.toContain(CONVERTED);
  });

  it('only says what it would decide with --print-cmd', () => {
    const t = oldTeam();
    const before = read(t.ports);
    resume(t, false, t.ports, true);
    expect(read(t.ports)).toEqual(before);
    expect(said(t.ports)).toContain('# the team would be isolated from now on');
    expect(said(t.ports)).not.toContain(CONVERTED);
  });

  it('stops at a rule that cannot be rewritten, naming the way on for this team', () => {
    const t = oldTeam();
    write(t.settings, JSON.stringify({ permissions: { deny: [1] } }));
    const before = read(t.ports);
    expect(() => resume(t)).toThrow(`resume the team with your own setup: rein team resume ${RUN} --with-my-setup`);
    expect(read(t.ports)).toEqual(before);
    resume(t, true);
    expect(read(t.ports).options.repoOnly).toBe(false);
  });

  it.skipIf(!FILE_LINKS)('stops at a member\'s worktree with a link into the person\'s folders, before anything is written', () => {
    const t = oldTeam();
    const worktree = join(t.base, 'worktree');
    mkdirSync(join(worktree, '.claude'), { recursive: true });
    write(t.settings, '{}');
    symlinkSync(t.settings, join(worktree, '.claude', 'settings.json'));
    change(t.ports, (run) => void (run.members[0]!.worktree = { root: worktree, cwd: worktree, branch: 'b' }));
    const before = read(t.ports);
    expect(() => decideAtResume(read(t.ports), false, t.catalog, t.ports)).toThrow(`rein team resume ${RUN} --with-my-setup`);
    expect(read(t.ports)).toEqual(before);
    rmSync(join(worktree, '.claude'), { recursive: true });
    expect(decideAtResume(read(t.ports), false, t.catalog, t.ports).converts).toBe(true);
  });
});

describe('somebody of the team up', () => {
  const up: [string, (t: Old) => void][] = [
    ['a member, though the record says the team was stopped', (t) => {
      change(t.ports, (run) => void (run.stoppedAt = NOW.toISOString()));
      t.ports.host.start(read(t.ports).members[0]!.host.id, { cwd: t.cwd, argv: [], env: {} });
    }],
    ['the lead, open in Claude Code', (t) => void t.ports.claude.live.set(read(t.ports).lead.session, 'idle')],
    ['a member, open in Claude Code with no pane that is found', (t) => void t.ports.claude.live.set(read(t.ports).members[1]!.session, 'busy')],
    ['a member in a host this rein cannot ask', (t) => change(t.ports, (run) => void (run.members[0]!.host = { kind: 'other', id: 'x' } as never))],
    ['the lead, open in the team\'s own Claude Code folder', (t) => {
      const dir = join(t.base, 'team-claude');
      write(join(dir, 'sessions', '1.json'), JSON.stringify({ pid: process.pid, name: read(t.ports).lead.session, status: 'idle' }));
      change(t.ports, (run) => void (run.options.profile = { ...run.options.profile!, name: 'work', dir }));
    }],
    ['a member on opencode, whose pane runs', (t) => {
      change(t.ports, (run) => void (run.members[0]!.program = OPENCODE));
      t.ports.host.start(read(t.ports).members[0]!.host.id, { cwd: t.cwd, argv: [], env: {} });
    }],
  ];

  it.each(up)('changes nothing with %s up, and says how to isolate it', (_who, bring) => {
    const t = oldTeam();
    bring(t);
    expect(isAnyoneUp(read(t.ports), t.ports)).toBe(true);
    const isolation = decideAtResume(read(t.ports), false, t.catalog, t.ports);
    expect(isolation.write).toBeUndefined();
    expect(isolation.run.options).not.toHaveProperty('repoOnly');
    expect(isolation.say).toContain(`rein team stop ${RUN}, then rein team resume ${RUN}.`);
    expect(decideAtResume(read(t.ports), true, t.catalog, t.ports).run.options.repoOnly).toBe(false);
  });

  it('is not a session whose program ended, which the resume starts again', () => {
    const t = oldTeam();
    const id = read(t.ports).members[0]!.host.id;
    t.ports.host.start(id, { cwd: t.cwd, argv: [], env: {} });
    t.ports.host.sessions.get(id)!.state = 'exited';
    expect(isAnyoneUp(read(t.ports), t.ports)).toBe(false);
    expect(decideAtResume(read(t.ports), false, t.catalog, t.ports).converts).toBe(true);
  });

  it('keeps a converted team from going back until it is stopped', () => {
    const t = oldTeam();
    resume(t);
    expect(() => decideAtResume(read(t.ports), true, t.catalog, t.ports)).toThrow(BACK.replace('rein team stop', 'Run rein team stop'));
    expect(read(t.ports).options).toMatchObject({ repoOnly: true, isolatedLater: true });
  });

  it('goes on as it began where a member was added while the resume was asking', () => {
    const t = oldTeam();
    // A project that moved its storage: the record's specs folder holds nothing, and the resume follows the move.
    const before = join(t.base, 'specs-before');
    change(t.ports, (run) => void (run.options.specs = before));
    const isolation = decideAtResume(read(t.ports), false, t.catalog, t.ports);
    expect(isolation.converts).toBe(true);
    // As from another terminal, while the screen is open.
    addMember(read(t.ports), 'reviewer', {}, t.catalog, NOW, t.ports);
    resumeTeam(isolation.run, t.catalog, { isolation, interactive: false }, t.ports);
    expect(read(t.ports).options).not.toHaveProperty('repoOnly');
    expect(read(t.ports).members).toHaveLength(3);
    for (const member of read(t.ports).members) expect(t.ports.host.probe(member.host.id)).toBe('running');
    expect(said(t.ports)).toContain(`rein team stop ${RUN}, then rein team resume ${RUN}.`);
    expect(said(t.ports)).not.toContain(CONVERTED);
    expect(said(t.ports)).not.toContain('Your own setup is left out');
    // The one added is up, and the summary does not say otherwise.
    expect(said(t.ports)).not.toContain('Not running');
    expect(read(t.ports).options.specs).not.toBe(before);
  });

  it('does not take a converted team back where a member was added while the resume was asking', () => {
    const t = oldTeam();
    resume(t);
    allDown(t.ports);
    const isolation = decideAtResume(read(t.ports), true, t.catalog, t.ports);
    addMember(read(t.ports), 'reviewer', {}, t.catalog, NOW, t.ports);
    expect(() => resumeTeam(isolation.run, t.catalog, { isolation, interactive: false }, t.ports)).toThrow('cannot go back to your own setup now');
    expect(read(t.ports).options).toMatchObject({ repoOnly: true, isolatedLater: true });
  });

  it('is left as it is by add and refresh', () => {
    const t = oldTeam();
    addMember(read(t.ports), 'reviewer', {}, t.catalog, NOW, t.ports);
    refreshMembers(read(t.ports), [], { all: true, force: true }, t.catalog, t.ports);
    expect(read(t.ports).options).not.toHaveProperty('repoOnly');
  });
});

describe('a record with a decision', () => {
  it('cannot take the person\'s setup where the team began isolated', () => {
    const t = oldTeam();
    change(t.ports, (run) => void (run.options.repoOnly = true));
    expect(decideAtResume(read(t.ports), false, t.catalog, t.ports).write).toBeUndefined();
    expect(() => decideAtResume(read(t.ports), true, t.catalog, t.ports)).toThrow(`Team ${RUN} began without your own setup`);
  });

  it('keeps the person\'s setup where it says so', () => {
    const t = oldTeam();
    change(t.ports, (run) => void (run.options.repoOnly = false));
    for (const withMySetup of [false, true]) expect(decideAtResume(read(t.ports), withMySetup, t.catalog, t.ports).write).toBeUndefined();
  });

  it('takes --with-my-setup from the person alone', () => {
    const t = oldTeam();
    const inside = { ...t.ports, env: { ...t.env, CLAUDECODE: '1' } };
    expect(() => decideAtResume(read(t.ports), true, t.catalog, inside)).toThrow('is yours alone');
  });
});
