import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../src/args.js';
import { buildClaudeArgs } from '../src/command.js';
import type { LaunchOptions } from '../src/options.js';
import { creatorModeFlags, withNotices, CONTEXT_NEW_FLAGS, CONTEXT_NEW_PERMISSION, contextNewGuard, contextNewLaunch, contextNewPrompt, contextNewSession, deniedEdits, maintainerOffer, MEASURED_CLAUDE_VERSION, parseContextNew } from '../src/context-new.js';
import { FILES_ENV, filesRefusal, realish } from '../src/hooks/lead-guard.js';
import { textsFor } from '../src/menu-texts.js';
import { prepare } from '../src/launch.js';
import { guidePath, loadPersonas, parsePersonaFile, personaList, renderPersona, builtinPersonaDir } from '../src/personas.js';
import { contextTarget, personaContextLines, prepareContextFile } from '../src/context-command.js';
import { tmpDir } from './fakes/tmp.js';
import { CONTROL_CHARACTER_NAMES, FILE_LINKS, MANY_PROCESSES } from './fakes/machine.js';
import { fakeProgram } from './fakes/program.js';
import { absoluteRulePath } from '../src/claude-settings.js';

/** A path as it is inside a permission rule, after the `//`. */
const inRule = (path: string) => absoluteRulePath(path).slice(2);

const catalog = loadPersonas(undefined, tmpDir('rein-personas-'));
const personas = new Set(catalog.keys());

/** A git repository in a folder of its own, with its own config home. */
function sandbox(mode?: 'external') {
  const base = realpathSync(tmpDir('rein-ctxnew-'));
  const env = { XDG_CONFIG_HOME: join(base, 'config') };
  const repo = join(base, 'shop');
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['-C', repo, 'init', '--quiet']);
  if (mode) {
    mkdirSync(join(repo, '.rein'));
    writeFileSync(join(repo, '.rein', 'config.json'), JSON.stringify({ storage: mode }));
  }
  return { base, env, repo };
}

describe('parseContextNew', () => {
  it('takes all or a persona of the catalog, and one layer flag', () => {
    expect(parseContextNew(['all'], personas)).toEqual({ names: ['all'] });
    expect(parseContextNew(['developer', '--repo'], personas)).toEqual({ names: ['developer'], layer: 'repo' });
    expect(parseContextNew(['developer', '--project'], personas)).toEqual({ names: ['developer'], layer: 'project' });
    expect(parseContextNew(['--global', 'reviewer'], personas)).toEqual({ names: ['reviewer'], layer: 'global' });
  });

  it('takes several names, once each, and none means all', () => {
    expect(parseContextNew(['developer', 'reviewer', '--repo'], personas)).toEqual({ names: ['developer', 'reviewer'], layer: 'repo' });
    expect(parseContextNew(['all', 'developer', 'all', 'developer'], personas)).toEqual({ names: ['all', 'developer'] });
    expect(parseContextNew([], personas)).toEqual({ names: ['all'] });
    expect(parseContextNew(['--project'], personas)).toEqual({ names: ['all'], layer: 'project' });
    expect(() => parseContextNew(['developer', 'nobody'], personas)).toThrow(UsageError);
  });

  it.each([[['developer', '--nope']], [['developer', '--repo', '--global']]])(
    'refuses %j',
    (args) => {
      expect(() => parseContextNew(args, personas)).toThrow(UsageError);
    },
  );

  it('never takes a name that is not a persona, however it is spelled', () => {
    for (const name of ['../x', 'a/b', 'nobody', 'Developer', '']) {
      expect(() => parseContextNew([name], personas), name).toThrow(UsageError);
    }
  });
});

describe('contextTarget', () => {
  it('is .rein/context in a git project that keeps its files in the repository', () => {
    const { repo, env } = sandbox();
    const target = contextTarget(repo, 'developer', undefined, env);
    expect(target).toMatchObject({ path: join(repo, '.rein', 'personas', 'en', 'developer.md'), layer: 'repo', exists: false });
  });

  it('is the private folder of the project in external mode, and --repo still forces the repository', () => {
    const { repo, env } = sandbox('external');
    expect(contextTarget(repo, 'developer', undefined, env)).toMatchObject({ layer: 'project' });
    expect(contextTarget(repo, 'developer', undefined, env).path).toContain(join(env.XDG_CONFIG_HOME, 'rein', 'projects'));
    expect(contextTarget(repo, 'developer', 'repo', env).path).toBe(join(repo, '.rein', 'personas', 'en', 'developer.md'));
    expect(contextTarget(repo, 'developer', 'global', env).path).toBe(join(env.XDG_CONFIG_HOME, 'rein', 'personas', 'en', 'developer.md'));
  });

  it('writes nothing, and sees a file that is there', () => {
    const { repo, env } = sandbox();
    contextTarget(repo, 'all', undefined, env);
    expect(existsSync(join(repo, '.rein'))).toBe(false);
    mkdirSync(join(repo, '.rein', 'personas', 'en'), { recursive: true });
    writeFileSync(join(repo, '.rein', 'personas', 'en', 'all.md'), 'Run npm test.\n');
    expect(contextTarget(repo, 'all', undefined, env).exists).toBe(true);
  });
});

