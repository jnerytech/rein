/** `rein opencode logout` (ADR 0021, section 6): what a project keeps of opencode for one provider is deleted. */
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { openMembersOn } from '../../../src/team/active-runs.js';
import { projectStateDir, recordLogin, usesOtherProgram } from '../../../src/team/opencode/consent.js';
import { logoutOpencode, type LogoutOptions } from '../../../src/team/opencode/logout.js';
import type { HostSpec } from '../../../src/team/host.js';
import type { RunMember, TeamRun } from '../../../src/team/registry.js';
import { FILE_LINKS } from '../../fakes/machine.js';
import { fakePorts } from '../../fakes/ports.js';
import { tmpDir } from '../../fakes/tmp.js';

function setup() {
  const env: NodeJS.ProcessEnv = { XDG_STATE_HOME: tmpDir('rein-state-'), XDG_CONFIG_HOME: tmpDir('rein-config-') };
  const cwd = tmpDir('rein-project-');
  const dir = projectStateDir(cwd, env);
  const kept = (...parts: string[]) => join(dir, ...parts);
  /** A file, with the folders above it. */
  const put = (path: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'x');
    return path;
  };
  const login = (provider: string) => {
    put(kept('db', provider, 'opencode.db'));
    put(kept('data', provider, 'opencode', 'log'));
    recordLogin(cwd, provider, env);
  };
  const ports = fakePorts(undefined, env);
  const said: string[] = [];
  const asked: string[] = [];
  const ask = vi.fn((question: string) => (asked.push(question), true));
  const logout = (options: Partial<LogoutOptions> = {}) =>
    logoutOpencode({ cwd, provider: 'nvidia', env, terminal: true, yes: false, lang: 'en', ask, out: (line) => said.push(line), openMembers: (provider) => openMembersOn(provider, cwd, ports), ...options });
  /** A run of the project at `at` with one member on opencode whose pane runs. */
  const member = (model: string, { at = cwd, run = 'shop-01', open = true } = {}) => {
    const one = { name: 'dev-01', persona: 'developer', model, session: 'ses-dev-01', host: { kind: 'tmux', id: `${run}-dev-01` }, addedAt: '2026-12-23T00:00:00Z', program: { name: 'opencode', session: 'ses_1' } } as unknown as RunMember;
    ports.runs.claim({ schemaVersion: 7, run, team: 'shop', cwd: at, startedAt: '2026-12-23T00:00:00Z', stoppedAt: null, lead: { persona: 'lead', session: 'lead' }, options: { workDir: at }, members: [one] } as unknown as TeamRun);
    if (open) ports.host.start(one.host.id, {} as HostSpec);
  };
  return { env, cwd, dir, kept, put, login, logout, member, said, asked, ask };
}

