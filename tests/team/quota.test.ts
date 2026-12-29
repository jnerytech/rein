import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { logsDir } from '../../src/log.js';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError, UsageError } from '../../src/args.js';
import { SETTINGS_FILE_PREFIX } from '../../src/connection.js';
import { safeRead } from '../../src/fs-util.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseTeamArgs } from '../../src/team/args.js';
import { printStatus } from '../../src/team/status-view.js';
import { teamFromPersonas, validateTeam, type TeamDef } from '../../src/team/definition.js';
import { startTeam } from '../../src/team/launch.js';
import type { TeamPorts } from '../../src/team/ports.js';
import { limitHint, meterSettings, quotaNotes, setQuota, showQuota } from '../../src/team/quota.js';
import { quotaDir, readMeters } from '../../src/team/quota-files.js';
import { quotaTick } from '../../src/team/quota-watch.js';
import { addClaudeReading, addProgramReading } from '../../src/shared/quota.js';
import { updateSpend } from '../../src/spend-file.js';
import { leadArgs, memberArgs } from '../../src/team/session-args.js';
import { realPorts } from '../../src/team/ports.js';
import { turnsDir } from '../../src/team/model-calls.js';
import { fakePorts, type FakePorts, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS, NAMED_PIPES, SH, hookLine } from '../fakes/machine.js';
import { absoluteRulePath, shWord } from '../../src/claude-settings.js';
import { withoutSecretGuard } from '../fakes/secret-hooks.js';

// ADR 0013, delivery 1a: measuring and showing the quota limit, and the one place that writes it.
// The host and Claude Code are fakes; the run files and the meter folder are real.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');
const LATER = NOW.getTime() + 3_600_000;

