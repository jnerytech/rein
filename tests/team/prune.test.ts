import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MULTISELECT_INSTRUCTIONS } from '@clack/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsageError } from '../../src/args.js';
import { projectKey } from '../../src/context.js';
import { wordKeyHints } from '../../src/prompts.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { projectKeyDir } from '../../src/project.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { realPorts } from '../../src/team/ports.js';
import { prune, pruneCandidates, pruneRuns } from '../../src/team/prune.js';
import { boardPath, deleteRun, fsRunStore, listRuns, readRun, runDir, RUN_SCHEMA_VERSION, stateDir, withRunLock, writeRun, type TeamRun } from '../../src/team/registry.js';
import { renderBoard } from '../../src/templates.js';
import { sh, write } from '../fakes/repo.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { fakeMemberArgv } from '../fakes/fake-host.js';
import { leadSessionId } from '../../src/team/lead-place.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS } from '../fakes/machine.js';
import { claimNewRun } from '../fakes/claim-run.js';

interface Asked {
  message: string;
  options?: { value: unknown; label?: string; hint?: string; disabled?: boolean }[];
  initialValues?: unknown[];
}

const asked: Asked[] = [];
let answers: unknown[] = [];
const CANCEL = Symbol('cancel');

vi.mock('@clack/prompts', () => {
  const answer = (prompt: Asked) => {
    asked.push(prompt);
    return Promise.resolve(answers.length ? answers.shift() : CANCEL);
  };
  return { outro: () => {}, isCancel: (value: unknown) => value === CANCEL, multiselect: answer, confirm: answer, SELECT_INSTRUCTIONS: [], MULTISELECT_INSTRUCTIONS: [], unicodeOr: (unicode: string) => unicode };
});

