import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from '../src/args.js';
import { prepare } from '../src/launch.js';
import { builtinPersonaDir, loadPersonas } from '../src/personas.js';
import { readBlock, replyInstruction } from '../src/blocks.js';
import { projectPrivateDir } from '../src/project.js';
import { personaText } from './fakes/persona-file.js';
import { tmpDir } from './fakes/tmp.js';
import { write } from './fakes/repo.js';
import { systemPrompt } from './fakes/prompt.js';
import { withoutSecretGuard } from './fakes/secret-hooks.js';

/** `tuned` (opus, medium), `terse` (nothing), `broken` (an invalid effort) and `bilingual` (pt-BR keeps no model). */
function catalog() {
  const root = tmpDir('rein-personas-');
  const write = (lang: string, name: string, text: string) => {
    mkdirSync(join(root, lang), { recursive: true });
    writeFileSync(join(root, lang, `${name}.md`), personaText(name, text));
  };
  write('en', 'tuned', '---\nmodel: opus\neffort: medium\n---\nTuned persona.');
  write('en', 'terse', '---\ndescription: Terse\n---\nTerse persona.');
  write('en', 'broken', '---\nmodel: sonnet\neffort: turbo\n---\nBroken persona.');
  write('en', 'bilingual', '---\nmodel: opus\neffort: high\n---\nEnglish.');
  write('pt-BR', 'bilingual', '---\nmodel: default\n---\nPortuguês.');
  write('pt-BR', 'tuned', 'Sem frontmatter.');
  write('en', 'english', 'English only.\n\n{{CLAUDE_CODE}}');
  return { root, catalog: loadPersonas(root, '/nonexistent') };
}

const { root, catalog: personas } = catalog();

/** The claude argv `rein <argv>` builds, without the persona prompt. */
function argv(...args: string[]): string[] {
  const parsed = parseArgs(args, new Set(personas.keys()), {});
  if (parsed.action !== 'launch') throw new Error(`expected launch, got ${parsed.action}`);
  return prepare(personas, parsed.options);
}

function flag(args: string[], name: string): string[] {
  return args.flatMap((a, i) => (a === name ? [args[i + 1]!] : a.startsWith(`${name}=`) ? [a.slice(name.length + 1)] : []));
}

describe('shared blocks in solo sessions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('are in English, whatever the session language is (ADR 0016)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const prompt = (lang: string) => {
      const args = argv('--english', '--lang', lang);
      return systemPrompt(args)!;
    };
    expect(prompt('pt-BR')).toContain(readBlock('claude-code', 'en'));
    expect(prompt('en')).toContain(readBlock('claude-code', 'en'));
  });
});

describe('the writing rule', () => {
  afterEach(() => vi.restoreAllMocks());

  it('follows the text of every persona, in English, with no placeholder asking for it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');
    for (const lang of ['en', 'pt-BR']) {
      const rule = readBlock('writing', 'en');
      expect(rule, lang).not.toBe('');
      for (const persona of builtins.keys()) {
        const args = prepare(builtins, { persona, lang, permission: 'yolo', session: 'new', passthrough: [] });
        expect(systemPrompt(args), `${lang}/${persona}`).toContain(`\n\n${rule}`);
      }
    }
    // A persona of the user's gets it without a placeholder; `english` has no pt-BR text, so English.
    expect(systemPrompt(argv('--terse'))).toBe(`Terse persona.\n\n${readBlock('writing', 'en')}\n\n${readBlock('secrets', 'en')}\n\n${replyInstruction('en', false)}`);
    expect(systemPrompt(argv('--english', '--lang', 'pt-BR'))).toContain(readBlock('writing', 'en'));
  });
});

