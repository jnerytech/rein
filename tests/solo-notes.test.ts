/** How rein knows a single session with a persona (ADR 0024): what it gives it as it starts, and its note's name. */
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepare, runSession } from '../src/launch.js';
import { noteText } from '../src/notes.js';
import { lookupProject } from '../src/project.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { suggestSessionName } from '../src/session-name.js';
import { folderMark, maySoloNoteBe, notedNames, soloNoteName, soloSession } from '../src/solo-notes.js';
import { stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');

/** A repository `shop` with a folder `apps/web` in it, and a home of its own. */
function project() {
  const base = realpathSync(tmpDir('rein-solo-'));
  const root = join(base, 'shop');
  const web = join(root, 'apps', 'web');
  mkdirSync(web, { recursive: true });
  sh(root, 'init', '--quiet');
  stubHome(join(base, 'home'));
  vi.stubEnv('XDG_CONFIG_HOME', join(base, 'config'));
  vi.stubEnv('XDG_STATE_HOME', join(base, 'state'));
  const note = (name: string) => write(join(root, '.rein', 'memory', `${name}.md`), noteText({ name, description: 'd', author: name, modified: '' }, 'x'));
  return { base, root, web, note };
}

const settingsOf = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1]!) as { env: Record<string, string>; permissions?: { allow?: string[] }; hooks?: object; model?: string };

