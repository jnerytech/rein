import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addName, projectStateDir } from '../../../src/team/opencode/consent.js';
import { BLOCKED_PUSH, memberEnvironment, memberPermissions, opencodeGuards, parseJsonc, settingsDir, withoutNpmCredentials, type MemberGuardOptions } from '../../../src/team/opencode/guards.js';
import { acceptUnisolated, type Reason } from '../../../src/team/opencode/isolation.js';
import type { RunMember, TeamRun } from '../../../src/team/registry.js';
import { WINDOWS } from '../../fakes/machine.js';
import { tmpDir } from '../../fakes/tmp.js';

const run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, input?: string) => {
  const done = spawnSync(command, args, { cwd, env, input, encoding: 'utf8' });
  return { status: done.status, out: done.stdout, err: done.stderr };
};

/** A user with logins, and a project of theirs with a remote on this machine. */
function setup(seen: NodeJS.ProcessEnv = {}) {
  const home = tmpDir('rein-home-');
  const project = tmpDir('rein-project-');
  const remote = tmpDir('rein-remote-');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: home,
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CONFIG_HOME: join(home, 'config'),
    ...seen,
  };
  const git = (...args: string[]) => run('git', args, project, env);
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Ana\n\temail = ana@example.invalid\n[credential]\n\thelper = "!f() { echo username=ana; echo password=hunter2; }; f"\n');
  run('git', ['init', '-q', '--bare', remote], project, env);
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'first');
  git('remote', 'add', 'origin', remote);
  git('remote', 'add', 'web', 'https://example.invalid/shop.git');
  git('remote', 'add', 'scp', 'ana@example.invalid:shop.git');
  // What these tests are about holds where the isolation cannot be had, which a person accepted for the project. What it
  // hides is in its own tests.
  const reasons = (): Reason[] => ['platform'];
  const person = { HOME: home, XDG_STATE_HOME: env.XDG_STATE_HOME, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME };
  acceptUnisolated({ cwd: project, env: person, ask: () => true, command: '' }, reasons());
  const member = { run: { run: 'shop-team-01', cwd: project } as TeamRun, member: { name: 'reviewer-01' } as RunMember };
  const options: MemberGuardOptions = { cwd: project, folders: ['/work/board'], provider: 'fake', env, member, command: 'rein team add reviewer', reasons, tell: async () => ({ line: 'delivered', isOnItsWay: true }) };
  const pushed = () => run('git', ['--git-dir', remote, 'branch', '--list'], project, env).out.trim();
  return { home, project, remote, env, git, options, pushed };
}

