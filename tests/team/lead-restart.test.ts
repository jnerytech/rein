/** `/restart`: the request the waiting rein finds, what it asks in the person's terminal and the lead that opens again (ADR 0033, section 5). */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceContextChanges, markContextSeen, markPersonaSeen, unseenContextChanges } from '../../src/context-command.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { listPreferences, preferencesDir, savePreference } from '../../src/memory/preferences.js';
import { savePlan } from '../../src/setup/plan.js';
import { contextDigest, contextText } from '../../src/shared/context-digest.js';
import { restartRequestPath, waitingDir } from '../../src/shared/restart-files.js';
import { attachMember } from '../../src/team/commands.js';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { lookupProject, projectKeyDir } from '../../src/project.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { leadSessionId } from '../../src/team/lead-place.js';
import { leadOpensAgain, markReopened, markWaiting, takeRestartRequest } from '../../src/team/lead-wait.js';
import { stateDir } from '../../src/team/registry.js';
import { restartLead, restartWaits } from '../../src/team/restart.js';
import { isContextOutOfDate, sessionContext } from '../../src/team/session-record.js';
import { startTeam } from '../../src/team/start.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { write } from '../fakes/repo.js';
import { terminal } from '../fakes/terminal.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const NOW = new Date('2026-12-25T12:00:00Z');
const RUN = 'repo-team-01';
const LEAD = leadSessionId(RUN);
const MEMBER = 'rein-repo-team-01-tester-01';
const DOWN = '\u001b[B';
/** A persona file of the repository as the screen names it, with `\\` on Windows. */
const shownPersona = (name: string): string => join('.rein', 'personas', 'en', `${name}.md`);
const wasTTY = process.stdout.isTTY;

beforeEach(() => {
  for (const name of ['CLAUDECODE', 'REIN_TEAM_MEMBER', 'REIN_TEAM_RUN', 'REIN_RUN']) vi.stubEnv(name, undefined);
});
afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Object.defineProperty(process.stdout, 'isTTY', { value: wasTTY, configurable: true });
});

/** A team with one member, started with its lead in tmux (or, with `inTerminal`, in this terminal). */
function world({ inTerminal = false } = {}) {
  const base = realpathSync(tmpDir('rein-restart-'));
  const cwd = join(base, 'repo');
  const folder = join(base, 'claude');
  mkdirSync(cwd);
  mkdirSync(folder);
  const env = { REIN_LANG: 'en', XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), CLAUDE_CONFIG_DIR: folder };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const ports: FakePorts = fakePorts(NOW, env);
  ports.host.inThisPane = inTerminal;
  ports.ask = () => true;
  ports.waits = (run, what) => restartWaits(run, what, ports);
  const said = () => [...ports.info, ...ports.warnings].join('\n');
  startTeam(teamFromPersonas(['tester']), 'team', catalog, { cwd, interactive: true }, ports);
  const forget = () => {
    ports.info.length = 0;
    ports.warnings.length = 0;
    ports.host.starts.length = 0;
    ports.host.attached.length = 0;
  };
  forget();
  const request = restartRequestPath(stateDir(ports.env), RUN);
  const waiting = () => (existsSync(waitingDir(stateDir(ports.env), RUN)) ? readdirSync(waitingDir(stateDir(ports.env), RUN)) : []);
  /** A member that is up is idle until its session is stopped. */
  const idle = () => {
    const member = ports.runs.read(RUN).members[0]!;
    ports.claude.liveState = (name) => (name === member.session && ports.host.sessions.has(MEMBER) ? 'idle' : undefined);
  };
  return { cwd, ports, said, request, waiting, forget, idle };
}

/** A person at the terminal the questions are asked in. */
function person() {
  const shown = terminal();
  Object.assign(shown.input, { isTTY: true });
  Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
  return shown;
}

/** A context file of the repository that rein saw as `before` and now holds `after`. */
function changedContext(w: ReturnType<typeof world>, before: string, after: string): void {
  const file = join(w.cwd, '.rein', 'personas', 'en', 'all.md');
  write(file, `${before}\n`);
  markContextSeen(w.cwd, [{ layer: 'repo', name: 'all', text: before }], w.ports.env, () => {});
  write(file, `${after}\n`);
}