describe('a single session with a persona', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('is told its persona and the folder it started in; none without a persona or outside a project', () => {
    const p = project();
    const folder = join(p.root, '.rein', 'memory');
    expect(soloSession('architect', 'en', p.web, '/rein/notes-index.js')!.solo).toMatchObject({
      env: { REIN_SOLO_PERSONA: 'architect', REIN_SOLO_FOLDER: p.web, REIN_SOLO_LANG: 'en' },
      // The record of who has seen the conversation (ADR 0026) is at its start, after each answer and at its end.
      hooks: { SessionStart: [{ hooks: [{ type: 'command' }] }, { matcher: 'compact' }, { hooks: [{ type: 'command' }] }], Stop: [{ hooks: [{ async: true }] }], SessionEnd: [{ hooks: [{ type: 'command' }] }] },
      permissions: { allow: [expect.stringContaining('.rein/memory/**')] },
    });
    const settings = soloSession('architect', 'en', p.web, '/rein/notes-index.js')!.solo as { hooks: { SessionStart: { hooks: { command: string; args?: string[] }[] }[] } };
    const [hook] = settings.hooks.SessionStart[0]!.hooks;
    expect([hook!.command, ...(hook!.args ?? [])].join(' ')).toContain(`${folder} solo ${lookupProject(p.web).key}`);
    // What it keeps through a compaction (ADR 0030): the state is that of the folder it is in by then.
    expect(soloSession('lead', 'en', p.web)!.solo).toMatchObject({ hooks: { PreCompact: [{ hooks: [expect.anything()] }], SessionStart: [expect.anything(), { matcher: 'compact' }, expect.anything()] } });
    // A folder rein would not read: the hook says why, and nothing may be read with no question.
    const { appendix } = soloSession('architect', 'en', p.web)!;
    expect(appendix).toContain(`keep notes in ${folder}, with their index in ${join(folder, 'MEMORY.md')}`);
    expect(appendix).toContain('`rein note <subject>`');
    // Work another session takes over is not left marked as waiting, for a third one to start again.
    expect(appendix).toContain('described as "Paused on …"');
    expect(appendix).not.toContain('{{');
    // The lead's persona reads and does not write.
    expect(soloSession('lead', 'en', p.web)!.appendix).not.toContain('rein note');
    write(join(folder, 'MEMORY.md'), '- [x](x.md) — committed\n');
    sh(p.root, 'add', '-f', '.rein/memory/MEMORY.md');
    expect(soloSession('architect', 'en', p.web)!.solo).not.toHaveProperty('permissions');
    expect(soloSession('architect', 'en', p.web)).not.toHaveProperty('appendix');
    expect(soloSession(undefined, 'en', p.web)).toBeUndefined();
    mkdirSync(join(p.base, 'loose'));
    expect(soloSession('architect', 'en', join(p.base, 'loose'))).toBeUndefined();
  });

  it('records no account where the --settings given bring a key helper, which its hook could not see', () => {
    const p = project();
    const hooks = (flags: string[]) => Object.keys((soloSession('architect', 'en', p.root, undefined, flags)!.solo as { hooks: object }).hooks);
    expect(hooks([])).toEqual(expect.arrayContaining(['Stop', 'SessionEnd']));
    expect(hooks(['--settings', JSON.stringify({ apiKeyHelper: 'echo made-up' })])).not.toContain('Stop');
    expect(hooks(['--settings', JSON.stringify({ model: 'opus' })])).toContain('Stop');
  });

  it('keeps the user\'s own --settings beside rein\'s', () => {
    const p = project();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = JSON.stringify({ model: 'opus', env: { MINE: '1' }, permissions: { allow: ['Read(//x/**)'] }, hooks: { SessionStart: [{ hooks: [] }] } });
    const args = prepare(catalog, { persona: 'architect', session: 'new', permission: 'default', lang: 'en', passthrough: ['--settings', user] }, { ...soloSession('architect', 'en', p.root), cwd: p.root });
    const settings = settingsOf(args);
    expect(settings).toMatchObject({ model: 'opus', env: { MINE: '1', REIN_SOLO_PERSONA: 'architect' } });
    expect(settings.permissions!.allow).toEqual(['Read(//x/**)', expect.stringContaining('.rein/memory/**')]);
    expect((settings.hooks as { SessionStart: object[] }).SessionStart).toHaveLength(4);
    expect(args.join('\n')).toContain('## Project notes');
  });

  it("starts with a --settings of the user's own that has a wrong shape, and leaves that part as it is", () => {
    const p = project();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const user of [{ hooks: { SessionStart: {} } }, { hooks: 'none' }, { permissions: { deny: 'Bash', allow: 7 } }, { permissions: 'all' }, { env: 'no' }]) {
      const args = prepare(catalog, { persona: 'architect', session: 'new', permission: 'default', lang: 'en', passthrough: ['--settings', JSON.stringify(user)] }, { ...soloSession('architect', 'en', p.root), cwd: p.root });
      const settings = settingsOf(args) as unknown as Record<string, Record<string, unknown>>;
      const [[part, value]] = Object.entries(user) as [[string, unknown]];
      if (typeof value !== 'object') {
        if (part !== 'env') expect(settings[part]).toBe(value);
        else expect(Object.keys(settings.env!)).not.toContain('0');
      } else for (const [key, mine] of Object.entries(value as object)) expect(settings[part]![key]).toEqual(mine);
      expect([user, settings.env?.REIN_SOLO_PERSONA, args.filter((arg) => arg === '--settings').length]).toEqual([user, 'architect', 1]);
    }
  });

  it('is not said of a claude started from inside it', async () => {
    project();
    vi.stubEnv('REIN_SOLO_PERSONA', 'architect');
    vi.stubEnv('REIN_SOLO_FOLDER', '/x');
    vi.stubEnv('REIN_SOLO_SESSION', 'aaaaaaaa-1111');
    expect(await runSession(process.execPath, ['-e', 'process.exit(Object.keys(process.env).some((name) => name.startsWith("REIN_SOLO_")) ? 9 : 0)'])).toEqual({ code: 0 });
  });

  it('passes over a number that a note of this folder has, and of no other folder', () => {
    const p = project();
    p.note('solo_web-architect-01');
    p.note(`solo_web-architect-03${folderMark(p.web)}`);
    p.note('solo_web-developer-07');
    p.note('how-to-build');
    expect(folderMark(p.root)).toBe('');
    expect(folderMark(p.web)).toMatch(/^-[0-9a-f]{4}$/);
    expect(notedNames(p.web, 'architect')).toEqual(['web-architect-03']);
    expect(suggestSessionName(p.web, 'architect', join(p.base, 'claude'), undefined, notedNames(p.web, 'architect'))).toBe('web-architect-04');
    p.note('solo_shop-architect-02');
    expect(notedNames(p.root, 'architect')).toEqual(['shop-architect-02']);
  });

  it('cuts a very long name, so the note can be written and another session can delete it', () => {
    const p = project();
    const session = { id: '0123abcd-ef', name: 'a'.repeat(260), nameSource: 'user' };
    const own = soloNoteName(session, p.web);
    expect(own.length).toBeLessThanOrEqual(128);
    expect(maySoloNoteBe(own, session)).toBe(true);
  });

  it('marks a second worktree of the repository, so its note is not the first one\'s', () => {
    const p = project();
    sh(p.root, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '--quiet', '--allow-empty', '-m', 'first');
    const other = join(p.base, 'other', 'shop');
    sh(p.root, 'worktree', 'add', '--quiet', other);
    expect(folderMark(p.root)).toBe('');
    expect(folderMark(other)).toMatch(/^-[0-9a-f]{4}$/);
  });

  it('names its note after a name the user or rein gave, else after its id', () => {
    const p = project();
    const id = '0123abcd-ef';
    expect(soloNoteName({ id, name: 'Shop Architect-01', nameSource: 'user' }, p.root)).toBe('solo_shop-architect-01');
    for (const nameSource of ['derived', 'auto', undefined]) expect(soloNoteName({ id, name: 'shop-4f', nameSource }, p.root)).toBe('solo_0123abcd');
    expect(soloNoteName({ id, name: '!!', nameSource: 'user' }, p.root)).toBe('solo_0123abcd');
  });
});