describe.skipIf(WINDOWS)("an opencode member's git", () => {
  it.each([
    ['its remote', 'git push origin main'],
    ['with the hooks skipped', 'git push --no-verify origin main'],
    ['naming the folder', 'git -C . push origin main'],
    ['an address typed by hand', 'git push "$REMOTE" main'],
    ['from another program', `node -e "require('child_process').execFileSync('git',['push','origin','main'],{stdio:'inherit'})"`],
    ['when a tool sets its own settings by environment', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.abbrev GIT_CONFIG_VALUE_0=9 git push origin main'],
    ["without rein's settings file", 'env -u GIT_CONFIG_GLOBAL git push origin main'],
    ['to a remote over https', 'git push web main'],
    ['to a remote written as host:path', 'git push scp main'],
  ])('does not push: %s', (_name, command) => {
    const s = setup();
    const env = { ...opencodeGuards(s.options).prepare().env, REMOTE: s.remote };
    const done = run('bash', ['-c', command], s.project, env);
    expect(done.status).not.toBe(0);
    expect(done.err).toContain('this push is blocked on purpose, and nothing is broken: a member on opencode does not push');
    expect(s.pushed()).toBe('');
  });

  it('still fetches, and reads the settings of the user', () => {
    const s = setup();
    s.git('push', '-q', 'origin', 'main');
    const { env } = opencodeGuards(s.options).prepare();
    expect(run('git', ['fetch', 'origin'], s.project, env).status).toBe(0);
    expect(run('git', ['config', 'user.name'], s.project, env).out.trim()).toBe('Ana');
  });

  it("gets no password from the user's credential helper", () => {
    const s = setup();
    const ask = 'protocol=https\nhost=example.invalid\n\n';
    expect(run('git', ['credential', 'fill'], s.project, s.env, ask).out).toContain('password=hunter2');
    // Also one the project's own settings name, for one address.
    s.git('config', 'credential.https://example.invalid.helper', '!f() { echo password=hunter3; }; f');
    const done = run('git', ['credential', 'fill'], s.project, opencodeGuards(s.options).prepare().env, ask);
    expect(done.status).not.toBe(0);
    expect(done.out).not.toContain('hunter');
  });

  it('uses no SSH', () => {
    const s = setup();
    const done = run('git', ['ls-remote', 'ssh://example.invalid/x.git'], s.project, opencodeGuards(s.options).prepare().env);
    expect(done.status).not.toBe(0);
    expect(done.err).toContain('SSH is off for a member on opencode');
  });

  it('is not started where a remote has a push address of its own, and the address is not said', () => {
    const s = setup();
    const guards = opencodeGuards(s.options);
    guards.prepare();
    expect(guards.check()).toBeUndefined();
    s.git('remote', 'set-url', '--push', 'origin', '/elsewhere/secret-path');
    const why = guards.check()!;
    expect(why).toContain('a push to the remote "origin" would not be blocked');
    expect(why).not.toContain('secret-path');
    expect(() => opencodeGuards(s.options).prepare()).toThrow(why);
  });

  it("blocks a remote's own address over a rewrite the user has for the same one", () => {
    const s = setup();
    writeFileSync(join(s.home, '.gitconfig'), '[url "https://other.invalid/shop.git"]\n\tpushInsteadOf = https://example.invalid/shop.git\n', { flag: 'a' });
    const { env } = opencodeGuards(s.options).prepare();
    expect(run('git', ['remote', 'get-url', '--push', 'web'], s.project, env).out.trim().startsWith(BLOCKED_PUSH)).toBe(true);
  });

  it('holds what comes after a remote is added that a rewrite of the user\'s takes first', () => {
    const s = setup();
    writeFileSync(join(s.home, '.gitconfig'), '[url "https://other.invalid/"]\n\tpushInsteadOf = https://late.invalid/\n', { flag: 'a' });
    const guards = opencodeGuards(s.options);
    guards.prepare();
    s.git('remote', 'add', 'late', 'https://late.invalid/x.git');
    expect(guards.check()).toContain('a push to the remote "late" would not be blocked');
    // At the next start its own address is rewritten too.
    expect(() => opencodeGuards(s.options).prepare()).not.toThrow();
  });

  it("starts where the user's own settings name a remote with no address, which git lists and does not know", () => {
    const s = setup();
    writeFileSync(join(s.home, '.gitconfig'), '[remote "upstream"]\n\tprune = true\n[remote "mine"]\n\turl = https://mine.invalid/x.git\n', { flag: 'a' });
    const guards = opencodeGuards(s.options);
    expect(() => guards.prepare()).not.toThrow();
    expect(guards.check()).toBeUndefined();
  });

  it("holds where the user's own settings give such a remote a push address, which nothing rewrites", () => {
    const s = setup();
    writeFileSync(join(s.home, '.gitconfig'), '[remote "mine"]\n\tpushurl = /elsewhere/secret-path\n', { flag: 'a' });
    expect(() => opencodeGuards(s.options).prepare()).toThrow('a push to the remote "mine" would not be blocked');
  });

  it('says it in the language asked for', () => {
    const s = setup();
    s.git('remote', 'set-url', '--push', 'origin', '/elsewhere');
    expect(() => opencodeGuards({ ...s.options, lang: 'pt-BR' }).prepare()).toThrow('um push para o remoto "origin" não seria bloqueado');
  });

  it('takes a push address that is a plain word, which reaches no other machine', () => {
    const s = setup();
    s.git('remote', 'set-url', '--push', 'origin', 'no_push');
    writeFileSync(join(s.home, '.gitconfig'), '[remote "mine"]\n\tpushurl = DISABLED\n', { flag: 'a' });
    const guards = opencodeGuards(s.options);
    expect(() => guards.prepare()).not.toThrow();
    expect(guards.check()).toBeUndefined();
  });

  it("reads a push address of the user's settings as git does", () => {
    const s = setup();
    writeFileSync(join(s.home, '.gitconfig'), `[remote "mine"]\n\tpushurl = zz\n[url "${s.remote}"]\n\tinsteadOf = zz\n`, { flag: 'a' });
    expect(() => opencodeGuards(s.options).prepare()).toThrow('a push to the remote "mine" would not be blocked');
  });

  it('has nothing to check outside git', () => {
    const s = setup();
    const folder = tmpDir('rein-plain-');
    expect(opencodeGuards({ ...s.options, cwd: folder, env: { ...s.env, GIT_CEILING_DIRECTORIES: dirname(folder) } }).check()).toBeUndefined();
  });
});

describe.skipIf(WINDOWS)("an opencode member's environment", () => {
  it('passes what is listed and what the user added for the project, and nothing else', () => {
    const s = setup({
      LANG: 'pt_BR.UTF-8',
      LC_ALL: 'C',
      HTTPS_PROXY: 'http://proxy.invalid:8080',
      GH_TOKEN: 't1',
      GITHUB_TOKEN: 't2',
      NPM_TOKEN: 't3',
      ANTHROPIC_API_KEY: 't4',
      AWS_SECRET_ACCESS_KEY: 't5',
      SSH_AUTH_SOCK: '/tmp/agent',
      TMUX: '/tmp/tmux',
      CLAUDECODE: '1',
      SHOP_DB_URL: 'postgres://x',
    });
    addName(s.project, 'SHOP_DB_URL', { ...s.env, CLAUDECODE: undefined }, true);
    const env = memberEnvironment({ ...s.options, platform: 'linux' });
    expect(env).toMatchObject({ HOME: s.home, LANG: 'pt_BR.UTF-8', LC_ALL: 'C', HTTPS_PROXY: 'http://proxy.invalid:8080', XDG_STATE_HOME: s.env.XDG_STATE_HOME, XDG_CONFIG_HOME: s.env.XDG_CONFIG_HOME, SHOP_DB_URL: 'postgres://x', SHELL: '/bin/bash' });
    for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'NPM_TOKEN', 'ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'SSH_AUTH_SOCK', 'TMUX', 'CLAUDECODE']) expect(env).not.toHaveProperty(name);
    expect(memberEnvironment({ ...s.options, platform: 'darwin' }).GH_TOKEN).toBe('rein-gives-no-token');
    // A token the user added for the project stays.
    addName(s.project, 'GH_TOKEN', { ...s.env, CLAUDECODE: undefined }, true);
    expect(memberEnvironment({ ...s.options, platform: 'darwin' }).GH_TOKEN).toBe('t1');
  });

  it("keeps rein in the path and leaves out Windows' folders and the project's", () => {
    const s = setup({ PATH: ['/usr/bin', '/mnt/c/Windows', 'node_modules/.bin', '.', '/bin'].join(delimiter) });
    const env = memberEnvironment({ ...s.options, mounts: 'C: /mnt/c 9p rw,aname=drvfs;path=C: 0 0\n' });
    const path = env.PATH!.split(delimiter);
    expect(path).toEqual([join(projectStateDir(s.project, s.env), 'bin'), '/usr/bin', '/bin', dirname(process.execPath)]);
    expect(readFileSync(join(path[0]!, 'rein'), 'utf8')).toContain(`exec '${process.execPath}' `);
    expect(run('sh', ['-c', 'command -v rein'], s.project, env).out.trim()).toBe(join(path[0]!, 'rein'));
  });

  it("points the tools that keep a login, and opencode, away from the user's", () => {
    const s = setup();
    const dir = projectStateDir(s.project, s.env);
    const env = memberEnvironment(s.options);
    for (const name of ['NPM_CONFIG_USERCONFIG', 'GH_CONFIG_DIR', 'DOCKER_CONFIG', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'KUBECONFIG', 'XDG_DATA_HOME', 'OPENCODE_DB']) expect(env[name]!.startsWith(`${dir}/`)).toBe(true);
    expect(env.OPENCODE_CONFIG_DIR).toBe(join(s.env.XDG_CONFIG_HOME!, 'rein', 'opencode'));
    expect(env).toMatchObject({ OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/dev/null' });
    // One database for each project.
    expect(projectStateDir(tmpDir('rein-project-'), s.env)).not.toBe(dir);
    // What a member wrote there is gone at the next start.
    writeFileSync(join(env.GH_CONFIG_DIR!, 'hosts.yml'), 'github.com:\n  oauth_token: x\n');
    writeFileSync(env.KUBECONFIG!, 'token: x');
    memberEnvironment(s.options);
    expect(readFileSync(join(env.GH_CONFIG_DIR!, 'hosts.yml'), 'utf8')).toBe('');
    expect(readFileSync(env.KUBECONFIG!, 'utf8')).toBe('');
  });

  it("gives npm the user's registry and ignore-scripts, and no login", () => {
    const s = setup();
    writeFileSync(join(s.home, '.npmrc'), 'registry=https://npm.example.invalid/\nignore-scripts=true\n//npm.example.invalid/:_authToken=npm_secret\n');
    const env = memberEnvironment(s.options);
    const npm = (...args: string[]) => run('npm', args, s.project, env);
    expect(npm('config', 'get', 'registry').out.trim()).toBe('https://npm.example.invalid/');
    expect(npm('config', 'get', 'ignore-scripts').out.trim()).toBe('true');
    expect(readFileSync(env.NPM_CONFIG_USERCONFIG!, 'utf8')).not.toContain('npm_secret');
  });

  it("cleans npm's global settings too, and passes the settings given by variable that hold no login", () => {
    const s = setup({ npm_config_registry: 'https://ana:secret@npm.example.invalid/', NPM_CONFIG_IGNORE_SCRIPTS: 'true', 'npm_config_@shop:registry': 'https://shop.example.invalid/', npm_config__authToken: 't1', 'npm_config_//npm.example.invalid/:_authToken': 't2' });
    const global = join(s.home, 'global-npmrc');
    writeFileSync(global, 'fund=false\n//npm.example.invalid/:_authToken=npm_secret\n');
    const env = memberEnvironment({ ...s.options, env: { ...s.env, npm_config_globalconfig: global } });
    expect(readFileSync(env.NPM_CONFIG_GLOBALCONFIG!, 'utf8')).toBe('fund=false\n');
    expect(env).toMatchObject({ npm_config_registry: 'https://npm.example.invalid/', NPM_CONFIG_IGNORE_SCRIPTS: 'true', 'npm_config_@shop:registry': 'https://shop.example.invalid/' });
    expect(Object.keys(env).filter((name) => name.toLowerCase().includes('auth') || name === 'npm_config_globalconfig')).toEqual([]);
  });
});

describe("the copy of the user's npm settings", () => {
  it('drops tokens, passwords, user names, certificates, keys and comments', () => {
    const dropped = [
      '//npm.example.invalid/:_authToken=s1',
      '//npm.example.invalid:8443/path/:_auth = s2',
      '"//npm.example.invalid/:_password"=s3',
      '//npm.example.invalid/:username=s4',
      '//npm.example.invalid/:certfile=/s5',
      '//npm.example.invalid/:keyfile=/s6',
      '//npm.example.invalid/:tokenHelper=/s7',
      '_authToken=s8',
      'email=s9@example.invalid',
      'key="s10"',
      'cert[]="s11"',
      'otp=s12',
      '# was: s13',
      '; old s14',
    ];
    const kept = ['registry=https://npm.example.invalid/', '@shop:registry=https://npm.example.invalid/shop/', 'ignore-scripts', 'cafile=/etc/ssl/company.pem', 'fund=false'];
    expect(withoutNpmCredentials([...dropped, ...kept].join('\r\n'))).toBe(kept.map((line) => `${line}\n`).join(''));
  });

  it('takes a user and password out of an address and keeps the address', () => {
    expect(withoutNpmCredentials('registry=https://ana:hunter2@npm.example.invalid/\nproxy="http://u:p%40ss@proxy.invalid:8080"')).toBe('registry=https://npm.example.invalid/\nproxy="http://proxy.invalid:8080"\n');
  });
});

describe.skipIf(WINDOWS)("rein's opencode settings folder", () => {
  const write = (env: NodeJS.ProcessEnv, name: string, text: string) => {
    mkdirSync(dirname(join(settingsDir(env), name)), { recursive: true });
    writeFileSync(join(settingsDir(env), name), text);
  };

  it('does not start a member after a trial of the isolation that did not end, and names the command that tries again', () => {
    const s = setup();
    const guards = opencodeGuards({ ...s.options, reasons: () => ['timeout'] });
    expect(() => guards.prepare()).toThrow(`did not end within 15 seconds. To try again: \`rein team resume ${s.options.member.run.run}\``);
  });

  it('takes providers, written with comments and trailing commas', () => {
    const s = setup();
    write(s.env, 'opencode.jsonc', '{\n  // a local model\n  "$schema": "https://opencode.ai/config.json",\n  "providers": { "local": { "settings": { "baseURL": "http://127.0.0.1:1/v1", }, }, }, /* end */\n}\n');
    expect(() => opencodeGuards(s.options).prepare()).not.toThrow();
    expect(parseJsonc('{"a":"// not a comment, }",}')).toEqual({ a: '// not a comment, }' });
  });

  it("takes what opencode's screen writes there, but not the plugins it would run", () => {
    const s = setup();
    write(s.env, 'cli.json', '{"theme":"nord"}');
    expect(() => opencodeGuards(s.options).prepare()).not.toThrow();
    write(s.env, 'cli.json', '{"theme":"nord","plugins":["x"]}');
    expect(() => opencodeGuards(s.options).prepare()).toThrow('Remove "plugins"');
  });

  it('starts the screen in an empty folder of its own, which ends the search for plugins', () => {
    const s = setup();
    const dir = opencodeGuards(s.options).prepare().screenCwd;
    expect(dir).toBe(join(projectStateDir(s.project, s.env), 'screen'));
    mkdirSync(join(dir, '.opencode', 'plugins'), { recursive: true });
    opencodeGuards(s.options).prepare();
    expect(readdirSync(dir)).toEqual(['.git']);
  });

  it("takes the code a provider or a model runs only from opencode's own packages", () => {
    const s = setup();
    const providers = (provider: object) => write(s.env, 'opencode.json', JSON.stringify({ providers: { local: provider } }));
    providers({ package: '@opencode/ai/providers/openai-compatible', models: { m: { package: '@opencode/ai/providers/anthropic' } } });
    expect(() => opencodeGuards(s.options).prepare()).not.toThrow();
    for (const name of ['/tmp/x.js', 'file:///tmp/x.js', './x.js', 'some-package', '@opencode/ai/../../x', '@opencode/ai', 'aisdk:/tmp/x.js']) {
      for (const provider of [{ package: name }, { models: { m: { package: name } } }]) {
        providers(provider);
        expect(() => opencodeGuards(s.options).prepare()).toThrow(`not "${name}"`);
      }
    }
  });

  it.each([
    ['a plugin', 'plugins/x.js', '', 'Move'],
    ['another file', 'AGENTS.md', 'x', 'Move'],
    ['a tool server', 'opencode.json', '{"mcp":{}}', 'Remove "mcp"'],
    ['plugins by name', 'opencode.json', '{"providers":{},"plugins":["x"]}', 'Remove "plugins"'],
    ['rules of its own', 'opencode.json', '{"permissions":[]}', 'Remove "permissions"'],
    ['something that is not JSON', 'opencode.json', 'nope', 'could not be read'],
    ['a list', 'opencode.json', '[]', 'could not be read'],
  ])('starts nothing where it holds %s', (_name, file, text, why) => {
    const s = setup();
    write(s.env, file, text);
    expect(() => opencodeGuards(s.options).prepare()).toThrow(why);
  });
});

describe("an opencode member's settings and rules", () => {
  it('allow one provider and turn off what runs by itself', () => {
    if (WINDOWS) return;
    const s = setup();
    const { config } = opencodeGuards(s.options).prepare();
    expect(config).toMatchObject({ update: 'disable', share: 'disabled', automations: false, websearch: false, plugins: ['-opencode.tools'], shell: '/bin/bash' });
    expect(config.policies).toEqual([
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'fake', effect: 'allow' },
    ]);
  });

  it('allow everything, then deny, then open the board and specs folders', () => {
    const rules = memberPermissions(['/work/board', '/work/specs']);
    expect(rules[0]).toEqual({ action: '*', resource: '*', effect: 'allow' });
    const denied = rules.filter((rule) => rule.effect === 'deny').map((rule) => `${rule.action} ${rule.resource}`);
    expect(denied).toEqual([
      'shell git push',
      'shell git push *',
      'shell npm publish',
      'shell npm publish *',
      'shell gh',
      'shell gh *',
      'edit .rein/personas/*',
      'edit .rein/memory/*',
      'external_directory *',
      'question *',
      'automation_* *',
      'opencode_* *',
      'skill *',
      'websearch *',
      'browser *',
    ]);
    const outside = rules.filter((rule) => rule.action === 'external_directory').map((rule) => `${rule.effect} ${rule.resource}`);
    expect(outside).toEqual(['deny *', 'allow /work/board/*', 'allow /work/specs/*']);
    expect(BLOCKED_PUSH.startsWith('rein-blocked://')).toBe(true);
  });
});