describe('rein opencode logout', () => {
  it('asks, then deletes the database and the data of that provider alone, and forgets the login', () => {
    const s = setup();
    s.login('nvidia');
    s.login('other');
    const beside = s.put(s.kept('members', 'dev-01', 'work.txt'));
    s.logout();
    expect(s.asked[0]).toContain('conversations');
    expect([existsSync(s.kept('db', 'nvidia')), existsSync(s.kept('data', 'nvidia'))]).toEqual([false, false]);
    expect([existsSync(s.kept('db', 'other', 'opencode.db')), existsSync(s.kept('data', 'other')), existsSync(beside)]).toEqual([true, true, true]);
    expect(s.said.join('\n')).toContain(s.kept('db', 'nvidia'));
    expect(s.said.join('\n')).toContain(s.kept('data', 'nvidia'));
    expect(s.said.join('\n')).toContain('rein cannot revoke it');
    expect(s.said.join('\n')).not.toContain('No finished login');
    s.logout({ provider: 'other' });
    expect(usesOtherProgram(s.cwd, s.env)).toBe(false);
  });

  it('says plainly that there is no login, and asks nothing', () => {
    const s = setup();
    s.logout();
    // A record whose folders were deleted by hand is forgotten.
    recordLogin(s.cwd, 'nvidia', s.env);
    s.logout();
    expect(s.said).toEqual(Array(2).fill('There is no login of nvidia in this project: nothing was removed.'));
    expect(usesOtherProgram(s.cwd, s.env)).toBe(false);
    expect(s.ask).not.toHaveBeenCalled();
  });

  it('deletes what a login that did not finish left, and says none was recorded', () => {
    const s = setup();
    s.put(s.kept('db', 'nvidia', 'opencode.db'));
    s.logout();
    expect(existsSync(s.kept('db', 'nvidia'))).toBe(false);
    expect(s.said[0]).toContain('No finished login of nvidia was recorded here.');
  });

  it('deletes nothing on a no, nor without a terminal and without --yes', () => {
    const s = setup();
    s.login('nvidia');
    expect(() => s.logout({ ask: () => false })).toThrow('Nothing was removed.');
    expect(() => s.logout({ terminal: false, ask: undefined })).toThrow('rein opencode logout nvidia --yes');
    expect(existsSync(s.kept('db', 'nvidia', 'opencode.db'))).toBe(true);
    s.logout({ terminal: false, ask: undefined, yes: true });
    expect(existsSync(s.kept('db', 'nvidia'))).toBe(false);
  });

  it.each([{ CLAUDECODE: '1' }, { REIN_TEAM_RUN: 'shop-01' }])('is a person\'s, outside any session: %j', (inside) => {
    const s = setup();
    s.login('nvidia');
    expect(() => s.logout({ env: { ...s.env, ...inside }, yes: true })).toThrow('Only a person removes a login');
    expect(existsSync(s.kept('db', 'nvidia', 'opencode.db'))).toBe(true);
  });

  it('refuses while a member of this project on that provider is open, and names it', () => {
    const s = setup();
    s.login('nvidia');
    s.member('nvidia/some/model');
    expect(() => s.logout({ yes: true })).toThrow('dev-01 (shop-01)');
    expect(existsSync(s.kept('db', 'nvidia', 'opencode.db'))).toBe(true);
  });

  it('asks again who is open after the answer', () => {
    const s = setup();
    s.login('nvidia');
    const added = () => (s.member('nvidia/model'), true);
    expect(() => s.logout({ ask: added })).toThrow('dev-01 (shop-01)');
    expect(existsSync(s.kept('db', 'nvidia', 'opencode.db'))).toBe(true);
  });

  it('is not held by a member on another provider, of another project, or closed', () => {
    const s = setup();
    s.login('nvidia');
    s.member('other/model', { run: 'shop-01' });
    s.member('nvidia/model', { run: 'shop-02', at: tmpDir('rein-elsewhere-') });
    s.member('nvidia/model', { run: 'shop-03', open: false });
    s.logout({ yes: true });
    expect(existsSync(s.kept('db', 'nvidia'))).toBe(false);
  });

  it.skipIf(!FILE_LINKS).each([['db'], ['db', 'nvidia'], ['data', 'nvidia']])('deletes nothing through a link at %s %s', (...parts) => {
    const s = setup();
    const theirs = s.put(join(tmpDir('rein-outside-'), 'nvidia', 'theirs.txt'));
    const other = s.put(s.kept(parts[0] === 'data' ? 'db' : 'data', 'nvidia', 'mine'));
    const link = s.kept(...(parts as string[]));
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(parts.length === 1 ? dirname(dirname(theirs)) : dirname(theirs), link, 'junction');
    expect(() => s.logout({ yes: true })).toThrow(`${link} is not a folder`);
    expect([existsSync(theirs), existsSync(other)]).toEqual([true, true]);
  });

  it.skipIf(!FILE_LINKS)("deletes nothing when the project's folder of rein's state is a link", () => {
    const s = setup();
    const theirs = s.put(join(tmpDir('rein-outside-'), 'db', 'nvidia', 'theirs.txt'));
    mkdirSync(dirname(s.dir), { recursive: true });
    symlinkSync(dirname(dirname(dirname(theirs))), s.dir, 'junction');
    expect(() => s.logout({ yes: true })).toThrow(`${s.dir} is not a folder`);
    expect(existsSync(theirs)).toBe(true);
  });

  it.skipIf(!FILE_LINKS)('deletes a link inside, not what it points at', () => {
    const s = setup();
    s.login('nvidia');
    const theirs = s.put(join(tmpDir('rein-outside-'), 'theirs.txt'));
    symlinkSync(dirname(theirs), s.kept('data', 'nvidia', 'out'), 'junction');
    s.logout({ yes: true });
    expect(existsSync(s.kept('data', 'nvidia'))).toBe(false);
    expect(existsSync(theirs)).toBe(true);
  });

  it.each(['..', '../nvidia', 'a/b', '', '-x'])('takes only the name of a provider: %j', (provider) => {
    const s = setup();
    s.login('nvidia');
    expect(() => s.logout({ provider, yes: true })).toThrow('is not the name of a provider');
    expect(existsSync(s.kept('db', 'nvidia', 'opencode.db'))).toBe(true);
  });

  it('speaks Portuguese', () => {
    const s = setup();
    s.logout({ lang: 'pt-BR' });
    s.login('nvidia');
    s.logout({ lang: 'pt-BR' });
    expect(s.said[0]).toBe('Não há login de nvidia neste projeto: nada foi removido.');
    expect(s.said[1]).toContain('o rein não consegue revogá-la');
  });
});
