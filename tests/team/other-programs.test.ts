/** Which of a team's open sessions can work with a member on another program (ADR 0021, section 1). */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SNAPSHOT_FLAG } from '../../src/claude-cli.js';
import { builtinPersonaDir, loadPersonas } from '../../src/personas.js';
import { parseSessionRecord } from '../../src/shared/session-record.js';
import { teamFromPersonas } from '../../src/team/definition.js';
import { resumeTeam, runMemberSession, startTeam } from '../../src/team/launch.js';
import { requireSessionsForOtherPrograms } from '../../src/team/other-programs.js';
import { realPorts, type TeamPorts } from '../../src/team/ports.js';
import { fakePorts } from '../fakes/ports.js';
import { tmpDir } from '../fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir());

/** A team of one reviewer with real run and session records, its lead open. */
function team() {
  const base = tmpDir('rein-mark-');
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env = { XDG_CONFIG_HOME: join(base, 'config'), XDG_STATE_HOME: join(base, 'state'), HOME: base };
  const { runs, sessions } = realPorts(env);
  const fake = fakePorts(new Date(), env);
  const ports: TeamPorts = { ...fake, runs, sessions };
  startTeam(teamFromPersonas(['reviewer']), 'team', catalog, { cwd }, ports);
  const read = () => ports.runs.list()[0]!;
  const { run, lead, members } = read();
  fake.claude.live.set(lead.session, 'idle');
  const member = members[0]!;
  /** The member's own process starts, as its pane runs it. */
  const startMember = () => runMemberSession(run, member.name, catalog, undefined, ports);
  const marked = (session: string) => ports.sessions.takesOtherPrograms(run, session);
  const check = () => requireSessionsForOtherPrograms(read(), ports);
  /** The conversations are on disk, so a resume goes on with them. */
  const saveConversations = () => {
    for (const [i, session] of [lead.session, member.session].entries()) fake.claude.save(cwd, session, `id-${i}`, new Date(Date.now() + 1000));
  };
  return { ports, fake, run, lead, member, read, startMember, marked, check, saveConversations };
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe('the mark of a session that can work with a member on another program', () => {
  it('is read only when it is exactly true', () => {
    const record = { schemaVersion: 1, session: 's', startedAt: '2026-12-23T00:00:00Z', autocompact: 'off' };
    expect(parseSessionRecord({ ...record, otherPrograms: true })).toHaveProperty('otherPrograms', true);
    for (const value of ['true', 1, {}, false, undefined]) expect(parseSessionRecord({ ...record, otherPrograms: value })).not.toHaveProperty('otherPrograms');
  });

  it('is written by a lead with the hub and by every member that starts, and lets the member be added', () => {
    const t = team();
    t.startMember();
    expect(t.marked(t.lead.session)).toBe(true);
    expect(t.marked(t.member.session)).toBe(true);
    expect(t.check).not.toThrow();
  });

  it('is not written by a lead without the hub, which is refused with what to do', () => {
    vi.stubEnv('REIN_HUB', 'off');
    const t = team();
    expect(t.marked(t.lead.session)).toBe(false);
    expect(t.check).toThrow(`opened by an older rein, or without the hub, and cannot lead a member on opencode. Close the lead and run \`rein team resume ${t.run}\``);
    vi.unstubAllEnvs();
  });

  it('is not written by a session resumed by a Claude Code that keeps the old prompt', () => {
    const t = team();
    t.startMember();
    t.saveConversations();
    t.fake.unsupported.add(SNAPSHOT_FLAG);
    t.fake.claude.live.delete(t.lead.session);
    resumeTeam(t.read(), catalog, { interactive: true }, t.ports);
    t.startMember();
    expect(t.marked(t.lead.session)).toBe(false);
    expect(t.marked(t.member.session)).toBe(false);
    t.fake.claude.live.set(t.lead.session, 'idle');
    expect(t.check).toThrow('Update Claude Code');
  });

  it('is asked of an open member too, named, after the lead', () => {
    const t = team();
    // As a member an older rein started: its record has no mark.
    t.startMember();
    t.ports.sessions.record(t.run, t.member.session);
    expect(t.check).toThrow(`started before rein could work with opencode: ${t.member.name}. Run \`rein team refresh --all\``);
    t.ports.sessions.record(t.run, t.lead.session);
    expect(t.check).toThrow(/Close the lead.*refresh --all/);
  });

  it('is not asked of a session that is not open', () => {
    const t = team();
    t.startMember();
    t.ports.sessions.record(t.run, t.lead.session);
    t.ports.sessions.record(t.run, t.member.session);
    t.fake.claude.live.delete(t.lead.session);
    t.fake.host.stop(t.fake.host.sessions.keys().next().value!);
    expect(t.check).not.toThrow();
  });
});