function team(def: TeamDef, { env: extra = {}, terminal = true }: { env?: NodeJS.ProcessEnv; terminal?: boolean } = {}) {
  const base = realpathSync(tmpDir('rein-quota-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base, ...extra };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions, ...(terminal ? { ask: (() => undefined) as unknown as TeamPorts['ask'] } : {}) };
  startTeam(def, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const meter = (member: string, reading: object) => {
    const dir = quotaDir(RUN, env);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${member}.json`), JSON.stringify(reading));
  };
  return { base, cwd, env, fake, ports, run, meter };
}

const withLimit = (quota: TeamDef['quota']): TeamDef => ({ ...teamFromPersonas(['developer']), quota });
const limit = (change: string) => parseTeamArgs(['quota', ...change.split(' ')]);
const changeOf = (line: string) => {
  const args = limit(line);
  if (args.kind !== 'quota') throw new Error('not a quota command');
  return args.change;
};
const settingsOf = (args: string[]): { statusLine?: { type: string; command: string; refreshInterval: number } } => {
  const value = args[args.indexOf('--settings') + 1]!;
  return JSON.parse(value.startsWith(SETTINGS_FILE_PREFIX) ? value.slice(SETTINGS_FILE_PREFIX.length) : value);
};

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the meter in the sessions', () => {
  it('puts the meter as the status line of the lead and every member while a limit is on', () => {
    const t = team(withLimit({ limits: { '5h': 80, '7d': 60 } }));
    for (const [who, args] of [
      ['lead', leadArgs(t.run(), catalog, undefined, undefined, t.ports)],
      ['developer-01', memberArgs(t.run(), t.run().members[0]!, catalog, undefined, undefined, t.ports)],
    ] as const) {
      const line = settingsOf(args).statusLine!;
      expect(line.type).toBe('command');
      expect(line.refreshInterval).toBe(30);
      expect(line.command).toContain('quota-meter.js');
      expect(line.command).toContain(`${who} `);
      expect(line.command).toContain('5h=80,7d=60');
      expect(line.command).toContain(quotaDir(RUN, t.env));
    }
  });

  it('adds nothing without a limit: no status line, no setting, no file', () => {
    const t = team(teamFromPersonas(['developer']));
    expect(meterSettings(t.run(), 'lead', t.ports)).toBeUndefined();
    expect(JSON.stringify(settingsOf(leadArgs(t.run(), catalog, undefined, undefined, t.ports)))).not.toContain('statusLine');
    const member = memberArgs(t.run(), t.run().members[0]!, catalog, undefined, undefined, t.ports);
    expect(member.join(' ')).not.toContain('statusLine');
    expect(t.run().options.quota).toBeUndefined();
    expect(readMeters(quotaDir(RUN, t.env))).toEqual({ readings: [], problems: [] });
  });

  it('puts the guard hook, its paths and the rules on its files in every session, and denies the command only to a member', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    const flag = join(quotaDir(RUN, t.env), 'state.json');
    const lead = settingsOf(leadArgs(t.run(), catalog, undefined, undefined, t.ports)) as Record<string, any>;
    const member = settingsOf(memberArgs(t.run(), t.run().members[0]!, catalog, undefined, undefined, t.ports)) as Record<string, any>;
    for (const [settings, name] of [[lead, 'lead'], [member, 'developer-01']] as const) {
      const [{ hooks }] = settings.hooks.PostToolBatch;
      expect(hookLine(hooks[0])).toMatch(/quota-guard\.js'? /);
      expect(`${hookLine(hooks[0])} `).toContain(` ${shWord(flag)} ${name} `);
      expect(settings.env).toMatchObject({ REIN_QUOTA_FLAG: flag, REIN_QUOTA_MEMBER: name });
    }
    // Both are kept from the passwords of `.env` (ADR 0037).
    for (const settings of [lead, member]) expect(JSON.stringify(settings.hooks)).toContain('secret-guard.js');
    // The lead has no hook on its edits (ADR 0004); its deny rules are joined with ours.
    expect(withoutSecretGuard(lead.hooks.PreToolUse)).toEqual([]);
    expect(lead.permissions.deny).toContain('Bash(git push:*)');
    const dir = absoluteRulePath(quotaDir(RUN, t.env));
    // Without the rules that keep its file tools off the team's notes (ADR 0023) and the persona files (ADR 0017), off what runs at a start (ADR 0026), off the draft of a setup (ADR 0033), off rein's log (ADR 0035), and off the reading copies (ADR 0034), which every member has.
    expect(member.permissions.deny.filter((rule: string) => !/\/((memory|personas|context|preferences|review|setup|bring|logs|copies)\/\*\*|rein-memory\.mjs|memory-scripts\.json)\)$/.test(rule))).toEqual(['Bash(tmux kill-server:*)', 'PowerShell(tmux kill-server *)', 'Bash(tmux kill-session)', 'Bash(tmux kill-session -a*)', 'Bash(tmux kill-session * -a*)', 'PowerShell(tmux kill-session)', 'PowerShell(tmux kill-session -a*)', 'PowerShell(tmux kill-session * -a*)', `Bash(tmux kill-*rein-${RUN}-*)`, `Bash(tmux *rein-${RUN}-lead*)`, `PowerShell(tmux kill-*rein-${RUN}-*)`, `PowerShell(tmux *rein-${RUN}-lead*)`, `Edit(${dir}/state.json)`, `Edit(${dir}/*.json)`, `Edit(${dir}/watch/**)`, `Edit(${dir}/seen/**)`, 'Bash(rein team quota*)', 'PowerShell(rein team quota*)', `Edit(${absoluteRulePath(turnsDir(RUN, t.env))}/**)`, 'Bash(rein team calls*)', 'PowerShell(rein team calls*)']);
    expect(member.permissions.deny.join()).not.toContain('checkpoints');
    for (const tool of ['Read', 'Edit']) for (const settings of [lead, member]) expect(settings.permissions.deny).toContain(`${tool}(${absoluteRulePath(logsDir(t.env))}/**)`);
    for (const name of ['state.json', '*.json', 'watch/**', 'seen/**']) expect(lead.permissions.deny).toContain(`Edit(${dir}/${name})`);
    expect(JSON.stringify(lead.permissions.deny)).not.toContain('rein team quota');
    // The lead may close a session of the team by name: rein's own messages tell it to.
    expect(JSON.stringify(lead.permissions.deny)).not.toContain(`rein-${RUN}-`);
  });

  it('quotes paths with a space, a single quote and a command substitution in the hook command', () => {
    for (const odd of ['with space', "it's", '$(touch pwned)']) {
      const t = team(withLimit({ limits: { '5h': 80 } }), { env: { XDG_STATE_HOME: undefined } });
      const env = { ...t.env, XDG_STATE_HOME: join(t.base, odd) };
      const settings = meterSettings(t.run(), 'developer-01', { env, platform: 'linux' }) as { hooks: { PostToolBatch: [{ hooks: [{ command: string }] }] } };
      const command = settings.hooks.PostToolBatch[0].hooks[0].command;
      const out = execFileSync(SH, ['-c', `printf '%s\\n' ${command.slice(command.indexOf('quota-guard.js') + 'quota-guard.js'.length).replace(/^'/, '')}`], { cwd: t.base, encoding: 'utf8' }).split('\n');
      expect(out[0]).toContain(odd);
      expect(out[1]).toBe('developer-01');
    }
  });

  it('puts no key, address or account value in the command', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    const env = { ...t.env, ANTHROPIC_API_KEY: 'sk-fake-key-123', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' };
    const { command } = (meterSettings(t.run(), 'lead', { env }) as { statusLine: { command: string } }).statusLine;
    expect(command).toContain('quota-meter.js');
    expect(command).not.toMatch(/sk-fake|127\.0\.0\.1|ANTHROPIC/);
  });
});

describe('a team with a ceiling in dollars', () => {
  /** The record with a ceiling and gateways put in it, without the command's checks. */
  const ceiling = (t: ReturnType<typeof team>, gateways?: Record<string, { api: 'openai'; host: string }>, gateway?: string) => {
    const run = t.run();
    return {
      ...run,
      lead: { ...run.lead, ...(gateway ? { gateway } : {}) },
      options: { ...run.options, quota: { ...(run.options.quota as object), usd: 20 }, ...(gateways ? { gateways } : {}) },
    } as typeof run;
  };
  type Settings = { statusLine: { command: string }; permissions: { deny: string[] } };

  it('tells the meter to keep what a session cost, and denies the writing of those files', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    const without = meterSettings(t.run(), 'lead', t.ports) as Settings;
    const settings = meterSettings(ceiling(t), 'lead', t.ports) as Settings;
    expect(settings.statusLine.command).toBe(`${without.statusLine.command} usd`);
    const added = settings.permissions.deny.filter((rule) => !without.permissions.deny.includes(rule));
    expect(added.length).toBeGreaterThan(0);
    for (const rule of added) expect(rule).toMatch(/^Edit\(.*\/quota\/spend\/\*\*\)$/);
    expect(JSON.stringify(without)).not.toContain('spend');
  });

  it('tells the meter the language of a team in Portuguese, and only of one', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    const line = (run: ReturnType<typeof t.run>, lang: string, platform: NodeJS.Platform = 'linux') =>
      (meterSettings({ ...run, options: { ...run.options, lang } }, 'lead', { env: t.env, platform }) as Settings).statusLine.command;
    const english = line(t.run(), 'en');
    expect(line(t.run(), 'fr')).toBe(english);
    for (const lang of ['pt-BR', 'pt']) expect(line(t.run(), lang)).toBe(`${english} '' pt-BR`);
    expect(line(ceiling(t), 'pt-BR')).toBe(`${english} usd pt-BR`);
    expect(line(t.run(), 'pt-BR', 'win32')).toMatch(/ '-' 'pt-BR'$/);
  });

  it('marks a session on an OpenAI gateway as one with no price', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    const settings = meterSettings(ceiling(t, { local: { api: 'openai', host: 'http://127.0.0.1:1' } }, 'local'), 'lead', t.ports) as Settings;
    expect(settings.statusLine.command).toMatch(/ unpriced$/);
  });
});

describe('the start', () => {
  it('says the limits in force before a session opens, from a team file too', () => {
    const t = team(withLimit({ limits: { '5h': 80, '7d': 60 } }));
    expect(t.fake.info.filter((l) => l.startsWith('Quota limit'))).toEqual(['Quota limit 5h 80%, 7d 60%; margins 10,5,2; resume auto.']);
    expect(t.run().options.quota).toEqual({ limits: { '5h': 80, '7d': 60 } });
  });

  it('says it in the language of the team, and when the project has its own status line', () => {
    const base = realpathSync(tmpDir('rein-quota-pl-'));
    const cwd = join(base, 'shop');
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo project' } }));
    const env = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
    const fake = fakePorts(NOW, env);
    const { runs, sessions } = realPorts(env);
    const ports: TeamPorts = { ...fake, runs, sessions };
    startTeam({ ...withLimit({ limits: { '5h': 80 }, margins: [10, 5, 2] }), lang: 'pt-BR' }, 'team', catalog, { cwd }, ports);
    expect(quotaNotes(runs.read(RUN))).toEqual([
      'Limite de cota 5h 80%; margens 10,5,2; retomada auto.',
      'A linha de status do próprio projeto fica desligada enquanto o limite de cota estiver ligado.',
    ]);
    expect(linesOf(fake.info)).toContain('Limite de cota 5h 80%; margens 10,5,2; retomada auto.');
  });

  it('says nothing about a quota when there is none, once a limit was set before', () => {
    const before = team(withLimit({ limits: { '5h': 80 } }));
    expect(team(teamFromPersonas(['developer']), { env: { XDG_STATE_HOME: before.env.XDG_STATE_HOME } }).fake.info.join('\n')).not.toMatch(/quota limit|--limit/i);
  });

  it('refuses a team file with a quota that cannot be a limit', () => {
    for (const quota of [{ limits: { '5h': 100 } }, { limits: {} }, { limits: { '1h': 50 } }, { limits: { '5h': 80 }, margins: [1, 5, 9] }] as TeamDef['quota'][]) {
      expect(() => validateTeam(withLimit(quota), new Set(catalog.keys()))).toThrow(UsageError);
    }
  });
});

describe('quota options of the command line', () => {
  it('reads --quota, --quota-margins and --quota-resume of start', () => {
    const args = parseTeamArgs(['--members', 'developer', '--quota', '5h=80,7d=60', '--quota-margins', '10,5,2', '--quota-margins', '7d=15,8,3', '--quota-resume', 'manual']);
    expect(args).toMatchObject({ kind: 'start', quota: { limits: { '5h': 80, '7d': 60 }, margins: [10, 5, 2], windowMargins: { '7d': [15, 8, 3] }, resume: 'manual' } });
    expect(parseTeamArgs(['--members', 'developer', '--quota', '80'])).toMatchObject({ quota: { limits: { '5h': 80, '7d': 80 } } });
  });

  it('refuses a bad value, and the margins or resume with no limit', () => {
    expect(() => parseTeamArgs(['--members', 'developer', '--quota', '5h=120'])).toThrow(UsageError);
    expect(() => parseTeamArgs(['--members', 'developer', '--quota-margins', '10,5,2'])).toThrow(/--quota/);
    expect(() => parseTeamArgs(['--members', 'developer', '--quota-resume', 'auto'])).toThrow(/--quota/);
  });

  it('reads rein team quota, to show or to change', () => {
    expect(parseTeamArgs(['quota'])).toEqual({ kind: 'quota', run: undefined, change: {} });
    expect(parseTeamArgs(['quota', RUN, '--limit', '5h=70', '--margins', '10,5,2', '--margins', '7d=9,5,1', '--resume', 'manual', '--max-resumes', '1', '--max-wait-hours', '3'])).toEqual({
      kind: 'quota',
      run: RUN,
      change: { limits: { '5h': 70 }, margins: [10, 5, 2], windowMargins: { '7d': [9, 5, 1] }, resume: 'manual', maxResumes: 1, maxWaitHours: 3 },
    });
    expect(parseTeamArgs(['quota', '--limit', '7d=', '--off'])).toMatchObject({ change: { limits: { '7d': null }, off: true } });
    expect(() => parseTeamArgs(['quota', '--limit', 'x'])).toThrow(UsageError);
    expect(() => parseTeamArgs(['quota', '--resume', 'maybe'])).toThrow(UsageError);
    expect(() => parseTeamArgs(['quota', '--max-resumes', 'many'])).toThrow(UsageError);
  });
});

describe('the one place that writes options.quota', () => {
  const start = () => team(withLimit({ limits: { '5h': 80, '7d': 60 }, resume: 'manual', maxResumes: 2, maxWaitHours: 6 }));

  it('lowers a limit, raises margins and cuts the resumes, from a terminal', () => {
    const t = start();
    setQuota(t.run(), changeOf('--limit 5h=70'), t.ports);
    setQuota(t.run(), changeOf('--margins 15,8,3 --max-resumes 1 --max-wait-hours 2'), t.ports);
    expect(t.run().options.quota).toEqual({ limits: { '5h': 70, '7d': 60 }, margins: [15, 8, 3], resume: 'manual', maxResumes: 1, maxWaitHours: 2 });
  });

  it('turns the limit off from a terminal, and a limit on for a team that had none', () => {
    const t = start();
    setQuota(t.run(), { off: true }, t.ports);
    expect(t.run().options.quota).toBeUndefined();
    const none = team(teamFromPersonas(['developer']));
    setQuota(none.run(), changeOf('--limit 5h=80'), none.ports);
    expect(none.run().options.quota).toEqual({ limits: { '5h': 80 } });
    expect(none.fake.info.join('\n')).toMatch(/restart/);
  });

  const loosenings: [string, string][] = [
    ['--off', 'turning the limit off'],
    ['--limit 7d=', "taking a window's limit away"],
    ['--limit 5h=90', 'a higher limit'],
    ['--margins 3,2,1', 'smaller margins'],
    ['--resume auto', 'turning automatic resume on'],
    ['--max-resumes 5', 'more automatic resumes'],
    ['--max-wait-hours 24', 'a longer wait for a reset'],
    ['--continue', 'going on after the checkpoint or stop level'],
  ];

  it.each(loosenings)('refuses %s inside a Claude Code session and leaves the record as it was', (line, what) => {
    const t = team(withLimit({ limits: { '5h': 80, '7d': 60 }, resume: 'manual', maxResumes: 2, maxWaitHours: 6 }), { env: { CLAUDECODE: '1' } });
    const before = JSON.stringify(t.run().options.quota);
    expect(() => setQuota(t.run(), changeOf(line), t.ports)).toThrow(RefusedError);
    expect(() => setQuota(t.run(), changeOf(line), t.ports)).toThrow(what);
    expect(JSON.stringify(t.run().options.quota)).toBe(before);
  });

  it.each(loosenings)('refuses %s with no terminal to answer in', (line) => {
    const t = team(withLimit({ limits: { '5h': 80, '7d': 60 }, resume: 'manual', maxResumes: 2, maxWaitHours: 6 }), { terminal: false });
    expect(() => setQuota(t.run(), changeOf(line), t.ports)).toThrow(RefusedError);
    expect(t.run().options.quota?.limits).toEqual({ '5h': 80, '7d': 60 });
  });

  it('lets a session tighten the limit, keep it, or give a first one', () => {
    const t = team(withLimit({ limits: { '5h': 80, '7d': 60 }, resume: 'manual', maxResumes: 2 }), { env: { CLAUDECODE: '1' } });
    setQuota(t.run(), changeOf('--limit 5h=70 --max-resumes 1 --margins 12,6,2'), t.ports);
    expect(t.run().options.quota).toMatchObject({ limits: { '5h': 70, '7d': 60 }, maxResumes: 1, margins: [12, 6, 2] });
    setQuota(t.run(), changeOf('--limit 5h=70'), t.ports);
  });

  // A limit or a margin that changes drops a held level, and the next look would wake the team with no person involved.
  it.each(['--limit 5h=79', '--margins 12,6,2', '--margins 7d=12,6,2'])('refuses %s from a session while the team is held, which would free it', (line) => {
    const t = team(withLimit({ limits: { '5h': 80, '7d': 60 } }), { env: { CLAUDECODE: '1' } });
    for (const level of ['checkpoint', 'checkpointed', 'stopped'] as const) {
      t.ports.runs.update(RUN, (run) => {
        run.quotaState = { level, windows: { '5h': { level, limit: 80, margins: [10, 5, 2], pct: 79, resetsAt: LATER } } };
      });
      expect(() => setQuota(t.run(), changeOf(line), t.ports)).toThrow(RefusedError);
      expect(() => setQuota(t.run(), changeOf(line), t.ports)).toThrow('held');
    }
    expect(t.run().options.quota).toEqual({ limits: { '5h': 80, '7d': 60 } });
    // What changes neither is taken, and a person changes both.
    expect(() => setQuota(t.run(), changeOf('--max-resumes 1'), t.ports)).not.toThrow();
    delete t.env.CLAUDECODE;
    setQuota(t.run(), changeOf(line), t.ports);
    expect(JSON.stringify(t.run().options.quota)).toMatch(/79|12/);
  });

  it('refuses a change to a team that has no limit, unless it gives one', () => {
    const t = team(teamFromPersonas(['developer']));
    expect(() => setQuota(t.run(), changeOf('--max-resumes 1'), t.ports)).toThrow(UsageError);
    expect(() => setQuota(t.run(), changeOf('--off'), t.ports)).not.toThrow();
  });

  it('refuses a value that cannot be a limit, and does not write it', () => {
    const t = start();
    expect(() => setQuota(t.run(), { margins: [1, 5, 9] }, t.ports)).toThrow(UsageError);
    expect(() => setQuota(t.run(), { limits: { '5h': 5 }, margins: [10, 5, 2] }, t.ports)).toThrow(UsageError);
    expect(t.run().options.quota?.limits).toEqual({ '5h': 80, '7d': 60 });
  });
});

describe('showing the quota', () => {
  it('shows each window, its share and level, and the steps, and says when there is no reading', () => {
    const t = team(withLimit({ limits: { '5h': 80, '7d': 60 } }));
    t.fake.info.length = 0;
    showQuota(t.run(), t.ports);
    expect(linesOf(t.fake.info)).toContain('    5h  no reading yet  limit 80%');
    expect(t.fake.info.join('\n')).toContain('Levels for 5h: warning at 70%, checkpoint at 75%, stop at 78%.');
    expect(t.fake.info.join('\n')).toContain('No session has written a reading yet');

    t.meter('lead', { at: NOW.getTime(), fiveHour: { pct: 71, resetsAt: LATER }, sevenDay: { pct: 20, resetsAt: LATER } });
    t.fake.info.length = 0;
    showQuota(t.run(), t.ports);
    expect(t.fake.info.join('\n')).toMatch(/^Quota limit of team shop-team-01: warning\.\n\n    5h {2}71% used {2}limit 80% {2}warning +resets /);
    expect(t.fake.info.join('\n')).toMatch(/ {4}7d {2}20% used {2}limit 60% {2}within the limit {2}resets /);
  });

  it('says of a team without a ceiling in dollars only what it said before there was one', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    t.meter('lead', { at: NOW.getTime(), fiveHour: { pct: 44, resetsAt: LATER } });
    t.fake.info.length = 0;
    showQuota(t.run(), t.ports);
    printStatus(t.run(), t.ports);
    const said = [...quotaNotes(t.run()), ...t.fake.info].join('\n');
    expect(said).not.toMatch(/dollar|usd|\$/i);
    const settings = meterSettings(t.run(), 'lead', t.ports);
    expect(JSON.stringify(settings)).not.toMatch(/ usd\b|spend/);
  });

  it('says there is no limit for a team without one', () => {
    const t = team(teamFromPersonas(['developer']));
    t.fake.info.length = 0;
    showQuota(t.run(), t.ports);
    expect(t.fake.info).toEqual([`Team ${RUN} has no quota limit.\n\n  To set one, for example 80% of the 5-hour window:\n    rein team quota ${RUN} --limit 5h=80`]);
  });

  it('adds a line to the status of the team', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    t.meter('lead', { at: NOW.getTime(), fiveHour: { pct: 76, resetsAt: LATER } });
    t.fake.info.length = 0;
    printStatus(t.run(), t.ports);
    expect(linesOf(t.fake.info)).toContain('  quota: 5h 76/80 (checkpoint)');
    const none = team(teamFromPersonas(['developer']));
    none.fake.info.length = 0;
    printStatus(none.run(), none.ports);
    expect(none.fake.info.join('\n')).not.toMatch(/quota:/);
  });
});