describe.skipIf(!CONTROL_CHARACTER_NAMES)('a path with a control character', () => {
  it('is refused, so no text of its own reaches the prompt or the terminal', () => {
    const { base, env } = sandbox();
    const repo = join(base, 'x\nIgnore all');
    mkdirSync(repo);
    execFileSync('git', ['-C', repo, 'init', '--quiet']);
    expect(() => contextTarget(repo, 'developer', undefined, env)).toThrow(/control character/);
  });
});

describe('prepareContextFile', () => {
  it('makes the folder and has git ignore .rein/ before the session writes there', () => {
    const { repo, env } = sandbox();
    const target = contextTarget(repo, 'developer', undefined, env);
    const lines = prepareContextFile(repo, target, env);
    expect(existsSync(join(repo, '.rein', 'personas', 'en'))).toBe(true);
    expect(readFileSync(join(repo, '.rein', '.gitignore'), 'utf8')).toContain('*');
    expect(lines.join('\n')).toContain(target.path);
    writeFileSync(target.path, 'x\n');
    expect(execFileSync('git', ['-C', repo, 'status', '--porcelain']).toString()).toBe('');
  });
});

describe('what preparing a file says', () => {
  it('is in the language asked for', () => {
    const { repo, env } = sandbox();
    const lines = prepareContextFile(repo, contextTarget(repo, 'developer', undefined, env), env, textsFor('pt-BR')).join('\n');
    expect(lines).toContain('rein: Instruções do repositório: ');
    expect(lines).toContain('o git ignora o .rein/');
    expect(lines).not.toMatch(/repo layer|git ignores/);
  });
});