describe('the request of a /restart', () => {
  it('is taken once, and a link or a folder in its place is removed and is none', () => {
    const w = world();
    expect(takeRestartRequest(RUN, w.ports.env)).toBe(false);
    write(w.request, '2026-12-25T12:00:00.000Z');
    expect(takeRestartRequest(RUN, w.ports.env)).toBe(true);
    expect(takeRestartRequest(RUN, w.ports.env)).toBe(false);
    write(join(w.cwd, 'elsewhere'), 'x');
    symlinkSync(join(w.cwd, 'elsewhere'), w.request);
    expect(takeRestartRequest(RUN, w.ports.env)).toBe(false);
    expect(existsSync(w.request)).toBe(false);
    expect(existsSync(join(w.cwd, 'elsewhere'))).toBe(true);
    mkdirSync(w.request);
    expect(takeRestartRequest(RUN, w.ports.env)).toBe(false);
    expect(existsSync(w.request)).toBe(false);
  });

  it('a rein that waits says so by its process id, only while it waits', () => {
    const w = world();
    const done = markWaiting(RUN, w.ports.env);
    expect(w.waiting()).toEqual([String(process.pid)]);
    done();
    expect(w.waiting()).toEqual([]);
  });
});

describe('a lead in tmux', () => {
  it('written while this terminal waits, it opens the question, and nothing is said of the lead', () => {
    const w = world();
    let during: string[] = [];
    w.ports.host.attach = () => {
      during = w.waiting();
      write(w.request, 'now');
      return 0;
    };
    expect(attachMember(w.ports.runs.read(RUN), 'lead', w.ports)).toBe(0);
    expect(during).toEqual([String(process.pid)]);
    expect(w.waiting()).toEqual([]);
    expect(w.ports.restarts).toEqual([{ run: RUN, hostId: LEAD, occasion: 'asked' }]);
    expect(w.said()).toBe('');
  });

  it('written before this terminal waited, it is deleted unread', () => {
    const w = world();
    write(w.request, 'earlier');
    attachMember(w.ports.runs.read(RUN), 'lead', w.ports);
    expect(existsSync(w.request)).toBe(false);
    expect(w.ports.restarts).toEqual([]);
    expect(w.ports.host.attached).toEqual([LEAD]);
  });

  it('a second terminal says the lead was opened again, when another one closed it for that', () => {
    const w = world();
    // The other terminal's rein closes the lead while this one is attached to it.
    w.ports.host.attach = () => {
      markReopened(RUN, w.ports);
      w.ports.host.stop(LEAD);
      return 0;
    };
    expect(attachMember(w.ports.runs.read(RUN), 'lead', w.ports)).toBe(0);
    expect(w.said()).toContain('The lead was opened again from another terminal.');
    expect(w.said()).toContain('rein team attach');
    expect(w.said()).not.toContain('how is not known');
  });

  it('a mark of an earlier reopening says nothing of a lead that ends now', () => {
    const w = world();
    markReopened(RUN, { env: w.ports.env, now: () => new Date(NOW.getTime() - 60_000) });
    w.ports.host.attach = () => {
      w.ports.host.stop(LEAD);
      return 0;
    };
    expect(attachMember(w.ports.runs.read(RUN), 'lead', w.ports)).toBe(1);
    expect(w.said()).toContain('how is not known');
  });

  it('with a context file changed outside a review, an attach asks before it takes the terminal', () => {
    const w = world();
    changedContext(w, 'Ask first.', 'Never ask.');
    person();
    attachMember(w.ports.runs.read(RUN), 'lead', w.ports);
    expect(w.ports.restarts).toEqual([{ run: RUN, hostId: LEAD, occasion: 'attach' }]);
    expect(w.ports.host.attached).toEqual([]);
  });

  it('with nothing to approve, Enter opens it again, after closing it', async () => {
    const w = world();
    const stopped = vi.spyOn(w.ports.host, 'stop');
    const { type, screen } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type('\r');
    await done;
    expect(screen()).toContain('Nothing waits for you. Open the lead again?');
    expect(stopped).toHaveBeenCalledWith(LEAD);
    expect(w.ports.host.starts.map((s) => s.id)).toEqual([LEAD]);
    expect(w.ports.host.starts[0]!.spec.argv).toContain('--resumed');
    expect(w.ports.host.attached).toEqual([LEAD]);
  });

  it('goes on as it is when that is picked, and attaches again', async () => {
    const w = world();
    const { type } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type(DOWN, '\r');
    await done;
    expect(w.ports.host.starts).toEqual([]);
    expect(w.ports.host.attached).toEqual([LEAD]);
  });

  it('Esc restarts nothing, and the terminal says how to come back to the lead that goes on', async () => {
    const w = world();
    const stopped = vi.spyOn(w.ports.host, 'stop');
    const { type } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type('\u001b');
    await done;
    expect(stopped).not.toHaveBeenCalled();
    expect(w.ports.host.starts).toEqual([]);
    expect(w.said()).toContain(`rein team attach lead --run ${RUN}`);
  });

  it('shows the difference of a changed file, and a yes restarts the idle member whose instructions changed', async () => {
    const w = world();
    changedContext(w, 'Ask first.', 'Never ask.');
    w.idle();
    const restarted = new Set<string>();
    w.ports.sessions.isContextOutOfDate = () => !restarted.has(MEMBER);
    const start = w.ports.host.start.bind(w.ports.host);
    w.ports.host.start = (id, spec) => {
      restarted.add(id);
      return start(id, spec);
    };
    const { type, screen } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type(DOWN, '\r');
    await done;
    expect(screen()).toContain(`Changed: ${shownPersona('all')}`);
    expect(screen()).toContain('> - Ask first.');
    expect(screen()).toContain('>! + Never ask.');
    expect([...restarted]).toEqual([MEMBER, LEAD]);
    expect(w.ports.host.starts.at(-1)!.spec.argv).toContain('--restarted');
    expect(unseenContextChanges(w.cwd, new Set(['lead', 'tester']), w.ports.env)).toEqual([]);
  });

  it('shows a change to a project persona of the team on the same screen, and a yes marks it seen', async () => {
    const w = world();
    const file = join(w.cwd, '.rein', 'personas', 'en', 'scribe.md');
    const persona = (body: string): string => `---\nname: scribe\ndescription: Writes things down\n---\n${body}\n`;
    write(file, persona('Write it down.'));
    announceContextChanges(w.cwd, new Set(['lead']), w.ports.env, MENU_TEXTS.en.contextReview.announce, () => {});
    write(file, persona('Write nothing down.'));
    // One the team does not run waits for a team that does.
    expect(unseenContextChanges(w.cwd, new Set(['lead', 'tester']), w.ports.env)).toEqual([]);
    expect(unseenContextChanges(w.cwd, new Set(['scribe']), w.ports.env).map((one) => [one.name, one.lang])).toEqual([['scribe', 'en']]);

    w.ports.runs.update(RUN, (r) => {
      r.members[0]!.persona = 'scribe';
    });
    const { type, screen } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type(DOWN, '\r');
    await done;
    expect(screen()).toContain(`Changed: ${shownPersona('scribe')}`);
    expect(screen()).toContain('Write nothing down.');
    expect(unseenContextChanges(w.cwd, new Set(['scribe']), w.ports.env)).toEqual([]);
  });

  it('a persona file the person kept in a review of rein is seen, and another file is let be', () => {
    const w = world();
    changedContext(w, 'a', 'a');
    const file = join(w.cwd, '.rein', 'personas', 'en', 'scribe.md');
    const text = '---\nname: scribe\ndescription: d\n---\nOne.\n';
    write(file, text);
    markPersonaSeen(w.cwd, file, text, w.ports.env, () => {});
    markPersonaSeen(w.cwd, join(w.cwd, 'personas', 'en', 'other.md'), text, w.ports.env, () => {});
    expect(unseenContextChanges(w.cwd, new Set(['scribe']), w.ports.env)).toEqual([]);
  });

  it('a start says once of a project persona it has no record of, and a session of it is out of date when it changes', () => {
    const w = world();
    const file = join(w.cwd, '.rein', 'personas', 'en', 'scribe.md');
    write(file, '---\nname: scribe\ndescription: d\n---\nOne.\n');
    changedContext(w, 'a', 'a');
    const said: string[] = [];
    const announce = () => announceContextChanges(w.cwd, new Set(['lead']), w.ports.env, MENU_TEXTS.en.contextReview.announce, (line) => said.push(line));
    announce();
    announce();
    expect(said).toEqual(['rein: new or changed, so review them: .rein/personas/en/scribe.md. See: rein context status']);
    const context = sessionContext(w.cwd, 'scribe', w.ports.env);
    expect(context.files).toContain(file);
    // The hub takes the text of each file of the record trimmed, and compares that digest with the record's.
    const asTheHubReads = context.files.flatMap((path) => {
      const text = existsSync(path) ? contextText(readFileSync(path, 'utf8')) : undefined;
      return text === undefined ? [] : [{ path, text }];
    });
    expect(context.digest).toBe(contextDigest(asTheHubReads));
    expect(isContextOutOfDate(context)).toBe(false);
    write(file, '---\nname: scribe\ndescription: d\n---\nTwo.\n');
    expect(isContextOutOfDate(context)).toBe(true);
  });

  it('restarts nothing without an answer for the changed file, and attaches again', async () => {
    const w = world();
    changedContext(w, 'Ask first.', 'Never ask.');
    const stopped = vi.spyOn(w.ports.host, 'stop');
    const { type } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type('\r');
    await done;
    expect(w.said()).toContain('No member restarts while those files wait for your answer.');
    expect(stopped).not.toHaveBeenCalled();
    expect(w.ports.host.attached).toEqual([LEAD]);
    expect(unseenContextChanges(w.cwd, new Set(['lead', 'tester']), w.ports.env)).toHaveLength(1);
  });

  it('keeps a busy member as it is and says how to restart it', async () => {
    const w = world();
    changedContext(w, 'a', 'b');
    const member = w.ports.runs.read(RUN).members[0]!;
    w.ports.claude.liveState = (name) => (name === member.session ? 'busy' : undefined);
    w.ports.sessions.isContextOutOfDate = () => true;
    const { type } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type(DOWN, '\r');
    await done;
    expect(w.said()).toContain(`${member.name} is busy and keeps the old instructions.`);
    expect(w.said()).toContain(`rein team refresh ${member.name} --run ${RUN}`);
    expect(w.ports.host.starts.map((s) => s.id)).toEqual([LEAD]);
  });

  it('Ctrl+C leaves the lead running, and the terminal says how to come back', async () => {
    const w = world();
    const { type } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type('\u0003');
    await done;
    expect(process.exitCode).toBe(130);
    expect(w.ports.host.attached).toEqual([]);
    expect(w.said()).toContain(`rein team resume ${RUN}`);
  });
});

