import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FILES_ENV, filesRefusal, realish } from '../../src/hooks/lead-guard.js';
import { tmpDir } from '../fakes/tmp.js';
import { FILE_LINKS, POSIX_MODES } from '../fakes/machine.js';

let home: string;
let writable: string;
let project: string;
const edit = (file_path: unknown, cwd = project) => ({ cwd, tool_name: 'Write', tool_input: { file_path, content: 'x' } });

beforeEach(() => {
  home = realpathSync(tmpDir('rein-guard-'));
  writable = join(home, 'config', 'rein', 'projects');
  project = join(home, 'project');
  mkdirSync(writable, { recursive: true });
  mkdirSync(project, { recursive: true });
});

describe('realish', () => {
  it.skipIf(!FILE_LINKS)('follows a link, a dangling one included: writing through it writes at its target', () => {
    symlinkSync(project, join(writable, 'out'), 'junction');
    expect(realish(join(writable, 'out', 'a.ts'))).toBe(join(project, 'a.ts'));
    symlinkSync(join(project, 'new.ts'), join(writable, 'dangling'));
    expect(realish(join(writable, 'dangling'))).toBe(join(project, 'new.ts'));
    symlinkSync(join(project, 'gone'), join(writable, 'gone-dir'), 'junction');
    expect(realish(join(writable, 'gone-dir', 'a.ts'))).toBe(join(project, 'gone', 'a.ts'));
    symlinkSync('../../../project/rel.ts', join(writable, 'rel'));
    expect(realish(join(writable, 'rel'))).toBe(join(project, 'rel.ts'));
  });
});

describe('guard of a guided context session (ADR 0015, section 2)', () => {
  let file: string;
  const listed = () => JSON.stringify([file]);
  beforeEach(() => {
    file = join(writable, 'context', 'all.md');
    mkdirSync(join(writable, 'context'), { recursive: true });
  });

  it('allows a listed file, existing or not, written absolute or relative to the session folder', () => {
    expect(filesRefusal(edit(file), listed())).toBeUndefined();
    writeFileSync(file, '');
    expect(filesRefusal(edit(file), listed())).toBeUndefined();
    expect(filesRefusal(edit(join('..', 'config', 'rein', 'projects', 'context', 'all.md')), listed())).toBeUndefined();
  });

  it('refuses a name beside it, a path under it, one that goes up from it and the folder', () => {
    for (const path of [`${file}.bak`, join(file, 'x'), `${file}/..`, join(writable, 'context'), join(writable, 'context', 'all.md.tmp'), join(project, 'a.ts')]) {
      expect(filesRefusal(edit(path), listed()), path).toMatch(/^rein: this session edits only /);
    }
    expect(filesRefusal(edit(undefined), listed())).toBeDefined();
    expect(filesRefusal(undefined, listed())).toBeDefined();
  });

  it.skipIf(!FILE_LINKS)('refuses a link on the file itself and a link in a parent folder, even though both resolve to the same place', () => {
    const victim = join(project, 'victim.md');
    writeFileSync(victim, '');
    rmSync(join(writable, 'context'), { recursive: true });
    mkdirSync(join(writable, 'context'));
    symlinkSync(victim, file);
    expect(filesRefusal(edit(file), listed())).toBeDefined();
    expect(filesRefusal(edit(victim), listed())).toBeDefined();
    rmSync(join(writable, 'context'), { recursive: true });
    symlinkSync(project, join(writable, 'context'), 'junction');
    expect(filesRefusal(edit(file), listed())).toBeDefined();
    expect(filesRefusal(edit(join(project, 'all.md')), JSON.stringify([join(project, 'all.md')]))).toBeUndefined();
  });

  it('reads the list as one JSON array: a path with a separator in it is one path, and a bad list allows nothing', () => {
    const odd = join(writable, 'a:b,c.md');
    expect(filesRefusal(edit(odd), JSON.stringify([odd]))).toBeUndefined();
    expect(filesRefusal(edit(join(writable, 'a')), JSON.stringify([odd]))).toBeDefined();
    expect(filesRefusal(edit(join(writable, 'a')), `${join(writable, 'a')}:${odd}`)).toBeDefined();
    for (const list of [undefined, '', 'nope', '{}', '"x"', JSON.stringify(['relative.md']), JSON.stringify([7, null])]) {
      expect(filesRefusal(edit(file), list), String(list)).toBeDefined();
    }
  });

  it('keeps the files that were there before the session, and lets it edit what it made', () => {
    const dirs = JSON.stringify([join(writable, 'context')]);
    writeFileSync(file, '');
    const keep = JSON.stringify([file, join(writable, 'context', 'old.md')]);
    expect(filesRefusal(edit(file), listed(), undefined, undefined)).toBeUndefined();
    expect(filesRefusal(edit(file), listed(), undefined, keep)).toMatch(/was there before this session, and rein never overwrites a file/);
    expect(filesRefusal(edit(join(writable, 'context', 'old.md')), '[]', dirs, keep)).toMatch(/never overwrites/);
    expect(filesRefusal(edit(file), listed(), undefined, 'not json')).toMatch(/cannot be read/);
    // A file made after the start is not in the list: written twice, it passes both times.
    for (let i = 0; i < 2; i++) {
      writeFileSync(join(writable, 'context', 'new.md'), String(i));
      expect(filesRefusal(edit(join(writable, 'context', 'new.md')), '[]', dirs, keep)).toBeUndefined();
    }
  });

  it('says which entries were left out', () => {
    const message = filesRefusal(edit(join(project, 'a.ts')), JSON.stringify(['relative.md', file]));
    expect(message).toContain('Left out');
    expect(message).toContain('"relative.md"');
    expect(message).not.toContain(`"${file}"`);
  });

  it('does not count a listed path with a control character or a ..', () => {
    const bad = `${join(writable, 'x')}\n.md`;
    expect(filesRefusal(edit(bad), JSON.stringify([bad]))).toBeDefined();
    const dotted = `${writable}/context/../context/all.md`;
    expect(filesRefusal(edit(file), JSON.stringify([dotted]))).toBeDefined();
  });

  it('runs as the hook: the list in its variable allows, and a missing or broken list blocks', () => {
    const script = fileURLToPath(new URL('../../src/hooks/lead-guard.ts', import.meta.url));
    const run = (input: string, env: Record<string, string>) =>
      spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { input, env: { ...process.env, ...env }, encoding: 'utf8' });
    expect(run(JSON.stringify(edit(file)), { [FILES_ENV]: listed() })).toMatchObject({ status: 0, stderr: '' });
    const blocked = run(JSON.stringify(edit(join(project, 'a.ts'))), { [FILES_ENV]: listed() });
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('rein: this session edits only');
    expect(run(JSON.stringify(edit(file)), { [FILES_ENV]: '' }).status).toBe(2);
    expect(run('not json', { [FILES_ENV]: listed() }).status).toBe(2);
    // A loop on the way: the check fails, so the edit is blocked.
    symlinkSync(join(writable, 'loop'), join(writable, 'loop'), 'junction');
    expect(run(JSON.stringify(edit(join(writable, 'loop'))), { [FILES_ENV]: JSON.stringify([join(writable, 'loop')]) }).status).toBe(2);
  });
});

