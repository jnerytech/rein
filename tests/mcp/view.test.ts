import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listTeams, teamView } from '../../src/mcp/view.js';
import { olderRunMessage } from '../../src/shared/run-record.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { FILE_LINKS } from '../fakes/machine.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0020, sections 3 and 8: each answer is built field by field, from a record and a status file that a member can write.

// Times are answered in the zone of the machine: one that is not UTC, so that the difference shows.
beforeEach(() => void vi.stubEnv('TZ', 'America/Sao_Paulo'));
afterEach(() => void vi.unstubAllEnvs());

const NOW = new Date('2026-12-22T12:00:00Z');
const RUN = 'shop-team-01';

const record = {
  schemaVersion: 7,
  run: RUN,
  team: 'team',
  cwd: '/home/me/work/shop',
  startedAt: '2026-12-22T09:00:00.000Z',
  lead: { persona: 'lead', session: `${RUN}-lead-01`, model: 'opus', effort: 'high' },
  members: [
    { name: 'developer-01', persona: 'developer', session: `${RUN}-developer-01`, host: { kind: 'tmux', id: 't1' }, addedAt: '2026-12-22T09:00:00.000Z', worktree: { root: '/w', cwd: '/w', branch: `rein/${RUN}/developer-01` } },
    { name: 'qa-01', persona: 'qa', session: `${RUN}-qa-01`, host: { kind: 'tmux', id: 't2' }, addedAt: '2026-12-22T09:00:00.000Z', removedAt: '2026-12-22T10:00:00.000Z' },
  ],
  options: { lang: 'en', permission: 'yolo', quota: { limits: { '5h': 80 } } },
  quotaState: { level: 'warn', windows: {} },
  stoppedAt: null,
};

const hubStatus = (more: object = {}) => ({
  version: 1,
  run: RUN,
  at: NOW.getTime() - 4000,
  sessions: [
    { name: 'lead', state: 'idle', stateSince: NOW.getTime() - 60_000, model: 'claude-opus-5-6', contextTokens: 50_000, contextLimit: 1_000_000, costUsd: 1.5 },
    { name: 'developer-01', state: 'busy', stateSince: NOW.getTime() - 9000, contextTokens: 84_000, contextLimit: 200_000, costUnknown: true },
  ],
  ...more,
});