const CWD = '/repos/imgx';
const NOW = new Date('2026-12-10T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

/** The question as `rein team prune` asks it in English, with these teams and no dead session. */
const question = (teams: string[]): string => {
  const one = teams.length === 1;
  return [
    one ? '1 team to delete for good:' : `${teams.length} teams to delete for good:`,
    '',
    ...teams.map((team) => `  ${team}`),
    '',
    `After this, no version of rein can resume ${one ? 'it' : 'them'}.`,
    'Kept: specs, team notes, conversations, safe copies, archived task boards.',
    'A team with work that is not merged or not committed is not deleted.',
    '',
    one ? 'Delete this team?' : `Delete these ${teams.length} teams?`,
  ].join('\n');
};

/** What is said after a deletion, as a pipe gets it. */
const copies = (team: string): string =>
  [
    'Team notes and safe copies stay.',
    '',
    '  rein team resume no longer works for a deleted team.',
    '',
    '  To see the safe copies of a deleted team:',
    `    git for-each-ref refs/rein/paused/${team}`,
    '',
    '  To bring a file back from one:',
    '    git restore --source=<reference> -- <file>',
  ].join('\n');

/** Three runs here (stopped 3 d ago, resumable 5 h ago, running 1 h ago) and one in another folder. */
function machine(): FakePorts {
  const ports = fakePorts(NOW);
  const add = (cwd: string, name: string, change: (r: TeamRun) => void): TeamRun => {
    const run = claimNewRun(teamFromPersonas(['tester', 'reviewer']), name, cwd, {}, ports);
    return ports.runs.update(run.run, change).run;
  };
  add(CWD, 'old', (r) => {
    r.startedAt = hoursAgo(100);
    r.stoppedAt = hoursAgo(72);
  });
  add(CWD, 'crashed', (r) => {
    r.startedAt = hoursAgo(30);
    r.resumedAt = hoursAgo(5);
  });
  const running = add(CWD, 'live', (r) => {
    r.startedAt = hoursAgo(1);
  });
  ports.host.start(running.members[0]!.host.id, { argv: fakeMemberArgv(running.run, running.members[0]!.name), cwd: CWD, env: {} } as never);
  add('/repos/other', 'elsewhere', (r) => {
    r.startedAt = hoursAgo(200);
    r.stoppedAt = hoursAgo(190);
  });
  return ports;
}

beforeEach(() => {
  asked.length = 0;
  answers = [];
});

describe('rein team prune', () => {
  it("lists only this folder's runs, least recently active first, with state, age and members", () => {
    const entries = pruneCandidates(CWD, machine());
    expect(entries.map((e) => [e.run.run, e.state])).toEqual([
      ['imgx-old-01', 'stopped'],
      ['imgx-crashed-01', 'resumable'],
      ['imgx-live-01', 'running'],
    ]);
  });

  it("this folder is the run's folder, or one above or below it, as for resume", () => {
    const ports = machine();
    claimNewRun(teamFromPersonas(['tester']), 'sub', `${CWD}/packages/web`, {}, ports);
    claimNewRun(teamFromPersonas(['tester']), 'twin', `${CWD}-2`, {}, ports);
    expect(pruneCandidates(`${CWD}/src`, ports).map((e) => e.run.run)).toEqual(['imgx-old-01', 'imgx-crashed-01', 'imgx-live-01']);
    expect(pruneCandidates(CWD, ports).map((e) => e.run.run)).toContain('web-sub-01');
    expect(pruneCandidates(CWD, ports).map((e) => e.run.run)).not.toContain('imgx-2-twin-01');
  });

  it("takes a run by its team's name, in this folder only", async () => {
    const ports = machine();
    const prune1 = (name: string) => prune({ runs: [name], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports });
    expect(await prune1('old')).toEqual(['imgx-old-01']);
    // The run of another folder keeps to its own name.
    await expect(prune1('elsewhere')).rejects.toThrow(/team of runs in other folders[^]*--run other-elsewhere-01/);
    expect(ports.runs.records.has('other-elsewhere-01')).toBe(true);
  });

  it('a run whose lock another rein holds is kept, with a warning', async () => {
    const ports = machine();
    ports.runs.busy.add('imgx-old-01');
    const deleted = await prune({ runs: ['imgx-old-01', 'imgx-crashed-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports });
    expect(deleted).toEqual(['imgx-crashed-01']);
    expect(ports.warnings).toEqual(['rein: imgx-old-01 is busy (another rein holds its lock); try again']);
    expect(ports.runs.records.has('imgx-old-01')).toBe(true);
  });

  it('reads the open sessions once for all runs, and asks each member\'s host once', () => {
    const ports = machine();
    const readStates = vi.spyOn(ports.claude, 'liveStates');
    const readState = vi.spyOn(ports.claude, 'liveState');
    const probe = vi.spyOn(ports.host, 'probe');
    const old = ports.runs.read('imgx-old-01');
    ports.host.start(old.members[1]!.host.id, { argv: fakeMemberArgv(old.run, old.members[1]!.name), cwd: CWD, env: {} } as never);
    ports.host.sessions.get(old.members[1]!.host.id)!.state = 'exited';
    probe.mockClear();

    const entries = pruneCandidates(CWD, ports);
    expect(entries[0]!.dead).toEqual([old.members[1]!.host.id]);
    expect(readStates).toHaveBeenCalledTimes(1);
    expect(readState).not.toHaveBeenCalled();
    // The stopped run is not running, so every member is probed to see which are dead: once each.
    const probed = probe.mock.calls.map(([id]) => id);
    expect(probed.filter((id) => id === old.members[1]!.host.id)).toHaveLength(1);
    expect(new Set(probed).size).toBe(probed.length);
  });

  it('a stopped run whose lead is still open counts as running', () => {
    const ports = machine();
    ports.claude.live.set(ports.runs.read('imgx-old-01').lead.session, 'idle');
    expect(pruneCandidates(CWD, ports)[0]!.state).toBe('running');
  });

  it('the picker disables running runs, marks none, and deletes what was picked after confirming', async () => {
    const ports = machine();
    answers = [['imgx-old-01', 'imgx-crashed-01'], true];
    const deleted = await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports });

    const [picker, confirmation] = asked;
    expect(picker!.initialValues).toEqual([]);
    expect(picker!.options).toEqual([
      { value: 'imgx-old-01', label: 'imgx-old-01 · stopped · 3 d ago', hint: '2 members', disabled: false },
      { value: 'imgx-crashed-01', label: 'imgx-crashed-01 · resumable · 5 h ago', hint: '2 members', disabled: false },
      { value: 'imgx-live-01', label: 'imgx-live-01 · running · 1 h ago', hint: 'rein team stop imgx-live-01 first', disabled: true },
    ]);
    expect(confirmation!.message).toBe(question(['imgx-old-01      /repos/imgx', 'imgx-crashed-01  /repos/imgx']));
    expect(deleted).toEqual(['imgx-old-01', 'imgx-crashed-01']);
    expect(ports.info).toEqual(['Deleted team imgx-old-01.', 'Deleted team imgx-crashed-01.', copies('<run>')]);
    expect([...ports.runs.records.keys()].sort()).toEqual(['imgx-live-01', 'other-elsewhere-01']);
    expect(ports.host.sessions.size).toBe(1);
  });

  it("speaks Portuguese: the question in the command's language, each run's lines in its team's", async () => {
    const ports = machine();
    for (const run of ['imgx-old-01', 'imgx-crashed-01']) {
      ports.runs.update(run, (r) => {
        r.options.lang = 'pt-BR';
      });
    }
    answers = [['imgx-old-01'], true];
    await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports, texts: MENU_TEXTS['pt-BR'] });

    const [picker, confirmation] = asked;
    expect(picker!.message).toBe('Equipes a apagar (espaço marca, enter confirma)');
    expect(picker!.options!.map((o) => o.hint)).toEqual(['2 membros', '2 membros', 'antes, rein team stop imgx-live-01']);
    expect(confirmation!.message).toContain('\nApagar esta equipe?');
    expect(ports.info).toEqual(['Equipe imgx-old-01 apagada.', expect.stringMatching(/^As notas da equipe e as cópias de segurança ficam\.\n[^]*\n    git for-each-ref refs\/rein\/paused\/imgx-old-01\n/)]);

    await prune({ runs: ['imgx-crashed-01'], all: false, yes: false, dryRun: true }, { cwd: CWD, interactive: false, ports });
    expect(ports.info.at(-1)).toMatch(/^Apagaria imgx-crashed-01 · .* · retomável · /);
  });

  it.each([
    [5, '   rein 0.56.0 can still resume it'],
    [1, ''],
  ])('says before it asks which team of record version %i a rein can still resume', async (schemaVersion, note) => {
    const ports = machine();
    ports.runs.put({ ...ports.runs.read('imgx-old-01'), schemaVersion, older: true } as TeamRun);
    answers = [false];
    await prune({ runs: ['imgx-old-01'], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports });
    expect(asked[0]!.message).toBe(question([`imgx-old-01  /repos/imgx${note}`]));
  });

  it('declining the confirmation deletes nothing', async () => {
    const ports = machine();
    answers = [['imgx-old-01'], false];
    expect(await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports })).toEqual([]);
    expect(ports.runs.removed).toEqual([]);
  });

  it('shows no "Esc: back" under its list, whatever a menu left there', async () => {
    wordKeyHints(MENU_TEXTS.en, true);
    answers = [[]];
    await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports: machine() });
    expect(MULTISELECT_INSTRUCTIONS.join(' ')).toContain('confirm');
    expect(MULTISELECT_INSTRUCTIONS.join(' ')).not.toContain('Esc');
  });

  it('a folder without runs says so', async () => {
    const ports = machine();
    expect(await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: '/repos/empty', interactive: true, ports })).toEqual([]);
    expect(ports.info).toEqual(['No team to delete in this folder.']);
    expect(asked).toEqual([]);
  });

  it('named runs: --yes deletes without asking; without a terminal --yes is required', async () => {
    const ports = machine();
    await expect(prune({ runs: ['imgx-old-01'], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: false, ports })).rejects.toThrow(
      'not a terminal: add --yes to delete without asking',
    );
    expect(ports.runs.removed).toEqual([]);
    expect(await prune({ runs: ['imgx-old-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).toEqual(['imgx-old-01']);
    expect(await prune({ runs: ['imgx-crashed-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: true, ports })).toEqual(['imgx-crashed-01']);
    expect(asked).toEqual([]);
  });

  it('named runs: an id that is a path, or not a run id, is refused before anything is read', async () => {
    const ports = machine();
    const read = vi.spyOn(ports.runs, 'read');
    for (const id of ['../x', '../../victim-01', '/abs', '/abs-01', 'a/b', 'a/b-01', 'a\\b-01', '..', '-01']) {
      await expect(prune({ runs: [id], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).rejects.toThrow(UsageError);
    }
    expect(read).not.toHaveBeenCalled();
    expect(ports.runs.removed).toEqual([]);
  });

  it('says in a dry run that a run whose project folder is not found is skipped', async () => {
    const ports = machine();
    ports.folderExists = (path) => path !== CWD;
    await prune({ runs: ['imgx-old-01'], all: false, yes: false, dryRun: true }, { cwd: CWD, interactive: false, ports });
    expect(ports.info).toEqual([`imgx-old-01 is skipped: the project folder ${CWD} is not found, and its disk may only be away; rein team prune --discard imgx-old-01 deletes it, with work that is not merged`]);
    expect(ports.runs.removed).toEqual([]);
  });

  it('a record that names another run is refused by name and kept by the picker', async () => {
    const ports = machine();
    const victim = ports.runs.read('imgx-old-01');
    ports.runs.records.set('imgx-evil-01', { ...victim, startedAt: hoursAgo(500) }); // imgx-evil-01.json says "imgx-old-01".
    await expect(prune({ runs: ['imgx-evil-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).rejects.toThrow(
      'The record of team run "imgx-evil-01" names another run ("imgx-old-01"); not deleted.',
    );
    expect(ports.runs.removed).toEqual([]);
  });

  it('a stopped run with a member still up counts as running', () => {
    const ports = machine();
    ports.host.start(ports.runs.read('imgx-old-01').members[1]!.host.id, { argv: fakeMemberArgv('imgx-old-01', ports.runs.read('imgx-old-01').members[1]!.name), cwd: CWD, env: {} } as never);
    expect(pruneCandidates(CWD, ports)[0]!.state).toBe('running');
  });

  it('a run that came up after it was picked is kept, checked under its lock', async () => {
    const ports = machine();
    answers = [['imgx-old-01', 'imgx-crashed-01'], true];
    const remove = ports.runs.remove.bind(ports.runs);
    vi.spyOn(ports.runs, 'remove').mockImplementation((id, opts) => {
      if (id === 'imgx-old-01') ports.claude.live.set(ports.runs.read(id).lead.session, 'idle'); // Resumed meanwhile.
      return remove(id, opts);
    });
    expect(await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports })).toEqual(['imgx-crashed-01']);
    expect(ports.warnings).toEqual(['rein: imgx-old-01 is running: rein team stop imgx-old-01 first; kept']);
    expect(ports.runs.records.has('imgx-old-01')).toBe(true);
  });

  it('one run that cannot be deleted is reported and the others still are', async () => {
    const ports = machine();
    answers = [['imgx-old-01', 'imgx-crashed-01'], true];
    const remove = ports.runs.remove.bind(ports.runs);
    vi.spyOn(ports.runs, 'remove').mockImplementation((id, opts) => {
      if (id === 'imgx-old-01') throw new SyntaxError('Unexpected end of JSON input');
      return remove(id, opts);
    });
    expect(await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports })).toEqual(['imgx-crashed-01']);
    expect(ports.warnings).toEqual(['rein: imgx-old-01 kept: Unexpected end of JSON input']);
  });

  it('named runs: refuses a running one and an unknown one, deleting nothing', async () => {
    const ports = machine();
    const run = (runs: string[]) => prune({ runs, all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports });
    await expect(run(['imgx-old-01', 'imgx-live-01'])).rejects.toThrow('imgx-live-01 is running: rein team stop imgx-live-01 first');
    await expect(run(['nope'])).rejects.toThrow(UsageError);
    expect(ports.runs.removed).toEqual([]);
  });

  it('named runs: one of another folder is deleted, its folder shown in the confirmation', async () => {
    const ports = machine();
    answers = [true];
    const deleted = await prune({ runs: ['other-elsewhere-01'], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports });
    expect(deleted).toEqual(['other-elsewhere-01']);
    expect(asked[0]!.message).toContain('  other-elsewhere-01  /repos/other\n');
  });

  it('--all: every folder, oldest first, each with its folder (home as ~)', async () => {
    const ports = machine();
    answers = [[]];
    await prune({ runs: [], all: true, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports, home: '/repos' });
    expect(asked[0]!.options!.map((o) => [o.label, o.hint])).toEqual([
      [`other-elsewhere-01 · ${join('~', 'other')} · stopped · 7 d ago`, '2 members'],
      [`imgx-old-01 · ${join('~', 'imgx')} · stopped · 3 d ago`, '2 members'],
      [`imgx-crashed-01 · ${join('~', 'imgx')} · resumable · 5 h ago`, '2 members'],
      [`imgx-live-01 · ${join('~', 'imgx')} · running · 1 h ago`, 'rein team stop imgx-live-01 first'],
    ]);
    expect(ports.info).toEqual(['Nothing deleted.']);
    expect(asked).toHaveLength(1);
  });

  it('--dry-run only says what it would delete, named or not, in a terminal or not', async () => {
    const ports = machine();
    await prune({ runs: ['imgx-old-01'], all: false, yes: false, dryRun: true }, { cwd: CWD, interactive: false, ports, home: '/repos' });
    expect(ports.info).toEqual([`Would delete imgx-old-01 · ${join('~', 'imgx')} · stopped · 3 d ago`]);
    ports.info.length = 0;
    await prune({ runs: [], all: false, yes: false, dryRun: true }, { cwd: CWD, interactive: false, ports });
    expect(ports.info).toEqual(['Would delete imgx-old-01 · stopped · 3 d ago', 'Would delete imgx-crashed-01 · resumable · 5 h ago', 'imgx-live-01 is running: skipped']);
    ports.info.length = 0;
    await prune({ runs: [], all: true, yes: false, dryRun: true }, { cwd: CWD, interactive: false, ports, home: '/repos' });
    expect(ports.info[0]).toBe(`Would delete other-elsewhere-01 · ${join('~', 'other')} · stopped · 7 d ago`);
    expect(ports.info).toHaveLength(4);
    expect(ports.runs.removed).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('without a terminal it needs the runs named', async () => {
    await expect(prune({ runs: [], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports: machine() })).rejects.toThrow(
      /Name them: rein team prune <run>/,
    );
  });
});

describe('rein team prune: a doubtful tmux read keeps the session running', () => {
  // A read that gives no command (a tmux blip, not a look-alike) must not downgrade a live session to absent,
  // or a team at work would be offered for deletion. Only a command that was read and is not ours counts as none.
  it('a running member whose command cannot be read keeps its team running', () => {
    const ports = machine();
    ports.host.blindRead.add(ports.runs.read('imgx-live-01').members[0]!.host.id);
    const entry = pruneCandidates(CWD, ports).find((e) => e.run.run === 'imgx-live-01');
    expect(entry!.state).toBe('running');
  });

  it('a running lead whose command cannot be read keeps its team running', () => {
    const ports = machine();
    ports.host.inThisPane = false;
    const old = ports.runs.read('imgx-old-01');
    const leadId = leadSessionId(old.run);
    ports.host.start(leadId, { argv: ['/usr/bin/node', '/opt/rein/cli.js', 'team', 'lead-session', old.run], cwd: CWD, env: {} } as never);
    ports.host.blindRead.add(leadId);
    const entry = pruneCandidates(CWD, ports).find((e) => e.run.run === 'imgx-old-01');
    expect(entry!.state).toBe('running');
  });

  it('a running member whose command is read and is not ours counts as a look-alike, not running', () => {
    const ports = machine();
    const live = ports.runs.read('imgx-live-01');
    ports.host.sessions.get(live.members[0]!.host.id)!.spec.argv = ['vim', 'notes.txt'];
    const entry = pruneCandidates(CWD, ports).find((e) => e.run.run === 'imgx-live-01');
    expect(entry!.state).not.toBe('running');
    expect(ports.warnings.some((w) => w.includes(live.members[0]!.name))).toBe(true);
  });

  // A session opened with no command (tmux new -s <name>, a plain shell) reads as [], not undefined: the most
  // common look-alike, and it must not keep a team running - only a failed read (undefined) does.
  it('a session with the member\'s name but no command (a plain shell) is a look-alike, not running', () => {
    const ports = machine();
    const live = ports.runs.read('imgx-live-01');
    ports.host.sessions.get(live.members[0]!.host.id)!.spec.argv = [];
    const entry = pruneCandidates(CWD, ports).find((e) => e.run.run === 'imgx-live-01');
    expect(entry!.state).not.toBe('running');
  });

  it('a session with the lead\'s name but no command (a plain shell) is a look-alike, not running', () => {
    const ports = machine();
    ports.host.inThisPane = false;
    const old = ports.runs.read('imgx-old-01');
    ports.host.start(leadSessionId(old.run), { argv: [], cwd: CWD, env: {} } as never);
    const entry = pruneCandidates(CWD, ports).find((e) => e.run.run === 'imgx-old-01');
    expect(entry!.state).not.toBe('running');
  });
});

describe('rein team prune: sessions whose program exited', () => {
  /** imgx-crashed-01 with both members' programs exited, their tmux panes kept by remain-on-exit. */
  function crashedWithDeadPanes(): { ports: FakePorts; ids: string[] } {
    const ports = machine();
    const members = ports.runs.read('imgx-crashed-01').members;
    for (const m of members) {
      ports.host.start(m.host.id, { argv: fakeMemberArgv('imgx-crashed-01', m.name), cwd: CWD, env: {} } as never);
      ports.host.exit(m.host.id);
    }
    return { ports, ids: members.map((m) => m.host.id) };
  }

  it('do not make a run running; the picker and the confirmation say they close with it', async () => {
    const { ports, ids } = crashedWithDeadPanes();
    answers = [['imgx-crashed-01'], true];
    const deleted = await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports });
    expect(asked[0]!.options![1]).toMatchObject({ label: 'imgx-crashed-01 · resumable · 5 h ago · 2 dead sessions', disabled: false });
    expect(asked[1]!.message).toContain('\nrein also closes 2 tmux sessions whose programs have exited.\n');
    expect(deleted).toEqual(['imgx-crashed-01']);
    expect(ports.host.sessions.has(ids[0]!) || ports.host.sessions.has(ids[1]!)).toBe(false);
    expect(ports.info).toEqual([`Deleted team imgx-crashed-01 and closed ${ids.join(', ')}.`, copies('imgx-crashed-01')]);
    expect(ports.host.sessions.size).toBe(1); // imgx-live-01's running member is untouched.
  });

  it('a session started again under the same name before it is closed is not killed, and the run still goes', async () => {
    const { ports, ids } = crashedWithDeadPanes();
    const stopIfExited = ports.host.stopIfExited.bind(ports.host);
    vi.spyOn(ports.host, 'stopIfExited').mockImplementation((id) => {
      if (id === ids[1]) ports.host.sessions.get(id)!.state = 'running'; // A resume took the name between probe and close.
      return stopIfExited(id);
    });
    expect(await prune({ runs: ['imgx-crashed-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).toEqual(['imgx-crashed-01']);
    expect(ports.host.probe(ids[1]!)).toBe('running');
    expect(ports.info).toEqual([`Deleted team imgx-crashed-01 and closed ${ids[0]}.`, copies('imgx-crashed-01')]);
    expect(ports.warnings).toEqual([`rein: could not close ${ids[1]} (close it with fake stop ${ids[1]})`]);
  });

  it('a host that cannot close only exited sessions closes nothing, and says how to', async () => {
    const { ports, ids } = crashedWithDeadPanes();
    Object.assign(ports.host, { stopIfExited: undefined });
    const stop = vi.spyOn(ports.host, 'stop');
    expect(await prune({ runs: ['imgx-crashed-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).toEqual(['imgx-crashed-01']);
    expect(stop).not.toHaveBeenCalled();
    expect(ports.info).toEqual(['Deleted team imgx-crashed-01.', copies('imgx-crashed-01')]);
    expect(ports.warnings).toEqual(ids.map((id) => `rein: could not close ${id} (close it with fake stop ${id})`));
  });

  it('removed members count on purpose: a live one blocks, a dead one is closed', async () => {
    const { ports, ids } = crashedWithDeadPanes();
    ports.runs.update('imgx-crashed-01', (r) => {
      r.members[0]!.removedAt = hoursAgo(6);
    });
    ports.host.sessions.get(ids[0]!)!.state = 'running';
    expect(pruneCandidates(CWD, ports).find((e) => e.run.run === 'imgx-crashed-01')!.state).toBe('running');
    ports.host.exit(ids[0]!);
    expect(await prune({ runs: ['imgx-crashed-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).toEqual(['imgx-crashed-01']);
    expect(ports.info).toEqual([`Deleted team imgx-crashed-01 and closed ${ids.join(', ')}.`, copies('imgx-crashed-01')]);
  });

  it('--dry-run names the sessions it would close, and closes none', async () => {
    const { ports, ids } = crashedWithDeadPanes();
    await prune({ runs: ['imgx-crashed-01'], all: false, yes: false, dryRun: true }, { cwd: CWD, interactive: false, ports, home: '/repos' });
    expect(ports.info).toEqual([`Would delete imgx-crashed-01 · ${join('~', 'imgx')} · resumable · 5 h ago · 2 dead sessions, closing ${ids.join(', ')}`]);
    expect(ports.host.sessions.size).toBe(3);
  });

  it('one member whose program runs still blocks the run, and nothing is closed', async () => {
    const { ports, ids } = crashedWithDeadPanes();
    ports.host.sessions.get(ids[1]!)!.state = 'running';
    await expect(prune({ runs: ['imgx-crashed-01'], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).rejects.toThrow(
      'imgx-crashed-01 is running: rein team stop imgx-crashed-01 first',
    );
    expect(ports.host.probe(ids[0]!)).toBe('exited');
    expect(ports.runs.removed).toEqual([]);
  });

  it('a dead session that runs again before the lock is taken keeps the run and every session', async () => {
    const { ports, ids } = crashedWithDeadPanes();
    answers = [['imgx-crashed-01'], true];
    const remove = ports.runs.remove.bind(ports.runs);
    vi.spyOn(ports.runs, 'remove').mockImplementation((id, opts) => {
      ports.host.sessions.get(ids[1]!)!.state = 'running'; // Resumed meanwhile.
      return remove(id, opts);
    });
    expect(await prune({ runs: [], all: false, yes: false, dryRun: false }, { cwd: CWD, interactive: true, ports })).toEqual([]);
    expect(ports.warnings).toEqual(['rein: imgx-crashed-01 is running: rein team stop imgx-crashed-01 first; kept']);
    expect(ports.host.probe(ids[0]!)).toBe('exited');
    expect(ports.host.probe(ids[1]!)).toBe('running');
    expect(ports.runs.records.has('imgx-crashed-01')).toBe(true);
  });
});

/** The real ports, over runs whose project is a fake path. */
const diskPorts = () => ({ ...realPorts(), folderExists: () => true });

describe("rein team prune on disk: rein's files go, Claude Code's stay", () => {
  let home: string;
  beforeEach(() => {
    home = tmpDir('rein-prune-');
    vi.stubEnv('XDG_STATE_HOME', join(home, 'state'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'claude'));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('the store refuses a busy lock with force: false, and overrides it by default (a failed start)', () => {
    const dir = stateDir();
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, fakePorts(NOW));
    writeRun(run, dir);
    writeFileSync(join(dir, `${run.run}.lock`), String(process.pid)); // Held by a live rein.
    const store = fsRunStore({ dir, timeoutMs: 20 });
    expect(() => store.remove(run.run, { force: false })).toThrow(/is busy/);
    expect(existsSync(join(dir, `${run.run}.json`))).toBe(true);
    store.remove(run.run);
    expect(existsSync(join(dir, `${run.run}.json`))).toBe(false);
  });

  it('the registry refuses an id that leaves its folder, even past prune (deleteRun, readRun, withRunLock)', () => {
    const dir = stateDir();
    const victim = join(home, 'victim');
    mkdirSync(victim, { recursive: true });
    writeFileSync(join(victim, 'precious.txt'), 'x');
    writeFileSync(join(home, 'victim.json'), '{}');
    mkdirSync(dir, { recursive: true });
    for (const id of ['../../../victim', '../x', '/abs', 'a/b', '.', '..', '']) {
      expect(() => deleteRun(id, dir)).toThrow(/Invalid team run id/);
      expect(() => readRun(id, dir)).toThrow(/Invalid team run id/);
      expect(() => withRunLock(id, () => 0, { dir })).toThrow(/Invalid team run id/);
    }
    expect(readFileSync(join(victim, 'precious.txt'), 'utf8')).toBe('x');
    expect(existsSync(join(home, 'victim.json'))).toBe(true);
  });

  it('old run ids with a leading dot, spaces or accents are still read and pruned', async () => {
    const dir = stateDir();
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, fakePorts(NOW));
    run.stoppedAt = NOW.toISOString();
    const ids = ['.dotfiles-team-01', 'My Project-team-01', 'projeção-team-01'];
    for (const id of ids) writeRun({ ...run, run: id }, dir);
    for (const id of ids) expect(readRun(id, dir).run).toBe(id);
    expect(await prune({ runs: ids, all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports: diskPorts() })).toEqual(ids);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a record whose run is not its file name is not listed, so the picker cannot reach another run', () => {
    const dir = stateDir();
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, fakePorts(NOW));
    writeRun(run, dir);
    writeFileSync(join(dir, 'imgx-evil-01.json'), JSON.stringify(run));
    expect(listRuns(dir).map((r) => r.run)).toEqual([run.run]);
    expect(() => fsRunStore({ dir }).remove('imgx-evil-01', { force: false, keepIf: () => false })).toThrow(/names another run/);
    expect(existsSync(join(dir, `${run.run}.json`))).toBe(true);
  });

  it('keeps a record that a newer rein wrote, --discard included, and says why', async () => {
    const dir = stateDir();
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, fakePorts(NOW));
    run.stoppedAt = NOW.toISOString();
    writeRun(run, dir);
    const file = join(dir, `${run.run}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), schemaVersion: RUN_SCHEMA_VERSION + 1 }));
    const ports = realPorts();
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const discard of [false, true]) {
      expect(await prune({ runs: [run.run], all: false, yes: true, dryRun: false, discard }, { cwd: CWD, interactive: false, ports })).toEqual([]);
      expect(await prune({ runs: [run.run], all: false, yes: true, dryRun: true, discard }, { cwd: CWD, interactive: false, ports })).toEqual([]);
    }
    expect(existsSync(file)).toBe(true);
    const said = [...warn.mock.calls, ...log.mock.calls].map((c) => String(c[0]));
    expect(said.filter((l) => l.includes(`${run.run} was written by a newer rein`))).toHaveLength(4);
    expect(said.join('\n')).not.toContain('Would delete');
    warn.mockRestore();
    log.mockRestore();
  });

  it('deletes <run>.json, <run>/ and <run>.lock and nothing of Claude Code', async () => {
    const ports = diskPorts();
    const dir = stateDir();
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, fakePorts(NOW));
    run.stoppedAt = NOW.toISOString();
    writeRun(run, dir);
    const keep = 'imgx-team-02';
    writeRun({ ...run, run: keep }, dir);
    mkdirSync(join(dir, run.run, 'sessions'), { recursive: true });
    writeFileSync(join(dir, run.run, 'sessions', `${run.members[0]!.session}.json`), '{}');
    writeFileSync(join(dir, `${run.run}.lock`), '999999999'); // Left by a rein that died.

    // Claude Code's own files for the run's sessions: a transcript, its title and the config.
    const claude = join(home, 'claude');
    const project = join(claude, 'projects', '-repos-imgx');
    mkdirSync(project, { recursive: true });
    const transcript = join(project, 'abc.jsonl');
    const lines = `${JSON.stringify({ type: 'custom-title', customTitle: run.members[0]!.session, sessionId: 'abc' })}\n`;
    writeFileSync(transcript, lines);
    writeFileSync(join(claude, '.claude.json'), '{"projects":{"/repos/imgx":{"hasTrustDialogAccepted":true}}}');
    const before = readdirSync(claude, { recursive: true }).sort();

    expect(await prune({ runs: [run.run], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports })).toEqual([run.run]);

    expect(readdirSync(dir).sort()).toEqual([`${keep}.json`]);
    expect(existsSync(join(dir, `${run.run}.lock`))).toBe(false);
    expect(readdirSync(claude, { recursive: true }).sort()).toEqual(before);
    expect(readFileSync(transcript, 'utf8')).toBe(lines);
    expect(readFileSync(join(claude, '.claude.json'), 'utf8')).toContain('hasTrustDialogAccepted');
  });
});

describe('rein team prune: the run folder in the repository', () => {
  /** A stopped run whose board lives at `workDir` (made by `folder`), in a repository of its own. */
  function withBoard(folder: (root: string, run: string) => string, stopped = true) {
    const root = tmpDir('rein-prune-repo-');
    const ports = fakePorts(NOW);
    const run = claimNewRun(teamFromPersonas(['tester']), 'team', CWD, {}, ports);
    const workDir = folder(root, run.run);
    ports.runs.update(run.run, (r) => {
      if (stopped) r.stoppedAt = NOW.toISOString();
      r.options.workDir = workDir;
    });
    const go = () => prune({ runs: [run.run], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports });
    return { root, ports, run: run.run, workDir, go };
  }

  it('deletes <root>/.rein/runs/<run> with the run, and leaves the rest of .rein/ alone', async () => {
    const { root, run, workDir, ports, go } = withBoard((r, id) => join(r, '.rein', 'runs', id));
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(workDir, 'board.md'), 'x');
    mkdirSync(join(root, '.rein', 'adr'), { recursive: true });
    writeFileSync(join(root, '.rein', 'adr', '0001-a.md'), 'adr');
    writeFileSync(join(root, '.rein', 'runs', '.gitignore'), '*\n');

    expect(await go()).toEqual([run]);
    expect(existsSync(workDir)).toBe(false);
    expect(readFileSync(join(root, '.rein', 'adr', '0001-a.md'), 'utf8')).toBe('adr');
    expect(existsSync(join(root, '.rein', 'runs', '.gitignore'))).toBe(true);
    expect(ports.warnings.filter((w) => w.includes('left'))).toEqual([]);
  });

  it('does nothing about a folder when the run\'s is the one next to its record, or it is already gone', async () => {
    const none = withBoard(() => '');
    none.ports.runs.update(none.run, (r) => {
      r.options.workDir = runDir(r.run, none.ports.env);
    });
    expect(await none.go()).toEqual([none.run]);
    const gone = withBoard((r, id) => join(r, '.rein', 'runs', id));
    expect(await gone.go()).toEqual([gone.run]);
    expect(gone.ports.warnings.filter((w) => w.includes('left'))).toEqual([]);
  });

  it('leaves a folder that is not exactly <root>/.rein/runs/<run>, says which and why, and still deletes the run', async () => {
    const elsewhere = withBoard((r) => join(r, 'important'));
    mkdirSync(elsewhere.workDir, { recursive: true });
    writeFileSync(join(elsewhere.workDir, 'keep.md'), 'mine');
    expect(await elsewhere.go()).toEqual([elsewhere.run]);
    expect(readFileSync(join(elsewhere.workDir, 'keep.md'), 'utf8')).toBe('mine');
    expect(elsewhere.ports.warnings).toContain(`rein: left ${elsewhere.workDir} in place: it is not <project>/.rein/runs/${elsewhere.run}`);

    const other = withBoard((r) => join(r, '.rein', 'runs', 'someone-else-01'));
    mkdirSync(other.workDir, { recursive: true });
    expect(await other.go()).toEqual([other.run]);
    expect(existsSync(other.workDir)).toBe(true);

    const relative = withBoard(() => join('.rein', 'runs', 'x'));
    expect(await relative.go()).toEqual([relative.run]);
    expect(relative.ports.warnings.some((w) => w.includes('left'))).toBe(true);
  });

  it('leaves the folder when .rein or .rein/runs is a link out of the project', async () => {
    const outside = tmpDir('rein-prune-out-');
    const linked = withBoard((r, id) => {
      mkdirSync(join(outside, 'runs', id), { recursive: true });
      writeFileSync(join(outside, 'runs', id, 'board.md'), 'x');
      symlinkSync(outside, join(r, '.rein'), 'junction');
      return join(r, '.rein', 'runs', id);
    });
    expect(await linked.go()).toEqual([linked.run]);
    expect(existsSync(join(outside, 'runs', linked.run, 'board.md'))).toBe(true);
    expect(linked.ports.warnings.some((w) => w.includes(`left ${linked.workDir} in place:`))).toBe(true);
  });

  it('keeps the folder with a run that is kept', async () => {
    const { run, workDir, ports } = withBoard((r, id) => join(r, '.rein', 'runs', id), false);
    mkdirSync(workDir, { recursive: true });
    ports.host.start(ports.runs.read(run)!.members[0]!.host.id, { argv: fakeMemberArgv(run, ports.runs.read(run)!.members[0]!.name), cwd: CWD, env: {} } as never);
    expect(await prune({ runs: [run], all: false, yes: true, dryRun: false }, { cwd: CWD, interactive: false, ports }).catch(() => [])).toEqual([]);
    expect(existsSync(workDir)).toBe(true);
  });
});

describe('rein team prune: the board is archived', () => {
  /** A stopped run of a git project, whose pm changed the board. */
  function stoppedRun(mode: 'repo' | 'external' = 'repo', boardMode: 'run' | 'project' = 'run') {
    const base = realpathSync(tmpDir('rein-prune-board-'));
    const root = join(base, 'shop');
    mkdirSync(root);
    sh(root, 'init', '--quiet');
    write(join(root, '.rein', 'config.json'), JSON.stringify({ storage: mode, board: boardMode }));
    const env = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state') };
    const ports = fakePorts(NOW, env);
    const claimed = claimNewRun(teamFromPersonas(['pm']), 'team', root, {}, ports);
    const run = ports.runs.update(claimed.run, (r) => {
      r.stoppedAt = NOW.toISOString();
    }).run;
    const board = boardPath(run, env);
    write(board, 'T-01 done\n');
    const keyDir = projectKeyDir(projectKey(root), env);
    const go = (discard = false) => pruneRuns([ports.runs.read(run.run)], ports, { discard });
    return { base, root, env, ports, run, board, keyDir, go };
  }

  it("leaves the project's board alone: it is not the run's", () => {
    const { root, board, run, ports, go } = stoppedRun('repo', 'project');
    expect(board).toBe(join(root, '.rein', 'board', 'board.md'));
    expect(go()).toEqual([run.run]);
    expect(readFileSync(board, 'utf8')).toBe('T-01 done\n');
    expect(existsSync(join(root, '.rein', 'boards'))).toBe(false);
    expect(ports.info.join('\n')).not.toContain('Archived');
  });

  it('copies it to .rein/boards/<run>.md, which git does not see, and says where', () => {
    const { root, run, ports, go } = stoppedRun();
    expect(go()).toEqual([run.run]);
    const archive = join(root, '.rein', 'boards', `${run.run}.md`);
    expect(readFileSync(archive, 'utf8')).toBe('T-01 done\n');
    expect(readFileSync(join(root, '.rein', 'boards', '.gitignore'), 'utf8')).toContain('\n*\n');
    expect(ports.info).toContain(`Archived the board of ${run.run} in ${archive}.`);
    expect(existsSync(join(root, '.rein', 'runs', run.run))).toBe(false);
  });

  it('moves it from the state folder to the private folder in external mode, in the team\'s language', () => {
    const { run, ports, keyDir, go } = stoppedRun('external');
    ports.runs.update(run.run, (r) => {
      r.options.lang = 'pt-BR';
    });
    go();
    const archive = join(keyDir, 'boards', `${run.run}.md`);
    expect(readFileSync(archive, 'utf8')).toBe('T-01 done\n');
    expect(ports.info).toContain(`Board de ${run.run} arquivado em ${archive}.`);
  });

  it('never writes over an archive: a run id is used again', () => {
    const { root, run, go } = stoppedRun();
    write(join(root, '.rein', 'boards', `${run.run}.md`), 'the first one');
    go();
    expect(readFileSync(join(root, '.rein', 'boards', `${run.run}.md`), 'utf8')).toBe('the first one');
    expect(readFileSync(join(root, '.rein', 'boards', `${run.run}.2.md`), 'utf8')).toBe('T-01 done\n');
  });

  it('keeps none with --discard, nor of a board nobody changed', () => {
    const discarded = stoppedRun();
    expect(discarded.go(true)).toEqual([discarded.run.run]);
    expect(existsSync(join(discarded.root, '.rein', 'boards'))).toBe(false);

    const untouched = stoppedRun();
    write(untouched.board, renderBoard(untouched.root, 'en', untouched.run.run, untouched.run.startedAt).text);
    expect(untouched.go()).toEqual([untouched.run.run]);
    expect(existsSync(join(untouched.root, '.rein', 'boards'))).toBe(false);
    expect(untouched.ports.info.join('\n')).not.toContain('Archived');
  });

  it('keeps the run when the board cannot be archived, and says why', () => {
    const { base, root, board, ports, go } = stoppedRun();
    mkdirSync(join(base, 'elsewhere'));
    symlinkSync(join(base, 'elsewhere'), join(root, '.rein', 'boards'), 'junction');
    expect(go()).toEqual([]);
    expect(readFileSync(board, 'utf8')).toBe('T-01 done\n');
    expect(ports.warnings.join('\n')).toContain('symbolic link');
    expect(readdirSync(join(base, 'elsewhere'))).toEqual([]);
  });

  it.skipIf(!FILE_LINKS)('does not copy a board that is a link', () => {
    const { base, root, board, run, go } = stoppedRun();
    write(join(base, 'secret'), 'secret');
    rmSync(board);
    symlinkSync(join(base, 'secret'), board);
    expect(go()).toEqual([run.run]);
    expect(existsSync(join(root, '.rein', 'boards'))).toBe(false);
  });

  it('keeps a run whose project folder is not found, and makes nothing there', () => {
    const { root, run, keyDir, ports, go } = stoppedRun('external');
    ports.folderExists = existsSync;
    rmSync(root, { recursive: true });
    expect(go()).toEqual([]);
    expect(ports.warnings).toEqual([
      `rein: ${run.run} kept: the project folder ${root} is not found, and its disk may only be away; rein team prune --discard ${run.run} deletes it, with work that is not merged`,
    ]);
    expect(go(true)).toEqual([run.run]);
    expect(existsSync(join(keyDir, 'boards'))).toBe(false);
    expect(existsSync(root)).toBe(false);
  });
});