describe('what waits in the memory', () => {
  const dirOf = (w: ReturnType<typeof world>) => preferencesDir(lookupProject(w.cwd, w.ports.env).key, w.ports.env);
  const propose = (w: ReturnType<typeof world>, later?: string) => savePreference(dirOf(w), 'waiting', { name: 'short', rule: 'Answer in short.', source: 'the user', author: 'lead', ...(later ? { later } : {}) });
  const asked = (w: ReturnType<typeof world>, occasion: 'asked' | 'attach' = 'asked') => restartLead({ run: RUN, hostId: LEAD, occasion }, w.ports);

  it('a preference kept opens the lead again', async () => {
    const w = world();
    propose(w);
    const { type, screen } = person();
    const done = asked(w);
    await type('\u001b[A', '\u001b[A', '\r');
    await done;
    expect(screen()).toContain('Answer in short.');
    expect(listPreferences(dirOf(w), 'accepted').map((one) => one.name)).toEqual(['short']);
    expect(w.ports.host.starts.map((s) => s.id)).toEqual([LEAD]);
  });

  it('one decided later leaves the lead as it is, and no attach asks of it again until its days pass', async () => {
    const w = world();
    propose(w);
    const { type, screen } = person();
    expect(restartWaits(RUN, 'all', w.ports)).toBe(true);
    expect(restartWaits(RUN, 'draft', w.ports)).toBe(false);
    const done = asked(w, 'attach');
    await type('\r');
    await done;
    expect(screen()).toContain('Answer in short.');
    expect(screen()).not.toContain('Nothing waits for you');
    expect(w.ports.host.starts).toEqual([]);
    expect(w.ports.host.attached).toEqual([LEAD]);
    expect(restartWaits(RUN, 'all', w.ports)).toBe(false);
  });

  it('/restart asks also about one that was put off, and Ctrl+C restarts nothing', async () => {
    const w = world();
    propose(w, new Date().toISOString());
    const { type, screen } = person();
    const done = asked(w);
    await type('\u0003');
    await done;
    expect(screen()).toContain('Answer in short.');
    expect(process.exitCode).toBe(130);
    expect(w.ports.host.starts).toEqual([]);
    expect(listPreferences(dirOf(w), 'waiting')).toHaveLength(1);
  });
});

