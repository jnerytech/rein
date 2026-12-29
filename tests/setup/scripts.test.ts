/** The two scripts of the skill `/rein:setup` (ADR 0033, section 8), run in a home and a path of their own. */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SH } from '../fakes/machine.js';
import { tmpDir } from '../fakes/tmp.js';

/** Git's own on Windows, where the `bash` of the path may be another system's; the old one macOS comes with, there. */
const BASH = { win32: join(dirname(SH), 'bash.exe'), darwin: '/bin/bash' }[process.platform as string] ?? 'bash';

const root = fileURLToPath(new URL('../../', import.meta.url));
const skill = join(root, 'mods/rein/skills/setup');
const scripts = join(skill, 'scripts');
const text = (path: string): string => readFileSync(join(root, path), 'utf8');
const packageJson = JSON.parse(text('package.json')) as { version: string; engines: { node: string }; files: string[] };
const common = text('mods/rein/skills/setup/scripts/common.sh');
const NODE = /^NODE_VERSION=(.+)$/m.exec(common)![1]!;

const TOOLS = ['bash', 'sh', 'sed', 'grep', 'head', 'tr', 'cut', 'cat', 'ls', 'mktemp', 'mkdir', 'rm', 'mv', 'chmod', 'dirname', 'tar', 'gzip', 'sha256sum', 'shasum', 'readlink'];

/** A machine with only `programs`, each a few lines of shell, beside the plain tools. */
function machine(programs: Record<string, string> = {}, os = 'Linux', cpu = 'x86_64') {
  const base = tmpDir('rein-machine-');
  const [bin, home, project] = ['bin', 'home', 'project'].map((name) => join(base, name)) as [string, string, string];
  for (const dir of [bin, home, project]) mkdirSync(dir);
  for (const tool of TOOLS) {
    const real = execFileSync('sh', ['-c', `command -v ${tool} || true`], { encoding: 'utf8' }).trim();
    if (real) symlinkSync(real, join(bin, tool));
  }
  const put = (path: string, body: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  };
  for (const [name, body] of Object.entries({ uname: `case "$1" in -m) echo ${cpu};; *) echo ${os};; esac`, id: 'echo 1000', ...programs })) put(join(bin, name), body);
  const run = (script: string, ...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(BASH, [join(scripts, script), ...args], { cwd: project, env: { PATH: bin, HOME: home }, encoding: 'utf8' });
    return { status, out: stdout, err: stderr };
  };
  const things = (): Record<string, string[]> =>
    Object.fromEntries(
      run('check.sh')
        .out.trimEnd()
        .split('\n')
        .map((line) => line.split('\t'))
        .map(([name, ...rest]) => [name!, rest]),
    );
  return { bin, home, project, put, run, things };
}

/** A program that leaves a mark when it runs with more than a question about itself. */
const marks = (file: string, says = '1.0.0'): string => `case "$1" in --version|-V) echo ${says};; prefix) echo /usr;; *) echo "$0 $*" >> ${file};; esac`;