describe('persona model and effort in solo sessions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('adds the persona defaults', () => {
    const args = argv('--tuned');
    expect(flag(args, '--model')).toEqual(['opus']);
    expect(flag(args, '--effort')).toEqual(['medium']);
  });

  it('lets a forwarded --model win, once, with the persona effort; not after --', () => {
    for (const given of [['--model', 'sonnet'], ['--model=sonnet']]) {
      const args = argv('--tuned', ...given);
      expect(flag(args, '--model')).toEqual(['sonnet']);
      expect(flag(args, '--effort')).toEqual(['medium']);
    }
    const effort = argv('--tuned', '--effort', 'low');
    expect(flag(effort, '--effort')).toEqual(['low']);
    expect(flag(effort, '--model')).toEqual(['opus']);
    // After `--` it is text for claude, not a flag: the persona's model still applies.
    const quoted = argv('--tuned', '--', '--model', 'sonnet');
    expect(quoted.indexOf('--model')).toBeLessThan(quoted.indexOf('--'));
    expect(quoted[quoted.indexOf('--model') + 1]).toBe('opus');
  });

  it('lets the menu choice win, and "default" leave the persona model', () => {
    const base = { persona: 'tuned', lang: 'en', permission: 'yolo', session: 'new', passthrough: [] } as const;
    expect(flag(prepare(personas, { ...base, passthrough: [], model: 'haiku' }), '--model')).toEqual(['haiku']);
    expect(flag(prepare(personas, { ...base, passthrough: [] }), '--model')).toEqual(['opus']);
  });

  it('applies to --continue and resumed sessions, but not to --plain', () => {
    expect(flag(argv('--tuned', '--continue'), '--model')).toEqual(['opus']);
    const resumed = prepare(personas, {
      persona: 'tuned',
      lang: 'en',
      permission: 'yolo',
      session: 'resume',
      resumeId: 'a1b2c3d4-0000-4000-8000-000000000000',
      passthrough: [],
    });
    expect(resumed).toContain('--resume');
    expect(flag(resumed, '--model')).toEqual(['opus']);
    expect(flag(argv('--plain'), '--model')).toEqual([]);
  });

  it('adds nothing for a persona that declares nothing', () => {
    const args = argv('--terse');
    expect(args).not.toContain('--model');
    expect(args).not.toContain('--effort');
  });

  it('ignores an invalid effort with a warning naming the file, and starts', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const args = argv('--broken');
    expect(flag(args, '--model')).toEqual(['sonnet']);
    expect(args).not.toContain('--effort');
    expect(error).toHaveBeenCalledWith(
      `rein: ${join(root, 'en', 'broken.md')}: invalid effort "turbo" (expected low, medium, high, xhigh, max); ignoring it`,
    );
  });

  it('falls back to the English variant per field, and `default` drops it', () => {
    // pt-BR `tuned` declares nothing: the English values apply.
    const tuned = argv('--tuned', '--lang', 'pt-BR');
    expect(flag(tuned, '--model')).toEqual(['opus']);
    expect(flag(tuned, '--effort')).toEqual(['medium']);
    // pt-BR `bilingual` says `model: default`: no model, the English effort.
    const bilingual = argv('--bilingual', '--lang', 'pt-BR');
    expect(bilingual).not.toContain('--model');
    expect(flag(bilingual, '--effort')).toEqual(['high']);
  });
});

describe("the architect's ADR folder", () => {
  afterEach(() => vi.restoreAllMocks());

  const base = tmpDir('rein-adr-');
  const cwd = join(base, 'shop');
  mkdirSync(cwd);
  const env = { XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
  const prompt = (lang: string) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');
    const args = prepare(builtins, { persona: 'architect', lang, permission: 'yolo', session: 'new', passthrough: [] }, { cwd, env });
    return systemPrompt(args)!;
  };

  it("is the project's private folder, the one the team lead may write in, in either language", () => {
    const adr = join(projectPrivateDir(cwd, env), 'adr');
    expect(adr.startsWith(join(base, 'config', 'rein', 'projects'))).toBe(true);
    for (const lang of ['en', 'pt-BR']) {
      const text = prompt(lang);
      expect(text, lang).toContain(`${adr}/NNNN-<slug>.md`);
      expect(text, lang).not.toContain('{{ADR_DIR}}');
      expect(text, lang).not.toContain('`docs/adr/NNNN-<slug>.md`');
    }
  });
});

