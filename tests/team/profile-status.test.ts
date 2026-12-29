import { afterEach, describe, expect, it, vi } from 'vitest';
import { profileLabel, sessionCostKnown } from '../../src/shared/run-record.js';
import { quotaLevel, normalizeQuota, type QuotaReading } from '../../src/shared/quota.js';
import { printList, printStatus } from '../../src/team/status-view.js';
import { quotaStatus } from '../../src/team/quota.js';
import { runDir, sessionNameFor, tmuxNameFor, writeRun, type TeamRun } from '../../src/team/registry.js';
import { fakePorts, linesOf } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

// ADR 0018, items 8 and 9: what `rein team status` and `rein team list` say of a session's profile, and how the
// quota limit (ADR 0013) reads a team whose members use more than one account or a gateway.

const RUN = 'proj-team-01';
const KEY = 'sk-fake-key-for-the-test-0123456789';
const NOW = new Date('2026-12-11T12:00:00Z');

function run(lang = 'en'): TeamRun {
  const member = (name: string, gateway?: string) => ({
    name,
    persona: 'developer',
    session: sessionNameFor(RUN, name),
    host: { kind: 'tmux', id: tmuxNameFor(RUN, name) },
    addedAt: '2026-12-11T00:00:00Z', autocompact: 'off',
    ...(gateway ? { gateway } : {}),
  });
  return {
    schemaVersion: 7,
    run: RUN,
    team: 'team',
    cwd: '/work/proj',
    startedAt: '2026-12-11T00:00:00Z',
    lead: { persona: 'lead', autocompact: 'off', session: sessionNameFor(RUN, 'lead'), gateway: 'empresa-a' },
    members: [member('developer-01', 'empresa-b'), member('developer-02')],
    options: {
      lang,
      permission: 'yolo', workDir: runDir(RUN),
      gateway: 'empresa-a',
      gateways: { 'empresa-a': { host: 'https://gateway.example.com:443' }, 'empresa-b': { host: 'http://127.0.0.1:4000' } },
    },
    stoppedAt: null,
  };
}

afterEach(() => vi.unstubAllEnvs());

describe('the profile label', () => {
  it('is the name and the host, and keeps from the host only its own characters', () => {
    const r = run();
    expect(profileLabel(r, 'empresa-a')).toBe('empresa-a (gateway.example.com:443)');
    expect(profileLabel(r, undefined)).toBeUndefined();
    // Not recorded: the name alone.
    expect(profileLabel(r, 'other')).toBe('other');
    const odd = { options: { gateways: { x: { host: 'https://user:pw@evil.example/path?k=1\u001b[31m' } } } } as unknown as TeamRun;
    expect(profileLabel(odd, 'x')).toBe('x (evil.example)');
  });
});

describe('status', () => {
  it('names the team profile in the header and each session profile in its line; a session with none has a dash', () => {
    const ports = fakePorts(NOW);
    printStatus(run(), ports);
    const text = ports.info.join('\n');
    expect(text).toContain('  profile empresa-a (gateway.example.com:443)');
    expect(linesOf(ports.info).find((l) => l.includes('lead') && l.includes(sessionNameFor(RUN, 'lead')))).toContain('empresa-a (gateway.example.com:443)');
    expect(linesOf(ports.info).find((l) => l.includes('developer-01'))).toContain('empresa-b (127.0.0.1:4000)');
    expect(linesOf(ports.info).find((l) => l.includes('developer-02'))).toMatch(/ – /);
    expect(text).not.toContain('https://');
    expect(text).not.toContain(KEY);
  });

  it('says it in Portuguese for a Portuguese team', () => {
    const ports = fakePorts(NOW);
    printStatus(run('pt-BR'), ports);
    expect(ports.info.join('\n')).toContain('  perfil empresa-a (gateway.example.com:443)');
  });

  it('is as it was for a team with no profile', () => {
    const plain = run();
    delete plain.options.gateway;
    delete plain.options.gateways;
    delete plain.lead.gateway;
    for (const m of plain.members) delete m.gateway;
    const ports = fakePorts(NOW);
    printStatus(plain, ports);
    expect(ports.info.join('\n')).not.toMatch(/profile|perfil|–/);
  });
});