describe('the limit in dollars', () => {
  /** A team with a ceiling of 20 dollars; `spend` is what the developer's one session cost so far. */
  function capped(quota: TeamDef['quota'] = { limits: {}, usd: 20 }, options: Parameters<typeof team>[1] = {}) {
    const t = team(withLimit(quota), options);
    const spend = (usd: number) => updateSpend(quotaDir(RUN, t.env), 'developer-01', (sessions) => addProgramReading(sessions, 's1', usd, true));
    const change = (line: string) => setQuota(t.run(), changeOf(line), t.ports);
    const stop = (usd: number) => {
      spend(usd);
      quotaTick(RUN, 'lead', t.ports, () => {});
      expect(t.run().quotaState?.level).toBe('stopped');
      t.fake.info.length = 0;
    };
    return { ...t, spend, change, stop };
  }

  it('starts from a team file with no window, and says that nothing is counted on a claude.ai plan', () => {
    const t = capped();
    expect(t.run().options.quota).toEqual({ limits: {}, usd: 20 });
    expect(linesOf(t.fake.info)).toContain('Quota limit $20; margins 10,5,2.');
    expect(t.fake.info.join('\n')).toContain('Nothing is counted on a claude.ai plan');
    expect(t.fake.info.join('\n')).not.toContain('list prices');
  });

  it('says what the amount is where a session is paid by use', () => {
    const t = capped();
    const run = t.run();
    const byUse = { ...run, options: { ...run.options, account: 'Anthropic API key' } } as typeof run;
    expect(quotaNotes(byUse).join('\n')).toContain('an estimate at list prices, not a bill');
    expect(quotaNotes(byUse).join('\n')).not.toContain('claude.ai plan');
  });

  it('is kept by a change of a window, and keeps the windows when it changes', () => {
    const t = capped({ limits: { '5h': 80 }, usd: 20 });
    t.change('--limit 5h=70');
    expect(t.run().options.quota).toEqual({ limits: { '5h': 70 }, usd: 20 });
    t.change('--limit usd=40.50');
    expect(t.run().options.quota).toEqual({ limits: { '5h': 70 }, usd: 40.5 });
    t.change('--limit usd=');
    expect(t.run().options.quota).toEqual({ limits: { '5h': 70 } });
  });

  it('asks for a point, not a comma, and for an amount from 1 to 100000', () => {
    expect(() => limit('--limit usd=20,50')).toThrow('"usd=20.50"');
    for (const amount of ['0.5', '100001', '20.505', '-3', '1e3']) expect(() => limit(`--limit usd=${amount}`)).toThrow(UsageError);
  });

  it('is not loosened from a session: not raised, taken away or given smaller margins', () => {
    const t = capped(undefined, { env: { CLAUDECODE: '1' } });
    t.spend(5);
    for (const [line, what] of [['--limit usd=21', 'a higher limit in dollars'], ['--limit usd=', 'turning the limit off'], ['--margins usd=8,4,1', 'smaller margins']] as const) {
      expect(() => t.change(line)).toThrow(what);
    }
    t.change('--limit usd=15');
    expect(t.run().options.quota).toEqual({ limits: {}, usd: 15 });
    const both = capped({ limits: { '5h': 80 }, usd: 20 }, { env: { CLAUDECODE: '1' } });
    expect(() => both.change('--limit usd=')).toThrow('taking the limit in dollars away');
  });

  it('takes no margins before there is a ceiling, so none wait to move its steps', () => {
    const t = capped({ limits: { '5h': 80 } }, { env: { CLAUDECODE: '1' } });
    expect(() => t.change('--margins usd=3,2,0')).toThrow('There is no limit for usd');
    expect(() => t.change('--margins 7d=3,2,0')).toThrow('There is no limit for 7d');
    expect(t.run().options.quota).toEqual({ limits: { '5h': 80 } });
    const person = capped({ limits: { '5h': 80 } });
    person.change('--limit usd=20 --margins usd=30,20,10');
    expect(person.run().options.quota).toEqual({ limits: { '5h': 80 }, usd: 20, windowMargins: { usd: [30, 20, 10] } });
  });

  it('takes no margins without a limit at the start or from a team file, and drops those of a limit taken away', () => {
    expect(() => parseTeamArgs(['--members', 'developer', '--quota', 'usd=20', '--quota-margins', '7d=30,20,10'])).toThrow('There is no limit for 7d');
    expect(() => validateTeam(withLimit({ limits: { '5h': 80 }, windowMargins: { usd: [3, 2, 0] } }), new Set(catalog.keys()))).toThrow('There is no limit for usd');
    const t = capped({ limits: { '5h': 80 }, usd: 20, windowMargins: { usd: [30, 20, 10] } });
    t.change('--limit usd=');
    expect(t.run().options.quota).toEqual({ limits: { '5h': 80 } });
  });

  it('hears why it is refused from a session that cannot write the record', () => {
    const t = capped({ limits: { '5h': 80 } });
    const readOnly = () => {
      throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
    };
    const ports = { ...t.ports, ask: undefined, runs: { ...t.ports.runs, update: readOnly } };
    expect(() => setQuota(t.run(), { off: true }, ports)).toThrow('would loosen the quota limit');
  });

  it('is not set at or under what the team has spent', () => {
    const t = capped({ limits: {}, usd: 100 });
    t.spend(19.7);
    expect(() => t.change('--limit usd=20')).toThrow('already spent $19.70: a limit of $20 stops at $19.60');
    expect(t.run().options.quota).toEqual({ limits: {}, usd: 100 });
    expect(() => t.change('--limit usd=21')).not.toThrow();
  });

  it('frees a team it holds only with a higher ceiling, and says whether the members go on', () => {
    const t = capped();
    t.stop(20);
    expect(() => t.change('--continue')).toThrow('spent $20 of the limit of $20, not below its checkpoint line ($19)');
    expect(() => t.change('--continue')).toThrow('rein team quota --limit usd=<higher> --continue');
    // Above its stop line, and still at its checkpoint line.
    t.change('--limit usd=21');
    expect(t.fake.info.join('\n')).toContain('spent $20 of $21, at or over the checkpoint line');
    t.fake.info.length = 0;
    t.change('--limit usd=40');
    expect(t.fake.info.join('\n')).toContain('the members go on now');
  });

  it('wakes a team it stopped when a person takes it away', () => {
    const t = capped();
    t.stop(20);
    t.change('--limit usd=');
    expect(t.fake.info.join('\n')).toContain('the members go on now');
    expect(t.run().quotaState).toMatchObject({ level: 'ok', wakeAt: NOW.getTime() });
  });

  it('goes on with a higher ceiling and --continue in one command', () => {
    const t = capped();
    t.stop(20);
    t.change('--limit usd=40 --continue');
    expect(t.run().quotaState).toMatchObject({ level: 'ok', wakeAt: NOW.getTime() });
  });

  it('shows the sum beside the windows in the status, with a + when some of it is not counted', () => {
    const t = capped({ limits: { '5h': 80 }, usd: 20 });
    t.meter('lead', { at: NOW.getTime(), fiveHour: { pct: 44, resetsAt: LATER } });
    t.spend(4.1);
    t.fake.info.length = 0;
    printStatus(t.run(), t.ports);
    expect(linesOf(t.fake.info)).toContain('  quota: 5h 44/80 · $4.10/$20 (within the limit)');
    updateSpend(quotaDir(RUN, t.env), 'lead', (sessions) => addProgramReading(sessions, 'local', 0, true));
    t.fake.info.length = 0;
    printStatus(t.run(), t.ports);
    expect(linesOf(t.fake.info)).toContain('  quota: 5h 44/80 · $4.10+/$20 (within the limit) · count incomplete: lead');
  });

  it('shows the steps in dollars and who is not in the sum, and asks for no reading of a window', () => {
    const t = capped();
    updateSpend(quotaDir(RUN, t.env), 'developer-01', (sessions) => addClaudeReading(sessions, 's1', 3, { window: true, priced: true }));
    t.fake.info.length = 0;
    showQuota(t.run(), t.ports);
    const said = t.fake.info.join('\n');
    expect(said).toContain('    dollars  $0 spent  limit $20  within the limit');
    expect(said).toContain('  Levels for dollars: warning at $18, checkpoint at $19, stop at $19.60.');
    expect(said).toContain('  Not in the sum: developer-01: on a claude.ai plan.');
    expect(said).toContain('  Not in the sum: lead: not measured yet');
    expect(said).not.toContain('No session has written a reading yet');
    expect(said).not.toContain('reset');
  });
});