// ADR 0011, section 2: the researcher writes its report in the project's research folder.
describe("the researcher's reports folder", () => {
  afterEach(() => vi.restoreAllMocks());

  const prompt = (cwd: string, env: NodeJS.ProcessEnv): string => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');
    return systemPrompt(prepare(builtins, { persona: 'researcher', lang: 'en', permission: 'yolo', session: 'new', passthrough: [] }, { cwd, env }))!;
  };

  it("is .rein/research, made with its .gitignore before the session can write there", () => {
    const base = tmpDir('rein-research-');
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    execFileSync('git', ['-C', cwd, 'init', '--quiet']);
    const folder = join(realpathSync(cwd), '.rein', 'research');
    const text = prompt(cwd, { XDG_CONFIG_HOME: join(base, 'config'), HOME: base });
    expect(text).toContain(`\`${folder}/\``);
    expect(text).not.toContain('{{');
    expect(readFileSync(join(folder, '.gitignore'), 'utf8')).toContain('\n*\n');
  });

  it("is the project's private folder when rein's files are kept outside, with nothing made in the project", () => {
    const base = tmpDir('rein-research-');
    const cwd = join(base, 'shop');
    write(join(cwd, '.rein', 'config.json'), JSON.stringify({ storage: 'external' }));
    const env = { XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
    expect(prompt(cwd, env)).toContain(`\`${join(projectPrivateDir(cwd, env), 'research')}/\``);
    expect(existsSync(join(cwd, '.rein', 'research'))).toBe(false);
  });
});

describe('the project of a session whose prompt is built', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is only looked up: --print-cmd and a project that may have moved write nothing, not even the folder', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = tmpDir('rein-print-');
    const cwd = join(base, 'shop');
    mkdirSync(cwd);
    const env = { XDG_CONFIG_HOME: join(base, 'config'), HOME: base };
    const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');
    prepare(builtins, { persona: 'architect', lang: 'en', permission: 'yolo', session: 'new', passthrough: [] }, { cwd, env });
    expect(existsSync(join(base, 'config'))).toBe(false);
  });
});

describe('the guard of .env (ADR 0037)', () => {
  const ISOLATED = 'isolated';
  afterEach(() => vi.restoreAllMocks());

  it.each<[string, object, string[], false | true | undefined, boolean, object?]>([
    ["is kept on against the repository's setting", {}, ['--developer'], false, false],
    ['is kept on in an isolated session too', {}, ['--developer', ISOLATED], false, false],
    ["is off, and said to be, where the repository's own hooks would start", { hooks: { Stop: [] } }, ['--developer'], undefined, true],
    ['is kept on where no file turns it off yet', {}, ['--developer'], false, false, {}],
    ['is kept on there with hooks of its own too, which run already', { hooks: { Stop: [] } }, ['--developer'], false, false, {}],
    ['leaves a setting the person typed, and says so', {}, ['--developer', '--settings', '{"disableAllHooks":true}'], true, true],
    ['is not there to keep in a plain session', {}, ['--plain'], undefined, false],
  ])('%s', (_name, more, argv, expected, isSaid, off = { disableAllHooks: true }) => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cwd = tmpDir('rein-guarded-');
    write(join(cwd, '.claude', 'settings.json'), JSON.stringify({ ...off, ...more }));
    const env = { XDG_CONFIG_HOME: tmpDir('rein-guarded-config-'), CLAUDE_CONFIG_DIR: tmpDir('rein-guarded-claude-') };
    const parsed = parseArgs(argv.filter((arg) => arg !== ISOLATED), new Set(personas.keys()).add('developer'), {});
    if (parsed.action !== 'launch') throw new Error('not a launch');
    const args = prepare(loadPersonas(builtinPersonaDir(), '/nonexistent'), { ...parsed.options, repoOnly: argv.includes(ISOLATED) }, { cwd, env });
    const settings = flag(args, '--settings').join('');
    expect((JSON.parse(settings.slice(settings.indexOf('{'))) as { disableAllHooks?: boolean }).disableAllHooks).toBe(expected);
    expect(said.mock.calls.flat().join(' ').includes('only partly guarded')).toBe(isSaid);
    // The rules take the guard's place, and are not beside it.
    expect(settings.includes('/**/.env.local)')).toBe(isSaid);
  });

  it('is in every session with a persona, with its line, and in none with the switch off or in a plain one', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');
    const cwd = tmpDir('rein-guarded-');
    const env = { XDG_CONFIG_HOME: tmpDir('rein-guarded-config-') };
    const start = (...argv: string[]) => {
      const parsed = parseArgs(argv, new Set(builtins.keys()), {});
      if (parsed.action !== 'launch') throw new Error('not a launch');
      const args = prepare(builtins, parsed.options, { cwd, env });
      return { settings: flag(args, '--settings').join(''), prompt: systemPrompt(args) ?? '' };
    };
    for (const argv of [['--developer'], ['--lead']]) {
      const on = start(...argv);
      expect(on.settings).toContain('secret-guard.js');
      expect(on.prompt).toContain(readBlock('secrets', 'en'));
    }
    expect(start('--plain').settings).not.toContain('secret-guard');
    write(join(env.XDG_CONFIG_HOME, 'rein', 'config.json'), '{"secrets": false}');
    const off = start('--developer');
    expect(off.settings).not.toContain('secret-guard');
    expect(off.prompt).not.toContain(readBlock('secrets', 'en'));
  });
});