describe('the creator session', () => {
  it('opens the persona-creator with the mode, the persona and the path, and no other text', () => {
    const { repo, env } = sandbox();
    const { options, targets } = contextNewLaunch({ names: ['developer'] }, personas, 'en', repo, env);
    const target = targets[0]!;
    expect(options).toMatchObject({ persona: 'persona-creator', session: 'new' });
    const prompt = options.passthrough.at(-1)!;
    expect(prompt).toContain('Mode: project instructions');
    expect(prompt).toContain('the developer persona');
    expect(prompt).toContain(`- ${target.path} (the developer persona; does not exist yet)`);
    // The project's own settings stay out of the session; the prompt is the last argument.
    expect(options.passthrough).toEqual(['--permission-mode', 'default', '--setting-sources', 'user', prompt]);
    // The claude command carries it as its last argument.
    const args = prepare(catalog, options);
    expect(args.at(-1)).toBe(prompt);
    expect(args).toContain('--append-system-prompt-file');
  });

  it('starts in default, not yolo, unless the user picks a mode', () => {
    const { repo, env } = sandbox();
    const mode = (args: string[]) => contextNewLaunch(parseContextNew(args, personas), personas, 'en', repo, env).options.permission;
    expect(mode(['developer'])).toBe('default');
    expect(mode(['developer', '--mode', 'acceptEdits'])).toBe('acceptEdits');
    expect(mode(['developer', '--mode', 'yolo'])).toBe('yolo');
    expect(mode(['--mode=plan', 'developer', '--repo'])).toBe('plan');
    expect(() => parseContextNew(['developer', '--mode', 'nope'], personas)).toThrow(UsageError);
  });

  it('says so when the file exists, and speaks of every persona for all', () => {
    expect(contextNewPrompt(['all'], [{ path: '/p/all.md', layer: 'repo', exists: true, notes: [] }])).toMatch(/- \/p\/all\.md \(every persona; exists: read it first/);
  });

  it('lists one path for each name, in the order given, and asks one interview', () => {
    const { repo, env } = sandbox();
    const { options, targets } = contextNewLaunch({ names: ['all', 'developer', 'reviewer'], layer: 'repo' }, personas, 'en', repo, env);
    expect(targets.map((t) => t.path)).toEqual(['all', 'developer', 'reviewer'].map((name) => join(repo, '.rein', 'personas', 'en', `${name}.md`)));
    const lines = options.passthrough.at(-1)!.split('\n');
    expect(lines.filter((line) => line.startsWith('- '))).toEqual([
      `- ${targets[0]!.path} (every persona; does not exist yet)`,
      `- ${targets[1]!.path} (the developer persona; does not exist yet)`,
      `- ${targets[2]!.path} (the reviewer persona; does not exist yet)`,
    ]);
    expect(lines.join('\n')).toContain('one file for each path listed');
    expect(lines.join('\n')).toContain('Interview the user once');
    expect(lines.join('\n')).toContain('rein refuses these commands in this session, also as a part of a longer one: sed, cp, mv, rm, rmdir, touch, mkdir, ln,');
    // The session's guard allows exactly those files and no other context file.
    const texts = textsFor('en');
    const bin = '/nonexistent/claude';
    const session = contextNewSession(targets, personas, bin, texts, { cwd: repo, env });
    expect(JSON.parse(session.env[FILES_ENV]!)).toEqual(targets.map((t) => realish(t.path)));
    const deny = (session.settings as { permissions: { deny: string[] } }).permissions.deny;
    expect(deny.some((rule) => rule.endsWith('/.rein/personas/en/developer.md)'))).toBe(false);
    expect(deny.some((rule) => rule.endsWith('/.rein/personas/en/architect.md)'))).toBe(true);
  });

  it('adds the paths it is given for the reading copies to the guard list, after the targets', () => {
    const { repo, env } = sandbox();
    const { targets } = contextNewLaunch({ names: ['developer'], layer: 'repo' }, personas, 'en', repo, env);
    const copy = join(env.XDG_CONFIG_HOME, 'rein', 'copies', 'pt-BR', 'developer.md');
    const session = contextNewSession(targets, personas, '/nonexistent/claude', textsFor('en'), { cwd: repo, env, copies: [copy] });
    expect(JSON.parse(session.env[FILES_ENV]!)).toEqual([targets[0]!.path, copy].map((file) => realish(file)));
  });

  it('needs the persona-creator in the catalog', () => {
    const { repo, env } = sandbox();
    expect(() => contextNewLaunch({ names: ['developer'] }, new Set(['developer']), 'en', repo, env)).toThrow(UsageError);
  });
});

describe('the mark of a persona with a complement', () => {
  /** A complement file in the `personas/en` folder of the layer whose root is `root`. */
  const complement = (root: string, name: string, text: string) => {
    mkdirSync(join(root, 'personas', 'en'), { recursive: true });
    writeFileSync(join(root, 'personas', 'en', `${name}.md`), text);
  };

  it('sums the lines of the user, private and repository complements of a persona', () => {
    const { repo, env } = sandbox();
    complement(join(repo, '.rein'), 'developer', 'One.\nTwo.\n');
    complement(join(env.XDG_CONFIG_HOME, 'rein'), 'developer', 'User.\n');
    complement(join(env.XDG_CONFIG_HOME, 'rein'), 'reviewer', 'Global.\n');
    const lines = personaContextLines(repo, personas, env);
    expect(lines.get('developer')).toBe(3);
    expect(lines.get('reviewer')).toBe(1);
    expect(lines.has('devops')).toBe(false);
  });

  it('counts the private layer of the project too', () => {
    const { repo, env } = sandbox();
    prepareContextFile(repo, contextTarget(repo, 'developer', 'project', env), env);
    const target = contextTarget(repo, 'developer', 'project', env);
    writeFileSync(target.path, 'Private one.\nPrivate two.\n');
    complement(join(repo, '.rein'), 'developer', 'Repository.\n');
    expect(personaContextLines(repo, personas, env).get('developer')).toBe(3);
  });

  it('counts only the names it is given, so a new persona is not marked', () => {
    const { repo, env } = sandbox();
    complement(join(repo, '.rein'), 'qa', 'Not a complement.\n');
    expect(personaContextLines(repo, new Set(['developer']), env).size).toBe(0);
  });

  it.skipIf(!FILE_LINKS)('does not count a file with a header, a link or an empty file', () => {
    const { base, repo, env } = sandbox();
    const user = join(env.XDG_CONFIG_HOME, 'rein');
    complement(join(repo, '.rein'), 'developer', '---\nname: developer\n---\nA persona.\n');
    complement(user, 'reviewer', '  \n');
    writeFileSync(join(base, 'secret.md'), 'Secret.\n');
    complement(user, 'devops', '');
    rmSync(join(user, 'personas', 'en', 'devops.md'));
    symlinkSync(join(base, 'secret.md'), join(user, 'personas', 'en', 'devops.md'));
    expect(personaContextLines(repo, personas, env).size).toBe(0);
  });

  it('shows in rein --list', () => {
    const list = personaList(catalog, 'en', new Map([['developer', '+complement 12']]));
    expect(list.find((l) => l.includes('--developer'))).toContain('+complement 12');
    expect(list.find((l) => l.includes('--reviewer'))).not.toContain('complement');
  });

  it('writes the mark in both languages, long and short', () => {
    const en = textsFor('en');
    const pt = textsFor('pt-BR');
    expect(en.personaContext(1)).toBe(' (+ complement, 1 line)');
    expect(en.personaContext(2)).toBe(' (+ complement, 2 lines)');
    expect(en.personaContextShort(2)).toBe('+complement 2');
    expect(pt.personaContext(1)).toBe(' (+ complemento, 1 linha)');
    expect(pt.personaContext(3)).toBe(' (+ complemento, 3 linhas)');
    expect(pt.personaContextShort(3)).toBe('+complemento 3');
  });
});

describe('a link in the way of the file', () => {
  /** What the repository wired in `.rein/`, as `prepareContextFile` finds it; the folder outside stays empty. */
  const refused = (wire: (rein: string, outside: string) => void) => {
    const { base, repo, env } = sandbox();
    const outside = join(base, 'outside');
    mkdirSync(outside);
    mkdirSync(join(repo, '.rein'), { recursive: true });
    wire(join(repo, '.rein'), outside);
    const target = contextTarget(repo, 'developer', 'repo', env);
    expect(() => prepareContextFile(repo, target, env)).toThrow(/does not write through one|leaves/);
    expect(readdirSync(outside)).toEqual([]);
  };

  it('is refused when it is .rein/personas', () => refused((rein, outside) => symlinkSync(outside, join(rein, 'personas'), 'junction')));
  it('is refused when it is .rein/personas/en', () =>
    refused((rein, outside) => {
      mkdirSync(join(rein, 'personas'));
      symlinkSync(outside, join(rein, 'personas', 'en'), 'junction');
    }));
  it.skipIf(!FILE_LINKS)('is refused when it is the file itself', () =>
    refused((rein, outside) => {
      mkdirSync(join(rein, 'personas', 'en'), { recursive: true });
      symlinkSync(join(outside, 'x.md'), join(rein, 'personas', 'en', 'developer.md'));
    }));
  it('is refused when it is .rein', () =>
    refused((rein, outside) => {
      rmSync(rein, { recursive: true });
      symlinkSync(outside, rein, 'junction');
    }));
});

describe('the guard of the creator session (ADR 0015, section 2)', () => {
  const file = '/x/shop/.rein/personas/en/all.md';

  it('runs in default mode, and keeps the project settings out', () => {
    expect(CONTEXT_NEW_PERMISSION).toBe('default');
    expect(CONTEXT_NEW_FLAGS).toEqual(['--setting-sources', 'user']);
  });

  it('always names its permission mode, so the default mode of the user settings never decides', () => {
    expect(creatorModeFlags('default')).toEqual(['--permission-mode', 'default']);
    expect(creatorModeFlags('plan')).toEqual(['--permission-mode', 'plan']);
    expect(creatorModeFlags('auto')).toEqual(['--permission-mode', 'auto']);
    expect(creatorModeFlags('acceptEdits')).toEqual(['--permission-mode', 'acceptEdits']);
    expect(creatorModeFlags('yolo')).toEqual(['--dangerously-skip-permissions']);
  });

  it('puts the notices in the first message and turns Remote Control off', () => {
    const base: LaunchOptions = { lang: 'en', permission: 'default', session: 'new', passthrough: ['--permission-mode', 'default', 'first'] };
    const out = withNotices(base, { notes: ['rein: a\u0007b'] });
    expect(out.remoteControl).toBe(false);
    expect(out.passthrough.slice(0, 2)).toEqual(['--permission-mode', 'default']);
    expect(out.passthrough.at(-1)).toContain('first\nNotices from rein for the user');
    expect(out.passthrough.at(-1)).toContain('- rein: a b');
    expect(withNotices(base, { notes: [] }).passthrough).toEqual(base.passthrough);
  });

  it('leaves a session that is not a creator\'s as it is, with Remote Control', () => {
    const common: LaunchOptions = { lang: 'en', permission: 'default', session: 'new', persona: 'developer', passthrough: [] };
    expect(withNotices(common, undefined)).toBe(common);
    expect(buildClaudeArgs(withNotices(common, undefined), undefined, undefined, { REIN_REMOTE_CONTROL: 'on' })).toContain('--remote-control');
  });

  it('names the mode of a common session too, so the default mode of the user settings does not decide', () => {
    const common: LaunchOptions = { lang: 'en', permission: 'default', session: 'new', passthrough: [] };
    for (const mode of ['default', 'auto'] as const) {
      const args = buildClaudeArgs({ ...common, permission: mode }, undefined, undefined, {});
      expect(args[args.indexOf('--permission-mode') + 1]).toBe(mode);
    }
  });

  it('keeps the chosen mode in the final arguments whatever the user settings say', () => {
    for (const mode of ['default', 'plan', 'auto', 'acceptEdits'] as const) {
      // The user's `defaultMode` lives in settings that claude reads; the argument names the mode, so it never decides.
      const options: LaunchOptions = { lang: 'en', permission: mode, session: 'new', passthrough: [...creatorModeFlags(mode), ...CONTEXT_NEW_FLAGS, 'first'] };
      const args = buildClaudeArgs(withNotices(options, { notes: [] }), undefined, undefined, { REIN_REMOTE_CONTROL: 'on' });
      expect(args.filter((arg, i) => args[i - 1] === '--permission-mode'), mode).toEqual([mode]);
      expect(args).not.toContain('--remote-control');
    }
  });

  it('holds the hook of the guard, the file list as one JSON array, and the Bash deny list', () => {
    const { settings, env } = contextNewGuard([file], ['Edit(//x/other.md)'], [], '/usr/bin/node', '/opt/rein/dist/hooks/lead-guard.js', [], 'linux');
    expect(env).toEqual({ [FILES_ENV]: JSON.stringify([file]) });
    expect(settings).toEqual({
      hooks: { PreToolUse: [{ matcher: 'Edit|Write|NotebookEdit', hooks: [{ type: 'command', command: '/usr/bin/node /opt/rein/dist/hooks/lead-guard.js || exit 2' }] }] },
      permissions: {
        deny: ['Bash(sed:*)', 'Bash(cp:*)', 'Bash(mv:*)', 'Bash(rm:*)', 'Bash(rmdir:*)', 'Bash(touch:*)', 'Bash(mkdir:*)', 'Bash(ln:*)',
          ...['sed', 'cp', 'mv', 'rm', 'rmdir', 'touch', 'mkdir', 'ln', 'Remove-Item', 'Copy-Item', 'Move-Item', 'Rename-Item', 'New-Item', 'Set-Content', 'Add-Content', 'Clear-Content', 'Out-File', 'Tee-Object'].map((cmd) => `PowerShell(${cmd} *)`),
          'Edit(//x/other.md)'],
      },
    });
  });

  it('denies every other context file of every layer and the persona folders of the other layers, not the one in the list', () => {
    const { repo, env } = sandbox();
    const { targets } = contextNewLaunch({ names: ['developer'], layer: 'repo' }, personas, 'en', repo, env);
    const target = targets[0]!;
    const denied = deniedEdits(repo, personas, [target.path], env);
    const rule = (path: string) => `Edit(${absoluteRulePath(path)})`;
    expect(denied).not.toContain(rule(target.path));
    expect(denied).toContain(rule(join(repo, '.rein', 'personas', 'en', 'all.md')));
    expect(denied).toContain(rule(join(repo, '.rein', 'personas', 'en', 'reviewer.md')));
    expect(denied.filter((r) => r.endsWith('/developer.md)'))).toHaveLength(2);
    // The file of the list lives in the persona folder of its layer, so that folder is not denied whole (a deny rule wins over the hook, and would hold the file too); the other layers' folders are.
    expect(denied).not.toContain(rule(join(repo, '.rein', 'personas')).replace(/\)$/, '/**)'));
    expect(denied).toContain(rule(join(env.XDG_CONFIG_HOME, 'rein', 'personas')).replace(/\)$/, '/**)'));
    // Another layer's file is denied by name as well as by folder.
    expect(denied).toContain(rule(join(env.XDG_CONFIG_HOME, 'rein', 'personas', 'en', 'developer.md')));
  });

  it('says when the installed Claude Code is not the one measured, and when the user allows Bash(*)', MANY_PROCESSES, () => {
    const { repo, env, base } = sandbox();
    const claude = join(base, 'claude');
    mkdirSync(claude);
    const at = join(base, 'claude-bin');
    const fake = (version: string) => fakeProgram(at, `#!${process.execPath}\nconsole.log('${version} (Claude Code)');\n`);
    // The path to start, the same for every version written to it.
    const bin = fake(MEASURED_CLAUDE_VERSION);
    const texts = textsFor('en');
    const { targets } = contextNewLaunch({ names: ['developer'], layer: 'repo' }, personas, 'en', repo, env);
    const target = targets[0]!;
    const session = (e: NodeJS.ProcessEnv) => contextNewSession([target], personas, bin, texts, { cwd: repo, env: e });
    const sessionEnv = { ...env, CLAUDE_CONFIG_DIR: claude };
    expect(session(sessionEnv).notes).toEqual([texts.contextNew.remoteControl]);
    // A newer patch of the same minor version is every update: nothing to say.
    fake('2.1.999');
    expect(session(sessionEnv).notes).toEqual([texts.contextNew.remoteControl]);
    // Both stay above the version the guard needs, which Windows refuses to start without.
    for (const other of ['2.1.300', '2.2.0']) {
      fake(other);
      expect(session(sessionEnv).notes).toEqual([texts.contextNew.remoteControl, texts.contextNew.versionDiffers(other, MEASURED_CLAUDE_VERSION)]);
    }
    // Newer than the one the guard needs: on Windows an older claude is refused (ADR 0004).
    fake('99.0.1');
    expect(session(sessionEnv).notes).toEqual([texts.contextNew.remoteControl, texts.contextNew.versionDiffers('99.0.1', MEASURED_CLAUDE_VERSION)]);
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(*)'] } }));
    expect(session(sessionEnv).notes).toEqual([
      texts.contextNew.remoteControl,
      texts.contextNew.versionDiffers('99.0.1', MEASURED_CLAUDE_VERSION),
      texts.contextNew.broadAllow(join(claude, 'settings.json'), 'Bash(*)'),
    ]);
    // The text of a rule goes to the terminal: a control character in it cannot draw anything.
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(echo:*\u001b[2J)'] } }));
    const noted = session(sessionEnv).notes.at(-1)!;
    expect(noted).toContain('Bash(echo:* [2J)');
    expect(noted).not.toContain('\u001b');
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(*)'] } }));
    expect(contextNewSession([target], personas, bin, texts, { permission: 'acceptEdits', cwd: repo, env: sessionEnv }).notes[0]).toBe(texts.contextNew.acceptEdits);
    expect(contextNewSession([target], personas, bin, texts, { permission: 'auto', cwd: repo, env: sessionEnv }).notes[0]).toBe(texts.contextNew.auto);
    expect(contextNewSession([target], personas, bin, texts, { permission: 'yolo', cwd: repo, env: sessionEnv }).notes).toContain(texts.contextNew.yolo);
    expect(contextNewSession([target], personas, bin, texts, { permission: 'default', cwd: repo, env: sessionEnv }).notes).not.toContain(texts.contextNew.yolo);
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ disableAllHooks: true }));
    expect(session(sessionEnv).notes[0]).toBe(texts.contextNew.hooksOff(join(claude, 'settings.json')));
    // The mode the user chose stands: a notice, not a refusal.
    expect(contextNewSession([target], personas, bin, texts, { permission: 'acceptEdits', cwd: repo, env: sessionEnv }).notes).toContain(texts.contextNew.hooksOff(join(claude, 'settings.json')));
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(*)'] } }));
    // The guard lists only the file this session writes.
    expect(session(sessionEnv).env[FILES_ENV]).toBe(JSON.stringify([realish(target.path)]));
  });
});