describe('reading the meter files', () => {
  it.skipIf(!FILE_LINKS)('reads only regular files of a few bytes, and says what it ignored', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    t.meter('good', { at: NOW.getTime(), fiveHour: { pct: 10, resetsAt: LATER } });
    const dir = quotaDir(RUN, t.env);
    writeFileSync(join(dir, 'big.json'), ' '.repeat(5000));
    writeFileSync(join(dir, 'junk.json'), 'not json');
    writeFileSync(join(t.base, 'target.json'), JSON.stringify({ at: NOW.getTime(), fiveHour: { pct: 99, resetsAt: LATER } }));
    symlinkSync(join(t.base, 'target.json'), join(dir, 'link.json'));
    mkdirSync(join(dir, 'folder.json'));
    if (NAMED_PIPES) {
      execFileSync('mkfifo', [join(dir, 'pipe.json')]);
      execFileSync('mkfifo', [join(dir, 'evil\u202ename.json')]);
    }

    const { readings, problems } = readMeters(dir);
    expect(readings).toHaveLength(1);
    expect(Object.fromEntries(problems.map((p) => [p.file, p.why]))).toEqual({
      'big.json': 'too-big',
      'junk.json': 'invalid',
      'link.json': 'link',
      'folder.json': 'not-a-file',
      ...(NAMED_PIPES ? { 'pipe.json': 'not-a-file', 'evil?name.json': 'not-a-file' } : {}),
    });
  });

  it('reads nothing from a quota folder that is a link', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    const elsewhere = join(t.base, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, 'a.json'), JSON.stringify({ at: NOW.getTime() }));
    const link = join(t.base, 'quota-link');
    symlinkSync(elsewhere, link, 'junction');
    expect(readMeters(link).readings).toEqual([]);
  });

  it.skipIf(!FILE_LINKS)('safeRead refuses a link, a folder and a named pipe without waiting on it', () => {
    const base = mkdtempSync(join(realpathSync(tmpDir('rein-safe-')), 'x'));
    writeFileSync(join(base, 'f'), 'hi');
    symlinkSync(join(base, 'f'), join(base, 'l'));
    expect(safeRead(join(base, 'f'))).toEqual({ text: 'hi' });
    expect(safeRead(join(base, 'l'))).toEqual({ unreadable: 'link' });
    if (NAMED_PIPES) {
      execFileSync('mkfifo', [join(base, 'p')]);
      expect(safeRead(join(base, 'p'))).toEqual({ unreadable: 'not-a-file' });
    }
    expect(safeRead(base)).toEqual({ unreadable: 'not-a-file' });
    expect(safeRead(join(base, 'none'))).toEqual({ unreadable: 'missing' });
  });
});

