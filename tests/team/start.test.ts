import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { readBlock } from '../../src/blocks.js';
import { personaText } from '../fakes/persona-file.js';
import { claudeKey } from '../fakes/claude-key.js';
import { tmpDir } from '../fakes/tmp.js';
import { systemPrompt } from '../fakes/prompt.js';

// startTeam drives tmux directly; this file swaps it for a fake (vi.mock applies to the whole file).
const tmux = vi.hoisted(() => ({
  requireTmux: vi.fn(),
  hasSession: vi.fn(() => false),
  newDetachedSession: vi.fn(() => true),
  killSession: vi.fn(() => true),
}));
vi.mock('../../src/team/tmux.js', async (original) => ({ ...(await original<object>()), ...tmux }));
// …`claude auth status` answers a sign-in (no real claude runs)…
vi.mock('../../src/claude-cli.js', async (original) => ({ ...(await original<object>()), claudeSignedIn: () => true }));
// …and runs the lead's claude in this process; never spawn a real one.
const launch = vi.hoisted(() => vi.fn());
vi.mock('../../src/launch.js', async (original) => ({ ...(await original<object>()), launch }));

const { catalogTuning, leadArgs, createRun, memberArgs, startTeam } = await import('../../src/team/launch.js');
const { saveTeam, teamFromPersonas } = await import('../../src/team/definition.js');
const { realPorts } = await import('../../src/team/ports.js');

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

describe('startTeam', () => {
  const saved = { state: process.env.XDG_STATE_HOME, config: process.env.CLAUDE_CONFIG_DIR };
  let state: string;
  beforeEach(() => {
    state = tmpDir('rein-state-');
    process.env.XDG_STATE_HOME = state;
    process.env.CLAUDE_CONFIG_DIR = tmpDir('rein-claude-');
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, '.claude.json'), JSON.stringify({ projects: { [claudeKey('/repos/imgx')]: { hasTrustDialogAccepted: true } } }));
    // A member in yolo starts only where Claude Code's warning about it was accepted (ADR 0012, section 5).
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), '{"skipDangerousModePermissionPrompt":true}');
    // A machine with no claude, such as GitHub's, starts no team.
    vi.stubEnv('REIN_CLAUDE_BIN', process.execPath);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    process.env.XDG_STATE_HOME = saved.state;
    process.env.CLAUDE_CONFIG_DIR = saved.config;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    tmux.newDetachedSession.mockReset().mockReturnValue(true);
    tmux.killSession.mockClear();
  });

  it('undoes the start when a member tmux session already exists', () => {
    // The second member's name was taken after createRun checked it.
    tmux.newDetachedSession.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(() => startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: '/repos/imgx' })).toThrow(
      /A tmux session named rein-imgx-team-01-reviewer-01 already exists, so team imgx-team-01 was not started/,
    );
    expect(tmux.killSession).toHaveBeenCalledExactlyOnceWith('rein-imgx-team-01-tester-01');
    // No record points at a session that is not the member's.
    expect(readdirSync(join(state, 'rein', 'teams'))).toEqual([]);
  });

  it('undoes the start and rethrows when tmux fails', () => {
    const failure = new Error('tmux: server exited unexpectedly');
    tmux.newDetachedSession.mockReturnValueOnce(true).mockImplementationOnce(() => {
      throw failure;
    });
    expect(() => startTeam(teamFromPersonas(['tester', 'reviewer']), 'team', catalog, { cwd: '/repos/imgx' })).toThrow(failure);
    expect(tmux.killSession).toHaveBeenCalledExactlyOnceWith('rein-imgx-team-01-tester-01');
    // Neither the record nor the lock taken to delete it is left behind.
    expect(readdirSync(join(state, 'rein', 'teams'))).toEqual([]);
  });

  it('records the model and effort each session runs with, and launches them with it', () => {
    const def = { ...teamFromPersonas(['tuned', 'simple']), lead: { model: 'opus' }, effort: 'low' };
    const typed = structuredClone(def);
    startTeam(def, 'team', tunedCatalog(), { cwd: '/repos/imgx' });
    expect(launch).toHaveBeenCalledOnce();
    const record = JSON.parse(readFileSync(join(state, 'rein', 'teams', 'imgx-team-01.json'), 'utf8'));
    expect(record.lead).toMatchObject({ model: 'opus', effort: 'low' });
    expect(record.members.map((m: object) => ({ ...m }))).toMatchObject([
      { name: 'tuned-01', model: 'opus', effort: 'low' },
      { name: 'simple-01', effort: 'low' },
    ]);
    expect(record.members[1].model).toBeUndefined();
    // The team's explicit values only; the persona's are per session.
    expect(record.options).toMatchObject({ effort: 'low' });
    expect(record.options.model).toBeUndefined();
    // The definition is left as typed, so --save (which writes it) never holds persona defaults.
    expect(def).toEqual(typed);
    const dir = tmpDir('rein-teams-');
    expect(JSON.parse(readFileSync(saveTeam('mine', def, 'user', '/repos/imgx', dir), 'utf8'))).toEqual(typed);
  });

  it("prints the commands with each session's model and effort", () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    // A system with tmux, whatever this one is: on native Windows the lead runs in this terminal (ADR 0027, section 1).
    startTeam(teamFromPersonas(['tuned']), 'team', tunedCatalog(), { cwd: '/repos/imgx', printCmd: true }, { ...realPorts(), platform: 'linux' });
    const out = log.mock.calls.map((c) => c.join(' ')).join('\n');
    const member = out.split('\n').find((line) => line.includes('which runs:'))!;
    expect(member).toContain('--model opus --effort high');
    expect(member.match(/--model/g)).toHaveLength(1);
    // Printed from a terminal outside tmux: the lead's tmux command, then what runs in it (ADR 0027).
    expect(out).toMatch(/# lead: tmux session rein-imgx-team-01-lead-01\n.*\n#   which runs: .*--model haiku --effort max/);
  });

  it('warns once about a persona frontmatter problem', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    startTeam(teamFromPersonas(['broken', 'broken']), 'team', tunedCatalog(), { cwd: '/repos/imgx', printCmd: true });
    const warnings = error.mock.calls.map((c) => String(c[0])).filter((line) => line.includes('invalid effort'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^rein: .*broken\.md: invalid effort "turbo" \(expected low, medium, high, xhigh, max\); ignoring it$/);
  });
});