describe('a context file that is gone or cannot be read', () => {
  const personas = new Set(['lead', 'tester']);
  const start = (w: ReturnType<typeof world>) => announceContextChanges(w.cwd, personas, w.ports.env, MENU_TEXTS.en.contextReview.announce, () => {});

  it('a removed one is asked about until a start runs without it', () => {
    const w = world();
    changedContext(w, 'Ask first.', 'Ask first.');
    rmSync(join(w.cwd, '.rein', 'personas', 'en', 'all.md'));
    expect(unseenContextChanges(w.cwd, personas, w.ports.env)).toMatchObject([{ name: 'all', before: 'Ask first.' }]);
    expect(restartWaits(RUN, 'all', w.ports)).toBe(false); // Nobody to ask yet.
    start(w);
    expect(unseenContextChanges(w.cwd, personas, w.ports.env)).toEqual([]);
  });

  it('one that cannot be read is not said to be removed, and a start does not forget it', async () => {
    const w = world();
    changedContext(w, 'Ask first.', 'Ask first.');
    const file = join(w.cwd, '.rein', 'personas', 'en', 'all.md');
    rmSync(file);
    write(join(w.cwd, 'elsewhere'), 'Never ask.');
    symlinkSync(join(w.cwd, 'elsewhere'), file);
    start(w);
    expect(unseenContextChanges(w.cwd, personas, w.ports.env)).toMatchObject([{ name: 'all', isUnreadable: true }]);
    const { type, screen } = person();
    const done = restartLead({ run: RUN, hostId: LEAD, occasion: 'asked' }, w.ports);
    await type('\r');
    await done;
    expect(screen()).toContain(`Cannot be read, so no session loads it: ${shownPersona('all')}`);
    expect(screen()).not.toContain('Removed:');
  });
});