describe('--continue', () => {
  const stopped = (t: ReturnType<typeof team>, pct = 79) => {
    t.meter('lead', { at: NOW.getTime(), fiveHour: { pct, resetsAt: LATER } });
    t.ports.runs.update(RUN, (r) => {
      r.quotaState = { level: 'stopped', windows: { '5h': { level: 'stopped', limit: 80, margins: [10, 5, 2], pct, resetsAt: LATER } }, since: NOW.getTime() - 1000 };
    });
  };
  const flagLevel = (t: ReturnType<typeof team>) => (JSON.parse(readFileSync(join(quotaDir(RUN, t.env), 'state.json'), 'utf8')) as { level: string }).level;

  it('refuses from the stop level while a window is not below its checkpoint line, naming it', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    stopped(t, 76);
    expect(() => setQuota(t.run(), changeOf('--continue'), t.ports)).toThrow(/5h is at 76%, not below its checkpoint line \(75%\)/);
    expect(t.run().quotaState?.level).toBe('stopped');
  });

  it('frees the stop level once the window is below the line, clears the held windows, flags and asks for a wake', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    stopped(t, 20);
    setQuota(t.run(), changeOf('--continue'), t.ports);
    expect(t.run().quotaState).toMatchObject({ level: 'ok', wakeAt: NOW.getTime() });
    expect(t.run().quotaState?.windows['5h']?.level).toBe('ok');
    expect(flagLevel(t)).toBe('ok');
    expect(t.fake.info).toContain('Team shop-team-01: the members were woken.');
  });

  it('with a higher limit in the same command, counts the new line', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    stopped(t, 76);
    setQuota(t.run(), changeOf('--limit 5h=90 --continue'), t.ports);
    expect(t.run().options.quota?.limits).toEqual({ '5h': 90 });
    expect(t.run().quotaState?.level).toBe('ok');
  });

  it('keeps the team checkpointed from the checkpoint levels, whatever the numbers, and wakes it', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    stopped(t, 79);
    t.ports.runs.update(RUN, (r) => {
      r.quotaState = { ...r.quotaState!, level: 'checkpointed' };
    });
    setQuota(t.run(), changeOf('--continue'), t.ports);
    expect(t.run().quotaState).toMatchObject({ level: 'checkpointed', wakeAt: NOW.getTime() });
    expect(flagLevel(t)).toBe('checkpointed');
  });

  it('--off frees a stopped team: the flag says ok, the state is cleared and the members are woken', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }));
    stopped(t, 79);
    setQuota(t.run(), changeOf('--off'), t.ports);
    expect(t.run().options.quota).toBeUndefined();
    expect(t.run().quotaState).toMatchObject({ level: 'ok', wakeAt: NOW.getTime() });
    expect(flagLevel(t)).toBe('ok');
  });

  it('has nothing to continue at the ok level, and a session cannot do it', () => {
    const t = team(withLimit({ limits: { '5h': 80 } }), { env: { CLAUDECODE: '1' } });
    stopped(t, 20);
    expect(() => setQuota(t.run(), changeOf('--continue'), t.ports)).toThrow(RefusedError);
    expect(t.run().quotaState?.level).toBe('stopped');
    const u = team(withLimit({ limits: { '5h': 80 } }));
    expect(() => setQuota(u.run(), changeOf('--continue'), u.ports)).toThrow(/nothing to continue/);
  });
});

