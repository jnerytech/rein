import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RefusedError } from '../../src/args.js';
import { SNAPSHOT_FLAG } from '../../src/claude-cli.js';
import { projectKey } from '../../src/context.js';
import { reinConfigDir } from '../../src/locations.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { removeMember } from '../../src/team/commands.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { addMember, refreshMembers, runMemberSession, startTeam, type RefreshOptions } from '../../src/team/launch.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { stateDir, withRunLock } from '../../src/team/registry.js';
import { fakePorts, type FakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';
import { systemPrompt } from '../fakes/prompt.js';
import { viewOfMember } from '../../src/team/lead-place.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const RUN = 'shop-team-01';
const NOW = new Date('2026-12-11T12:00:00Z');

/**
 * A started team in a real folder, with its records and context on disk and everything else faked.
 * Its members are idle, each with a saved conversation, and stopping a session closes its Claude.
 */
function team(personas: string[] = ['developer'], lang = 'en') {
  const base = realpathSync(tmpDir('rein-refresh-'));
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const fake: FakePorts = fakePorts(NOW, env);
  const { runs, sessions } = realPorts(env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam({ ...teamFromPersonas(personas), lang }, 'team', catalog, { cwd }, ports);
  const run = () => ports.runs.read(RUN);
  const session = (name: string) => run().members.find((m) => m.name === name)!.session;
  const id = (name: string) => run().members.find((m) => m.name === name)!.host!.id;
  for (const { name } of run().members) {
    fake.claude.live.set(session(name), 'idle');
    fake.claude.save(cwd, session(name), `conversation-of-${name}`, NOW);
  }
  const stop = fake.host.stop.bind(fake.host);
  fake.host.stop = (hostId) => {
    const member = run().members.find((m) => m.host!.id === hostId);
    if (member) fake.claude.live.delete(member.session);
    return stop(hostId);
  };
  fake.info.length = 0;
  fake.execs.length = 0;
  fake.host.starts.length = 0;
  const context = join(reinConfigDir(env), 'projects', projectKey(cwd), 'personas', 'en');
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(context, file)), { recursive: true });
    writeFileSync(join(context, file), text);
  };
  const refresh = (names: string[], opts: RefreshOptions = {}) => refreshMembers(run(), names, opts, catalog, ports);
  const started = () => fake.host.starts.map((s) => s.id);
  return { cwd, env, fake, ports, run, session, id, context, write, refresh, started };
}

/** A refusal of these exact words; it also carries what the terminal shows. */
const refusal = (message: string) => expect.objectContaining({ constructor: RefusedError, message });