/** Personas `tuned` (opus, high), `simple` (nothing) and `broken` (an invalid effort), plus a lead. */
function tunedCatalog() {
  const root = tmpDir('rein-personas-');
  mkdirSync(join(root, 'en'));
  const write = (name: string, text: string) => writeFileSync(join(root, 'en', `${name}.md`), personaText(name, text));
  write('tuned', '---\nmodel: opus\neffort: high\n---\nTuned persona.');
  write('simple', 'Simple persona.');
  write('broken', '---\nmodel: sonnet\neffort: turbo\n---\nBroken persona.');
  write('lead', '---\nmodel: haiku\neffort: max\n---\nLead.');
  write('english', 'English only.\n\n{{CLAUDE_CODE}}');
  return loadPersonas(root, '/nonexistent');
}

describe('createRun', () => {
  const tuningOf = (persona: string, lang: string) =>
    persona === 'tuned' ? { model: lang === 'pt-BR' ? 'sonnet' : 'opus', effort: 'high' } : {};

  it("takes, field by field, the session's value, then the team's, then the persona's", () => {
    const def = {
      lead: { persona: 'tuned', effort: 'max' },
      members: [
        { name: 'tuned', persona: 'tuned', model: 'haiku' },
        { name: 'tuned', persona: 'tuned' },
        { name: 'simple', persona: 'simple' },
      ],
      model: 'opus',
    };
    const run = createRun(def, 'team', '/repos/imgx', { tuningOf, dir: tmpDir('rein-state-') });
    expect(run.lead).toMatchObject({ model: 'opus', effort: 'max' });
    expect(run.members.map(({ model, effort }) => ({ model, effort }))).toEqual([
      { model: 'haiku', effort: 'high' },
      { model: 'opus', effort: 'high' },
      { model: 'opus', effort: undefined },
    ]);
    expect(run.options).toMatchObject({ model: 'opus' });
    expect(run.options.effort).toBeUndefined();
  });

  it('uses the persona in the team language, and records nothing without tuning', () => {
    const dir = tmpDir('rein-state-');
    const pt = createRun({ ...teamFromPersonas(['tuned']), lang: 'pt-BR' }, 'team', '/repos/imgx', { tuningOf, dir });
    expect(pt.members[0]).toMatchObject({ model: 'sonnet', effort: 'high' });
    const bare = createRun(teamFromPersonas(['tuned']), 'team', '/repos/imgx', { dir });
    expect(bare.members[0]!.model).toBeUndefined();
    expect('effort' in bare.lead).toBe(false);
  });

  it('reads the persona through the catalog with catalogTuning', () => {
    expect(catalogTuning(tunedCatalog())('tuned', 'pt-BR')).toEqual({ model: 'opus', effort: 'high' });
    expect(catalogTuning(tunedCatalog())('gone', 'en')).toEqual({});
  });
});