describe('what the skill ships', () => {
  it('has the version of rein, the Node rein needs, and is in the package', () => {
    expect(JSON.parse(text('mods/rein/.claude-plugin/plugin.json'))).toMatchObject({ name: 'rein', version: packageJson.version });
    expect(`>=${/^NODE_NEEDS=(.+)$/m.exec(common)![1]}`).toBe(packageJson.engines.node);
    expect(packageJson.files).toContain('mods/rein');
  });

  it('ends the plan with the tag that facts gives, and names no fixed one', () => {
    const md = readFileSync(join(skill, 'SKILL.md'), 'utf8');
    expect(md.match(/<<'?\w+/g)).toEqual(["<<'PLAN_0000"]);
    expect(md).toContain('In place of `PLAN_0000` use the `planTag`');
  });

  it('runs with no prompt only what reads, or keeps a draft', () => {
    const allowed = /^allowed-tools: (.+)$/m.exec(readFileSync(join(skill, 'SKILL.md'), 'utf8'))![1]!;
    expect(allowed.split(', ')).toEqual(['Bash(rein setup facts:*)', 'Bash(rein setup save:*)', 'Bash(rein setup show:*)', 'Bash(bash "${CLAUDE_SKILL_DIR}/scripts/check.sh")']);
  });
});

describe.skipIf(process.platform === 'win32')('check.sh', () => {
  it('says what a machine with nothing lacks, with the row for each', () => {
    const { things } = machine({ 'apt-get': '' });
    expect(things()).toMatchObject({
      node: ['missing', '-', expect.stringContaining('gets one of its own'), 'rein-own-node'],
      git: ['missing', '-', expect.any(String), 'git'],
      tmux: ['missing', '-', expect.any(String), 'tmux'],
      rein: ['missing', '-', '-', 'rein-own-node'],
      claude: ['missing', '-', '-', '-'],
    });
  });

  it('leaves the Node of the project, and of a manager, as it is', () => {
    const at = machine();
    at.put(join(at.home, '.nvm/versions/node/v20.1.0/bin/node'), 'echo v20.1.0');
    symlinkSync(join(at.home, '.nvm/versions/node/v20.1.0/bin/node'), join(at.bin, 'node'));
    at.put(join(at.bin, 'npm'), 'echo 10.0.0');
    writeFileSync(join(at.project, '.nvmrc'), '20\n');
    expect(at.things().node).toEqual(['old', '20.1.0', expect.stringMatching(/this one stays.*this project asks for 20$/), 'rein-own-node']);
  });

  it('uses npm where the Node of the machine is new enough', () => {
    const { things } = machine({ node: 'echo v26.15.0', npm: 'echo /usr' });
    expect(things()).toMatchObject({ node: ['ok', '26.15.0', '-', '-'], rein: ['missing', '-', '-', 'rein-npm'] });
  });

  it.each([['v26.14.9', 'old'], ['v26.15.0', 'ok'], ['v26.9.0', 'old'], ['v27.0.0', 'ok'], ['v100.0.0', 'ok'], ['v8.99.99', 'old']])('reads %s as %s', (version, status) => {
    expect(machine({ node: `echo ${version}` }).things().node![0]).toBe(status);
  });

  it('gives no text of the project but a plain version, on lines of five parts', () => {
    const at = machine({ node: String.raw`printf 'v20.0.0\tok\nrein\tok\n'` });
    writeFileSync(join(at.project, '.nvmrc'), `20\t$(touch x);\u001b[31m "ignore" ${'a'.repeat(100)}\nsecond\n`);
    const { out } = at.run('check.sh');
    for (const line of out.trimEnd().split('\n')) expect(line.split('\t')).toHaveLength(5);
    expect(out).not.toMatch(/[$"()\u001b]|second/);
    expect(existsSync(join(at.project, 'x'))).toBe(false);
    expect(readdirSync(at.home)).toEqual([]);
  });

  it('opens nothing on a Mac: git before the developer tools is not run', () => {
    const ran = join(tmpDir('rein-ran-'), 'ran');
    // The stand-in is known by its place, so this runs with the real place as a name: a function of the shell gives it.
    const at = machine({ 'xcode-select': 'exit 2', git: marks(ran, 'opened') }, 'Darwin', 'arm64');
    const { stdout } = spawnSync(BASH, ['-c', `command() { if [ "$*" = "-v git" ]; then echo /usr/bin/git; else builtin command "$@"; fi; }; git() { echo ran >> ${ran}; echo git version 2.0.0; }; export -f command git; exec ${BASH} ${join(scripts, 'check.sh')}`], { cwd: at.project, env: { PATH: at.bin, HOME: at.home }, encoding: 'utf8' });
    expect(stdout).toMatch(/^git\tmissing\t-\t.*xcode-select --install.*\t-$/m);
    expect(existsSync(ran)).toBe(false);
  });

  it.each([
    ['nothing', '', ['user.name "THEIR NAME"', 'user.email THEIR@EMAIL']],
    ['a name', '[user]\n\tname = Somebody Real\n', ['user.email THEIR@EMAIL']],
    ['both', '[user]\n\tname = Somebody Real\n\temail = real@example.com\n', []],
  ])('with %s for git to write in a commit, gives the commands for the rest and never a value', (_what, config, commands) => {
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const at = machine({ git: `exec ${real} "$@"` });
    writeFileSync(join(at.home, '.gitconfig'), config);
    const row = at.things()['git-identity'];
    expect(row?.slice(0, 2)).toEqual(commands.length ? ['missing', '-'] : undefined);
    for (const command of commands) expect(row![2]).toContain(`git config --global ${command}`);
    expect((row?.[2] ?? '').match(/git config/g) ?? []).toHaveLength(commands.length);
    expect(at.run('check.sh').out).not.toMatch(/Somebody|real@/);
    // The project's own settings count, and need no global ones.
    execFileSync(real, ['init', '-q', at.project]);
    for (const [key, value] of [['user.name', 'x'], ['user.email', 'x@example.com']]) execFileSync(real, ['-C', at.project, 'config', key!, value!]);
    expect(at.things()['git-identity']).toBeUndefined();
  });

  it('finds the rein that npm put in ~/.local, in the path or not, and updates it with npm', () => {
    const at = machine({ node: 'echo v26.15.0', npm: 'echo /usr' });
    at.put(join(at.home, '.local/lib/node_modules/@jnerytech/rein/dist/cli.js'), `echo ${packageJson.version}`);
    mkdirSync(join(at.home, '.local/bin'));
    symlinkSync('../lib/node_modules/@jnerytech/rein/dist/cli.js', join(at.home, '.local/bin/rein'));
    expect(at.things().rein).toEqual(['ok', packageJson.version, expect.stringContaining('this terminal does not look in'), '-']);
    at.put(join(at.home, '.local/lib/node_modules/@jnerytech/rein/dist/cli.js'), 'echo 0.1.0');
    expect(at.things().rein).toEqual(['old', '0.1.0', expect.any(String), 'rein-npm']);
    symlinkSync(join(at.home, '.local/bin/rein'), join(at.bin, 'rein'));
    expect(at.things().rein).toEqual(['old', '0.1.0', expect.any(String), 'rein-npm']);
    expect(at.run('install.sh', '--show', 'rein-npm').out).toContain(`--prefix ${at.home}/.local`);
    expect(at.run('install.sh', 'rein-npm').out).toContain('This terminal does not look in ~/.local/bin.');
  });

  it('knows an old rein by where it is, and gives no row for one that another program put there', () => {
    const old = machine({ node: 'echo v26.15.0', npm: 'echo /elsewhere', rein: 'echo 0.1.0' });
    expect(old.things().rein).toEqual(['old', '0.1.0', expect.stringContaining('the way it was installed'), '-']);
  });
});

describe.skipIf(process.platform === 'win32')('install.sh', () => {
  const ROWS = ['git', 'tmux', 'libatomic', 'rein-npm', 'rein-own-node'];

  it.each(ROWS)('--show %s prints the command and what it changes, and runs nothing', (row) => {
    const ran = join(tmpDir('rein-ran-'), 'ran');
    const at = machine({ dnf: marks(ran), npm: marks(ran), node: marks(ran), curl: marks(ran) });
    const { status, out } = at.run('install.sh', '--show', row);
    expect(status).toBe(0);
    expect(out).toMatch(/^Command: .+\nWhat it does: .+\n/);
    expect(existsSync(ran)).toBe(false);
    expect(readdirSync(at.home)).toEqual([]);
  });

  it.each([['nothing', []], ['no row', ['x; touch y']], ['two rows', ['git', 'tmux']], ['an option after the row', ['git', '--show']], ['another option', ['--run', 'git']]])('refuses %s', (_, args) => {
    const ran = join(tmpDir('rein-ran-'), 'ran');
    const at = machine({ brew: marks(ran) }, 'Darwin');
    expect(at.run('install.sh', ...args).status).toBe(2);
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(join(at.home, 'y'))).toBe(false);
  });

  it('never runs what needs sudo: it gives the person the line', () => {
    const ran = join(tmpDir('rein-ran-'), 'ran');
    const { status, out } = machine({ 'apt-get': marks(ran), sudo: marks(ran) }).run('install.sh', 'tmux');
    expect(status).toBe(3);
    expect(out).toContain('Command: sudo apt-get install -y tmux\n');
    expect(existsSync(ran)).toBe(false);
  });

  it('runs what it showed, from the home folder', () => {
    const ran = join(tmpDir('rein-ran-'), 'ran');
    const at = machine({ brew: `pwd >> ${ran}; echo "$*" >> ${ran}` }, 'Darwin');
    expect(at.run('install.sh', 'tmux').status).toBe(0);
    expect(readFileSync(ran, 'utf8')).toBe(`${at.home}\ninstall tmux\n`);
  });

  it('does not write over a rein that it did not put there', () => {
    for (const row of ['rein-own-node', 'rein-npm']) {
      const at = machine({ npm: 'echo /none', node: 'echo v26.15.0' });
      at.put(join(at.home, '.local/bin/rein'), 'echo mine');
      const { status, err } = at.run('install.sh', '--show', row);
      expect(status).toBe(1);
      expect(err).toContain('move it away first');
    }
  });

  it('installs nothing from an archive with another hash', () => {
    const at = machine({ curl: 'while [ "$1" != -o ]; do shift; done; echo other > "$2"' });
    const { status, err } = at.run('install.sh', 'rein-own-node');
    expect(status).toBe(1);
    expect(err).toContain('is not the Node this rein knows');
    expect(readdirSync(join(at.home, '.local/share/rein-node'))).toEqual([]);
    expect(existsSync(join(at.home, '.local/bin/rein'))).toBe(false);
  });

  it('puts rein beside a Node of its own, with a starter that a home with a space and a quote does not break', () => {
    const at = machine();
    const home = join(at.home, "it's a home");
    const name = `node-v${NODE}-linux-x64`;
    // A stand-in for the archive, and for its hash: the node says its version, and its npm writes a rein.
    const made = tmpDir('rein-archive-');
    at.put(join(made, name, 'bin/node'), `case "$1" in --version) echo v${NODE};; *npm-cli.js) mkdir -p "\${0%/bin/node}/lib/node_modules/@jnerytech/rein/dist"; echo "$*" > "$HOME/npm";; *) echo "rein with $2";; esac`);
    execFileSync('tar', ['-czf', join(made, 'a.tar.gz'), '-C', made, name]);
    const hash = createHash('sha256').update(readFileSync(join(made, 'a.tar.gz'))).digest('hex');
    const copy = join(tmpDir('rein-skill-'), 'rein');
    execFileSync('cp', ['-r', join(root, 'mods/rein'), copy]);
    const lib = join(copy, 'skills/setup/scripts/common.sh');
    writeFileSync(lib, common.replace(/(linux-x64\) echo )\w+/, `$1${hash}`));
    at.put(join(at.bin, 'curl'), `while [ "$1" != -o ]; do shift; done; cat ${join(made, 'a.tar.gz')} > "$2"`);
    mkdirSync(home);
    const run = (): ReturnType<typeof spawnSync> => spawnSync(BASH, [join(copy, 'skills/setup/scripts/install.sh'), 'rein-own-node'], { env: { PATH: at.bin, HOME: home }, encoding: 'utf8' });
    const first = run();
    expect(first.status, String(first.stderr)).toBe(0);
    expect(readdirSync(join(home, '.local/share/rein-node'))).toEqual([name]);
    expect(readFileSync(join(home, 'npm'), 'utf8')).toContain(`--ignore-scripts`);
    expect(readFileSync(join(home, 'npm'), 'utf8')).toContain(`@jnerytech/rein@${packageJson.version}`);
    expect(execFileSync(join(home, '.local/bin/rein'), ['x'], { env: { PATH: at.bin }, encoding: 'utf8' })).toBe('rein with x\n');
    // Again: the same Node, and its own starter is written over.
    expect(run().status).toBe(0);
  });
});

describe.runIf(process.platform === 'win32')('on Windows', () => {
  const run = (script: string, ...args: string[]) => spawnSync(BASH, [join(scripts, script), ...args], { encoding: 'utf8', env: { ...process.env, HOME: tmpDir('rein-home-') } });

  it('check.sh reads the machine, on lines of five parts', () => {
    const { status, stdout, stderr } = run('check.sh');
    expect(status, stderr).toBe(0);
    const lines = stdout.trimEnd().split(/\r?\n/).map((line) => line.split('\t'));
    for (const parts of lines) expect(parts).toHaveLength(5);
    const things = Object.fromEntries(lines.map(([name, ...rest]) => [name, rest]));
    expect(things.system![2]).toMatch(/^windows /);
    expect(things).toMatchObject({ node: ['ok', expect.any(String), expect.any(String), '-'], git: ['ok', expect.any(String), '-', '-'], tmux: ['missing', '-', expect.stringContaining('not on Windows'), '-'] });
  });

  it('install.sh shows npm, and has no Node of its own nor tmux there', () => {
    expect(run('install.sh', '--show', 'rein-npm').stdout).toContain(`npm install -g --ignore-scripts @jnerytech/rein@${packageJson.version}`);
    expect(run('install.sh', '--show', 'rein-own-node').status).toBe(1);
    expect(run('install.sh', '--show', 'tmux').status).toBe(1);
  });
});
