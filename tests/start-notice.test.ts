import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bringDir } from '../src/bring.js';
import { foundFor } from '../src/bring-found.js';
import { openGuided } from '../src/context-session.js';
import { prepare, repoOnlyTeamMessages } from '../src/launch.js';
import { textsFor } from '../src/menu-texts.js';
import type { LaunchOptions } from '../src/options.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { isolatedPersonas, repoOnlySession } from '../src/repo-only.js';
import { started } from '../src/start-notice.js';
import { POSIX_MODES, stubHome } from './fakes/machine.js';
import { sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0036, note of 2026-12-30: what an isolated start says at a terminal, from the second start of a project on.

const catalog = loadPersonas(builtinPersonaDir(), '/nonexistent');
const t = textsFor('en').repoOnly;
const LINE = 'rein: developer, no project context, isolated; what stays out: rein bring.';
const guard = (command: string) => ({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }] });
const WORKS = guard('echo ok');
// With the drive on Windows: rein leaves a path that starts with `/` to Git Bash there, and does not look it up.
const BROKEN = guard(`"${resolve('/nonexistent/check.sh')}"`);

let tty: [boolean, boolean];
let said: string[];
let home: string;
let repo: string;

beforeEach(() => {
  tty = [process.stdin.isTTY, process.stderr.isTTY];
  const above = tmpDir('rein-start-notice-');
  home = join(above, 'home');
  repo = join(above, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q');
  stubHome(home);
  user({});
  said = [];
  vi.spyOn(console, 'error').mockImplementation((line: string) => void said.push(line));
  [process.stdin.isTTY, process.stderr.isTTY] = [true, true];
});

afterEach(() => {
  [process.stdin.isTTY, process.stderr.isTTY] = tty;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** The person's `settings.json`. */
function user(settings: object): void {
  write(join(home, '.claude', 'settings.json'), JSON.stringify(settings));
}

const options = (more: Partial<LaunchOptions> = {}): LaunchOptions => ({ lang: 'en', permission: 'default', session: 'new', persona: 'developer', passthrough: [], repoOnly: true, ...more });

/** What was said, with no colour and no wrapping: a sentence reads as one. */
const flat = (): string => stripVTControlCharacters(said.join('\n')).replaceAll(/\s+/g, ' ').trim();

/** One start of the developer, and whether claude ran after it. What it said. */
function start(more: Partial<LaunchOptions> = {}, ran = true): string {
  said = [];
  prepare(catalog, options(more), { cwd: repo });
  if (ran) started();
  return flat();
}

describe('a start at a terminal', () => {
  it('names a guard that came, though its script already runs at that moment', () => {
    const on = (matcher: string) => ({ matcher, hooks: [{ type: 'command', command: 'check --key abc123' }] });
    user({ hooks: { PreToolUse: [on('Write')] } });
    start();
    expect(start()).toBe(LINE);
    user({ hooks: { PreToolUse: [on('Write'), on('Edit')] } });
    expect(start()).toContain(t.guardsOn('check (before an action)'));
    expect(start()).toBe(LINE);
  });

  it('says it all the first time, and then one line while nothing changes', () => {
    user({ hooks: WORKS, model: 'opus', enabledPlugins: {} });
    const first = start();
    expect(first).toContain(LINE);
    expect(first).toContain(t.title);
    expect(first).toContain(t.noSandbox);
    expect(start()).toBe(LINE);
    expect(start()).toBe(LINE);
  });

  it('says only what is new when something changed', () => {
    user({ hooks: WORKS });
    start();
    user({ hooks: WORKS, outputStyle: 'mine' });
    const changed = start();
    expect(changed).toContain(t.newSinceLast);
    expect(changed).toContain(t.allInBring);
    expect(changed).toContain(t.leftOut('outputStyle'));
    // What it said before is not said again.
    expect(changed).not.toContain('PreToolUse');
    expect(changed).not.toContain(t.title);
    expect(start()).toBe(LINE);
  });

  it('is not quiet after a start that did not go on', () => {
    user({ hooks: WORKS });
    expect(start({}, false)).toContain(t.title);
    expect(start()).toContain(t.title);
    expect(start()).toBe(LINE);
  });

  it('names a guard that does not work every time, with where the reason is', () => {
    user({ hooks: BROKEN });
    expect(start()).toContain('check.sh (before each command)');
    for (let i = 0; i < 2; i++) {
      const next = start();
      expect(next).toContain(LINE);
      expect(next).toContain('do NOT work here: check.sh (before each command)');
      expect(next).toContain('To see why: rein bring.');
      expect(next).not.toContain(t.newSinceLast);
      expect(next).not.toContain(t.title);
    }
  });

  it('says once that a guard it named is gone', () => {
    user({ hooks: WORKS });
    start();
    user({});
    // A hook is named by its program, never by its arguments, where a key can be.
    expect(start()).toContain(t.guardsGone('echo (before each command)'));
    expect(start()).toBe(LINE);
  });

  it('names a guard they chose that is gone once, not twice', () => {
    user({ hooks: WORKS });
    const found = foundFor(repo, process.env);
    found.add(found.things.find((thing) => thing.kind === 'hook')!);
    start();
    user({});
    const gone = start();
    expect(gone).toContain(t.broughtGone('echo (before each command)'));
    expect(gone).not.toContain(t.guardsGone('echo (before each command)'));
    expect(start()).toBe(LINE);
  });

  it('has no news when only the persona changes, or a team starts between two sessions', () => {
    vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
    for (const name of ['all', 'developer']) write(join(home, '.config', 'rein', 'personas', 'en', `${name}.md`), `${name}\n`);
    user({ hooks: WORKS });
    expect(start()).toContain(t.reinOwn(t.contextFiles(2)));
    const reviewer = 'rein: reviewer, no project context, isolated; what stays out: rein bring.';
    expect(start({ persona: 'reviewer' })).toBe(reviewer);
    const team = { personas: ['lead', 'reviewer'], catalog };
    expect(repoOnlyTeamMessages(repoOnlySession(repo, process.env), { cwd: repo, env: process.env, lang: 'en', quiet: true }, team)).toEqual([]);
    started();
    expect(start()).toBe(LINE);
  });

  it('counts a persona of the person’s that runs as it counts one that does not', () => {
    const mine = join(home, 'mine');
    write(join(mine, 'en', 'scribe.md'), '---\nname: scribe\ndescription: Scribe\n---\nWrite.\n');
    const all = loadPersonas(builtinPersonaDir(), mine);
    const run = (persona: string): string => {
      said = [];
      prepare(isolatedPersonas(all, persona), options({ persona }), { cwd: repo });
      started();
      return flat();
    };
    user({ hooks: WORKS });
    expect(run('developer')).toContain(t.reinOwn(t.personas(1)));
    expect(run('scribe')).not.toContain(t.newSinceLast);
    expect(run('developer')).toBe(LINE);
    // And where it is the first start, it does not say that the one that runs stays out.
    rmSync(join(bringDir(repo, process.env), 'said.json'));
    expect(run('scribe')).not.toContain(t.personas(1));
    expect(run('developer')).toBe(LINE);
  });

  it('says one line of a resumed conversation too, after the first start', () => {
    user({ hooks: WORKS });
    start();
    expect(start({ session: 'resume', resumeId: 'x' })).toBe(LINE);
  });

  it.each([[['-p', 'hi']], [['--print']]])('says it all, each time, with %j, and keeps nothing', (passthrough) => {
    user({ hooks: WORKS });
    start();
    expect(start({ passthrough })).toContain(t.title);
    expect(start({ passthrough })).toContain(t.title);
    expect(start()).toBe(LINE);
  });

  it('says it all, each time, without a terminal', () => {
    user({ hooks: WORKS });
    process.stderr.isTTY = false;
    expect(start()).toContain(t.title);
    const again = start();
    expect(again).toContain(t.title);
    expect(again).not.toContain(LINE);
  });

  it.skipIf(!POSIX_MODES)('says it all where what it said cannot be believed', () => {
    user({ hooks: WORKS });
    start();
    chmodSync(join(bringDir(repo, process.env), 'said.json'), 0o644);
    expect(start()).toContain(t.title);
  });

  it('says it all again after the file is gone', () => {
    user({ hooks: WORKS });
    start();
    rmSync(join(bringDir(repo, process.env), 'said.json'));
    expect(start()).toContain(t.title);
  });
});

describe('the flags an isolated start names as the person\'s', () => {
  it('are not rein\'s own plugin and skill, in the session its menu opens', () => {
    said = [];
    const args = openGuided({ bin: 'claude', catalog, options: options(), guard: undefined, refreshPrompt: false, userFlags: [] }, (given) => given);
    vi.restoreAllMocks();
    // The hub is one of them.
    expect(args).toContain('--plugin-dir');
    expect(flat()).not.toContain('--plugin-dir');
  });
});
