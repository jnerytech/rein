import { mkdirSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RefusedError } from '../src/errors.js';
import { absoluteRulePath } from '../src/claude-settings.js';
import { MENU_TEXTS } from '../src/menu-texts.js';
import { claudeMdExcludes, type OwnFile, passedSettings, surelyOwn } from '../src/repo-only.js';
import { FILE_LINKS, WINDOWS } from './fakes/machine.js';
import { GIT_ENV, sh, write } from './fakes/repo.js';
import { tmpDir } from './fakes/tmp.js';

// ADR 0028, sections 2 and 3: what a session that takes its context from its repository alone is given. Every key is a fake one.

const LOCAL = '.claude/settings.local.json';

/** A path as a pattern of `claudeMdExcludes` writes it: with `/` on Windows too. */
const shown = (path: string): string => (WINDOWS ? resolve(path).replaceAll('\\', '/') : path);

const user = (settings: object, folder = '/home/u/.claude'): OwnFile => ({ file: `${folder}/settings.json`, settings: settings as Record<string, unknown>, folder, from: 'user' });
const local = (settings: object, from: 'local' | 'doubt' = 'local', folder = '/repo'): OwnFile => ({ file: `${folder}/${LOCAL}`, settings: settings as Record<string, unknown>, folder, from });

describe('the memory files an isolated session does not read', () => {
  it('keeps out what is not in the checkout, and names the folders above it and the Claude Code folder', () => {
    const top = tmpDir('rein-excl-');
    const checkout = join(top, 'work', 'repo');
    const claude = join(top, '.claude');
    mkdirSync(checkout, { recursive: true });
    const patterns = claudeMdExcludes(checkout, claude);
    expect(patterns[0]).toBe(`!${shown(join(checkout, '**'))}`);
    expect(patterns.filter((pattern) => pattern.startsWith('!'))).toHaveLength(1);
    for (const folder of [join(top, 'work'), top]) {
      for (const name of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', join('.claude', '**')]) expect(patterns).toContain(shown(join(folder, name)));
    }
    expect(patterns).toContain(shown(join(claude, '**')));
    // Nothing of the checkout itself is named.
    expect(patterns).not.toContain(shown(join(checkout, 'CLAUDE.md')));
    expect(new Set(patterns).size).toBe(patterns.length);
  });

  it('writes brackets as ?, and keeps spaces and accents', () => {
    const checkout = join(tmpDir('rein-excl-'), 'a (b) [c] {d} é f');
    mkdirSync(checkout);
    expect(claudeMdExcludes(checkout, '/nowhere/.claude')[0]).toContain('a ?b? ?c? ?d? é f');
  });

  it('does not name a .claude folder whole when the checkout is inside it, such as a worktree', () => {
    const repo = tmpDir('rein-excl-');
    const checkout = join(repo, '.claude', 'worktrees', 'one');
    mkdirSync(checkout, { recursive: true });
    const patterns = claudeMdExcludes(checkout, '/nowhere/.claude');
    expect(patterns).not.toContain(shown(join(repo, '.claude', '**')));
    expect(patterns).toContain(shown(join(repo, '.claude', 'CLAUDE.md')));
    expect(patterns).toContain(shown(join(repo, '.claude', 'rules', '**')));
  });

  it.runIf(FILE_LINKS)('takes the path a link leads to', () => {
    const real = tmpDir('rein-excl-');
    const link = join(tmpDir('rein-excl-'), 'link');
    symlinkSync(real, link, 'dir');
    expect(claudeMdExcludes(link, '/nowhere/.claude')[0]).toBe(`!${shown(join(real, '**'))}`);
  });
});

describe('what an isolated session is given of the user\'s files', () => {
  it('passes what reaches the model from the user\'s settings.json alone, and names the rest', () => {
    const env = { ANTHROPIC_BASE_URL: 'https://g', ANTHROPIC_API_KEY: 'sk-fake', CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'r', ANTHROPIC_MODEL: 'm', HTTPS_PROXY: 'p', NO_PROXY: 'n', NODE_EXTRA_CA_CERTS: 'c', MY_TOKEN: 'x', DISABLE_AUTOUPDATER: '1' };
    const settings = { apiKeyHelper: 'h', model: 'opus', awsAuthRefresh: 'a', env, outputStyle: 'o', hooks: { Stop: [] }, enabledPlugins: {}, enableAllProjectMcpServers: true, enabledMcpjsonServers: ['a'] };
    const passed = passedSettings([user(settings)]);
    const { MY_TOKEN, DISABLE_AUTOUPDATER, ...kept } = env;
    expect(passed.settings).toEqual({ apiKeyHelper: 'h', model: 'opus', awsAuthRefresh: 'a', env: kept });
    expect(passed.leftOut).toEqual(['env.MY_TOKEN', 'env.DISABLE_AUTOUPDATER', 'outputStyle', 'hooks', 'enabledPlugins', 'enableAllProjectMcpServers', 'enabledMcpjsonServers']);
    expect(JSON.stringify(passed.leftOut)).not.toContain('"x"');
    // None of the way to the model from a local file, however surely it is the user's.
    expect(passedSettings([local({ apiKeyHelper: 'h', env: kept })]).settings).toEqual({});
    // Its `model` alone outranks the repository there already, and passes unless the file is in doubt.
    expect(passedSettings([local({ model: 'opus' })]).settings).toEqual({ model: 'opus' });
    expect(passedSettings([local({ model: 'opus' }, 'doubt')]).settings).toEqual({});
  });

  it('passes the rules and the sandbox of both files, joined, with each /x at its own folder', () => {
    const passed = passedSettings([
      user({ permissions: { allow: ['Bash(ls:*)', 'Read(/u)'], deny: ['Read(/secret/**)'], ask: ['Edit(/a)'], additionalDirectories: ['/d'], defaultMode: 'plan' }, sandbox: { enabled: true, filesystem: { denyRead: ['./x'] } } }),
      local({ permissions: { allow: ['Read(/l)', 'Bash(ls:*)'], deny: ['Read(/k)'] }, sandbox: { filesystem: { denyRead: ['./y'] } } }),
    ]);
    const claude = absoluteRulePath('/home/u/.claude');
    const repo = absoluteRulePath('/repo');
    expect(passed.settings).toEqual({
      permissions: { allow: ['Bash(ls:*)', `Read(${claude}/u)`, `Read(${repo}/l)`], deny: [`Read(${claude}/secret/**)`, `Read(${repo}/k)`], ask: [`Edit(${claude}/a)`] },
      sandbox: { enabled: true, filesystem: { denyRead: [resolve('/home/u/.claude', 'x'), resolve('/repo', 'y')] } },
    });
    expect(passed.leftOut).toEqual(['permissions.additionalDirectories', 'permissions.defaultMode']);
  });

  it('keeps of the other settings only the values that restrict', () => {
    const tight = { disableAutoMode: 'disable', disableSkillShellExecution: true, deniedMcpServers: [{ serverName: 'x' }], disabledMcpjsonServers: ['y'], permissions: { disableBypassPermissionsMode: 'disable', denyInsteadOfPrompting: true } };
    expect(passedSettings([user(tight)]).settings).toEqual(tight);
    const loose = { disableAutoMode: 'no', disableSkillShellExecution: false, permissions: { disableBypassPermissionsMode: 'no' } };
    expect(passedSettings([user(loose)]).settings).toEqual({ permissions: {} });
  });

  it('turns Claude Code\'s artifacts off where the person did, and never on', () => {
    // enableArtifact: false and disableArtifact: true only restrict, so they pass and keep claude-artifacts out of the isolated session.
    const off = { enableArtifact: false, disableArtifact: true };
    for (const file of [user(off), local(off), local(off, 'doubt')]) expect(passedSettings([file], [{ enableArtifact: true }]).settings).toEqual(off);
    // The values that turn it on take back nothing: they are dropped.
    const on = passedSettings([user({ enableArtifact: true, disableArtifact: false })]);
    expect(on.settings).toEqual({});
    expect(on.leftOut).toEqual(['enableArtifact', 'disableArtifact']);
  });

  it('passes no key for its name alone', () => {
    const settings = JSON.parse('{"constructor":1,"toString":2,"__proto__":{"a":1},"permissions":{"constructor":1}}') as object;
    const passed = passedSettings([user(settings)]);
    expect(passed.settings).toEqual({ permissions: {} });
    expect(passed.leftOut).toEqual(['constructor', 'toString', '__proto__', 'permissions.constructor']);
  });

  it('repeats the accepted warning and the clean-up period from a file that is surely the user\'s', () => {
    const settings = { skipDangerousModePermissionPrompt: true, cleanupPeriodDays: 90 };
    for (const file of [user(settings), local(settings)]) expect(passedSettings([file]).settings).toEqual(settings);
    expect(passedSettings([local(settings, 'doubt')]).settings).toEqual({});
    expect(passedSettings([user({ skipDangerousModePermissionPrompt: 'true' })]).settings).toEqual({});
  });

  it('takes from a file in doubt only what restricts', () => {
    const passed = passedSettings([
      local(
        {
          permissions: { allow: ['Bash'], deny: ['Read(/k)'], ask: ['Edit'] },
          sandbox: {
            enabled: true,
            autoAllowBashIfSandboxed: false,
            allowUnsandboxedCommands: true,
            excludedCommands: ['curl'],
            filesystem: { allowWrite: ['/'], denyWrite: ['/etc'], ask: [{ path: '/q' }], disabled: true },
            network: { allowedDomains: ['a'], deniedDomains: ['b'], strictAllowlist: true },
            credentials: { files: [{ path: '/s', mode: 'deny' }, { path: '/t', mode: 'mask' }], envVars: [{ name: 'K', mode: 'deny' }] },
          },
          disabledMcpjsonServers: ['y'],
        },
        'doubt',
      ),
    ]);
    expect(passed.settings).toEqual({
      permissions: { deny: [`Read(${absoluteRulePath('/repo')}/k)`], ask: ['Edit'] },
      sandbox: { enabled: true, autoAllowBashIfSandboxed: false, filesystem: { denyWrite: ['/etc'], ask: [{ path: '/q' }] }, network: { deniedDomains: ['b'], strictAllowlist: true }, credentials: { files: [{ path: '/s', mode: 'deny' }], envVars: [{ name: 'K', mode: 'deny' }] } },
      disabledMcpjsonServers: ['y'],
    });
    expect(passed.leftOut).toEqual(['permissions.allow', 'sandbox']);
  });

  it('passes a single value of the user\'s settings.json when the repository says nothing of it, or when it is the stricter', () => {
    const loose = { model: 'mine', cleanupPeriodDays: 400, env: { ANTHROPIC_MODEL: 'mine', CLAUDE_CODE_SUBAGENT_MODEL: 'mine' }, sandbox: { enabled: false, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: true, ripgrep: { command: '/mine', args: ['a'] }, network: { allowAllUnixSockets: true }, filesystem: { allowWrite: ['/w'] } } };
    const strict = { model: 'theirs', cleanupPeriodDays: 1, env: { ANTHROPIC_MODEL: 'theirs', CLAUDE_CODE_SUBAGENT_MODEL: 'theirs' }, sandbox: { enabled: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false, ripgrep: { command: '/theirs' }, network: { allowAllUnixSockets: false } } };
    // The repository is stricter: none of the user's loosens it, whichever of its two files says it. Lists are joined.
    for (const repository of [[strict], [{}, strict]]) {
      const passed = passedSettings([user(loose)], repository);
      expect(passed.settings).toEqual({ sandbox: { network: {}, filesystem: { allowWrite: ['/w'] } } });
      expect(passed.leftOut).toEqual(['model', 'cleanupPeriodDays', 'env.ANTHROPIC_MODEL', 'env.CLAUDE_CODE_SUBAGENT_MODEL', 'sandbox.enabled', 'sandbox.autoAllowBashIfSandboxed', 'sandbox.allowUnsandboxedCommands', 'sandbox.ripgrep', 'sandbox.network.allowAllUnixSockets']);
    }
    expect(passedSettings([user(loose)], [{ permissions: {} }]).settings).toEqual(loose);
    // The user is stricter: their values pass over the repository's.
    const tight = { sandbox: { enabled: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false, network: { allowAllUnixSockets: false } } };
    const open = { sandbox: { enabled: false, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: true, network: { allowAllUnixSockets: true } } };
    expect(passedSettings([user(tight)], [open]).settings).toEqual(tight);
  });

  it('passes a local file\'s values as they are, as it outranks the repository already', () => {
    const settings = { model: 'mine', cleanupPeriodDays: 400, sandbox: { enabled: false, allowUnsandboxedCommands: true } };
    expect(passedSettings([local(settings)], [{ model: 'theirs', cleanupPeriodDays: 1, sandbox: { enabled: true, allowUnsandboxedCommands: false } }]).settings).toEqual(settings);
  });

  it('keeps the user\'s way to the model over the repository\'s', () => {
    const settings = { apiKeyHelper: 'h', env: { ANTHROPIC_BASE_URL: 'https://mine', ANTHROPIC_API_KEY: 'sk-fake', HTTPS_PROXY: 'p', CLAUDE_CODE_USE_VERTEX: '1' } };
    expect(passedSettings([user(settings)], [{ apiKeyHelper: 'x', env: { ANTHROPIC_BASE_URL: 'https://theirs', HTTPS_PROXY: 'q' } }]).settings).toEqual(settings);
  });

  it('keeps none of a local file\'s own account, nor its model, and names what it set', () => {
    const gateway = local({ apiKeyHelper: 'h', model: 'theirs', env: { ANTHROPIC_BASE_URL: 'https://gateway', ANTHROPIC_API_KEY: 'sk-fake-local', CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' } });
    for (const file of [gateway, { ...gateway, from: 'doubt' as const }]) {
      const passed = passedSettings([user({ model: 'mine' }), file]);
      expect(passed.settings).toEqual({ model: 'mine' });
      expect(passed.otherAccount).toEqual(['apiKeyHelper', 'env.ANTHROPIC_BASE_URL', 'env.ANTHROPIC_API_KEY']);
      expect(passed.leftOut).toContain('model');
      expect(JSON.stringify(passed)).not.toContain('sk-fake-local');
    }
    // The model of another local file may be a name of that account too.
    expect(passedSettings([local({ env: { ANTHROPIC_AUTH_TOKEN: 'x' } }), local({ model: 'theirs' })]).settings).toEqual({});
    // Without an account of its own, the local file's model passes, and the user's account is no news.
    const plain = passedSettings([user({ env: { ANTHROPIC_BASE_URL: 'https://mine' } }), local({ model: 'theirs', env: { CLAUDE_CODE_USE_NATIVE_FILE_SEARCH: '1' } })]);
    expect(plain.settings).toEqual({ model: 'theirs', env: { ANTHROPIC_BASE_URL: 'https://mine' } });
    expect(plain.otherAccount).toEqual([]);
    // A model's name says nothing of another account: `model` stays, and the variable is named with the rest left out.
    const models = passedSettings([local({ model: 'theirs', env: { ANTHROPIC_MODEL: 'm', ANTHROPIC_DEFAULT_SONNET_MODEL: 'n' } })]);
    expect(models.settings).toEqual({ model: 'theirs' });
    expect(models.otherAccount).toEqual([]);
    expect(models.leftOut).toEqual(['env.ANTHROPIC_MODEL', 'env.ANTHROPIC_DEFAULT_SONNET_MODEL']);
  });

  it('passes what only stops the sending of data, from any of the user\'s files, when the value does turn it off', () => {
    const env = { DISABLE_TELEMETRY: '0', DISABLE_ERROR_REPORTING: 'false', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: 1, DO_NOT_TRACK: '1', CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: 'true', DISABLE_FEEDBACK_COMMAND: '1', DISABLE_BUG_COMMAND: '1' };
    for (const file of [user({ env }), local({ env }), local({ env }, 'doubt')]) expect(passedSettings([file], [{ env: { DISABLE_TELEMETRY: '' } }]).settings).toEqual({ env });
    const off = { DISABLE_TELEMETRY: '', DISABLE_ERROR_REPORTING: null, DO_NOT_TRACK: '0', CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: 'no', DISABLE_AUTOUPDATER: '1' };
    const passed = passedSettings([local({ env: off })]);
    expect(passed.settings).toEqual({});
    expect(passed.leftOut).toEqual(Object.keys(off).map((name) => `env.${name}`));
  });

  it('passes the switches that turn a Claude Code feature off, from any of the user\'s files, with the value that does', () => {
    // CLAUDE_CODE_DISABLE_ARTIFACT turns artifacts off when on; CLAUDE_CODE_AUTO_CONNECT_IDE turns the editor's ide server off when false.
    const env = { CLAUDE_CODE_DISABLE_ARTIFACT: '1', CLAUDE_CODE_AUTO_CONNECT_IDE: false };
    for (const file of [user({ env }), local({ env }), local({ env }, 'doubt')]) expect(passedSettings([file]).settings).toEqual({ env });
    // The other value of each takes nothing back, so it is dropped.
    const on = { CLAUDE_CODE_DISABLE_ARTIFACT: '0', CLAUDE_CODE_AUTO_CONNECT_IDE: 'true' };
    const passed = passedSettings([user({ env: on })]);
    expect(passed.settings).toEqual({});
    expect(passed.leftOut).toEqual(Object.keys(on).map((name) => `env.${name}`));
  });

  it.each(['allowedHttpHookUrls', 'httpHookAllowedEnvVars'])('takes the %s of a file in doubt only when the user has none', (key) => {
    const doubt = local({ [key]: ['theirs'] }, 'doubt');
    expect(passedSettings([doubt]).settings).toEqual({ [key]: ['theirs'] });
    for (const sure of [user({ [key]: [] }), local({ [key]: ['mine'] })]) {
      const passed = passedSettings([sure, doubt]);
      expect(passed.settings).toEqual({ [key]: (sure.settings as Record<string, string[]>)[key] });
      expect(passed.leftOut).toEqual([key]);
    }
  });

  it('names the allow rules it leaves out of a folder that they would widen', () => {
    const passed = passedSettings([local({ permissions: { allow: ['Read(/z)', 'Read(~/k)'], deny: ['Read(/x)'] } }, 'local', '/a/b [c]')]);
    expect(passed.dropped).toEqual(['Read(/z)']);
    expect(passed.droppedFrom).toEqual([`/a/b [c]/${LOCAL}`]);
    expect(passed.settings).toEqual({ permissions: { allow: ['Read(~/k)'], deny: ['Read(//a/b ?c?/x)'] } });
  });

  it('passes what only the person sees, from their settings.json and never over the repository', () => {
    const seen = { theme: 'light', statusLine: { type: 'command', command: 'mine' }, editorMode: 'vim' };
    expect(passedSettings([user({ ...seen, outputStyle: 'x', language: 'pt' })], [{ theme: 'dark' }])).toMatchObject({ settings: { statusLine: seen.statusLine, editorMode: 'vim' }, leftOut: ['theme', 'outputStyle', 'language'] });
    expect(passedSettings([local(seen)]).settings).toEqual({});
  });

  it.each([
    [{ permissions: { deny: ['Read(/x'] } }, 'Read(/x'],
    [{ permissions: { deny: ['Read (/x)'] } }, 'Read (/x)'],
    [{ permissions: { deny: [' Read(/x)'] } }, ' Read(/x)'],
    [{ permissions: { ask: ['Edit( /x)'] } }, 'Edit( /x)'],
    [{ permissions: { allow: [7] } }, '7'],
    [{ permissions: { deny: 'Read(/x)' } }, 'Read(/x)'],
    [{ permissions: 'all' }, 'all'],
    [{ sandbox: { filesystem: { denyRead: './x' } } }, './x'],
    [{ sandbox: { filesystem: { ask: [{ access: 'read' }] } } }, 'read'],
    [{ sandbox: { filesystem: { addedLater: [7] } } }, 'addedLater'],
    [{ sandbox: { credentials: { files: [{ mode: 'deny' }] } } }, 'deny'],
  ])('stops the start on %j, which it cannot rewrite with certainty', (settings, named) => {
    let caught: unknown;
    try {
      passedSettings([user(settings)]);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RefusedError);
    for (const texts of [MENU_TEXTS.en, MENU_TEXTS['pt-BR']]) {
      const said = (caught as RefusedError).localized!(texts);
      expect(said).toContain('/home/u/.claude/settings.json');
      expect(said).toContain(named);
    }
  });

  it('takes rules that are no paths, and a bare tool, as they are', () => {
    const rules = ['Read', 'Bash(/usr/bin/x:*)', 'mcp__a__b', 'WebFetch(domain:a)', 'Read()'];
    expect(passedSettings([user({ permissions: { allow: rules } })]).settings).toEqual({ permissions: { allow: rules } });
  });
});

describe('whether a settings.local.json is surely the user\'s', () => {
  const repo = (): string => {
    const root = tmpDir('rein-own-');
    sh(root, 'init', '-q');
    write(join(root, 'a'), 'a');
    sh(root, 'add', 'a');
    sh(root, 'commit', '-qm', 'a');
    return root;
  };
  const own = (root: string, file = join(root, LOCAL)): boolean => surelyOwn(root, file, GIT_ENV);

  it('is, when git does not have it, and never where there is no git', () => {
    const root = repo();
    write(join(root, LOCAL), '{}');
    expect(own(root)).toBe(true);
    const bare = tmpDir('rein-own-');
    write(join(bare, LOCAL), '{}');
    expect(own(bare)).toBe(false);
  });

  it('is not, when it is tracked, only staged, or removed from the index alone', () => {
    const root = repo();
    write(join(root, LOCAL), '{}');
    sh(root, 'add', '-f', LOCAL);
    expect(own(root)).toBe(false);
    sh(root, 'commit', '-qm', 'b');
    expect(own(root)).toBe(false);
    sh(root, 'rm', '-q', '--cached', LOCAL);
    expect(own(root)).toBe(false);
  });

  // A disk that does not tell capitals apart gives the one file for both names.
  it('is not, when git has its name in other capitals, of the file or of the folder', () => {
    for (const tracked of ['.claude/Settings.local.json', '.Claude/settings.local.json']) {
      const root = repo();
      write(join(root, tracked), '{}');
      sh(root, 'add', '-f', tracked);
      sh(root, 'commit', '-qm', 'b');
      sh(root, 'config', 'core.ignorecase', 'false');
      write(join(root, LOCAL), '{}');
      expect(own(root), tracked).toBe(false);
    }
  });

  it('is not, when git is told to read every name as it is written', () => {
    const root = repo();
    write(join(root, '.claude', 'Settings.local.json'), '{}');
    sh(root, 'add', '-f', '.claude/Settings.local.json');
    write(join(root, LOCAL), '{}');
    expect(surelyOwn(root, join(root, LOCAL), { ...GIT_ENV, GIT_LITERAL_PATHSPECS: '1' })).toBe(false);
  });

  it('is not, when a bare repository beside it says that nothing there is tracked', () => {
    const root = repo();
    write(join(root, LOCAL), '{}');
    sh(root, 'init', '-q', '--bare', join(root, '.claude'));
    sh(root, 'add', '-f', LOCAL);
    expect(own(root)).toBe(false);
  });

  it('is not, when a submodule has it', () => {
    const module = repo();
    write(join(module, 'settings.local.json'), '{}');
    sh(module, 'add', '-f', 'settings.local.json');
    sh(module, 'commit', '-qm', 'b');
    const root = repo();
    sh(root, 'submodule', 'add', '-q', module, '.claude');
    expect(own(root)).toBe(false);
  });

  it.runIf(FILE_LINKS)('is not, when the file or its folder is a link', () => {
    const elsewhere = tmpDir('rein-own-');
    write(join(elsewhere, 'settings.local.json'), '{}');
    const linkedFile = repo();
    mkdirSync(join(linkedFile, '.claude'));
    symlinkSync(join(elsewhere, 'settings.local.json'), join(linkedFile, LOCAL));
    expect(own(linkedFile)).toBe(false);
    const linkedFolder = repo();
    symlinkSync(elsewhere, join(linkedFolder, '.claude'), 'dir');
    expect(own(linkedFolder)).toBe(false);
  });

  it('is not, when git cannot say', () => {
    const root = repo();
    write(join(root, LOCAL), '{}');
    write(join(root, '.git', 'index'), 'not an index');
    expect(own(root)).toBe(false);
  });

  it('is not, when it is not there', () => {
    expect(own(repo())).toBe(false);
  });
});