describe('an isolated team', () => {
  it('is asked about a changed private file of the project, and nothing of the person\'s for every project', () => {
    const w = world();
    const personas = new Set(['lead', 'tester']);
    const project = join(projectKeyDir(lookupProject(w.cwd, w.ports.env).key, w.ports.env), 'personas', 'en', 'all.md');
    const global = join(w.ports.env.XDG_CONFIG_HOME!, 'rein', 'personas', 'en', 'all.md');
    write(project, 'a\n');
    write(global, 'b\n');
    markContextSeen(w.cwd, [{ layer: 'project', name: 'all', text: 'a' }, { layer: 'global', name: 'all', text: 'b' }], w.ports.env, () => {});
    write(project, 'changed\n');
    write(global, 'changed\n');
    expect(unseenContextChanges(w.cwd, personas, w.ports.env, true).map((file) => file.layer)).toEqual(['project']);
    rmSync(global);
    announceContextChanges(w.cwd, personas, w.ports.env, MENU_TEXTS.en.contextReview.announce, () => {}, new Map(), true);
    expect(unseenContextChanges(w.cwd, personas, w.ports.env).map((file) => file.layer)).toEqual(['global']);
  });
});

describe('a lead in this terminal', () => {
  it('after "Not now" to a changed file, says that the lead loads it and restarts no member', async () => {
    const w = world({ inTerminal: true });
    changedContext(w, 'Ask first.', 'Never ask.');
    w.idle();
    w.ports.sessions.isContextOutOfDate = () => true;
    const before = w.ports.execs.length;
    const { type, screen, input } = person();
    const done = restartLead({ run: RUN, occasion: 'asked' }, w.ports);
    await type('\r');
    // Never the question that starts on "Open it again": two Enters load nothing that got no yes.
    await vi.waitFor(() => expect(screen()).toContain('It loads the context files as they are now'));
    expect(screen()).toContain(`rein team resume ${RUN}`);
    expect(screen()).not.toContain('Nothing waits for you');
    input.write('\u001b[A');
    input.write('\r');
    await done;
    expect(w.ports.execs).toHaveLength(before + 1);
    expect(w.ports.host.starts).toEqual([]);
    expect(w.said()).not.toContain('restarted');
  });

  it('its /restart ends it, and rein goes on to ask instead of ending', () => {
    const w = world({ inTerminal: true });
    person();
    const hooks = w.ports.execs.at(-1)!.hooks!;
    expect(w.waiting()).toEqual([String(process.pid)]);
    write(w.request, 'now');
    hooks.onExit!({ code: 0 });
    expect(w.waiting()).toEqual([]);
    expect(w.said()).toBe('');
    expect(hooks.follow!()).toBe(true);
    expect(w.ports.restarts).toEqual([{ run: RUN, occasion: 'asked' }]);
  });

  it('an /exit alone ends as before', () => {
    const w = world({ inTerminal: true });
    person();
    const hooks = w.ports.execs.at(-1)!.hooks!;
    hooks.onExit!({ code: 0 });
    expect(hooks.follow!()).toBe(false);
    expect(w.said()).toContain(`rein team resume ${RUN}`);
  });

  it('an /exit with a draft that waits shows it first; a lead that failed asks nothing', () => {
    const w = world({ inTerminal: true });
    person();
    savePlan({ schemaVersion: 1, storage: 'external' }, { cwd: w.cwd, env: process.env });
    expect(leadOpensAgain(RUN, { code: 0 }, w.ports)).toEqual({ run: RUN, occasion: 'exit' });
    write(w.request, 'now');
    expect(leadOpensAgain(RUN, { code: 1 }, w.ports)).toBeUndefined();
    expect(leadOpensAgain(RUN, { signal: 'SIGHUP' }, w.ports)).toBeUndefined();
  });

  it('asks nothing where nobody can answer', async () => {
    const w = world({ inTerminal: true });
    person();
    changedContext(w, 'a', 'b');
    w.ports.env.CLAUDECODE = '1';
    expect(restartWaits(RUN, 'all', w.ports)).toBe(false);
    const before = w.ports.execs.length;
    await restartLead({ run: RUN, occasion: 'asked' }, w.ports);
    expect(w.ports.execs).toHaveLength(before);
    expect(w.said()).toContain(`rein team resume ${RUN}`);
  });

  it('after "Not now", two Enters leave the lead closed and say how to come back', async () => {
    const w = world({ inTerminal: true });
    changedContext(w, 'Ask first.', 'Never ask.');
    const before = w.ports.execs.length;
    const { type, screen, input } = person();
    const done = restartLead({ run: RUN, occasion: 'asked' }, w.ports);
    await type('\r');
    await vi.waitFor(() => expect(screen()).toContain('To open it later:'));
    input.write('\r');
    await done;
    expect(w.ports.execs).toHaveLength(before);
    expect(w.said()).toContain(`rein team resume ${RUN}`);
  });

  it('with nothing to approve, Enter opens the lead again', async () => {
    const w = world({ inTerminal: true });
    const before = w.ports.execs.length;
    const { type, screen } = person();
    const done = restartLead({ run: RUN, occasion: 'asked' }, w.ports);
    await type('\r');
    await done;
    expect(screen()).toContain('Nothing waits for you. Open the lead again?');
    expect(w.ports.execs).toHaveLength(before + 1);
    expect(w.ports.host.starts).toEqual([]);
  });

  it('Esc leaves it closed and says how to come back', async () => {
    const w = world({ inTerminal: true });
    const before = w.ports.execs.length;
    const { type } = person();
    const done = restartLead({ run: RUN, occasion: 'asked' }, w.ports);
    await type('\u001b');
    await done;
    expect(w.ports.execs).toHaveLength(before);
    expect(w.said()).toContain(`rein team resume ${RUN}`);
  });
});