describe('shared blocks in team sessions', () => {
  it('are in English, whatever the team language is (ADR 0016)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const run = createRun({ ...teamFromPersonas(['english']), lang: 'pt-BR' }, 'team', '/repos/imgx', {
      dir: tmpDir('rein-state-'),
    });
    const args = memberArgs(run, run.members[0]!, tunedCatalog());
    const prompt = systemPrompt(args)!;
    expect(prompt).toContain(readBlock('claude-code', 'en'));
    vi.restoreAllMocks();
  });
});

describe('launching a recorded session', () => {
  const tuned = (args: string[]) => ({ model: args[args.indexOf('--model') + 1], effort: args[args.indexOf('--effort') + 1] });

  it('uses the recorded values on resume and revival, even after the frontmatter changed', () => {
    const run = createRun(teamFromPersonas(['tuned']), 'team', '/repos/imgx', {
      tuningOf: () => ({ model: 'sonnet', effort: 'low' }),
      dir: tmpDir('rein-state-'),
    });
    // tunedCatalog() now says opus/high for `tuned` and haiku/max for the lead.
    const catalog = tunedCatalog();
    expect(tuned(memberArgs(run, run.members[0]!, catalog))).toEqual({ model: 'sonnet', effort: 'low' });
    const resumeId = 'a1b2c3d4-0000-4000-8000-000000000000';
    expect(tuned(memberArgs(run, run.members[0]!, catalog, resumeId))).toEqual({ model: 'sonnet', effort: 'low' });
    const revival = { removedAt: '2026-12-09T00:00:00Z' };
    expect(tuned(memberArgs(run, run.members[0]!, catalog, resumeId, revival))).toEqual({ model: 'sonnet', effort: 'low' });
    expect(tuned(leadArgs(run, catalog, resumeId))).toEqual({ model: 'sonnet', effort: 'low' });
  });

  it('launches a run from before persona defaults as before: the team values, no persona ones', () => {
    const run = createRun(teamFromPersonas(['tuned']), 'team', '/repos/imgx', { dir: tmpDir('rein-state-') });
    const args = memberArgs(run, run.members[0]!, tunedCatalog());
    expect(args).not.toContain('--model');
    expect(args).not.toContain('--effort');
    run.options.model = 'opus';
    expect(memberArgs(run, run.members[0]!, tunedCatalog())).toEqual(expect.arrayContaining(['--model', 'opus']));
    expect(leadArgs(run, tunedCatalog())).not.toContain('--effort');
  });
});