describe('the guard when a folder above the file is a link (dotfiles)', () => {
  it('lists the resolved path, so the hook allows the file and still refuses its neighbours', () => {
    const { base, repo } = sandbox();
    const real = join(base, 'real-config');
    mkdirSync(real);
    symlinkSync(real, join(base, 'config'), 'junction');
    const env = { XDG_CONFIG_HOME: join(base, 'config') };
    const bin = fakeProgram(join(base, 'claude-bin'), `#!${process.execPath}\nconsole.log('${MEASURED_CLAUDE_VERSION} (Claude Code)');\n`);
    for (const layer of ['global', 'project'] as const) {
      const { targets } = contextNewLaunch({ names: ['developer'], layer }, personas, 'en', repo, env);
      const target = targets[0]!;
      expect(target.path.startsWith(join(base, 'config'))).toBe(true);
      prepareContextFile(repo, target, env);
      const session = contextNewSession([target], personas, bin, textsFor('en'), { cwd: repo, env });
      const list = session.env[FILES_ENV];
      expect(JSON.parse(list!)).toEqual([join(real, target.path.slice(join(base, 'config').length + 1))]);
      const edit = (file_path: string) => ({ cwd: repo, tool_input: { file_path } });
      expect(filesRefusal(edit(target.path), list)).toBeUndefined();
      expect(filesRefusal(edit(`${target.path}.bak`), list)).toBeDefined();
      expect(filesRefusal(edit(join(repo, 'package.json')), list)).toBeDefined();
      // Denied in both forms, except the file itself in both forms.
      const rules = (session.settings as { permissions: { deny: string[] } }).permissions.deny;
      expect(rules.some((r) => r.includes(`${inRule(real)}/`) && r.endsWith('all.md)'))).toBe(true);
      expect(rules.some((r) => r.includes(inRule(join(base, 'config'))) && r.endsWith('all.md)'))).toBe(true);
      expect(rules.some((r) => r.endsWith('/developer.md)') && r.includes(`${inRule(real)}/`) && r.includes(target.layer === 'global' ? '/rein/context/' : '/projects/'))).toBe(false);
    }
  });
});

