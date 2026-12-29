/** The offer of rein's plugin to the person's own Claude Code (ADR 0033), with a stand-in for `claude`. */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MENU_TEXTS } from '../../src/menu-texts.js';
import { addPlugin, INSTALL_LINE, offerPlugin, offersPluginRow, REMOVE_LINES } from '../../src/setup/plugin.js';
import { fakeProgram } from '../fakes/program.js';
import { tmpDir } from '../fakes/tmp.js';

const asked: string[] = [];
/** Where the cursor of each question starts. */
const starts: unknown[] = [];
const said: string[] = [];
let answer = false;
vi.mock('../../src/clack.js', async (original) => ({
  ...(await original<object>()),
  confirm: async ({ message, initialValue }: { message: string; initialValue?: boolean }) => (asked.push(message), starts.push(initialValue), answer),
  say: (message: string) => said.push(message),
}));

/** A person with a `claude` that writes down what it was asked, has `listed` installed and fails when `fails`. */
function person({ listed = [] as string[], fails = false } = {}) {
  const home = tmpDir('rein-plugin-');
  const log = join(home, 'claude.log');
  const claude = fakeProgram(
    join(home, 'claude'),
    `#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, args.join(' ') + ' in ' + process.cwd() + '\\n');
if (args[1] === 'list') console.log(${JSON.stringify(JSON.stringify(listed.map((id) => ({ id }))))});
else process.exit(${fails ? 1 : 0});
`,
  );
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, 'config'), REIN_CLAUDE_BIN: claude };
  const config = join(home, 'config', 'rein', 'config.json');
  const ran = (): string[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' in ')[0]!) : []);
  return { home, env, config, ran, log, kept: () => (JSON.parse(readFileSync(config, 'utf8')) as { setupPlugin?: string }).setupPlugin };
}

const t = MENU_TEXTS.en;

describe('the offer of the plugin', () => {
  beforeEach(() => {
    asked.length = 0;
    starts.length = 0;
    said.length = 0;
    answer = false;
  });

  it('asks once, shows the command, and on a yes runs it and says how to remove it', async () => {
    const p = person();
    answer = true;
    await offerPlugin(p.env, t);
    await offerPlugin(p.env, t);
    expect(asked).toEqual([t.setup.plugin.ask(INSTALL_LINE, REMOVE_LINES)]);
    // What is added, where, and how to take it back are all in the question.
    for (const part of ['/rein:setup', 'your own settings', INSTALL_LINE, REMOVE_LINES]) expect(asked[0]).toContain(part);
    // Each command of the removal on a line of its own, the source's too.
    for (const said of [asked[0]!, t.setup.plugin.added(REMOVE_LINES), MENU_TEXTS['pt-BR'].setup.plugin.ask(INSTALL_LINE, REMOVE_LINES)]) {
      expect(said.split('\n')).toEqual(expect.arrayContaining(['claude plugin uninstall rein@jnerytech', 'claude plugin marketplace remove jnerytech']));
    }
    expect(p.ran()).toEqual(['plugin list --json', 'plugin install rein --marketplace jnerytech/rein']);
    expect(said).toEqual([t.setup.plugin.running(INSTALL_LINE), t.setup.plugin.added(REMOVE_LINES)]);
    expect([p.kept(), offersPluginRow(p.env)]).toEqual(['installed', false]);
    // From the home folder, never the project's, whose settings could add to what claude does.
    expect(readFileSync(p.log, 'utf8')).toContain(`install rein --marketplace jnerytech/rein in ${realpathSync(homedir())}\n`);
  });

  it('on a no runs nothing, asks no more and leaves a row in the menu, which adds it', async () => {
    const p = person();
    await offerPlugin(p.env, t);
    await offerPlugin(p.env, t);
    expect([asked.length, p.ran(), p.kept(), offersPluginRow(p.env)]).toEqual([1, ['plugin list --json'], 'declined', true]);
    // Enter alone adds nothing to the person's Claude Code.
    expect(starts).toEqual([false]);
    addPlugin(p.env, t);
    expect([p.kept(), offersPluginRow(p.env)]).toEqual(['installed', false]);
  });

  it('asks nothing where the plugin is there', async () => {
    const p = person({ listed: ['other@x', 'rein@jnerytech'] });
    await offerPlugin(p.env, t);
    expect([asked.length, p.kept(), offersPluginRow(p.env)]).toEqual([0, 'installed', false]);
  });

  it('brings the row back once the person takes the plugin out, and asks nothing', async () => {
    const p = person({ listed: ['rein@jnerytech'] });
    const claudeDir = join(p.home, 'claude-config');
    const env = { ...p.env, CLAUDE_CONFIG_DIR: claudeDir };
    const list = join(claudeDir, 'plugins', 'installed_plugins.json');
    await offerPlugin(env, t);
    // No list yet, or one rein cannot read, says nothing.
    expect(offersPluginRow(env)).toBe(false);
    mkdirSync(join(claudeDir, 'plugins'), { recursive: true });
    for (const text of ['{ broken', '{}', '{"version":2,"plugins":{"rein@jnerytech":[{"scope":"user"}]}}']) {
      writeFileSync(list, text);
      expect(offersPluginRow(env), text).toBe(false);
    }
    // What Claude Code leaves after `claude plugin uninstall`.
    writeFileSync(list, '{"version":2,"plugins":{}}');
    expect(offersPluginRow(env)).toBe(true);
    await offerPlugin(env, t);
    expect([asked.length, p.kept()]).toEqual([0, 'installed']);
  });

  it.each([{ CI: '1' }, { CLAUDECODE: '1' }, { REIN_TEAM_RUN: 'a-team-01' }])('asks and runs nothing with %j', async (variables) => {
    const p = person();
    answer = true;
    await offerPlugin({ ...p.env, ...variables }, t);
    expect([asked.length, p.ran()]).toEqual([0, []]);
  });

  it('says one line when claude cannot add it, and keeps the row', async () => {
    const p = person({ fails: true });
    answer = true;
    await offerPlugin(p.env, t);
    expect(said.at(-1)).toBe(t.setup.plugin.failed(INSTALL_LINE));
    expect([p.kept(), offersPluginRow(p.env)]).toEqual(['declined', true]);
  });

  it('never stops the start: no claude, or settings of rein it cannot read', async () => {
    const p = person();
    await offerPlugin({ ...p.env, REIN_CLAUDE_BIN: join(p.home, 'none') }, t);
    expect([asked.length, existsSync(p.config)]).toEqual([0, false]);
    mkdirSync(join(p.home, 'config', 'rein'), { recursive: true });
    writeFileSync(p.config, '{ broken');
    await offerPlugin(p.env, t);
    expect([asked.length, readFileSync(p.config, 'utf8'), offersPluginRow(p.env)]).toEqual([0, '{ broken', false]);
  });
});
