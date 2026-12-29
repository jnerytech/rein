/** Copies of the person's own texts into a project (ADR 0036, section 3): what a draft shows, where it goes, and what refuses it. */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bringDir, readBringList, type Thing } from '../src/bring.js';
import { draftFor, takeCopy } from '../src/bring-copy.js';
import { foundFor } from '../src/bring-found.js';
import { projectPrivateDir } from '../src/project.js';
import { setStorage } from '../src/project-storage.js';
import { repoOnlySession } from '../src/repo-only.js';
import { withoutValues } from '../src/server-values.js';
import { POSIX_MODES, stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const TOKEN = `ghp_${'a1b2c3d4'.repeat(4)}`;
const SKILL: Thing = { kind: 'skill', name: 'mango' };
const TEXT = '---\nname: mango\ndescription: Peels\n---\nPeel it.\n';

function world(files: Record<string, string> = {}) {
  const above = tmpDir('rein-copy-');
  const [home, repo] = [join(above, 'home'), join(above, 'repo')];
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  stubHome(home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  const claude = join(home, '.claude');
  write(join(claude, 'skills/mango/SKILL.md'), TEXT);
  for (const [path, text] of Object.entries(files)) write(join(above, path), text);
  const env = process.env;
  return {
    above, home, repo, claude, env,
    mine: join(bringDir(repo, env), 'mine'),
    draft: (thing: Thing, who: 'me' | 'everyone' = 'everyone') => draftFor(repo, env, thing, who),
    list: () => readBringList(repo, env).items.map(({ kind, name, for: who }) => [kind, name, who]),
    read: (path: string) => readFileSync(join(above, path), 'utf8'),
  };
}
const withServer = (definition: object, more: Record<string, string> = {}) => world({ 'home/.claude.json': JSON.stringify({ mcpServers: { db: definition } }), ...more });
const DB: Thing = { kind: 'server', name: 'db' };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('a copy for the person alone', () => {
  it('is shown first, then written with its edit as one plugin folder that a session gets', () => {
    const { draft, mine, repo, env, list } = world({ 'home/.claude/skills/mango/bin/peel.sh': 'echo hi\n' });
    chmodSync(join(process.env.HOME!, '.claude/skills/mango/bin/peel.sh'), 0o755);
    const shown = draft(SKILL, 'me');
    expect(shown).toMatchObject({ to: join(mine, 'skills/mango'), text: TEXT, before: undefined, left: [], refused: undefined });
    expect(shown.files).toEqual([{ path: 'SKILL.md', bytes: TEXT.length }, { path: 'bin/peel.sh', bytes: 8 }]);
    expect(existsSync(mine)).toBe(false);
    expect(shown.write(`${TEXT}Slowly.\n`)).toBeUndefined();
    expect(readFileSync(join(mine, 'skills/mango/SKILL.md'), 'utf8')).toBe(`${TEXT}Slowly.\n`);
    expect(JSON.parse(readFileSync(join(mine, '.claude-plugin/plugin.json'), 'utf8'))).toMatchObject({ name: 'mine' });
    if (POSIX_MODES) expect(['bin/peel.sh', 'SKILL.md'].map((path) => statSync(join(mine, 'skills/mango', path)).mode & 0o777)).toEqual([0o700, 0o600]);
    expect(list()).toEqual([['skill', 'mango', 'me']]);
    expect(JSON.stringify(repoOnlySession(repo, env, '/no/such'))).toContain(JSON.stringify(mine).slice(1, -1));
  });

  it('takes the place of the one before, whole, and shows its text', () => {
    const { draft, mine, claude } = world({ 'home/.claude/skills/mango/old.md': 'old' });
    draft(SKILL, 'me').write('Mine.\n');
    rmSync(join(claude, 'skills/mango/old.md'));
    const again = draft(SKILL, 'me');
    expect([again.before, again.text]).toEqual(['Mine.\n', TEXT]);
    expect(again.write()).toBeUndefined();
    expect(readdirSync(join(mine, 'skills'))).toEqual(['mango']);
    expect(readdirSync(join(mine, 'skills/mango'))).toEqual(['SKILL.md']);
  });

  it('may hold a key, which is shown', () => {
    const { draft } = world({ 'home/.claude/agents/ops.md': `Use\n${TOKEN}\n` });
    const shown = draft({ kind: 'agent', name: 'ops' }, 'me');
    expect([shown.refused, shown.keys]).toEqual([undefined, [{ file: 'ops.md', line: 2 }]]);
  });

  it('of an agent says which of its fields do nothing there', () => {
    const { draft } = world({ 'home/.claude/agents/ops.md': '---\nname: ops\npermissionMode: plan\nhooks:\n  Stop: []\n---\nmcpServers: no field\n' });
    const agent: Thing = { kind: 'agent', name: 'ops' };
    expect([draft(agent, 'me').left, draft(agent).left]).toEqual([['hooks', 'permissionMode'], []]);
  });

  it.each([['agent', 'ops', 'agents/ops.md'], ['command', 'git/sync', 'commands/git/sync.md']] as const)('keeps a changed %s whose original is gone', (kind, name, path) => {
    const { draft, mine, repo, env, claude } = world({ [`home/.claude/${path}`]: 'Original.\n' });
    const thing: Thing = { kind, name };
    expect(draft(thing, 'me').write()).toBeUndefined();
    write(join(mine, path), 'Mine.\n');
    rmSync(join(claude, path));
    const { kept } = takeCopy(repo, env, { ...thing, for: 'me', from: join(claude, path) });
    expect(readFileSync(kept!, 'utf8')).toBe('Mine.\n');
    expect(existsSync(join(mine, path))).toBe(false);
  });

  it('is not said to be out where a changed one cannot be moved aside', () => {
    const { draft, mine, repo, env, claude, above } = world();
    draft(SKILL, 'me').write();
    write(join(mine, 'skills/mango/more.md'), 'Mine.\n');
    mkdirSync(join(above, 'elsewhere'));
    symlinkSync(join(above, 'elsewhere'), join(bringDir(repo, env), 'removed'), 'junction');
    expect(takeCopy(repo, env, { ...SKILL, for: 'me', from: join(claude, 'skills/mango') })).toEqual({ stays: join(mine, 'skills/mango') });
    expect(existsSync(join(mine, 'skills/mango/more.md'))).toBe(true);
  });

  it('goes away with its entry, and only there', () => {
    const { draft, mine, repo, env, claude } = world();
    draft(SKILL, 'me').write();
    expect(takeCopy(repo, env, { ...SKILL, for: 'me', from: join(claude, 'skills/mango') })).toEqual({});
    expect(existsSync(join(mine, 'skills/mango'))).toBe(false);
    draft(SKILL).write();
    expect(takeCopy(repo, env, { ...SKILL, for: 'everyone' })).toEqual({ stays: join(repo, '.claude/skills/mango/SKILL.md') });
    expect(existsSync(join(repo, '.claude/skills/mango/SKILL.md'))).toBe(true);
  });

  it.skipIf(!POSIX_MODES)('leaves nothing where the list cannot be kept', () => {
    const { draft, mine, repo, env } = world();
    mkdirSync(bringDir(repo, env), { recursive: true });
    chmodSync(bringDir(repo, env), 0o777);
    expect(draft(SKILL, 'me').write()).toEqual({ why: 'no-store' });
    expect(existsSync(mine)).toBe(false);
  });
});

describe('a copy for everyone', () => {
  it('goes in the .claude of the repository: a skill, an agent, a command', () => {
    const { draft, repo, list } = world({ 'home/.claude/agents/ops.md': 'Ops', 'home/.claude/commands/git/sync.md': 'Sync' });
    for (const thing of [SKILL, { kind: 'agent', name: 'ops' }, { kind: 'command', name: 'git/sync' }] as Thing[]) expect(draft(thing).write()).toBeUndefined();
    expect(['skills/mango/SKILL.md', 'agents/ops.md', 'commands/git/sync.md'].map((path) => readFileSync(join(repo, '.claude', path), 'utf8'))).toEqual([TEXT, 'Ops', 'Sync']);
    expect(list().map(([, , who]) => who)).toEqual(['everyone', 'everyone', 'everyone']);
  });

  it.each<[string, Record<string, string>, object]>([
    ['a key in any file', { 'home/.claude/skills/mango/ref/a.md': `x\n${TOKEN}` }, { why: 'key', file: 'ref/a.md', line: 2 }],
    ['a key in UTF-16', { 'home/.claude/skills/mango/a.txt': [...TOKEN].join('\0') }, { why: 'key', file: 'a.txt', line: 1 }],
    ['a file that by its name holds one', { 'home/.claude/skills/mango/.env': 'A=1' }, { why: 'key', file: '.env' }],
    ['a value of the .env of the project', { 'repo/.env': 'DB_PASSWORD=correct-horse-9\n', 'home/.claude/skills/mango/a.md': 'type correct-horse-9' }, { why: 'value', file: 'a.md' }],
    ['more than 5 MB', { 'home/.claude/skills/mango/big': 'x'.repeat(5 * 1024 * 1024) }, { why: 'too-big' }],
    ['a skill of the repository with that name', { 'repo/.claude/skills/mango/SKILL.md': 'Theirs' }, { why: 'there' }],
    ['a place git leaves out', { 'repo/.gitignore': '.claude/\n' }, { why: 'ignored' }],
  ])('is refused for %s, and writes nothing', (_name, files, refused) => {
    const { draft, repo, list } = world(files);
    const shown = draft(SKILL);
    expect(shown.refused).toMatchObject(refused);
    expect(shown.write()).toMatchObject(refused);
    expect(list()).toEqual([]);
    expect(existsSync(join(repo, '.claude/skills/mango/SKILL.md')) && readFileSync(join(repo, '.claude/skills/mango/SKILL.md'), 'utf8')).not.toBe(TEXT);
  });

  it('takes the place of the private copy, which goes', () => {
    const { draft, mine, repo, env, list } = world({ 'home/.claude/skills/kiwi/SKILL.md': 'Kiwi' });
    draft(SKILL, 'me').write();
    draft({ kind: 'skill', name: 'kiwi' }, 'me').write();
    expect(draft(SKILL).dropped).toEqual([]);
    // What the person changed in it goes with it, so the draft says so.
    write(join(mine, 'skills/mango/SKILL.md'), 'Mine');
    write(join(mine, 'skills/mango/deep/my-notes.md'), 'Added');
    expect(draft(SKILL).dropped).toEqual(['SKILL.md', 'deep/my-notes.md']);
    expect(draft(SKILL).write()).toBeUndefined();
    expect(readdirSync(join(mine, 'skills'))).toEqual(['kiwi']);
    expect(list()).toEqual([['skill', 'kiwi', 'me'], ['skill', 'mango', 'everyone']]);
    // Not back beside it: the two would be one name with two texts.
    expect(draft(SKILL, 'me').write()).toEqual({ why: 'there', file: join(repo, '.claude/skills/mango') });
    expect(repoOnlySession(repo, env, '/no/such').pluginFolders).toEqual([mine]);
  });

  it('never goes over what somebody wrote while the draft was open', () => {
    const { draft, repo, read, list } = world({ 'home/.claude/skills/mango/a.md': 'A' });
    const place = join(repo, '.claude/skills/mango');
    const first = draft(SKILL);
    write(join(place, 'SKILL.md'), 'Theirs');
    expect(first.write()).toEqual({ why: 'there', file: place });
    expect([read('repo/.claude/skills/mango/SKILL.md'), list()]).toEqual(['Theirs', []]);
    rmSync(place, { recursive: true });
    draft(SKILL).write();
    // One of rein's that somebody changed is shown, and goes only as it was shown.
    write(join(place, 'a.md'), 'Changed');
    const again = draft(SKILL);
    expect(again.files).toEqual([{ path: 'SKILL.md', bytes: TEXT.length }, { path: 'a.md', bytes: 1, replaces: true }]);
    write(join(place, 'a.md'), 'Changed again');
    expect(again.write()).toEqual({ why: 'there', file: join(place, 'a.md') });
    expect(draft(SKILL).write()).toBeUndefined();
    expect(read('repo/.claude/skills/mango/a.md')).toBe('A');
  });

  it('is checked again after the edit', () => {
    const { draft, list } = world();
    expect(draft(SKILL).write(`token ${TOKEN}`)).toMatchObject({ why: 'key', file: 'SKILL.md', line: 1 });
    expect(list()).toEqual([]);
  });

  it('follows no link: not one of the skill, nor one of the repository', () => {
    const { draft, above, claude, repo } = world({ 'secret.txt': 'private', 'home/.claude/skills/mango/ref/a.md': 'A' });
    symlinkSync(join(above, 'secret.txt'), join(claude, 'skills/mango/s.txt'));
    expect(draft(SKILL)).toMatchObject({ left: ['s.txt'], refused: undefined });
    expect(draft(SKILL).write()).toBeUndefined();
    rmSync(join(repo, '.claude/skills/mango/ref'), { recursive: true });
    mkdirSync(join(above, 'elsewhere'));
    symlinkSync(join(above, 'elsewhere'), join(repo, '.claude/skills/mango/ref'));
    expect(draft(SKILL).write()).toMatchObject({ why: 'link' });
    rmSync(join(repo, '.claude'), { recursive: true });
    symlinkSync(join(above, 'elsewhere'), join(repo, '.claude'));
    expect(draft(SKILL).write()).toMatchObject({ why: 'link' });
    expect(readdirSync(join(above, 'elsewhere'))).toEqual([]);
  });

  it('shows each line with something personal, and the text of a SKILL.md that is a link', () => {
    const { draft, above, claude, home } = world();
    write(join(above, 'dotfiles/SKILL.md'), `Look\nin ${home}/notes\n`);
    rmSync(join(claude, 'skills/mango/SKILL.md'));
    symlinkSync(join(above, 'dotfiles/SKILL.md'), join(claude, 'skills/mango/SKILL.md'));
    expect(draft(SKILL)).toMatchObject({ text: `Look\nin ${home}/notes\n`, left: [], personal: [{ file: 'SKILL.md', line: 2, what: 'a home folder' }] });
  });

  it('of what is not there, or does not go there, is refused', () => {
    const { draft } = withServer({ command: 'db' });
    expect(draft({ kind: 'skill', name: '../../x' }).refused).toEqual({ why: 'gone' });
    expect(draft(DB, 'me').refused).toEqual({ why: 'kind' });
  });
});

describe('a CLAUDE.md', () => {
  const RULE: Thing = { kind: 'claude-md', name: 'rules/go.md' };
  const RULES = { 'home/.claude/rules/go.md': '---\npaths: "**/*.go"\n---\nUse gofmt.\n' };

  it.each(['me', 'everyone'] as const)('goes at the end of the instructions of the project, once: %s', (who) => {
    const { draft, repo, env } = world(RULES);
    // For everyone, git has to go on keeping rein's folder.
    setStorage(repo, 'repo', { activeRuns: () => [], env, gitignore: false });
    const file = join(who === 'me' ? projectPrivateDir(repo, env) : join(repo, '.rein'), 'personas/en/all.md');
    write(file, 'Before.\n');
    expect(draft(RULE, who)).toMatchObject({ to: file, text: 'Use gofmt.' });
    expect(draft(RULE, who).write()).toBeUndefined();
    expect(readFileSync(file, 'utf8')).toBe('Before.\n\nUse gofmt.\n');
    // For nobody else either: the text would be there twice.
    for (const other of ['me', 'everyone'] as const) expect(draft(RULE, other).write()).toEqual({ why: 'there', file });
  });

  it('is refused where the instructions would be too large to load', () => {
    const { draft, repo, env } = world(RULES);
    write(join(projectPrivateDir(repo, env), 'personas/en/all.md'), 'x'.repeat(64 * 1024 - 5));
    expect(draft(RULE, 'me').refused).toEqual({ why: 'too-big', most: 64 * 1024 });
  });
});

describe('a server for everyone', () => {
  it('is added to .mcp.json with variables for its values, and nothing else there changes', () => {
    const { draft, repo, read } = withServer({ command: 'db', env: { DB_TOKEN: 'abc', MODE: 'fast' }, timeout: 5 }, { 'repo/.mcp.json': '{"note":1,"mcpServers":{"a":{"command":"a"}}}' });
    const shown = draft(DB);
    expect(shown).toMatchObject({ to: join(repo, '.mcp.json'), variables: ['DB_TOKEN', 'MODE'], left: ['timeout'], refused: undefined });
    expect(shown.text).not.toContain('abc');
    expect(shown.write()).toBeUndefined();
    expect(JSON.parse(read('repo/.mcp.json'))).toEqual({ note: 1, mcpServers: { a: { command: 'a' }, db: { command: 'db', env: { DB_TOKEN: '${DB_TOKEN}', MODE: '${MODE}' } } } });
  });

  it('leaves one that somebody added meanwhile, and the indent of the file', () => {
    const { draft, repo, read } = withServer({ command: 'db' }, { 'repo/.mcp.json': '{\n\t"mcpServers": {}\n}\n' });
    const open = draft(DB);
    const theirs = '{\n\t"mcpServers": {\n\t\t"db": {\n\t\t\t"command": "theirs"\n\t\t}\n\t}\n}\n';
    write(join(repo, '.mcp.json'), theirs);
    expect(open.write()).toMatchObject({ why: 'there' });
    expect(read('repo/.mcp.json')).toBe(theirs);
    write(join(repo, '.mcp.json'), '{\n\t"mcpServers": {}\n}\n');
    expect(draft(DB).write()).toBeUndefined();
    expect(read('repo/.mcp.json')).toBe(theirs.replace('theirs', 'db'));
  });

  it('takes no value back by an edit, and no text that is not JSON', () => {
    const { draft, repo } = withServer({ command: 'db', env: { DB_TOKEN: 'abcdef' } });
    const edit = (definition: object) => draft(DB).write(JSON.stringify(definition));
    expect(edit({ command: 'db', env: { DB_TOKEN: 'other' } })).toMatchObject({ why: 'key' });
    expect(edit({ command: 'db', args: ['abcdef'] })).toMatchObject({ why: 'value' });
    expect(draft(DB).write('{')).toMatchObject({ why: 'not-json' });
    expect(existsSync(join(repo, '.mcp.json'))).toBe(false);
    expect(edit({ command: 'db', args: ['--fast'], env: { DB_TOKEN: '${DB_TOKEN}' }, timeout: 9 })).toBeUndefined();
  });

  it.each([['{', 'not-json'], ['{"mcpServers":{"db":{"command":"theirs"}}}', 'there']])('is refused beside %s', (text, why) => {
    expect(withServer({ command: 'db' }, { 'repo/.mcp.json': text }).draft(DB).refused).toMatchObject({ why });
  });
});

describe('the values of a server', () => {
  const ID = 'a1b2c3d4e5f6a7b8c9d0e1f2';
  it.each<[string, object, object, string[]]>([
    ['headers', { url: 'https://x.dev/mcp', headers: { Authorization: 'Bearer abc' } }, { url: 'https://x.dev/mcp', headers: { Authorization: '${DB_AUTHORIZATION}' } }, ['DB_AUTHORIZATION']],
    ['a variable already', { command: 'x', env: { A: '${MY_A}' } }, { command: 'x', env: { A: '${MY_A}' } }, ['MY_A']],
    ['a variable with a default', { command: 'x', env: { A: '${MY_A:-s3cret}' } }, { command: 'x', env: { A: '${A}' } }, ['A']],
    ['a flag and its value', { command: 'x', args: ['--api-key', 'abc', '--token=def', '-v'] }, { command: 'x', args: ['--api-key', '${DB_API_KEY}', '--token=${DB_TOKEN}', '-v'] }, ['DB_API_KEY', 'DB_TOKEN']],
    ['a header as an argument', { command: 'npx', args: ['mcp-remote', 'https://x.dev/sse', '--header', 'Authorization: Bearer abc'] }, { command: 'npx', args: ['mcp-remote', 'https://x.dev/sse', '--header', 'Authorization: ${DB_AUTHORIZATION}'] }, ['DB_AUTHORIZATION']],
    ['a line for a shell', { command: 'sh', args: ['-c', 'API_TOKEN=abc run --fast'] }, { command: 'sh', args: ['-c', 'API_TOKEN=${DB_API_TOKEN} run --fast'] }, ['DB_API_TOKEN']],
    ['an address with a password', { command: 'pg', args: ['postgres://me:pw@h/db'] }, { command: 'pg', args: ['postgres://${DB_LOGIN}@h/db'] }, ['DB_LOGIN']],
    ['the path and the query of an address', { url: `https://x.dev/s/${ID}/mcp?api_key=k&v=2` }, { url: 'https://x.dev/s/${DB_TOKEN}/mcp?api_key=${DB_API_KEY}&v=2' }, ['DB_TOKEN', 'DB_API_KEY']],
    ['a value of env said again', { command: 'x', args: ['--u', 'hunter22'], env: { P: 'hunter22' } }, { command: 'x', args: ['--u', '${P}'], env: { P: '${P}' } }, ['P']],
    ['a header in one argument with its flag', { command: 'x', args: ['--header=Authorization: Bearer hunterx', '--header=X-Api-Key: huntery'] }, { command: 'x', args: ['--header=Authorization: ${DB_AUTHORIZATION}', '--header=X-Api-Key: ${DB_X_API_KEY}'] }, ['DB_AUTHORIZATION', 'DB_X_API_KEY']],
    ['the fields of a connection', { command: 'x', args: ['--db', 'Server=h;User=sa;Password=hunterx;'] }, { command: 'x', args: ['--db', 'Server=h;User=sa;Password=${DB_PASSWORD};'] }, ['DB_PASSWORD']],
    ['one with a space, in quotes', { command: 'sh', args: ['-c', "PASSWORD='hunt er' run"] }, { command: 'sh', args: ['-c', 'PASSWORD=${DB_PASSWORD} run'] }, ['DB_PASSWORD']],
    ['an argument that is JSON', { command: 'x', args: ['--config', '{"apiKey":"hunterx"}', '--more={"a":1}'] }, { command: 'x', args: ['--config', '${DB_CONFIG}', '--more=${DB_MORE}'] }, ['DB_CONFIG', 'DB_MORE']],
    ['a token in the program', { command: ID }, { command: '${DB_TOKEN}' }, ['DB_TOKEN']],
    ['two values, one beside a variable of that name', { command: 'x', args: ['--token', 'other1'], env: { A: '${DB_TOKEN}' } }, { command: 'x', args: ['--token', '${DB_TOKEN_2}'], env: { A: '${DB_TOKEN}' } }, ['DB_TOKEN_2', 'DB_TOKEN']],
    ['nothing to hide', { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2025.1.14', '/data'] }, { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2025.1.14', '/data'] }, []],
  ])('become variables: %s', (_name, from, definition, variables) => {
    expect(withoutValues('db', from)).toMatchObject({ definition, variables });
    // A second time nothing changes, or an edit of what is shown would be refused.
    expect(withoutValues('db', definition).definition).toEqual(definition);
  });
});