/** A state folder with `run`'s record, and the hub's status file when given (a string is written as it is). */
function team(run: object = record, status?: object | string) {
  const base = realpathSync(tmpDir('rein-view-'));
  const env = { XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const teams = join(env.XDG_STATE_HOME, 'rein', 'teams');
  mkdirSync(join(teams, RUN, 'hub'), { recursive: true });
  writeFileSync(join(teams, `${RUN}.json`), JSON.stringify(run));
  const file = join(teams, RUN, 'hub', 'status.json');
  if (status !== undefined) writeFileSync(file, typeof status === 'string' ? status : JSON.stringify(status));
  const fake = fakePorts(NOW, env);
  const ports: TeamPorts & { claude: typeof fake.claude } = { ...fake, runs: realPorts(env).runs };
  fake.claude.live.set(`${RUN}-lead-01`, 'idle');
  fake.claude.live.set(`${RUN}-developer-01`, 'busy');
  const view = () => teamView(ports.runs.read(RUN), ports);
  return { base, teams, file, ports, view };
}

describe('the list of teams', () => {
  it('gives the name, the folder of the project, the state, the active members and the start', () => {
    expect(listTeams(team().ports)).toEqual([{ name: RUN, project: 'shop', state: 'active', members: 1, startedAt: '2026-12-22T06:00:00-03:00' }]);
    expect(listTeams(team({ ...record, stoppedAt: '2026-12-22T11:00:00.000Z' }).ports)[0]!.state).toBe('stopped');
    const down = team();
    down.ports.claude.live.clear();
    expect(listTeams(down.ports)[0]!.state).toBe('not running');
  });
});

describe('the status of a team', () => {
  it('joins the record, the live states and the figures of the hub', () => {
    expect(team(record, hubStatus()).view()).toEqual({
      name: RUN,
      project: 'shop',
      state: 'active',
      members: 1,
      startedAt: '2026-12-22T06:00:00-03:00',
      quota: 'warn',
      figures: { at: '2026-12-22T08:59:56-03:00' },
      sessions: [
        { name: 'lead', persona: 'lead', state: 'idle', since: '2026-12-22T08:59:00-03:00', model: 'claude-opus-5-6', effort: 'high', contextTokens: 50_000, contextLimit: 1_000_000, estimatedCostUsd: 1.5 },
        { name: 'developer-01', persona: 'developer', state: 'busy', since: '2026-12-22T08:59:51-03:00', branch: `rein/${RUN}/developer-01`, contextTokens: 84_000, contextLimit: 200_000, costUnknown: true },
        { name: 'qa-01', persona: 'qa', state: 'removed' },
      ],
      stateMeanings: { idle: expect.any(String), busy: expect.any(String), removed: expect.any(String) },
    });
  });

  it('says since when only for the state the figures saw', () => {
    const t = team(record, hubStatus());
    t.ports.claude.live.set(`${RUN}-developer-01`, 'idle');
    expect(t.view().sessions[1]).not.toHaveProperty('since');
  });

  it('takes the effort and branch the hub saw, and says since when a session waits', () => {
    const t = team(record, hubStatus({ sessions: [{ name: 'developer-01', state: 'waiting', stateSince: NOW.getTime() - 9000, effort: 'max', branch: 'other' }] }));
    t.ports.claude.live.set(`${RUN}-developer-01`, 'waiting');
    expect(t.view().sessions[1]).toMatchObject({ state: 'waiting', since: '2026-12-22T08:59:51-03:00', effort: 'max', branch: 'other' });
  });

  it('says that a waiting Claude session waits for the user, the lead too, and what each state in the answer means', () => {
    const t = team();
    t.ports.claude.live.set(`${RUN}-lead-01`, 'waiting');
    t.ports.claude.live.set(`${RUN}-developer-01`, 'waiting');
    const view = t.view();
    expect(view.sessions.map((s) => [s.state, s.waitingFor])).toEqual([['waiting', 'person'], ['waiting', 'person'], ['removed', undefined]]);
    expect(Object.keys(view.stateMeanings)).toEqual(['waiting', 'removed']);
    expect(view.stateMeanings.waiting).toMatch(/waits for the user, to answer a permission prompt or a question/);
  });

  it("means something by every state a session can be shown with", () => {
    for (const state of ['busy', 'idle', 'waiting', 'error', 'running', 'starting', 'exited', 'stopped', 'removed', 'no such state']) {
      const t = team();
      t.ports.claude.live.set(`${RUN}-lead-01`, state);
      const view = t.view();
      expect(view.stateMeanings[view.sessions[0]!.state]).toEqual(expect.any(String));
    }
    const down = team();
    down.ports.claude.live.clear();
    expect(down.view().stateMeanings['not running']).toEqual(expect.any(String));
  });

  it('writes a time with the offset of the zone, of half an hour too, and leaves out one that is none', () => {
    vi.stubEnv('TZ', 'Asia/Kolkata');
    expect(listTeams(team().ports)[0]!.startedAt).toBe('2026-12-22T14:30:00+05:30');
    // The last moment a date can hold has none on a clock east of UTC: a member can write it into the record.
    expect(listTeams(team({ ...record, startedAt: '+275760-09-13T00:00:00.000Z' }).ports)[0]).not.toHaveProperty('startedAt');
  });

  it('prefers the record to figures that are old, which fill what the record does not hold', () => {
    const t = team({ ...record, lead: { ...record.lead, model: 'opus', effort: 'max' } }, hubStatus({ at: NOW.getTime() - 3_600_000, sessions: [{ name: 'lead', state: 'idle', model: 'claude-opus-5-6', effort: 'high' }, { name: 'developer-01', state: 'busy', model: 'claude-sonnet-5-6', branch: 'old-branch' }] }));
    expect(t.view().sessions[0]).toMatchObject({ model: 'opus', effort: 'max' });
    expect(t.view().sessions[1]).toMatchObject({ model: 'claude-sonnet-5-6', branch: `rein/${RUN}/developer-01` });
  });

  it('names no model when the hub saw one it does not show, unless its figures are old', () => {
    const written = { ...record, lead: { ...record.lead, model: 'sonnet' } };
    const hidden = { sessions: [{ name: 'lead', state: 'idle', model: 'mimo-v2' }] };
    expect(team(written, hubStatus(hidden)).view().sessions[0]).not.toHaveProperty('model');
    expect(team(written, hubStatus({ ...hidden, at: NOW.getTime() - 3_600_000 })).view().sessions[0]).toMatchObject({ model: 'sonnet' });
  });

  it('has no quota without a limit', () => {
    expect(team({ ...record, options: { lang: 'en' } }).view()).not.toHaveProperty('quota');
  });

  it('gives none of what it does not list, whatever the record and the status file hold', () => {
    // `secretmarker` where nothing is shown, though a pattern would let it through; `SECRET KEY` where a name is shown.
    const hidden = 'secretmarker';
    const bad = 'SECRET KEY';
    const base = team();
    const t = team(
      {
        ...record,
        team: hidden,
        cwd: `/home/${bad}/shop`,
        extra: hidden,
        lead: { persona: bad, session: hidden, model: bad, effort: bad, gateway: hidden, pinned: { model: hidden }, extra: hidden },
        members: [{ name: bad, persona: bad, session: hidden, host: { kind: 'tmux', id: hidden }, model: bad, effort: bad, gateway: hidden, autocompact: hidden, addedAt: hidden, workedIn: `/${hidden}`, worktree: { root: `/${hidden}`, cwd: `/${hidden}`, branch: bad }, extra: hidden }],
        options: { lang: hidden, permission: hidden, profile: { name: hidden, dir: `/${hidden}` }, network: { HTTPS_PROXY: hidden }, gateway: hidden, gateways: { [hidden]: { host: hidden } }, account: hidden, workDir: `/${hidden}`, board: `/${hidden}`, specs: `/${hidden}`, quota: { limits: { '5h': 80 }, extra: hidden }, extra: hidden },
        quotaState: { level: bad, windows: { '5h': hidden }, pane: { socket: hidden, pane: hidden } },
        startedAt: bad,
      },
      { ...hubStatus(), profile: hidden, error: hidden, sessions: [{ name: 'lead', state: 'idle', model: bad, effort: bad, branch: `/${hidden}`, profile: hidden, session: hidden, lastTool: hidden, stateSince: bad, contextTokens: bad, costUsd: bad }] },
    );
    const answer = JSON.stringify([listTeams(t.ports), t.view()]);
    expect(answer).not.toContain(hidden);
    expect(answer).not.toContain(bad);
    expect(answer).not.toContain('/home');
    expect(answer).not.toContain(t.base);
    expect(answer).not.toContain(base.base);
    expect(t.view().sessions.map((s) => [s.name, s.persona, s.model])).toEqual([
      ['lead', 'invalid name', undefined],
      ['invalid name', 'invalid name', undefined],
    ]);
  });

  it.each(['https://gateway.internal:8443/v1', 'C:/Users/me/key', 'arn:aws:bedrock:us-east-1:123456789012:inference-profile/x'])(
    'leaves out the model %s, from the record and from the status file',
    (model) => {
      const answer = team({ ...record, lead: { ...record.lead, model } }, hubStatus({ sessions: [{ name: 'lead', state: 'idle', model }] })).view();
      expect(answer.sessions[0]).not.toHaveProperty('model');
      expect(JSON.stringify(answer)).not.toContain(model);
    },
  );

  it('says the figures are old, with their time, when the hub stopped writing', () => {
    const view = team(record, hubStatus({ at: NOW.getTime() - 31_000 })).view();
    expect(view.figures).toEqual({ at: '2026-12-22T08:59:29-03:00', note: expect.stringMatching(/^Old figures/) });
    expect(view.sessions[0]!.contextTokens).toBe(50_000);
  });

  it('says there are no figures when the hub wrote none', () => {
    const view = team().view();
    expect(view.figures).toEqual({ note: expect.stringMatching(/has not written them/) });
    expect(view.sessions[0]).toEqual({ name: 'lead', persona: 'lead', state: 'idle', model: 'opus', effort: 'high' });
  });

  it.each<[string, (t: ReturnType<typeof team>) => unknown]>([
    ['a cut file', (t: ReturnType<typeof team>) => writeFileSync(t.file, JSON.stringify(hubStatus()).slice(0, 40))],
    ['a huge file', (t: ReturnType<typeof team>) => writeFileSync(t.file, JSON.stringify(hubStatus({ pad: 'x'.repeat(300_000) })))],
    ['the file of another team', (t: ReturnType<typeof team>) => writeFileSync(t.file, JSON.stringify(hubStatus({ run: 'other-team-01' })))],
    ['a time yet to come', (t: ReturnType<typeof team>) => writeFileSync(t.file, JSON.stringify(hubStatus({ at: NOW.getTime() + 3_600_000 })))],
    ['a folder', (t: ReturnType<typeof team>) => mkdirSync(t.file)],
    ...(FILE_LINKS
      ? [['a link', (t: ReturnType<typeof team>) => {
          writeFileSync(join(t.base, 'elsewhere.json'), JSON.stringify(hubStatus()));
          symlinkSync(join(t.base, 'elsewhere.json'), t.file);
        }] satisfies [string, (t: ReturnType<typeof team>) => unknown]]
      : []),
  ])('takes no figure from %s', (_what, put) => {
    const t = team();
    rmSync(t.file, { force: true });
    put(t);
    const view = t.view();
    expect(view.figures).toEqual({ note: expect.stringMatching(/could not be read/) });
    expect(view.sessions[0]).not.toHaveProperty('contextTokens');
  });

  it.skipIf(process.platform === 'win32')('does not wait on a named pipe put in its place', () => {
    const t = team();
    expect(spawnSync('mkfifo', [t.file]).status).toBe(0);
    expect(t.view().figures.note).toMatch(/could not be read/);
  });

  it('shows what it knows of a record of a newer rein, and says so', () => {
    const view = team({ ...record, schemaVersion: 99, lead: { ...record.lead, extra: 'x' } }).view();
    expect(view.note).toMatch(/newer rein/);
    expect(view.sessions.map((s) => s.name)).toEqual(['lead', 'developer-01', 'qa-01']);
  });

  it('shows no session of a record from an older rein, and says what to do with it', () => {
    const view = team({ ...record, schemaVersion: 6 }).view();
    expect(view.note).toBe(olderRunMessage(RUN, 6));
    expect(view.note).toContain(`npm install -g @jnerytech/rein@0.56.0, then rein team resume ${RUN}.`);
    expect(view.sessions).toEqual([]);
    expect(view).toMatchObject({ name: RUN, state: 'not running', members: 0 });
  });

  it('answers for a record whose fields are of no use', () => {
    const t = team({ run: RUN, startedAt: 'x', cwd: 7, lead: {}, members: [{}], options: {}, schemaVersion: 99 });
    expect(t.view()).toMatchObject({ name: RUN, project: '', sessions: [{ name: 'lead', persona: 'invalid name' }, { name: 'invalid name', persona: 'invalid name' }] });
  });

  it('leaves a broken record out of the list', () => {
    const t = team();
    writeFileSync(join(t.teams, `${RUN}.json`), '{"run":');
    expect(listTeams(t.ports)).toEqual([]);
  });
});