describe('the line on how to set a limit', () => {
  const HINT = { say: 'This team can use up your whole plan. To set a limit:', commands: ['rein team quota --limit 5h=80'] };
  const said = (t: ReturnType<typeof team>) => linesOf(t.fake.info).filter((_line, i, lines) => lines[i + 1]?.includes('--limit 5h=80'));
  /** The run as if its lead ran in `account`. */
  const inAccount = (t: ReturnType<typeof team>, account: string | undefined) => ({ ...t.run(), options: { ...t.run().options, account } });

  it('is said once at the start of a team on a claude.ai plan, in its language', () => {
    expect(said(team(teamFromPersonas(['developer'])))).toEqual([`  ${HINT.say}`]);
    expect(said(team({ ...teamFromPersonas(['developer']), lang: 'pt-BR' }))).toEqual(['  Esta equipe pode gastar todo o seu plano. Para pôr um limite:']);
  });

  it('is not said of an account that has no plan, nor of a record that does not say', () => {
    const t = team(teamFromPersonas(['developer']));
    expect(limitHint(inAccount(t, 'claude.ai'), t.env)).toEqual(HINT);
    for (const account of ['Anthropic token', 'cloud provider', 'gateway api.acme.test:443', undefined]) expect(limitHint(inAccount(t, account), t.env)).toBeUndefined();
  });

  it('suggests a limit in dollars to a lead on an Anthropic API key, and to no profile', () => {
    const t = team(teamFromPersonas(['developer']));
    const paid = inAccount(t, 'Anthropic API key');
    expect(limitHint(paid, t.env)).toEqual({ say: 'This team spends on your API key. To set a limit:', commands: ['rein team quota --limit usd=20'] });
    expect(limitHint({ ...paid, options: { ...paid.options, lang: 'pt-BR' } }, t.env)).toEqual({ say: 'Esta equipe gasta na sua chave de API. Para pôr um limite:', commands: ['rein team quota --limit usd=20'] });
    expect(limitHint({ ...paid, options: { ...paid.options, gateway: 'work' } }, t.env)).toBeUndefined();
    setQuota(t.run(), changeOf('--limit usd=20'), t.ports);
    setQuota(t.run(), { off: true }, t.ports);
    expect(limitHint(paid, t.env)).toBeUndefined();
  });

  it('is never said again once a limit was set, by a start or by the command, even after it is turned off', () => {
    const started = team(withLimit({ limits: { '5h': 80 } }));
    expect(said(started)).toEqual([]);
    const later = team(teamFromPersonas(['developer']), { env: { XDG_STATE_HOME: started.env.XDG_STATE_HOME } });
    expect(said(later)).toEqual([]);

    const changed = team(teamFromPersonas(['developer']));
    setQuota(changed.run(), changeOf('--limit 5h=70'), changed.ports);
    setQuota(changed.run(), { off: true }, changed.ports);
    expect(limitHint(changed.run(), changed.env)).toBeUndefined();
  });

  it('turning off a limit that was never there does not count as setting one', () => {
    const t = team(teamFromPersonas(['developer']));
    setQuota(t.run(), { off: true }, t.ports);
    expect(limitHint(t.run(), t.env)).toEqual(HINT);
  });
});
