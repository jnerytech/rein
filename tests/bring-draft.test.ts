/** Bringing a copy from the command line (ADR 0036, section 3): what is shown before the yes, what each answer does, and `edit`. */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bringDir, readBringList } from '../src/bring.js';
import { runBring } from '../src/bring-command.js';
import { contextFolder } from '../src/context.js';
import { MenuCancelled } from '../src/errors.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { setStorage } from '../src/project-storage.js';
import { projectPrivateDir } from '../src/project.js';
import { stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { terminal } from './fakes/terminal.js';
import { tmpDir } from './fakes/tmp.js';

const DOWN = '\u001b[B';
const UP = '\u001b[A';
const ENTER = '\r';
const ESC = '\u001b';
const SKILL = '---\nname: notes\ndescription: Writes the notes\n---\nDo it.\n';

const ROWS = Object.getOwnPropertyDescriptor(process.stderr, 'rows');

/** A VISUAL that replaces `from` with `to` in the file it is given: Node, since the `sed` of macOS takes `-i` another way. */
function replaces(from: string, to: string): string {
  const script = join(tmpDir('rein-bring-editor-'), 'replace.mjs');
  write(script, "import { readFileSync, writeFileSync } from 'node:fs';\nconst [from, to, file] = process.argv.slice(2);\nwriteFileSync(file, readFileSync(file, 'utf8').replace(from, to));\n");
  return `"${process.execPath}" "${script}" "${from}" "${to}"`;
}

/** A repository, and a person with a skill, instructions of their own and a server with a password. */
function world(files: Record<string, string> = {}) {
  // The fake terminal says no height, and clack then takes another one than rein does.
  Object.defineProperty(process.stderr, 'rows', { value: 60, configurable: true });
  const above = tmpDir('rein-bring-draft-');
  const [home, repo] = [join(above, 'home'), join(above, 'repo')];
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  write(join(home, '.claude/skills/notes/SKILL.md'), SKILL);
  write(join(home, '.claude/CLAUDE.md'), 'Answer briefly.\n');
  write(join(home, '.claude.json'), JSON.stringify({ mcpServers: { db: { command: 'db-server', args: ['-p', 'made-up-word'], env: { DB_PASSWORD: 'made-up-secret-123' } } } }));
  for (const [path, text] of Object.entries(files)) write(join(above, path), text);
  stubHome(home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  vi.stubEnv('CLAUDECODE', undefined);
  const env = process.env;
  const printed: string[] = [];
  const keep = (line: unknown) => void printed.push(String(line));
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  /** Runs `rein bring`, typing `keys` at each question it asks. */
  const run = async (argv: string[], ...keys: string[]): Promise<{ screen: string; said: string }> => {
    printed.length = 0;
    const { screen, type } = terminal();
    const done = runBring(argv, { cwd: repo, env, texts: MENU_TEXTS.en, terminal: true });
    // Settled, or it is at a question; what it throws is for the caller.
    done.catch(() => {});
    if (keys.length) await type(...keys);
    await done;
    return { screen: screen(), said: printed.join('\n') };
  };
  const list = () => readBringList(repo, env).items.map((item) => [item.kind, item.name, item.for]);
  return { above, home, repo, env, run, list, mine: join(bringDir(repo, env), 'mine'), inRepo: join(repo, '.claude/skills/notes/SKILL.md') };
}

afterEach(() => {
  if (ROWS) Object.defineProperty(process.stderr, 'rows', ROWS);
  else delete (process.stderr as { rows?: number }).rows;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('bringing a copy', () => {
  it('for the person alone, shows the files and writes them on Enter', async () => {
    const { run, list, mine } = world();
    const { screen, said } = await run(['add', 'skill', 'notes'], ENTER);
    for (const part of ['Bring the skill notes into this project, for you alone?', 'SKILL.md', `${SKILL.length} B`, 'Write it', 'Edit it first']) expect(screen).toContain(part);
    expect(screen).not.toContain('Everyone who has the repository');
    expect(said).toContain('The skill notes is in.');
    expect(said).toContain('/mine:notes');
    expect(said).toContain('rein bring edit skill notes');
    expect(readFileSync(join(mine, 'skills/notes/SKILL.md'), 'utf8')).toBe(SKILL);
    expect(list()).toEqual([['skill', 'notes', 'me']]);
  });

  it('for everyone, says that all see it and waits for a choice', async () => {
    const { run, list, inRepo } = world();
    const no = await run(['add', 'skill', 'notes', '--everyone'], ENTER);
    expect(no.screen).toContain('Put the skill notes in the repository, for everyone?');
    expect(no.screen).toContain('Everyone who has the repository will see it.');
    expect(no.said).toContain('Nothing was written.');
    expect(existsSync(inRepo)).toBe(false);
    const yes = await run(['add', 'skill', 'notes', '--everyone'], UP, UP, ENTER);
    expect(readFileSync(inRepo, 'utf8')).toBe(SKILL);
    expect(yes.said).toContain('Commit');
    expect(list()).toEqual([['skill', 'notes', 'everyone']]);
  });

  it('for everyone, shows the text that goes: whole when it fits, else its beginning and where to read the rest', async () => {
    // The box and the wrapping of the question cut a sentence and a path anywhere.
    const joined = (screen: string): string => screen.replace(/[│\s]/g, '');
    const short = await world().run(['add', 'skill', 'notes', '--everyone'], ESC);
    expect(short.screen).toContain('Do it.');
    expect(joined(short.screen)).toContain('knownkeyformats');
    const rules = Array.from({ length: 100 }, (_, index) => `rule number ${index + 1}.`).join('\n');
    const { run } = world({ 'home/.claude/skills/notes/SKILL.md': `${SKILL}${rules}\n` });
    const { screen } = await run(['add', 'skill', 'notes', '--everyone'], ESC);
    expect(screen).toContain('rule number 1.');
    expect(screen).not.toContain('rule number 100.');
    expect(screen).toMatch(/\d+ lines more\. All of it:/);
    expect(joined(screen)).toContain(join('.claude', 'skills', 'notes', 'SKILL.md'));
    const mine = await run(['add', 'skill', 'notes'], ESC);
    expect(mine.screen).not.toContain('rule number 1.');
    expect(joined(mine.screen)).not.toContain('knownkeyformats');
  });

  it('writes nothing on Esc, and stops on Ctrl+C', async () => {
    const { run, list, mine } = world();
    expect((await run(['add', 'skill', 'notes'], ESC)).said).toContain('Nothing was written.');
    await expect(run(['add', 'skill', 'notes'], '\u0003')).rejects.toThrow(MenuCancelled);
    expect([existsSync(mine), list()]).toEqual([false, []]);
  });

  it('writes the text as the editor left it, and leaves no file of the editor behind', async () => {
    const { run, mine, repo, env } = world();
    vi.stubEnv('VISUAL', replaces('Do it.', 'Done.'));
    const { type } = terminal();
    const done = runBring(['add', 'skill', 'notes'], { cwd: repo, env, texts: MENU_TEXTS.en, terminal: true });
    // Down to "Edit it first". The question comes again after the editor and drops what is typed before it is up, so
    // Enter, on "Write it", is pressed until the run ends.
    await type(DOWN, ENTER);
    const again = setInterval(() => process.stdin.push(ENTER), 100);
    try {
      await done;
    } finally {
      clearInterval(again);
    }
    expect(readFileSync(join(mine, 'skills/notes/SKILL.md'), 'utf8')).toContain('Done.');
    expect(readdirSync(bringDir(repo, env)).filter((name) => name.startsWith('edit-'))).toEqual([]);
  });

  it('for the person alone, names a file of theirs that bringing it again deletes, and waits for a choice', async () => {
    const { run, mine, home } = world();
    await run(['add', 'skill', 'notes'], ENTER);
    write(join(mine, 'skills/notes/extra.md'), 'Mine.\n');
    write(join(home, '.claude/skills/notes/SKILL.md'), `${SKILL}One more.\n`);
    const { screen, said } = await run(['add', 'skill', 'notes'], ENTER);
    expect(screen.replace(/[│\s]/g, '')).toContain('filesthattheoriginaldoesnot,andtheyaredeleted:extra.md.');
    expect(said).toContain('Nothing was written.');
    expect(existsSync(join(mine, 'skills/notes/extra.md'))).toBe(true);
    await run(['add', 'skill', 'notes'], UP, UP, ENTER);
    expect(existsSync(join(mine, 'skills/notes/extra.md'))).toBe(false);
  });

  it('keeps what was written in the editor when rein does not take it, and asks again', async () => {
    const { repo, env, inRepo } = world();
    vi.stubEnv('VISUAL', replaces('Do it.', `ghp_${'a'.repeat(36)}`));
    const { screen, type } = terminal();
    let over = false;
    const done = runBring(['add', 'skill', 'notes', '--everyone'], { cwd: repo, env, texts: MENU_TEXTS.en, terminal: true }).finally(() => void (over = true));
    // Up to "Edit it first". On the question that comes again, down to "Write it", which is refused.
    await type(UP, ENTER);
    await vi.waitFor(() => expect(screen()).toContain('ghp_'));
    // What was typed before the question is up is thrown away.
    await new Promise((up) => setTimeout(up, 250));
    await type(DOWN, ENTER);
    await vi.waitFor(() => expect([...vi.mocked(console.log).mock.calls, ...vi.mocked(console.error).mock.calls].join('\n')).toContain('holds a key'));
    expect(over).toBe(false);
    const again = setInterval(() => process.stdin.push(ESC), 100);
    try {
      await done;
    } finally {
      clearInterval(again);
    }
    expect(existsSync(inRepo)).toBe(false);
  });

  it('for everyone, names what goes with the private copy', async () => {
    const { run, mine } = world();
    await run(['add', 'skill', 'notes'], ENTER);
    write(join(mine, 'skills/notes/SKILL.md'), 'Changed by me.\n');
    const { screen } = await run(['add', 'skill', 'notes', '--everyone'], ESC);
    expect(screen).toContain('Your own copy is deleted, and with it what you changed in: SKILL.md.');
  });

  it('shows a server for everyone as it will be written, and asks to check the arguments', async () => {
    const { run, repo } = world();
    const { screen, said } = await run(['add', 'server', 'db', '--everyone'], UP, UP, ENTER);
    for (const part of ['made-up-word', '${DB_PASSWORD}', 'Each person sets these variables: DB_PASSWORD.', 'rein looks only for known key formats']) expect(screen).toContain(part);
    expect(screen).not.toContain('made-up-secret-123');
    expect(said).toContain('The server db is in.');
    expect(readFileSync(join(repo, '.mcp.json'), 'utf8')).not.toContain('made-up-secret-123');
  });

  it('refuses what holds a value of the .env, with no question', async () => {
    const { run, inRepo } = world({ 'repo/.env': 'TOKEN=made-up-token-42\n', 'home/.claude/skills/notes/notes.txt': 'use made-up-token-42\n' });
    await expect(run(['add', 'skill', 'notes', '--everyone'])).rejects.toMatchObject({ message: expect.anything() });
    expect(existsSync(inRepo)).toBe(false);
  });

  it('adds a CLAUDE.md once, and says where it is after that', async () => {
    const { run, repo, env } = world();
    const name = 'CLAUDE.md';
    await run(['add', 'claude-md', name], ENTER);
    expect((await run(['add', 'claude-md', name])).said).toContain('is in already');
    await expect(run(['add', 'claude-md', name, '--everyone'])).rejects.toThrow();
    const removed = (await run(['remove', 'claude-md', name])).said;
    expect(removed).toContain('is off the list, and sessions still get it from');
    expect(removed).not.toContain('do not have it');
    // Brought again, the text that stayed is not put in twice.
    await run(['add', 'claude-md', name], ENTER);
    expect(readFileSync(join(contextFolder(projectPrivateDir(repo, env)), 'all.md'), 'utf8').split('Answer briefly.')).toHaveLength(2);
  });

  it('puts a CLAUDE.md in the repository only where git goes on keeping it, and names the way there', async () => {
    const { run, repo, env } = world();
    // Nothing of rein's is ignored yet, and the first session here would ignore it.
    await expect(run(['add', 'claude-md', 'CLAUDE.md', '--everyone'])).rejects.toThrow('rein project store repo --no-gitignore');
    setStorage(repo, 'repo', { activeRuns: () => [], env, gitignore: false });
    await run(['add', 'claude-md', 'CLAUDE.md', '--everyone'], UP, UP, ENTER);
    expect(readFileSync(join(repo, '.rein/personas/en/all.md'), 'utf8')).toContain('Answer briefly.');
  });

  it('names the rule, and no command, where a rule that is not rein\'s leaves the instructions out', async () => {
    const { run, repo } = world();
    write(join(repo, '.gitignore'), '.rein/\n');
    const done = run(['add', 'claude-md', 'CLAUDE.md', '--everyone']);
    await expect(done).rejects.toThrow("by a rule that is not rein's (.gitignore:1)");
    await expect(run(['add', 'claude-md', 'CLAUDE.md', '--everyone'])).rejects.not.toThrow('rein project store');
  });

  it('shows the list whatever a file of the repository is, and names the one it cannot read', async () => {
    const { run, repo } = world();
    const file = join(repo, '.rein/personas/en/all.md');
    write(file, 'x'.repeat(70_000));
    const { said } = await run([]);
    expect(said.replaceAll(/\s+/g, ' ')).toContain(`skipping context file ${file}: over 64 KB`);
    expect(said).toContain('CLAUDE.md');
    rmSync(file);
    mkdirSync(join(repo, 'elsewhere'));
    write(join(repo, 'elsewhere/all.md'), 'Theirs.\n');
    symlinkSync(join(repo, 'elsewhere/all.md'), file);
    expect((await run([])).said).toContain('is a symbolic link');
  });

  it('does not delete a copy of theirs that they changed, on remove: it says where it is', async () => {
    const { run, mine, repo, env } = world();
    await run(['add', 'skill', 'notes'], ENTER);
    write(join(mine, 'skills/notes/more.md'), 'Mine.\n');
    const { said } = await run(['remove', 'skill', 'notes']);
    expect(said.replaceAll(/\s+/g, ' ')).toContain('differs from the original, so it is not deleted');
    expect(existsSync(join(mine, 'skills/notes'))).toBe(false);
    const aside = join(bringDir(repo, env), 'removed', 'skills');
    expect(readFileSync(join(aside, readdirSync(aside)[0]!, 'more.md'), 'utf8')).toBe('Mine.\n');
  });

  it('says that sessions still get what stays in the repository', async () => {
    const { run } = world();
    await run(['add', 'server', 'db', '--everyone'], UP, UP, ENTER);
    expect((await run(['remove', 'server', 'db'])).said).toMatch(/sessions still get it from .*\.mcp\.json/);
  });

  it('does not list as staying out what was removed and stayed in the repository or in the instructions', async () => {
    const { run, repo, env } = world();
    setStorage(repo, 'repo', { activeRuns: () => [], env, gitignore: false });
    for (const [kind, name] of [['skill', 'notes'], ['claude-md', 'CLAUDE.md'], ['server', 'db']] as const) {
      await run(['add', kind, name, '--everyone'], UP, UP, ENTER);
      await run(['remove', kind, name]);
    }
    const said = (await run([])).said;
    const stayed = said.slice(said.indexOf('sessions still get these'), said.indexOf('These stay out'));
    for (const part of ['notes', 'CLAUDE.md', 'db', '.mcp.json', 'all.md', 'take it out of the file or folder']) expect(stayed, part).toContain(part);
    rmSync(join(repo, '.claude/skills/notes'), { recursive: true });
    expect((await run([])).said.split('These stay out')[1]).toContain('notes');
  });

  it('says why remove and edit need a terminal, and does not say that they ask', async () => {
    const { repo, env } = world();
    for (const word of ['remove', 'edit']) {
      const done = runBring([word, 'skill', 'notes'], { cwd: repo, env, texts: MENU_TEXTS.en, terminal: false });
      await expect(done).rejects.toThrow(`rein bring ${word} needs a terminal: what comes into your sessions is changed there, by you.`);
    }
  });

  it('edits the copy that a session takes', async () => {
    const { run, mine } = world();
    expect((await run(['edit', 'skill', 'notes'])).said).toContain('There is no copy of the skill notes to edit.');
    await run(['add', 'skill', 'notes'], ENTER);
    vi.stubEnv('VISUAL', replaces('Do it.', 'Done.'));
    expect((await run(['edit', 'skill', 'notes'])).said).toContain('Edited:');
    expect(readFileSync(join(mine, 'skills/notes/SKILL.md'), 'utf8')).toContain('Done.');
  });

  it('takes a private copy away with its entry', async () => {
    const { run, mine, list } = world();
    await run(['add', 'skill', 'notes'], ENTER);
    await run(['remove', 'skill', 'notes']);
    expect([existsSync(join(mine, 'skills/notes')), list()]).toEqual([false, []]);
  });
});
