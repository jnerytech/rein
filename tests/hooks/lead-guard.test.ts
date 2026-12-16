import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FILES_ENV, filesRefusal, refusal } from '../../src/hooks/lead-guard.js';
import { tmpDir } from '../fakes/tmp.js';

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

describe('lead guard', () => {
  it('allows a file in the writable folder, existing or not, at any depth', () => {
    writeFileSync(join(writable, 'context.md'), '');
    expect(refusal(edit(join(writable, 'context.md')), writable)).toBeUndefined();
    expect(refusal(edit(join(writable, 'imgx-1234abcd', 'new', 'notes.md')), writable)).toBeUndefined();
    expect(refusal({ cwd: project, tool_input: { notebook_path: join(writable, 'a.ipynb') } }, writable)).toBeUndefined();
  });

  it("refuses the project's record, which keeps what the user accepted about its gateway (ADR 0012, section 2), however the path is written", () => {
    const record = join(writable, 'project.json');
    writeFileSync(record, '{}');
    expect(refusal(edit(record), writable)).toMatch(/does not edit it/);
    expect(refusal(edit(join('..', 'config', 'rein', 'projects', 'project.json'), join(home, 'project')), writable)).toMatch(/does not edit it/);
    expect(refusal(edit(join(writable, 'sub', '..', 'project.json')), writable)).toMatch(/does not edit it/);
    const link = join(home, 'link.json');
    symlinkSync(record, link);
    expect(refusal(edit(link), writable)).toMatch(/does not edit it/);
    // Another file of the folder, and a project.json deeper down, stay writable.
    expect(refusal(edit(join(writable, 'context.md')), writable)).toBeUndefined();
    expect(refusal(edit(join(writable, 'notes', 'project.json')), writable)).toBeUndefined();
  });

  it('refuses the project, with a message that says what to do', () => {
    expect(refusal(edit(join(project, 'src', 'a.ts')), writable)).toBe(
      `rein: the lead does not edit files; only ${writable} (project context). Delegate the change to a member.`,
    );
    // A relative path is the project's (the session's cwd).
    expect(refusal(edit('README.md'), writable)).toBeDefined();
  });

  it('refuses a path that leaves the folder with ..', () => {
    expect(refusal(edit(join(writable, '..', '..', '..', 'project', 'a.ts')), writable)).toBeDefined();
    expect(refusal(edit(`${writable}/../projects-evil/a.md`), writable)).toBeDefined();
  });

  it('refuses a symlink in the folder that points out of it', () => {
    symlinkSync(project, join(writable, 'out'));
    expect(refusal(edit(join(writable, 'out', 'a.ts')), writable)).toBeDefined();
    writeFileSync(join(project, 'b.ts'), '');
    symlinkSync(join(project, 'b.ts'), join(writable, 'b.ts'));
    expect(refusal(edit(join(writable, 'b.ts')), writable)).toBeDefined();
  });

  it('refuses a dangling symlink whose target is out of the folder', () => {
    // Writing through the link would create the target, in the project.
    symlinkSync(join(project, 'new.ts'), join(writable, 'dangling'));
    expect(refusal(edit(join(writable, 'dangling')), writable)).toBeDefined();
    symlinkSync(join(project, 'gone'), join(writable, 'gone-dir'));
    expect(refusal(edit(join(writable, 'gone-dir', 'a.ts')), writable)).toBeDefined();
    // A relative one too, and a dangling link that stays inside is allowed.
    symlinkSync('../../../project/rel.ts', join(writable, 'rel'));
    expect(refusal(edit(join(writable, 'rel')), writable)).toBeDefined();
    symlinkSync('notes/later.md', join(writable, 'later'));
    expect(refusal(edit(join(writable, 'later')), writable)).toBeUndefined();
  });

  it('refuses a missing path, a bad input, and any edit when no folder is set', () => {
    expect(refusal(edit(undefined), writable)).toBeDefined();
    expect(refusal(edit(''), writable)).toBeDefined();
    expect(refusal(undefined, writable)).toBeDefined();
    expect(refusal(edit(join(writable, 'a.md')), undefined)).toMatch(/no writable folder is set/);
    expect(refusal(edit(join(writable, 'a.md')), 'relative/dir')).toBeDefined();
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

  it('refuses a link on the file itself and a link in a parent folder, even though both resolve to the same place', () => {
    const victim = join(project, 'victim.md');
    writeFileSync(victim, '');
    rmSync(join(writable, 'context'), { recursive: true });
    mkdirSync(join(writable, 'context'));
    symlinkSync(victim, file);
    expect(filesRefusal(edit(file), listed())).toBeDefined();
    expect(filesRefusal(edit(victim), listed())).toBeDefined();
    rmSync(join(writable, 'context'), { recursive: true });
    symlinkSync(project, join(writable, 'context'));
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

  it('creates only, when told so: a file that is there is refused with what to do, a new one passes', () => {
    const dirs = JSON.stringify([join(writable, 'context')]);
    writeFileSync(file, '');
    expect(filesRefusal(edit(file), listed(), undefined, false)).toBeUndefined();
    expect(filesRefusal(edit(file), listed(), undefined, true)).toMatch(/exists, and this session creates new files only. Choose another name, or edit that file by hand/);
    expect(filesRefusal(edit(join(writable, 'context', 'old.md')), '[]', dirs, true)).toBeUndefined();
    writeFileSync(join(writable, 'context', 'old.md'), '');
    expect(filesRefusal(edit(join(writable, 'context', 'old.md')), '[]', dirs, true)).toMatch(/exists/);
    expect(filesRefusal(edit(join(writable, 'context', 'new.md')), '[]', dirs, true)).toBeUndefined();
    // A link to a file that is there counts as there: the path is resolved first, and the link itself is refused as an entry.
    expect(filesRefusal(edit(join(writable, 'context', 'x.txt')), '[]', dirs, true)).toMatch(/^rein: this session edits only/);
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
    symlinkSync(join(writable, 'loop'), join(writable, 'loop'));
    expect(run(JSON.stringify(edit(join(writable, 'loop'))), { [FILES_ENV]: JSON.stringify([join(writable, 'loop')]) }).status).toBe(2);
  });
});

describe("lead guard and Claude Code's memory", () => {
  let claude: string;
  let memory: string;
  beforeEach(() => {
    claude = join(home, '.claude');
    memory = join(claude, 'projects', '-repos-shop', 'memory');
    mkdirSync(memory, { recursive: true });
  });
  const check = (file_path: string) => refusal(edit(file_path), writable, memory);

  it('allows a memory file, and still the project context', () => {
    expect(check(join(memory, 'MEMORY.md'))).toBeUndefined();
    expect(check(join(writable, 'context.md'))).toBeUndefined();
  });

  it("refuses the rest of Claude's folder, another project's memory and the project, naming both folders", () => {
    for (const path of [
      join(claude, 'settings.json'),
      join(claude, 'CLAUDE.md'),
      join(claude, 'projects', '-repos-shop', 'session.jsonl'),
      join(claude, 'projects', '-repos-shop', 'memory-evil', 'a.md'),
      join(claude, 'projects', '-repos-other', 'memory', 'a.md'),
      join(memory, '..', '..', '..', 'settings.json'),
      join(project, 'a.ts'),
    ]) {
      expect(check(path), path).toBe(
        `rein: the lead does not edit files; only ${writable} (project context) and ${memory} (Claude Code memory). Delegate the change to a member.`,
      );
    }
  });

  it('refuses a symlink in the memory that points out of it', () => {
    symlinkSync(claude, join(memory, 'out'));
    expect(check(join(memory, 'out', 'settings.json'))).toBeDefined();
    symlinkSync(join(claude, 'settings.json'), join(memory, 'dangling'));
    expect(check(join(memory, 'dangling'))).toBeDefined();
  });

  it('follows a memory folder that is itself a link, and ignores a relative one', () => {
    const elsewhere = join(home, 'dotfiles');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(claude, 'linked'));
    expect(refusal(edit(join(elsewhere, 'a.md')), writable, join(claude, 'linked'))).toBeUndefined();
    expect(refusal(edit('memory/a.md'), writable, 'memory')).toBeDefined();
  });
});

describe('lead guard as a hook process', () => {
  // The compiled script is what Claude Code runs; type stripping runs the source the same way.
  // By its path, not the current folder's: a test starts in a folder of its own (tests/setup-env.ts).
  const script = fileURLToPath(new URL('../../src/hooks/lead-guard.ts', import.meta.url));
  const run = (input: string, env: Record<string, string>) =>
    spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], {
      input,
      env: { ...process.env, REIN_LEAD_MEMORY: '', ...env },
      encoding: 'utf8',
    });

  it('exits 0 to allow and 2 with the message on stderr to block', () => {
    const env = { REIN_LEAD_WRITABLE: writable };
    expect(run(JSON.stringify(edit(join(writable, 'a.md'))), env)).toMatchObject({ status: 0, stderr: '' });
    const blocked = run(JSON.stringify(edit(join(project, 'a.ts'))), env);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('rein: the lead does not edit files');
    expect(run('not json', env).status).toBe(2);
  });

  it('takes the memory folder from its own variable', () => {
    const memory = join(home, '.claude', 'projects', '-repos-shop', 'memory');
    const env = { REIN_LEAD_WRITABLE: writable, REIN_LEAD_MEMORY: memory };
    expect(run(JSON.stringify(edit(join(memory, 'MEMORY.md'))), env)).toMatchObject({ status: 0, stderr: '' });
    expect(run(JSON.stringify(edit(join(home, '.claude', 'settings.json'))), env).status).toBe(2);
  });

  describe('when the check itself fails', () => {
    let locked: string | undefined;
    afterEach(() => {
      if (locked) chmodSync(locked, 0o755);
      locked = undefined;
    });

    it('blocks a symlink loop (ELOOP), not lets the edit run', () => {
      symlinkSync(join(writable, 'loop'), join(writable, 'loop'));
      const blocked = run(JSON.stringify(edit(join(writable, 'loop'))), { REIN_LEAD_WRITABLE: writable });
      expect(blocked.status).toBe(2);
      expect(blocked.stderr).toContain('rein: the lead guard could not check this edit (too many symbolic links');
    });

    it.skipIf(process.getuid?.() === 0)('blocks a folder it cannot read (EACCES)', () => {
      locked = join(home, 'config');
      chmodSync(locked, 0o000);
      const blocked = run(JSON.stringify(edit(join(writable, 'a.md'))), { REIN_LEAD_WRITABLE: writable });
      expect(blocked.status).toBe(2);
      expect(blocked.stderr).toMatch(/could not check this edit \(EACCES/);
      expect(existsSync(home)).toBe(true);
    });
  });
});