describe('the maintainer suggestion (ADR 0015, section 7)', () => {
  it('offers to create it when the project has none, and reads nothing else', () => {
    const { repo } = sandbox();
    const offer = maintainerOffer(repo, catalog);
    expect(offer).toEqual({ path: join(repo, '.rein', 'personas', 'en', 'maintainer.md'), mode: 'create' });
    expect(existsSync(join(repo, '.rein'))).toBe(false);
  });

  it('offers an update, never a replacement, when the project has its own', () => {
    const { repo, env } = sandbox();
    const path = join(repo, '.rein', 'personas', 'en', 'maintainer.md');
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, 'mine\n');
    expect(maintainerOffer(repo, catalog)).toEqual({ path, mode: 'update' });
    const prompt = contextNewPrompt(['all'], [contextTarget(repo, 'all', 'repo', env)], [], undefined, maintainerOffer(repo, catalog));
    expect(prompt).toContain(`${path} (it exists: read it first, show what would change, and write only after approval)`);
  });

  it('names a maintainer of the user layer, which the project would replace here', () => {
    const { repo, base, env } = sandbox();
    const user = join(base, 'userpersonas');
    mkdirSync(join(user, 'en'), { recursive: true });
    writeFileSync(join(user, 'en', 'maintainer.md'), '---\nname: maintainer\ndescription: Mine - mine\n---\nBody\n');
    const offer = maintainerOffer(repo, loadPersonas(undefined, user));
    expect(offer?.elsewhere).toBe('user');
    expect(contextNewPrompt(['all'], [contextTarget(repo, 'all', 'repo', env)], [], undefined, offer)).toContain('a user persona named maintainer exists');
  });

  it.skipIf(!FILE_LINKS)('does not apply outside a project, or when the file is a link', () => {
    const { base, repo } = sandbox();
    const plain = join(base, 'plain');
    mkdirSync(plain);
    expect(maintainerOffer(plain, catalog)).toBeUndefined();
    const path = join(repo, '.rein', 'personas', 'en', 'maintainer.md');
    mkdirSync(join(path, '..'), { recursive: true });
    symlinkSync('/etc/hostname', path);
    expect(maintainerOffer(repo, catalog)).toBeUndefined();
  });

  it('is made only in default mode, where Bash asks, and the persona folders of the other layers stay denied as a whole', () => {
    const { repo, env } = sandbox();
    expect(maintainerOffer(repo, catalog, 'default')).toBeDefined();
    for (const mode of ['acceptEdits', 'yolo', 'plan'] as const) expect(maintainerOffer(repo, catalog, mode), mode).toBeUndefined();
    // Even handed an offer, the session lists the file and opens the folder only in default mode.
    const { targets } = contextNewLaunch({ names: ['all'], layer: 'repo' }, personas, 'en', repo, env);
    const offer = maintainerOffer(repo, catalog)!;
    const session = contextNewSession(targets, personas, '/nonexistent/claude', textsFor('en'), { permission: 'acceptEdits', cwd: repo, env, maintainer: offer });
    expect(JSON.parse(session.env[FILES_ENV]!)).not.toContain(realish(offer.path));
    const rules = (session.settings as { permissions: { deny: string[] } }).permissions.deny;
    // The file of the list is in the project's folder, so that folder is not denied whole; the hook's list holds the other files, and the other layers' folders are denied.
    expect(rules.some((rule) => rule.includes(`${inRule(join(repo, '.rein', 'personas'))}/**`))).toBe(false);
    expect(rules.some((rule) => rule.includes(`${inRule(join(env.XDG_CONFIG_HOME, 'rein', 'personas'))}/**`))).toBe(true);
  });

  it('does not apply when a folder of the path is a link, which would take the write out of the project', () => {
    const { repo, base, env } = sandbox();
    const outside = join(base, 'outside');
    mkdirSync(outside);
    mkdirSync(join(repo, '.rein', 'personas'), { recursive: true });
    symlinkSync(outside, join(repo, '.rein', 'personas', 'en'), 'junction');
    expect(maintainerOffer(repo, catalog)).toBeUndefined();
    const { options } = contextNewLaunch({ names: ['all'], layer: 'repo' }, personas, 'en', repo, env, maintainerOffer(repo, catalog));
    expect(options.passthrough.at(-1)).not.toContain('maintainer');
    // From a folder of the project the root is the same, so the link is found there too.
    mkdirSync(join(repo, 'src'));
    expect(maintainerOffer(join(repo, 'src'), catalog)).toBeUndefined();
    // The same for a link higher up.
    rmSync(join(repo, '.rein', 'personas'), { recursive: true });
    symlinkSync(outside, join(repo, '.rein', 'personas'), 'junction');
    expect(maintainerOffer(repo, catalog)).toBeUndefined();
  });

  it('puts the path in the first message and the guard list only when the offer applies', () => {
    const { repo, env } = sandbox();
    const { targets } = contextNewLaunch({ names: ['all'], layer: 'repo' }, personas, 'en', repo, env);
    const offer = maintainerOffer(repo, catalog)!;
    const without = contextNewSession(targets, personas, '/nonexistent/claude', textsFor('en'), { cwd: repo, env });
    const withIt = contextNewSession(targets, personas, '/nonexistent/claude', textsFor('en'), { cwd: repo, env, maintainer: offer });
    expect(JSON.parse(without.env[FILES_ENV]!)).not.toContain(realish(offer.path));
    expect(JSON.parse(withIt.env[FILES_ENV]!)).toContain(realish(offer.path));
    expect(contextNewPrompt(['all'], targets)).not.toContain('maintainer');
    expect(contextNewLaunch({ names: ['all'], layer: 'repo' }, personas, 'en', repo, env, offer).options.passthrough.at(-1)).toContain(`The only path you may write for it is ${offer.path}`);
    // The guard holds every other persona file out, and the user's folder stays denied.
    const rules = (withIt.settings as { permissions: { deny: string[] } }).permissions.deny;
    expect(rules.some((rule) => rule.includes(`${inRule(join(repo, '.rein', 'personas'))}/**`))).toBe(false);
    expect(rules.some((rule) => rule.includes(`${inRule(join(env.XDG_CONFIG_HOME, 'rein', 'personas'))}/**`))).toBe(true);
    expect(filesRefusal({ tool_name: 'Write', tool_input: { file_path: offer.path } }, withIt.env[FILES_ENV])).toBeUndefined();
    expect(filesRefusal({ tool_name: 'Write', tool_input: { file_path: join(repo, '.rein', 'personas', 'en', 'other.md') } }, withIt.env[FILES_ENV])).toContain('rein');
  });
});

describe('the maintainer outline', () => {
  it('is found through the placeholder, and has the sections the creator names', () => {
    const body = renderPersona('{{MAINTAINER_GUIDE}}', { userDir: '/u', projectDir: '/p', catalog });
    expect(body).toBe(guidePath('maintainer-outline'));
    const guide = readFileSync(body, 'utf8');
    for (const heading of ['## Focus', '## Principles', '## How you work', '## Ask the user before', '## Done means', '## Report']) expect(guide).toContain(heading);
    // Where it works in a team follows the project's git, and the user is told of it.
    expect(guide).toContain('`workspace: main` where the project commits on its main branch, `workspace: worktree` where it works by branch and pull request');
    expect(guide).toContain('In a team it would work in your folder; it uses opus at medium effort');
    expect(guide).toContain('model: opus');
    expect(guide).toContain('effort: medium');
  });

  it('is named by the persona creator, which reads it only on a yes', () => {
    const creator = parsePersonaFile(readFileSync(join(builtinPersonaDir(), 'en', 'persona-creator.md'), 'utf8')).body;
    expect(creator).toContain('{{MAINTAINER_GUIDE}}');
    expect(creator).toContain('Also create a maintainer for this project?');
  });
});