describe('the guard as a hook process', () => {
  // The compiled script is what Claude Code runs; type stripping runs the source the same way.
  // By its path, not the current folder's: a test starts in a folder of its own (tests/setup-env.ts).
  const script = fileURLToPath(new URL('../../src/hooks/lead-guard.ts', import.meta.url));
  const run = (input: string, env: Record<string, string>) =>
    spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { input, env: { ...process.env, ...env }, encoding: 'utf8' });
  const listing = (...files: string[]) => ({ [FILES_ENV]: JSON.stringify(files) });

  it('exits 0 to allow and 2 with the message on stderr to block', () => {
    const env = listing(join(writable, 'a.md'));
    expect(run(JSON.stringify(edit(join(writable, 'a.md'))), env)).toMatchObject({ status: 0, stderr: '' });
    const blocked = run(JSON.stringify(edit(join(project, 'a.ts'))), env);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('rein: this session edits only');
    expect(run('not json', env).status).toBe(2);
    // With no list at all it allows nothing.
    const env0 = { ...process.env };
    delete env0[FILES_ENV];
    expect(spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { input: JSON.stringify(edit(join(writable, 'a.md'))), env: env0 }).status).toBe(2);
  });

  it('with no list, as a session opened before an update of rein has none, blocks and says what to do', () => {
    // What rein 0.56 set for a team's lead: a folder, and no list.
    const refused = (team?: string) => {
      const env: NodeJS.ProcessEnv = { ...process.env, REIN_LEAD_MEMORY: writable, ...(team === undefined ? {} : { REIN_TEAM_RUN: team }) };
      delete env[FILES_ENV];
      const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { input: JSON.stringify(edit(join(writable, 'a.md'))), env, encoding: 'utf8' });
      expect(run.status).toBe(2);
      return run.stderr;
    };
    expect(refused('imgx-team-01')).toContain('rein was updated while this session was open');
    expect(refused('imgx-team-01')).toContain('close this session (/exit) and run `rein team resume imgx-team-01`.');
    expect(refused()).toContain('close this session and open it again.');
    expect(refused()).not.toContain('rein team');
    // The variable is the session's to change: only a run's name is shown.
    expect(refused('x`; rm -rf ~`')).toContain('run `rein team resume`.');
  });

  describe('when the check itself fails', () => {
    let locked: string | undefined;
    afterEach(() => {
      if (locked) chmodSync(locked, 0o755);
      locked = undefined;
    });

    it('blocks a symlink loop (ELOOP), not lets the edit run', () => {
      symlinkSync(join(writable, 'loop'), join(writable, 'loop'), 'junction');
      const blocked = run(JSON.stringify(edit(join(writable, 'loop'))), listing(join(writable, 'loop')));
      expect(blocked.status).toBe(2);
      expect(blocked.stderr).toContain('rein: the guard could not check this edit (too many symbolic links');
    });

    it.skipIf(!POSIX_MODES || process.getuid?.() === 0)('blocks a folder it cannot read (EACCES)', () => {
      locked = join(home, 'config');
      chmodSync(locked, 0o000);
      const blocked = run(JSON.stringify(edit(join(writable, 'a.md'))), listing(join(writable, 'a.md')));
      expect(blocked.status).toBe(2);
      expect(blocked.stderr).toMatch(/could not check this edit \(EACCES/);
      expect(existsSync(home)).toBe(true);
    });
  });
});
