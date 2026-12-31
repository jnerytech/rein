/** The language rein's own screens keep after a setup (ADR 0009, note of 2026-12-30). */
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepScreens, keptScreens, menuLanguage, recordedLang, recordedTexts } from '../src/menu-language.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { teamFromPersonas } from '../src/team/definition.js';
import { startTeam } from '../src/team/start.js';
import { fakePorts } from './fakes/ports.js';
import { write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

const envOf = (): NodeJS.ProcessEnv => ({ XDG_CONFIG_HOME: tmpDir('rein-screens-') });
const configOf = (env: NodeJS.ProcessEnv): string => join(env.XDG_CONFIG_HOME!, 'rein', 'config.json');

const terminal = { out: process.stdout.isTTY, err: process.stderr.isTTY, argv: process.argv };
const inTerminal = (out: boolean, err = out): void => {
  Object.defineProperty(process.stdout, 'isTTY', { value: out, configurable: true });
  Object.defineProperty(process.stderr, 'isTTY', { value: err, configurable: true });
};
afterEach(() => {
  inTerminal(terminal.out, terminal.err);
  process.argv = terminal.argv;
  vi.unstubAllEnvs();
});

describe('the language rein keeps for its screens', () => {
  it('comes after --lang and REIN_LANG, and before English', () => {
    inTerminal(true);
    const env = envOf();
    expect(menuLanguage(undefined, env).texts).toBe(MENU_TEXTS.en);
    keepScreens(env, 'pt-BR');
    expect(menuLanguage(undefined, env).texts).toBe(MENU_TEXTS['pt-BR']);
    expect(menuLanguage('en', env).texts).toBe(MENU_TEXTS.en);
    expect(menuLanguage(undefined, { ...env, REIN_LANG: 'en' }).texts).toBe(MENU_TEXTS.en);
  });

  it('changes the words alone: what sessions and teams take is as with none', () => {
    inTerminal(true);
    const env = envOf();
    const without = menuLanguage(undefined, env);
    keepScreens(env, 'pt-BR');
    const kept = menuLanguage(undefined, env);
    expect({ given: kept.given, lang: kept.lang, notice: kept.notice }).toEqual({ given: without.given, lang: without.lang, notice: without.notice });
    expect(kept.lang).toBe('en');
  });

  it.each<[string, NodeJS.ProcessEnv]>([
    ['a session of Claude Code', { CLAUDECODE: '1' }],
    ['a member of a team', { REIN_TEAM_RUN: 'shop-build' }],
  ])('is not used by %s', (_, session) => {
    inTerminal(true);
    const env = envOf();
    keepScreens(env, 'pt-BR');
    expect(menuLanguage(undefined, { ...env, ...session }).texts).toBe(MENU_TEXTS.en);
  });

  it('is not used with no terminal or with --json, and an error goes by the error output', () => {
    const env = envOf();
    keepScreens(env, 'pt-BR');
    inTerminal(false, true);
    expect(menuLanguage(undefined, env).texts).toBe(MENU_TEXTS.en);
    expect(menuLanguage(undefined, env, 'err').texts).toBe(MENU_TEXTS['pt-BR']);
    inTerminal(true, false);
    expect(menuLanguage(undefined, env, 'err').texts).toBe(MENU_TEXTS.en);
    inTerminal(true);
    process.argv = [...terminal.argv, '--json'];
    expect(menuLanguage(undefined, env).texts).toBe(MENU_TEXTS.en);
  });

  it('keeps what else config.json has, and leaves a broken file as it is', () => {
    const env = envOf();
    write(configOf(env), '{"log": false}\n');
    expect(keepScreens(env, 'pt-BR', true)).toBe(true);
    expect(JSON.parse(readFileSync(configOf(env), 'utf8'))).toEqual({ log: false, screens: { lang: 'pt-BR', chosen: true } });
    write(configOf(env), 'not json\n');
    expect(keepScreens(env, 'en')).toBe(false);
    expect(readFileSync(configOf(env), 'utf8')).toBe('not json\n');
    expect(keptScreens(env)).toBeUndefined();
  });

  it('takes a language the menus have no words for as none', () => {
    const env = envOf();
    write(configOf(env), '{"screens": {"lang": "xx"}}\n');
    expect(keptScreens(env)).toBeUndefined();
  });

  it('is the language of the screens of a team that was told none, and of no other', () => {
    inTerminal(true);
    const env = envOf();
    keepScreens(env, 'pt-BR');
    expect(recordedTexts({ lang: 'en' }, env)).toBe(MENU_TEXTS['pt-BR']);
    expect(recordedLang({ lang: 'en', langChosen: true }, env)).toBe('en');
    expect(recordedLang({ lang: 'es' }, env)).toBe('es');
    expect(recordedLang({ lang: 'en' }, { ...env, CLAUDECODE: '1' })).toBe('en');
    inTerminal(false);
    expect(recordedLang({ lang: 'en' }, env)).toBe('en');
  });
});

/** With `/` for every run of `\`: JSON writes a path of Windows with two, or four inside JSON. */
const slashed = (text: string): string => text.replaceAll(/\\+/g, '/');

/** What a team starts its sessions with, from a terminal of a person, and what that terminal is told. */
function startedTeam(config: string): { launches: string; said: string } {
  const base = realpathSync(tmpDir('rein-screens-team-'));
  const [cwd, claude] = [join(base, 'repo'), join(base, 'claude')];
  mkdirSync(cwd);
  mkdirSync(claude);
  const ports = fakePorts(new Date('2026-12-30T12:00:00Z'), { XDG_CONFIG_HOME: config, XDG_STATE_HOME: join(base, 'state'), CLAUDE_CONFIG_DIR: claude });
  ports.host.inThisPane = false;
  ports.ask = () => true;
  startTeam(teamFromPersonas(['tester']), 'team', loadPersonas(builtinPersonaDir(), '/nonexistent'), { cwd, interactive: true }, ports);
  const launches = ports.host.starts.map(({ id, spec }) => ({ id, argv: spec.argv, env: spec.env }));
  return {
    launches: slashed(JSON.stringify(launches)).replaceAll(slashed(base), '<base>').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<id>'),
    said: [...ports.info, ...ports.warnings].join('\n'),
  };
}

it('starts the sessions of a team with the same arguments and prompts, whatever the screens are in', () => {
  const config = tmpDir('rein-screens-config-');
  vi.stubEnv('XDG_CONFIG_HOME', config);
  for (const name of ['CLAUDECODE', 'REIN_TEAM_MEMBER', 'REIN_TEAM_RUN', 'REIN_LANG']) vi.stubEnv(name, '');
  inTerminal(true);
  const without = startedTeam(config);
  keepScreens({ XDG_CONFIG_HOME: config }, 'pt-BR');
  const kept = startedTeam(config);
  expect(kept.launches).toBe(without.launches);
  expect(without.said).toContain(MENU_TEXTS.en.leadTmux.opening);
  expect(kept.said).toContain(MENU_TEXTS['pt-BR'].leadTmux.opening);
});