describe('list', () => {
  it('adds the team profile to a running team', () => {
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-profile-state-'));
    const ports = fakePorts(NOW);
    ports.claude.liveStates = () => new Map([[sessionNameFor(RUN, 'lead'), 'idle']]);
    writeRun(run());
    printList(undefined, '/work/proj', ports);
    const line = linesOf(ports.info).find((l) => l.includes(RUN));
    expect(line).toContain('profile: empresa-a (gateway.example.com:443)');
    expect(ports.info.join('\n')).not.toContain(KEY);
  });
});

describe('the quota with more than one account', () => {
  const NOW_MS = NOW.getTime();
  const LATER = NOW_MS + 3_600_000;
  const reading = (fiveHour?: number, sevenDay?: number): QuotaReading => ({
    at: NOW_MS,
    ...(fiveHour !== undefined ? { fiveHour: { pct: fiveHour, resetsAt: LATER } } : {}),
    ...(sevenDay !== undefined ? { sevenDay: { pct: sevenDay, resetsAt: LATER + 1 } } : {}),
  });
  const options = normalizeQuota({ limits: { '5h': 80 } });

  it('stops at the first account that reaches the level, the second one here', () => {
    const state = quotaLevel(options, [reading(20), reading(78)], NOW_MS);
    expect(state.level).toBe('stopped');
    expect(state.windows['5h']?.pct).toBe(78);
    // The same in the other order of the files.
    expect(quotaLevel(options, [reading(78), reading(20)], NOW_MS).level).toBe('stopped');
  });

  it('measures a team of gateway profiles by nothing: no window, no reading, level ok', () => {
    const state = quotaLevel(options, [{ at: NOW_MS, costUsd: 3.2 }, { at: NOW_MS, costUsd: 1 }], NOW_MS);
    expect(state.level).toBe('ok');
    expect(state.windows['5h']?.pct).toBeUndefined();
  });

  it('ignores a gateway member in a mixed team: only the claude.ai account counts', () => {
    const state = quotaLevel(options, [{ at: NOW_MS, costUsd: 9 }, reading(76)], NOW_MS);
    expect(state.level).toBe('checkpoint');
    expect(state.windows['5h']?.pct).toBe(76);
  });

  it('shows a dash for a team with only gateway profiles in the status line', () => {
    const r = { ...run(), options: { ...run().options, quota: { limits: { '5h': 80 } } } } as TeamRun;
    vi.stubEnv('XDG_STATE_HOME', tmpDir('rein-profile-quota-'));
    const ports = fakePorts(NOW);
    expect(quotaStatus(r, ports)).toHaveProperty('piped', 'quota: 5h –/80 (not measured yet)');
    // For a person, the missing reading is said once.
    expect(quotaStatus(r, ports)).toHaveProperty('shown', 'Quota limit: 5h, no reading yet (limit 80%).');
  });
});

describe('sessionCostKnown (ADR 0019, section 9)', () => {
  const of = (api: unknown) => ({ options: { gateways: { nim: { host: 'https://gw.example.com:443', api } } } }) as never;

  it('is false only for the exact value openai, and true for no profile, an older record or anything else', () => {
    expect(sessionCostKnown(of('openai'), 'nim')).toBe(false);
    for (const value of ['anthropic', 1, {}, 'OpenAI', 'openai\u001b[31m', undefined]) expect(sessionCostKnown(of(value), 'nim'), String(value)).toBe(true);
    expect(sessionCostKnown(of('openai'), undefined)).toBe(true);
    expect(sessionCostKnown(of('openai'), 'other')).toBe(true);
    expect(sessionCostKnown({ options: {} } as never, 'nim')).toBe(true);
  });
});