describe('the lead alone', () => {
  afterEach(() => vi.restoreAllMocks());

  it('gets no guard: only a team lead is kept from editing the project (ADR 0004)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const builtins = loadPersonas(builtinPersonaDir(), '/nonexistent');
    const parsed = parseArgs(['--lead'], new Set(builtins.keys()), {});
    if (parsed.action !== 'launch') throw new Error(`expected launch, got ${parsed.action}`);
    const args = prepare(builtins, parsed.options);
    expect(flag(args, '--append-system-prompt-file')).toHaveLength(1);
    // Only the address and the credential rein fixes (ADR 0012, section 10), every session's rules on rein's own files and
    // the guard of `.env` (ADR 0037): no guard on its edits.
    const settings = JSON.parse(flag(args, '--settings')[0]!) as { hooks: Record<string, unknown>; permissions: { deny: string[] } };
    expect(Object.keys(settings).sort()).toEqual(['apiKeyHelper', 'autoMemoryEnabled', 'disableAllHooks', 'env', 'hooks', 'permissions']);
    expect(Object.values(settings.hooks).flatMap(withoutSecretGuard)).toEqual([]);
    expect(settings.permissions.deny.filter((rule) => !/\/((personas|context|preferences|review|setup|bring|memory|copies)\/\*\*|rein-memory\.mjs|memory-scripts\.json)\)$/.test(rule))).toEqual([]);
    expect(args.join(' ')).not.toContain('lead-guard');
  });
});

describe('the address and credential rein fixes in every solo session (ADR 0012, section 10)', () => {
  // The developer's own shell may export an address or a key.
  beforeEach(() => {
    for (const name of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDECODE', 'CLAUDE_CONFIG_DIR']) vi.stubEnv(name, '');
  });
  afterEach(() => vi.unstubAllEnvs());

  const settingsOf = (args: string[]) => flag(args, '--settings').map((value) => JSON.parse(value) as { env: Record<string, string>; apiKeyHelper?: string; model?: string });

  it('passes exactly one --settings, before the forwarded arguments', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const args = argv('--print', 'hello');
    expect(settingsOf(args)).toHaveLength(1);
    expect(args.indexOf('--settings')).toBeLessThan(args.indexOf('--print'));
    expect(settingsOf(args)[0]!.env.ANTHROPIC_BASE_URL).toBe('');
  });

  it("joins the user's own --settings text with the fixed values, and takes it out of the forwarded arguments", () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const args = argv('--settings', '{"model":"opus"}', '--print', 'hello');
    expect(settingsOf(args)).toHaveLength(1);
    expect(settingsOf(args)[0]).toMatchObject({ model: 'opus', env: { ANTHROPIC_BASE_URL: '' } });
    expect(args.slice(args.indexOf('--print'))).toEqual(['--print', 'hello']);
  });

  it("marks the user's --settings file, so the result is written to a file and not passed as an argument", () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = join(tmpDir('rein-flag-'), 's.json');
    writeFileSync(file, '{"model":"opus","env":{"ANTHROPIC_AUTH_TOKEN":"sk-fake-in-file"}}');
    const [value] = flag(argv('--settings', file), '--settings');
    expect(value!.startsWith('rein-settings-file:')).toBe(true);
    expect(JSON.parse(value!.slice('rein-settings-file:'.length))).toMatchObject({ model: 'opus', env: { ANTHROPIC_AUTH_TOKEN: 'sk-fake-in-file', ANTHROPIC_BASE_URL: '' } });
  });
});
