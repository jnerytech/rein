/** `rein bring` (ADR 0036, section 3): what it lists, what `add` and `remove` change, and who may change it. */
import { setProjectIsolated } from '../src/isolation.js';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBringList } from '../src/bring.js';
import { listMessages, pickOptions, runBring, ways } from '../src/bring-command.js';
import { foundFor } from '../src/bring-found.js';
import { contextFolder } from '../src/context.js';
import { reinConfigDir } from '../src/locations.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { hasOpencodeMember } from '../src/team/opencode-here.js';
import { type TeamRun, writeRun } from '../src/team/registry.js';
import { messageLines } from '../src/message.js';
import { stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const KEY = 'sk-fake-user-key-1234';
const HOOK = 'PreToolUse (Bash): ~/bin/no-force-push.sh';

/** A repository, and a person with a guard, two servers, a skill and instructions to rein. */
function world() {
  const above = tmpDir('rein-bring-command-');
  const home = join(above, 'home');
  const repo = join(above, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  const put = (path: string, value: string | object) => write(join(home, path), typeof value === 'string' ? value : JSON.stringify(value));
  put('.claude/settings.json', { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `~/bin/no-force-push.sh --token=${KEY}` }] }] } });
  put('.claude.json', { mcpServers: { postgres: { command: 'node', args: [`--password=${KEY}`] }, 'my server': { url: `https://x.example/?key=${KEY}` } } });
  put('.claude/skills/notes/SKILL.md', '---\nname: notes\ndescription: Writes the notes of a release\n---\nDo it.\n');
  stubHome(home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
  vi.stubEnv('CLAUDECODE', undefined);
  const env = process.env;
  write(join(contextFolder(reinConfigDir(env)), 'all.md'), 'Be brief.\nSay what you did.\n');
  const said: string[] = [];
  const keep = (line: unknown) => void said.push(String(line));
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  const run = async (...argv: string[]) => {
    said.length = 0;
    await runBring(argv, { cwd: repo, env, texts: MENU_TEXTS.en, terminal: true, opencode: hasOpencodeMember(repo) });
    return said.join('\n');
  };
  return { repo, env, run, said, names: () => readBringList(repo, env).items.map((item) => `${item.kind} ${item.name}`) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('rein bring', () => {
  it('says in the list that the project is not isolated, and that a team that runs takes a change with /restart', async () => {
    const { repo, env, run } = world();
    expect(await run()).not.toContain('not isolated');
    const found = foundFor(repo, env);
    const said = (around: Parameters<typeof listMessages>[3]) => listMessages(found, 'shop', MENU_TEXTS.en, around).map((message) => message.title).join('\n');
    expect(said({ running: true })).toContain('type /restart in it');
    expect(said({})).not.toContain('/restart');
    expect(setProjectIsolated(repo, env, false)).toBe(true);
    expect(await run()).toContain('This project is not isolated: its sessions have all of your setup.');
  });

  it('lists what comes in and what stays out, with no definition and no key', async () => {
    const { run } = world();
    const list = await run();
    const [within, without] = list.split(MENU_TEXTS.en.bring.out);
    // By its script and when it runs, never by the event's name.
    expect(within).toContain('no-force-push.sh');
    expect(within).toContain('before each command');
    expect(within).not.toContain('PreToolUse');
    expect(within).toContain('a guard, on until you decide');
    for (const part of ['postgres', 'a program with your access', 'my server', 'an address the session talks to', 'notes', '"Writes the notes of a release"', 'all.md', '2 lines']) expect(without, part).toContain(part);
    expect(list).toContain('rein bring add <kind> <name>');
    expect(list).not.toContain(KEY);
  });

  it('brings one in by name, and takes it out', async () => {
    const { run, names } = world();
    expect(await run('add', 'server', 'postgres')).toContain('The server postgres is in. Isolated sessions that start from now on have it.');
    expect(names()).toEqual(['server postgres']);
    expect(await run('add', 'server', 'postgres')).toContain('is in already');
    // A name with blanks, given without quotes.
    await run('add', 'server', 'my', 'server');
    expect(names()).toEqual(['server postgres', 'server my server']);
    expect(await run('remove', 'server', 'postgres')).toContain('is out. Isolated sessions that start from now on do not have it.');
    expect(names()).toEqual(['server my server']);
    expect(await run('remove', 'server', 'postgres')).toContain('is not in');
  });

  it('leaves a guard out and says that it protects no more, and brings it back', async () => {
    const { repo, env, run, names } = world();
    const [guard] = foundFor(repo, env).things.filter((thing) => thing.isGuard);
    expect(await run('remove', 'hook', guard!.name)).toContain('it no longer protects them');
    expect(foundFor(repo, env).things.find((thing) => thing.isGuard)!.decision).toBe('out');
    await run('add', 'hook', guard!.name);
    expect(names()).toEqual([`hook ${guard!.name}`]);
  });

  it('names the variables of the person that pass with a hook', async () => {
    const { repo, env, run } = world();
    write(join(env.HOME!, '.claude', 'settings.json'), JSON.stringify({ env: { SHOP_REGION: 'north-made-up' }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'true' }] }] } }));
    const hook = foundFor(repo, env).things.find((thing) => thing.kind === 'hook')!;
    for (const shown of [await run(), await run('add', 'hook', hook.name)]) {
      expect(shown).toContain('these variables of yours pass too: SHOP_REGION.');
      expect(shown).not.toContain('north-made-up');
    }
    expect(await run('add', 'server', 'postgres')).not.toContain('SHOP_REGION');
  });

  it('says that instructions reach a member on opencode, only where the project has one', async () => {
    const { repo, run } = world();
    const line = MENU_TEXTS.en.bring.state.opencode;
    expect(await run()).not.toContain(line);
    const team = (member: object) => write(join(repo, '.rein', 'teams', 'shop.json'), JSON.stringify({ members: [{ name: 'dev', persona: 'developer', ...member }] }));
    team({});
    expect(await run()).not.toContain(line);
    team({ program: 'opencode', model: 'x/y' });
    const list = await run();
    expect(list).toContain(line);
    expect(list.split('\n').filter((one) => one.includes('postgres'))[0]).not.toContain('opencode');
  });

  it('counts a member on opencode of a team that was started, whose record keeps the program beside its session', async () => {
    const { repo, run } = world();
    const line = MENU_TEXTS.en.bring.state.opencode;
    const member = { name: 'dev', persona: 'developer', session: 'shop-team-01-dev', host: { kind: 'tmux' as const, id: 'rein-shop-team-01-dev' }, autocompact: 'off', addedAt: '2026-01-01T00:00:00Z', program: { name: 'opencode' as const, session: 'ses_made_up' } };
    const record: TeamRun = { run: 'shop-team-01', team: 'team', cwd: repo, startedAt: '2026-01-01T00:00:00Z', lead: { persona: 'lead', autocompact: 'off', session: 'shop-team-01-lead' }, members: [member], options: { lang: 'en', permission: 'yolo' as const, workDir: join(repo, '..', 'work') }, stoppedAt: '2026-01-02T00:00:00Z' };
    writeRun({ ...record, cwd: join(repo, '..', 'other') });
    expect(await run()).not.toContain(line);
    writeRun(record);
    expect(await run()).toContain(line);
  });

  it("says in one line that the account's connectors stay out, only to whoever has some", async () => {
    const { env, run } = world();
    const line = MENU_TEXTS.en.bring.connectors;
    expect(await run()).not.toContain('claude.ai');
    write(join(env.HOME!, '.claude.json'), JSON.stringify({ claudeAiMcpEverConnected: ['claude.ai One', 'claude.ai Two'] }));
    expect((await run()).split(line)).toHaveLength(2);
    await expect(run('add', 'connectors', 'claude.ai')).rejects.toThrow('is no kind of thing to bring');
  });

  it('says in the menu which of the two a pick does', async () => {
    const { repo, env, run } = world();
    await run('add', 'server', 'postgres');
    const rows = pickOptions(foundFor(repo, env).things, MENU_TEXTS.en);
    const hint = (label: string) => rows.find((row) => row.label === label)!.hint;
    expect(hint('server postgres')).toMatch(/^Enter takes it out; /);
    expect(hint('instructions all.md')).toMatch(/^Enter brings it in; /);
    // On until the person decides: the pick keeps it.
    expect(hint('hook no-force-push.sh')).toMatch(/^Enter brings it in; before each command; a guard, on until you decide/);
  });

  it('says that a guard stops protecting when its script also only watches, listed first', async () => {
    const { run } = world();
    const entry = [{ hooks: [{ type: 'command', command: '~/bin/on-event.sh' }] }];
    write(join(process.env.HOME!, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: entry, PreToolUse: entry, Stop: entry } }));
    expect(await run('add', 'hook', 'on-event.sh')).toContain('on-event.sh');
    const out = await run('remove', 'hook', 'on-event.sh');
    expect(out).toContain('As a guard, it no longer protects them.');
    expect(out.match(/no longer protects/g)).toHaveLength(1);
  });

  it('takes --everyone for add alone, and copies a hook for nobody', async () => {
    const { repo, env, run, names } = world();
    await expect(run('remove', 'server', 'postgres', '--everyone')).rejects.toThrow(MENU_TEXTS.en.bring.usage);
    await expect(run('add', 'hook', foundFor(repo, env).things.find((thing) => thing.isGuard)!.name, '--everyone')).rejects.toThrow('A hook comes in for you alone');
    expect(names()).toEqual([]);
  });

  it('offers in the menu what can be done with the thing picked', async () => {
    const { repo, env, run } = world();
    const ways_ = (label: string) => ways(foundFor(repo, env).things.find((thing) => `${thing.kind} ${thing.name}` === label)!, MENU_TEXTS.en).map((way) => way.value);
    expect(ways_('skill notes')).toEqual(['me', 'everyone']);
    expect(ways_('server postgres')).toEqual(['me', 'everyone']);
    expect(ways_(`hook ${HOOK}`)).toEqual(['me']);
    await run('add', 'server', 'postgres');
    expect(ways_('server postgres')).toEqual(['remove']);
  });

  it('refuses a kind or a name there is none of, and a line it cannot read', async () => {
    const { run } = world();
    await expect(run('add', 'servers', 'postgres')).rejects.toThrow('The kinds: hook, plugin, server');
    await expect(run('add', 'server', 'mysql')).rejects.toThrow('You have no server called mysql.');
    for (const argv of [['add'], ['add', 'server'], ['drop', 'server', 'postgres']]) await expect(run(...argv), argv.join(' ')).rejects.toThrow(MENU_TEXTS.en.bring.usage);
  });

  it('shows the list to a session and changes nothing for it, nor with no terminal', async () => {
    const { repo, env, run, names } = world();
    await expect(runBring(['add', 'server', 'postgres'], { cwd: repo, env, texts: MENU_TEXTS.en, terminal: false })).rejects.toThrow('terminal');
    vi.stubEnv('CLAUDECODE', '1');
    expect(await run()).toContain('postgres');
    for (const word of ['add', 'remove', 'edit']) await expect(run(word, 'server', 'postgres'), word).rejects.toThrow('Claude Code session');
    expect(names()).toEqual([]);
  });

  it('says so when there is nothing of the person to bring', () => {
    const t = MENU_TEXTS.en;
    const [message] = listMessages({ things: [], variables: [], answered: false, asked: 0 } as never, '~/shop', t);
    expect(message!.title).toBe(t.bring.nothing('~/shop'));
  });

  it.each([
    [80, 'en'],
    [50, 'en'],
    [80, 'pt-BR'],
    [50, 'pt-BR'],
  ] as const)('keeps within %i columns in %s, but for a name and a command', (width, lang) => {
    const { repo, env } = world();
    const lines = listMessages(foundFor(repo, env), '~/shop', MENU_TEXTS[lang]).flatMap((message) => messageLines(message, { width, colour: false, unicode: true }));
    const long = lines.filter((line) => line.length > width && !line.includes('no-force-push') && !line.includes('rein bring'));
    expect(long).toEqual([]);
  });
});