describe('rein team refresh', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('restarts an idle member with its own conversation, the new prompt and a first message that says why', () => {
    const { cwd, fake, ports, run, session, id, context, write, refresh } = team();
    write('developer.md', 'Always run the linter.');

    refresh(['developer-01']);
    expect(fake.info).toEqual(['1 member restarted with the current context.\n\n    developer-01  its conversation goes on']);
    expect(fake.host.starts).toHaveLength(1);
    const { spec } = fake.host.starts[0]!;
    expect(fake.host.starts[0]!.id).toBe(id('developer-01'));
    expect(spec.cwd).toBe(cwd);
    expect(spec.view).toEqual(viewOfMember('en'));
    expect(spec.argv.slice(2)).toEqual(['team', 'member', RUN, 'developer-01', '--refreshed']);

    // What that command then runs.
    runMemberSession(run().run, 'developer-01', catalog, { refreshed: true }, ports);
    const { args } = fake.execs[0]!;
    expect(args[args.indexOf('--resume') + 1]).toBe('conversation-of-developer-01');
    expect(args[args.indexOf(SNAPSHOT_FLAG) + 1]).toBe('off');
    expect(args).toContain(session('developer-01'));
    expect(systemPrompt(args)).toContain('Always run the linter.');
    expect(args.at(-1)).toBe(
      "rein restarted your session with the team's current settings and project context " +
        `(context files in it now: ${join(context, 'developer.md')}). Your earlier conversation is above. ` +
        'Do not continue earlier work on your own: wait for work.',
    );
  });

  it('tells the member in English, whatever the language of the team is (ADR 0016)', () => {
    const { fake, ports, refresh } = team(['developer'], 'pt-BR');
    refresh(['developer']);
    runMemberSession(RUN, 'developer-01', catalog, { refreshed: true }, ports);
    expect(fake.execs[0]!.args.at(-1)).toBe(
      'rein restarted your session with the team\'s current settings and project context. ' +
        'Your earlier conversation is above. Do not continue earlier work on your own: wait for work.',
    );
  });

  it('says what became of each member in the language of the team', () => {
    const t = team(['developer', 'reviewer', 'tester'], 'pt-BR');
    t.fake.claude.saved.splice(t.fake.claude.saved.findIndex((saved) => saved.name === t.session('reviewer-01')), 1);
    t.fake.host.stop(t.id('tester-01'));
    t.refresh(['developer-01', 'reviewer-01', 'tester-01']);
    expect(t.fake.info).toEqual([
      'Reiniciando os membros ociosos…',
      [
        '2 membros reiniciados com o contexto atual.',
        '',
        '    developer-01  a conversa dele continua',
        '    reviewer-01   conversa nova: ele nunca tinha gravado uma',
        '    tester-01     não está rodando: pega o contexto atual quando abrir',
        '',
        '  Para iniciar os que não estão rodando:',
        `    rein team resume ${RUN}`,
      ].join('\n'),
    ]);
  });

  it('introduces itself, instead, when it never saved a conversation', () => {
    const { fake, ports, refresh } = team();
    fake.claude.saved.length = 0;
    refresh(['developer-01']);
    expect(fake.info).toEqual(['1 member restarted with the current context.\n\n    developer-01  a new conversation: it had never saved one']);
    runMemberSession(RUN, 'developer-01', catalog, { refreshed: true }, ports);
    expect(fake.execs[0]!.args).not.toContain('--resume');
    expect(fake.execs[0]!.args.at(-1)).not.toContain('refreshed');
  });

  it('records the context the member now has, so it is no longer out of date', () => {
    const { ports, session, write, refresh } = team();
    runMemberSession(RUN, 'developer-01', catalog, undefined, ports);
    write('developer.md', 'A new rule.');
    expect(ports.sessions.isContextOutOfDate(RUN, session('developer-01'))).toBe(true);
    refresh(['developer-01']);
    expect(ports.sessions.isContextOutOfDate(RUN, session('developer-01'))).toBe(false);
  });

  it.each(['busy', 'shell', 'waiting', undefined])('does not stop a member that is not idle (%s), unless --force', (status) => {
    const { fake, session, id, refresh, started } = team();
    // Undefined: its session runs but Claude has not reported yet.
    if (status) fake.claude.live.set(session('developer-01'), status);
    else fake.claude.live.delete(session('developer-01'));

    expect(() => refresh(['developer-01'])).toThrow(refusal('developer-01 is busy: try again when it is idle.'));
    expect(fake.host.probe(id('developer-01'))).toBe('running');
    expect(started()).toEqual([]);

    refresh(['developer-01'], { force: true });
    expect(started()).toEqual([id('developer-01')]);
  });

  it('does not stop a stuck member without --force, which restarts it', () => {
    const { fake, session, id, refresh, started } = team();
    fake.claude.live.set(session('developer-01'), 'stuck');

    expect(() => refresh(['developer-01'])).toThrow(
      refusal('developer-01 is stuck (rein team status says how to let it go on): try again once it is idle.'),
    );
    expect(fake.host.probe(id('developer-01'))).toBe('running');
    expect(started()).toEqual([]);

    refresh(['developer-01'], { force: true });
    expect(started()).toEqual([id('developer-01')]);
  });

  it('restarts a member whose command has exited', () => {
    const { fake, session, id, refresh, started } = team();
    fake.claude.live.delete(session('developer-01'));
    fake.host.exit(id('developer-01'));
    refresh(['developer-01']);
    expect(started()).toEqual([id('developer-01')]);
    expect(fake.host.probe(id('developer-01'))).toBe('running');
  });

  it('refuses to restart over a running session that only took the member\'s name, and leaves it', () => {
    const { fake, id, refresh, started } = team();
    fake.host.sessions.get(id('developer-01'))!.spec.argv = ['vim', 'notes.txt'];
    expect(() => refresh(['developer-01'])).toThrow('is not its own');
    expect(fake.host.sessions.has(id('developer-01'))).toBe(true);
    expect(started()).toEqual([]);
  });

  it('refuses to restart over an exited session that only took the member\'s name, and leaves it', () => {
    const { fake, session, id, refresh, started } = team();
    fake.claude.live.delete(session('developer-01'));
    fake.host.sessions.get(id('developer-01'))!.spec.argv = ['vim', 'notes.txt'];
    fake.host.exit(id('developer-01'));
    expect(() => refresh(['developer-01'])).toThrow('is not its own');
    expect(fake.host.sessions.has(id('developer-01'))).toBe(true);
    expect(started()).toEqual([]);
  });

  it('leaves a member with no session for resume to start', () => {
    const { fake, session, id, refresh, started } = team();
    fake.host.stop(id('developer-01'));
    fake.claude.live.delete(session('developer-01'));
    refresh(['developer-01']);
    expect(fake.info).toEqual([`No member was restarted.\n\n    developer-01  not running: it takes the current context when it starts\n\n  To start the ones that are not running:\n    rein team resume ${RUN}`]);
    expect(started()).toEqual([]);
  });

  it('starts no second process for a conversation open outside the member session', () => {
    const { fake, session, id, refresh, started } = team();
    fake.host.sessions.delete(id('developer-01'));
    expect(fake.claude.live.get(session('developer-01'))).toBe('idle');
    expect(() => refresh(['developer-01'], { force: true })).toThrow('developer-01 is open outside its tmux session');
    expect(started()).toEqual([]);
  });

  it('waits for the old Claude Code to close before it starts the new one', () => {
    const { fake, ports, session, id, refresh, started } = team();
    // Still listed as open for a moment after its session is gone.
    const stop = fake.host.stop;
    fake.host.stop = (hostId) => {
      const stopped = stop(hostId);
      fake.claude.live.set(session('developer-01'), 'idle');
      return stopped;
    };
    let polls = 0;
    ports.sleep = () => {
      if (++polls === 3) fake.claude.live.delete(session('developer-01'));
    };
    refresh(['developer-01']);
    expect(polls).toBe(3);
    expect(started()).toEqual([id('developer-01')]);
    expect(fake.info).toEqual(['1 member restarted with the current context.\n\n    developer-01  its conversation goes on']);
  });

  it('starts nothing while the old Claude Code stays open, and gives up before the run lock would', () => {
    const { fake, ports, session, refresh, started } = team();
    const stop = fake.host.stop;
    fake.host.stop = (hostId) => {
      const stopped = stop(hostId);
      fake.claude.live.set(session('developer-01'), 'idle');
      return stopped;
    };
    let waited = 0;
    ports.sleep = (ms) => {
      waited += ms;
    };
    expect(() => refresh(['developer-01'])).toThrow('developer-01 was stopped, but its Claude Code has not closed yet');
    expect(waited).toBe(4000);
    expect(started()).toEqual([]);
  });

  it('does not restart the member it runs in', () => {
    const { env, fake, refresh, started } = team();
    env.CLAUDE_CODE_SESSION_ID = fake.claude.liveSessions()[0]!.id;
    expect(() => refresh(['developer-01'], { force: true })).toThrow('developer-01 cannot refresh itself');
    expect(started()).toEqual([]);
  });

  it('says so when another rein started the member meanwhile', () => {
    const { fake, id, session, refresh } = team();
    // A concurrent resume starts it between the stop and the start.
    const stop = fake.host.stop;
    fake.host.stop = (hostId) => {
      const stopped = stop(hostId);
      fake.host.sessions.set(hostId, { spec: { cwd: '/', argv: [], env: {} }, state: 'running' });
      return stopped;
    };
    refresh(['developer-01']);
    expect(fake.info).toEqual(['No member was restarted.\n\n    developer-01  another rein started it meanwhile, so it was left alone']);
    expect(fake.host.probe(id('developer-01'))).toBe('running');
    expect(fake.claude.live.has(session('developer-01'))).toBe(false);
  });

  it('--all refreshes every active member, skipping removed ones, and reports the busy ones after the others', () => {
    const { fake, ports, run, session, id, refresh, started } = team(['developer', 'reviewer', 'tester']);
    removeMember(run(), 'tester-01', undefined, {}, NOW, ports);
    fake.claude.live.set(session('developer-01'), 'busy');

    expect(() => refresh([], { all: true })).toThrow('developer-01 is busy: try again when it is idle.');
    expect(started()).toEqual([id('reviewer-01')]);
    expect(fake.info).toEqual(['Restarting the members that are idle…', '1 member restarted with the current context.\n\n    reviewer-01  its conversation goes on']);
    expect(fake.host.probe(id('developer-01'))).toBe('running');
    expect(fake.host.probe(id('tester-01'))).toBe('absent');
  });

  it('says why a member it stopped did not start again, and does not try the ones after it', () => {
    const { fake, session, id, refresh, started } = team(['developer', 'reviewer', 'tester', 'developer']);
    fake.claude.live.set(session('developer-01'), 'busy');
    // As tmux fails: the reason is on stderr; the message repeats the whole command.
    fake.host.failNextStart(Object.assign(new Error('Command failed: tmux new-session -e PATH=/usr/bin'), { stderr: 'server exited unexpectedly\n' }));

    expect(() => refresh([], { all: true })).toThrow(
      refusal(
        'developer-01 is busy: try again when it is idle.\n' +
          'reviewer-01 was stopped, but could not start again (server exited unexpectedly): run rein team resume.\n' +
          'not tried: tester-01, developer-02 (fix tmux and run rein team refresh again)',
      ),
    );
    expect(started()).toEqual([id('reviewer-01')]);
    expect(fake.host.probe(id('reviewer-01'))).toBe('absent');
    // The members after it were not stopped.
    expect(fake.host.probe(id('tester-01'))).toBe('running');
    expect(fake.host.probe(id('developer-02'))).toBe('running');
    expect(fake.info).toEqual(['Restarting the members that are idle…']);
  });

  it('names in the first message only the context files that fit in the new prompt', () => {
    const { fake, ports, context, write, refresh } = team();
    // Each within the size of one file; both together past what one argument can carry.
    write('all.md', 'a'.repeat(64 * 1024));
    write('developer.md', 'b'.repeat(64 * 1024));
    refresh(['developer-01']);
    runMemberSession(RUN, 'developer-01', catalog, { refreshed: true }, ports);
    const { args } = fake.execs[0]!;
    const prompt = systemPrompt(args)!;
    expect(prompt).toContain('a'.repeat(64 * 1024));
    expect(prompt).not.toContain('b'.repeat(64 * 1024));
    expect(args.at(-1)).toContain(`(context files in it now: ${join(context, 'all.md')}).`);
    expect(args.at(-1)).not.toContain('developer.md');
  });

  it('refuses a removed member, and checks every name before it stops anything', () => {
    const { ports, run, refresh, started } = team(['developer', 'reviewer']);
    removeMember(run(), 'reviewer-01', undefined, {}, NOW, ports);
    expect(() => refresh(['developer-01', 'reviewer-01'])).toThrow('reviewer-01 was removed from team shop-team-01');
    expect(() => refresh(['developer-01', 'ghost'])).toThrow('has no member "ghost"');
    expect(started()).toEqual([]);
  });

  it.each(['lead', 'lead-01', 'shop-team-01-lead-01'])('does not restart the lead (%s)', (name) => {
    const { refresh, started } = team();
    expect(() => refresh(['developer-01', name])).toThrow('refresh does not restart the lead');
    expect(() => refresh([name])).toThrow('Its new context applies when it starts again');
    expect(started()).toEqual([]);
  });

  it('restarts a member named twice once', () => {
    const { id, refresh, started } = team();
    refresh(['developer', 'developer-01']);
    expect(started()).toEqual([id('developer-01')]);
  });

  it('refuses with a Claude Code that cannot refresh a prompt, and stops nothing', () => {
    const { fake, id, refresh, started } = team();
    fake.unsupported.add(SNAPSHOT_FLAG);
    expect(() => refresh(['developer-01'])).toThrow("Claude Code is too old to refresh a session's prompt");
    expect(fake.host.probe(id('developer-01'))).toBe('running');
    expect(started()).toEqual([]);
  });

  /** Whether another rein, giving up after 20 ms instead of 5 s, finds the run's lock taken. */
  const lockTaken = (env: NodeJS.ProcessEnv) => () => {
    try {
      withRunLock(RUN, () => undefined, { dir: stateDir(env), timeoutMs: 20 });
      return false;
    } catch {
      return true;
    }
  };

  it('holds the run lock only to start a member: not while it stops, waits for it to close or looks for its conversation', () => {
    const { env, fake, ports, run, refresh } = team();
    const taken = lockTaken(env);
    const seen: string[] = [];
    const { stop, start } = fake.host;
    const { findSaved } = fake.claude;
    let closing = 2;
    fake.host.stop = (hostId) => {
      seen.push(`stop ${taken() ? 'locked' : 'free'}`);
      // Claude Code leaves a moment after the stop: the wait polls the live sessions.
      const member = run().members.find((m) => m.host!.id === hostId)!;
      const result = stop(hostId);
      fake.claude.live.set(member.session, 'idle');
      ports.sleep = (ms) => {
        seen.push(`wait ${taken() ? 'locked' : 'free'}`);
        if (--closing === 0) fake.claude.live.delete(member.session);
        fake.sleeps.push(ms);
      };
      return result;
    };
    fake.claude.findSaved = (...args) => {
      seen.push(`conversation ${taken() ? 'locked' : 'free'}`);
      return findSaved.apply(fake.claude, args);
    };
    fake.host.start = (hostId, spec) => {
      seen.push(`start ${taken() ? 'locked' : 'free'}`);
      return start.call(fake.host, hostId, spec);
    };
    refresh(['developer-01']);
    expect(seen).toEqual(['stop free', 'wait free', 'wait free', 'conversation free', 'start locked']);
    expect(taken()).toBe(false);
  });

  it('does not start a member that was removed while it waited for its Claude Code to close', () => {
    const { fake, ports, run, refresh, session, started } = team();
    const { stop } = fake.host;
    fake.host.stop = (hostId) => {
      const result = stop(hostId);
      // Another rein removes it, between the stop and the start.
      ports.runs.update(RUN, (r) => {
        r.members.find((m) => m.host!.id === hostId)!.removedAt = NOW.toISOString();
      });
      return result;
    };
    expect(() => refresh(['developer-01'])).toThrow(/developer-01 was removed from team shop-team-01/);
    expect(started()).toEqual([]);
    expect(run().members[0]!.session).toBe(session('developer-01'));
  });
});
