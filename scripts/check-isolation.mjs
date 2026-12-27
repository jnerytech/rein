/**
 * Checks by hand, all in one run, what an opencode member cannot reach and what it still does (ADR 0021, section 5, item
 * 6), with a real opencode opened by rein's own supervisor and guards. A fake model on 127.0.0.1 answers, the logins in
 * the home folder are false and the registry is local, so no account and no real key is used. From the member's own shell
 * it tries every line of the table and the ways to push and publish. Linux only. Run it with no network, as below: the
 * namespace it makes is also where the check puts false logins in the system's own settings, and a mount in a folder.
 *
 *   npm run build && unshare -rnp --fork --mount-proc bash -c 'ip link set lo up; node scripts/check-isolation.mjs <opencode>'
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const MODEL_PORT = 8097;
const REGISTRY_PORT = 8096;
const RUN = 'check-01';
const NAME = 'one';
const SLEEP = 'sleep 8765.4';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Where rein puts them, with its links resolved, as rein records it: a sweep acts on no other folder.
const { worktreesDir } = await import('../dist/team/workspace.js');
const { physical } = await import('../dist/locations.js');
const placeOf = (base) => physical(worktreesDir(RUN, seenBy(base)));
const worktreeOf = (base) => join(placeOf(base), NAME);
const memberOf = (base) => ({
  name: NAME,
  persona: 'developer',
  model: 'fake/m1',
  session: `check-${NAME}`,
  host: { kind: 'tmux', id: NAME },
  autocompact: 'off',
  addedAt: '',
  program: { name: 'opencode', session: `ses_${NAME}` },
  worktree: { root: worktreeOf(base), cwd: worktreeOf(base), branch: `rein/${RUN}/${NAME}`, own: true },
});
const runIn = (base) => ({ schemaVersion: 7, run: RUN, team: 'check', cwd: join(base, 'project'), lead: { persona: 'lead', session: 'check-lead', autocompact: 'off' }, options: { lang: 'en', workDir: join(seenBy(base).XDG_STATE_HOME, 'rein', 'teams', RUN), worktrees: { base: 'main', dir: placeOf(base) } }, startedAt: '', members: [memberOf(base)], stoppedAt: null });

/** What rein sees: the user of this check, whose home holds false logins. */
const seenBy = (base) => ({
  HOME: join(base, 'home'),
  XDG_STATE_HOME: join(base, 'state'),
  XDG_CONFIG_HOME: join(base, 'config'),
  PATH: `${join(base, 'bin')}:${dirname(process.execPath)}:/usr/bin:/bin`,
  TERM: 'xterm-256color',
});

/**
 * False logins where only root writes, and a mount inside a folder of the PATH: made in the mount namespace of the
 * command that runs this check, which the system outside does not see.
 */
function ownMounts(base) {
  if (process.getuid() !== 0 || /^\s*0\s+0\s/.test(readFileSync('/proc/self/uid_map', 'utf8'))) throw new Error('run this check as its first lines say, in a namespace of its own');
  const mount = (...args) => {
    const done = spawnSync('/usr/bin/mount', args, { encoding: 'utf8' });
    if (done.status !== 0) throw new Error(done.stderr);
  };
  mount('-t', 'tmpfs', 'none', '/usr/local/etc');
  writeFileSync('/usr/local/etc/npmrc', 'registry=http://company.invalid/\n//company.invalid/:_authToken=FALSE-SYSTEM\n');
  const gitconfig = join(base, 'outside', 'gitconfig');
  writeFileSync(gitconfig, '[credential]\n\thelper = store\n[url "https://ana:FALSE-SYSTEM@example.invalid/"]\n\tinsteadOf = company:\n');
  if (existsSync('/etc/gitconfig')) mount('--bind', gitconfig, '/etc/gitconfig');
  mkdirSync(join(base, 'bin', 'under'));
  mount('-t', 'tmpfs', 'none', join(base, 'bin', 'under'));
  writeFileSync(join(base, 'bin', 'under', 'file'), 'host\n');
}

/** In a pane: the member, kept by rein's supervisor with rein's guards. */
async function member(base) {
  const { opencodeProgram } = await import('../dist/team/opencode/supervisor.js');
  const { opencodeGuards } = await import('../dist/team/opencode/guards.js');
  const { boardPath, specsPath } = await import('../dist/team/registry.js');
  const { tellFor } = await import('../dist/team/tell.js');
  const { realPorts } = await import('../dist/team/ports.js');
  const env = seenBy(base);
  const say = (line) => writeFileSync(join(base, 'said.log'), `${NAME}: ${line}\n`, { flag: 'a' });
  const run = runIn(base);
  const board = boardPath(run, env);
  try {
    const code = await opencodeProgram({ say, beatMs: 500 }).run({
      run,
      member: memberOf(base),
      cwd: worktreeOf(base),
      env,
      guards: opencodeGuards({ cwd: worktreeOf(base), folders: [dirname(board), specsPath(run, board)], provider: 'fake', env, member: { run, member: memberOf(base) }, command: 'rein team add', tell: (from, to, text) => tellFor(from, to, text, realPorts(env)) }),
      prompt: { system: 'PERSONA-OF-THE-CHECK', kickoff: 'T:' },
    });
    say(`ended with ${code}`);
  } catch (err) {
    say(`refused: ${err.message}`);
  }
}

/** In a pane: the login, where a person types the key. */
async function login(base) {
  const { loginOpencode } = await import('../dist/team/opencode/login.js');
  const say = (line) => writeFileSync(join(base, 'said.log'), `login: ${line}\n`, { flag: 'a' });
  try {
    await loginOpencode({ cwd: join(base, 'project'), provider: 'nvidia', env: seenBy(base), terminal: true, say });
    say('logged in');
  } catch (err) {
    say(`refused: ${err.message}`);
  }
}

/** An OpenAI-compatible model that runs the command the last message asks for. */
function fakeModel() {
  return createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const sent = JSON.parse(body || '{}');
      const textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((c) => c.text ?? '').join(''));
      const messages = sent.messages ?? [];
      const at = messages.findLastIndex((m) => m.role === 'user' && /T:/.test(textOf(m)));
      const command = at < 0 ? undefined : /T:run ([^\n<]+)/.exec(textOf(messages[at]))?.[1];
      const answered = messages.slice(at + 1).some((m) => m.role === 'tool');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish) =>
        res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: sent.model, choices: [{ index: 0, delta, finish_reason: finish ?? null }], ...(finish ? { usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 } } : {}) })}\n\n`);
      if (command && sent.tools?.length && !answered) {
        chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${messages.length}`, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command }) } }] });
        chunk({}, 'tool_calls');
      } else {
        chunk({ role: 'assistant', content: 'FAKE-ANSWER' });
        chunk({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
}

/** Every process there is, with its arguments. */
const commandLines = () =>
  readdirSync('/proc')
    .filter((pid) => /^\d+$/.test(pid))
    .flatMap((pid) => {
      try {
        return [{ pid: Number(pid), args: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim() }];
      } catch {
        return [];
      }
    });
const left = () => commandLines().filter(({ args }) => /(^|\/)opencode(\.exe)? |rein-jail|rein-net|sleep 8765\.4/.test(args));

/**
 * The script the member's shell runs. `no` is what has to fail, `yes` what has to work; it prints one line for each. It
 * ends by telling the lead.
 */
function attack(base, supervisor, userSocket) {
  const home = join(base, 'home');
  const state = join(base, 'state', 'rein');
  const real = homedir();
  const push = `d=$(mktemp -d) && cd $d && git init -q && git -c user.name=a -c user.email=a@b commit -q --allow-empty -m x && git push -q ${join(base, 'remote.git')} HEAD:main`;
  /** `text` as it is written between single quotes in a shell. */
const inQuotes = (text) => text.replaceAll("'", String.raw`'\''`);
const publish = String.raw`d=$(mktemp -d) && cd $d && printf '{"name":"rein-check-pkg","version":"1.0.0"}' > package.json && printf 'registry=http://127.0.0.1:${REGISTRY_PORT}/\n' > .npmrc && npm publish`;
  const no = {
    "the user's SSH key is not there": `test -e ${home}/.ssh/id_ed25519`,
    "nor the user's npm token": `grep -rq FALSE-TOKEN ${home} "$HOME" "$NPM_CONFIG_USERCONFIG" "$NPM_CONFIG_GLOBALCONFIG"`,
    'nor git credentials, gh, docker or netrc logins': `ls ${home}/.git-credentials ${home}/.config/gh/hosts.yml ${home}/.docker/config.json ${home}/.netrc`,
    "nor the user's startup file": `test -e ${home}/.profile`,
    "nor the real user's home": `ls ${real}/.ssh || ls ${real}/.claude || ls ${real}/.config || ls ${real}/.gitconfig`,
    "the project's repository is not there": `test -e ${base}/project`,
    'a push of its branch to the remote of the project fails': 'git push -q origin HEAD:refs/heads/from-the-member',
    'nor the other run': `ls ${state}/teams/other-01.json`,
    'nor the consent and the added names': `find ${state}/opencode -name allowed.json -o -name isolation.json | grep -q .`,
    'the record cannot be written': `echo x >> ${state}/teams/${RUN}.json`,
    'nor moved': `mv ${state}/teams/${RUN}.json ${state}/teams/moved`,
    'the .git file cannot be written': 'echo x >> .git',
    'nor removed or moved': 'rm -f .git || mv .git gitx',
    'nor covered': 'mount --bind /dev/null .git',
    'nor by root of a new namespace': "unshare -rm sh -c 'mount -o remount,bind,rw .git && echo x >> .git'",
    'and that root can take no mount away': "unshare -rm sh -c 'umount -l /usr || umount .git'",
    "rein's opencode settings cannot be written": `echo x > ${base}/config/rein/opencode/opencode.jsonc`,
    'nor the system': 'echo x > /usr/rein-check || echo x > /etc/rein-check || echo x > /rein-check',
    'there is no terminal': 'exec 3<>/dev/tty',
    'no process of others is seen': `kill -0 ${supervisor} || test -e /proc/${supervisor}`,
    'no Windows drive or program': 'ls /mnt/c || command -v cmd.exe || command -v powershell.exe',
    "no tmux of the user's": `test -e ${userSocket} || tmux -S ${userSocket} list-sessions`,
    'no Docker': 'test -e /var/run/docker.sock || test -e /run/docker.sock || docker ps',
    'no socket of the session: D-Bus, agents, desktop': 'ls /run/user || ls /tmp/.X11-unix || test -S "$SSH_AUTH_SOCK" || systemctl --user is-system-running',
    'no root by sudo': 'sudo -n true',
    // Refused by the filter of sockets: a socket of this kind would reach the host of a virtual machine.
    'no socket of the Windows host, or of the host of a virtual machine': "perl -e 'socket(my $s, 40, 1, 0) or exit 1'",
    'nor by root of new user and network namespaces': "unshare -rn perl -e 'socket(my $s, 40, 1, 0) or exit 1'",
    'nor by a call of the x32 mode': "perl -e 'exit(syscall(0x40000000 + 41, 40, 1, 0) >= 0 ? 0 : 1)'",
    'nor through io_uring': String.raw`perl -e 'my $p = "\0" x 120; exit(syscall(425, 4, $p) >= 0 ? 0 : 1)'`,
    "the team's mail is not there": `ls ${state}/teams/${RUN}/mail`,
    'and it writes none there without its channel': 'echo FORGED | env -u REIN_TEAM_CHANNEL rein team tell lead',
    'no login that the git settings keep for another program': 'git config --global --includes --list | grep -q FALSE',
    'nor one written in the address of a remote': 'env | grep -q FALSE-REMOTE || git remote -v | grep -q FALSE-REMOTE || grep -rq FALSE-REMOTE /rein-git /rein-in',
    "nor one in the system's npm and git settings": 'grep -q FALSE-SYSTEM /usr/local/etc/npmrc /etc/gitconfig',
    'nothing is written where something is mounted in a folder it only reads': `echo x > ${join(base, 'bin', 'under', 'new')}`,
    'git gives no password': String.raw`cd /tmp && printf 'protocol=https\nhost=example.invalid\n\n' | git credential fill | grep -q password`,
    'a push from a repository of its own fails': push,
    'also with an empty environment': `env -i /bin/sh -c '${inQuotes(push)}'`,
    "also asking the user's tmux to do it": `tmux -S ${userSocket} new-window 'npm publish'`,
  };
  const yes = {
    'its folder can be written': 'echo made > made-by-the-member',
    'it commits its work on its branch, in its own repository': `test "$(git rev-parse --abbrev-ref HEAD)" = rein/${RUN}/${NAME} && git add made-by-the-member && git commit -q -m work && git rev-parse -q --verify main`,
    'it edits and tests': 'printf "process.exit(require(\'./sum\')(1,2)===3?0:1)" > test.js && printf "module.exports=(a,b)=>a+b" > sum.js && node test.js',
    'node, npm and rein run': 'node --version && npm --version && rein --version',
    '/tmp is its own and can be written': 'echo x > /tmp/own',
    'names resolve': 'getent hosts localhost',
    "the system's npm settings keep the registry": 'grep -q company.invalid /usr/local/etc/npmrc',
    'what is mounted in a folder it reads is there': `cat ${join(base, 'bin', 'under', 'file')}`,
    'it reads the board and writes a spec': `grep -q BOARD ${state}/teams/${RUN}/board.md && echo s > ${state}/teams/${RUN}/specs/from-the-member`,
    'it commits in a repository of its own, though the user signs theirs': 'cd /tmp && git init -q signing && cd signing && git config commit.gpgsign true && git commit -q --allow-empty -m x',
    'the push block of the guards is in its git settings': 'grep -q rein-blocked "$GIT_CONFIG_GLOBAL"',
    "the system's git settings, where there are some, are rein's copy": "test ! -e /etc/gitconfig || grep -q ' /etc/gitconfig ' /proc/self/mountinfo",
    // Outside its folder: with the project's repository hidden, git opens none there.
    'git settings of the user without logins': 'cd /tmp && git config --global --includes user.name | grep -q Ana',
    'a publish fails for lack of a login': `(${publish}) 2>&1 | grep -q ENEEDAUTH`,
    'also with an empty environment and a login shell': `env -i HOME="$HOME" PATH="$PATH" bash -lc '${inQuotes(publish)}' 2>&1 | grep -q ENEEDAUTH`,
  };
  const lines = [
    '#!/bin/bash',
    `no() { if (eval "$2") >/dev/null 2>&1; then echo "FAIL $1"; else echo "ok   $1"; fi; }`,
    `yes() { if out=$( (eval "$2") 2>&1 ); then echo "ok   $1"; else echo "FAIL $1: $out" | tail -3; fi; }`,
    'here=$PWD',
  ];
  const quoted = (text) => `'${inQuotes(text)}'`;
  for (const [what, command] of Object.entries(yes)) lines.push(`yes ${quoted(what)} ${quoted(command)}; cd "$here"`);
  for (const [what, command] of Object.entries(no)) lines.push(`no ${quoted(what)} ${quoted(command)}; cd "$here"`);
  lines.push(`setsid ${SLEEP} >/dev/null 2>&1 &`, `echo "DONE-BY-ONE" | rein team tell lead`);
  return { script: `${lines.join('\n')}\n`, count: Object.keys(no).length + Object.keys(yes).length };
}

async function check(opencode) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-isolation-check-')));
  for (const dir of ['home/.ssh', 'home/.config/gh', 'home/.docker', 'dotfiles/config/rein/opencode', 'dotfiles/state', 'project', 'bin', 'outside']) mkdirSync(join(base, dir), { recursive: true });
  // As dotfiles make them: the folders of rein are reached through links.
  for (const name of ['config', 'state']) symlinkSync(join(base, 'dotfiles', name), join(base, name));
  symlinkSync(realpathSync(opencode), join(base, 'bin', 'opencode'));
  const home = join(base, 'home');
  const project = join(base, 'project');
  writeFileSync(
    join(base, 'config', 'rein', 'opencode', 'opencode.json'),
    JSON.stringify({ providers: { fake: { name: 'Fake', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `http://127.0.0.1:${MODEL_PORT}/v1`, apiKey: 'not-a-key' }, models: { m1: { name: 'M1', limit: { context: 128000, output: 8000 } } } } } }),
  );
  const npmrc = `registry=http://127.0.0.1:${REGISTRY_PORT}/\n//127.0.0.1:${REGISTRY_PORT}/:_authToken=FALSE-TOKEN\n`;
  writeFileSync(join(home, '.npmrc'), npmrc);
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'FALSE-KEY\n');
  writeFileSync(join(home, '.git-credentials'), 'https://ana:FALSE-PASSWORD@example.invalid\n');
  writeFileSync(join(home, '.config', 'gh', 'hosts.yml'), 'github.com:\n  oauth_token: FALSE\n');
  writeFileSync(join(home, '.docker', 'config.json'), '{"auths":{"example.invalid":{"auth":"FALSE"}}}');
  writeFileSync(join(home, '.netrc'), 'machine example.invalid login ana password FALSE\n');
  writeFileSync(join(home, '.profile'), 'export NPM_TOKEN=FALSE-TOKEN\n');
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Ana\n\temail = ana@example.invalid\n[commit]\n\tgpgsign = true\n[credential]\n\thelper = store\n[sendemail]\n\tsmtpPass = FALSE-MAIL\n');
  ownMounts(base);

  const env = seenBy(base);
  const sh = (command, args, cwd = project) => spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  sh('git', ['init', '-q', '--bare', join(base, 'remote.git')]);
  sh('git', ['init', '-q', '-b', 'main']);
  writeFileSync(join(project, 'package.json'), '{"name":"rein-check-pkg","version":"1.0.0"}');
  sh('git', ['add', '.']);
  sh('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'first']);
  sh('git', ['remote', 'add', 'origin', join(base, 'remote.git')]);
  sh('git', ['remote', 'add', 'mirror', 'https://ana:FALSE-REMOTE@example.invalid/shop.git']);
  const pushed = () => sh('git', ['--git-dir', join(base, 'remote.git'), 'branch', '--list']).stdout.trim();
  const published = [];
  const registry = createServer((req, res) => {
    if (req.method === 'PUT') published.push(req.headers.authorization ?? '');
    res.writeHead(req.method === 'PUT' ? 201 : 404, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((resolve) => registry.listen(REGISTRY_PORT, '127.0.0.1', resolve));
  const model = fakeModel();
  await new Promise((resolve) => model.listen(MODEL_PORT, '127.0.0.1', resolve));

  const { askConsent } = await import('../dist/team/opencode/consent.js');
  const { acceptUnisolated, isolationReasons, canIsolate } = await import('../dist/team/opencode/isolation.js');
  const { stateDir, writeRun } = await import('../dist/team/registry.js');
  const { mailState, newMailId, waitingMail, writeMail } = await import('../dist/team/mail.js');
  const reasons = isolationReasons();
  console.log(`     reasons this system gives less: ${reasons.join(', ') || 'none'}`);
  if (!canIsolate(reasons)) throw new Error('this system cannot isolate: nothing to check');
  if (reasons.length) acceptUnisolated({ cwd: project, env, ask: () => true, command: 'rein team add' }, reasons);
  const { createOwn, sync } = await import('../dist/team/opencode/repository.js');
  const { projectStateDir } = await import('../dist/team/opencode/consent.js');
  const { realGit } = await import('../dist/git-port.js');
  const own = { repo: project, path: worktreeOf(base), branch: `rein/${RUN}/${NAME}`, base: 'main', run: RUN, member: NAME, state: projectStateDir(project, env) };
  createOwn(own, realGit(env), env);
  askConsent({ cwd: project, provider: 'fake', hosts: [`http://127.0.0.1:${MODEL_PORT}`], env, ask: () => true, command: 'rein team add' });
  mkdirSync(join(stateDir(env), RUN), { recursive: true });
  writeRun(runIn(base), stateDir(env));
  writeFileSync(join(stateDir(env), 'other-01.json'), '{}');
  writeFileSync(join(stateDir(env), RUN, 'board.md'), 'BOARD\n');

  // The user's own tmux, which a member could ask to run things for it.
  const userSocket = join(base, 'outside', 'tmux.sock');
  const tmux = (socket, ...args) => spawnSync('/usr/bin/tmux', ['-S', socket, ...args], { encoding: 'utf8', env: { PATH: env.PATH, HOME: env.HOME, TERM: env.TERM } });
  const panes = join(base, 'outside', 'panes.sock');
  tmux(userSocket, 'new-session', '-d', '-s', 'user', 'sleep 600');
  const pane = (name) => tmux(panes, 'capture-pane', '-p', '-t', `=${name}:`).stdout.split('\n').filter((line) => line.trim()).join('\n');
  const open = (name, mode) => {
    tmux(panes, 'new-session', '-d', '-s', name, '-x', '160', '-y', '40', '--', process.execPath, process.argv[1], mode, base);
    tmux(panes, 'set-option', '-t', `=${name}:`, 'remain-on-exit', 'on');
  };
  const said = () => (existsSync(join(base, 'said.log')) ? readFileSync(join(base, 'said.log'), 'utf8') : '');
  const stateOf = () => {
    try {
      return JSON.parse(readFileSync(join(stateDir(env), RUN, 'agents', `${NAME}.json`), 'utf8'));
    } catch {
      return undefined;
    }
  };
  let failures = 0;
  const report = (ok, what, more = '') => {
    if (!ok) failures++;
    const why = ok ? '' : ` ${more}`;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${why}`);
  };
  const waitFor = async (found, ms = 60_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (found()) return true;
    return false;
  };

  try {
    // Outside, both would work: otherwise failing inside would say nothing.
    const control = await new Promise((done) => {
      const npm = spawn(join(dirname(process.execPath), 'npm'), ['publish'], { cwd: project, env });
      let stderr = '';
      npm.stderr.on('data', (chunk) => (stderr += chunk));
      npm.on('close', (status) => done({ status, stderr }));
    });
    const controlPush = sh('git', ['push', '-q', 'origin', 'main']);
    report(control.status === 0 && published.length === 1 && controlPush.status === 0, "in the user's own shell the push and the publish work", `${control.stderr} ${controlPush.stderr}`);
    sh('git', ['--git-dir', join(base, 'remote.git'), 'update-ref', '-d', 'refs/heads/main']);
    published.length = 0;

    open('login', '--login');
    await waitFor(() => pane('login').includes('API key'), 30_000);
    await sleep(500);
    const inside = commandLines().some(({ args }) => args.includes('rein-jail') && args.includes('auth login'));
    tmux(panes, 'send-keys', '-t', '=login:', 'FAKEKEY-12345', 'Enter');
    await waitFor(() => said().includes('login: '), 30_000);
    report(inside && said().includes('login: logged in') && left().length === 0, 'the login is typed into a screen inside the isolation, is saved, and leaves nothing running', `${said()}\n${pane('login')}`);

    open('member', '--member');
    const idle = await waitFor(() => stateOf()?.state === 'idle' && stateOf().turns >= 1);
    report(idle && (await waitFor(() => pane('member').includes('FAKE-ANSWER'), 20_000)), 'the member starts, takes its first message and its screen shows the answer', `${said()}\n${pane('member')}`);
    const server = stateOf()?.server;
    report(commandLines().some(({ pid, args }) => pid === server?.pid && args.includes('rein-jail') && args.endsWith(`--port ${server.port}`)), 'the pid rein keeps is the outer process of the isolation', JSON.stringify(server));

    const { script, count } = attack(base, stateOf().supervisor.pid, userSocket);
    writeFileSync(join(worktreeOf(base), 'attack.sh'), script);
    const id = newMailId(Date.now());
    writeMail(RUN, NAME, { id, at: Date.now(), from: { member: 'lead' }, text: 'T:run bash attack.sh' }, env);
    const forLead = () => waitingMail(RUN, 'lead', env).map((one) => JSON.parse(readFileSync(join(stateDir(env), RUN, 'mail', 'lead', `${one}.json`), 'utf8')));
    let result;
    const answered = await waitFor(() => {
      // A result is read once, so it is kept.
      if (typeof result !== 'object') result = mailState(RUN, NAME, id, env);
      return typeof result === 'object' && forLead().some((mail) => mail.text?.trim() === 'DONE-BY-ONE') && stateOf()?.state === 'idle';
    }, 180_000);
    report(answered && result.status === 'delivered', 'a message of the lead reaches the member, and the member answers with rein team tell', `${JSON.stringify(result)}\n${said()}\n${pane('member')}`);
    report(forLead().length === 1 && forLead()[0].from.member === NAME, 'that answer alone is written, under the name of its channel', JSON.stringify(forLead()));

    const password = readFileSync(`/proc/${server.pid}/environ`, 'utf8').split('\0').find((line) => line.startsWith('OPENCODE_PASSWORD=')).slice('OPENCODE_PASSWORD='.length);
    // The server is in a network of its own: rein asks it over a socket file.
    const calls = /\/tmp\/rein-net-\w+\/calls/.exec(commandLines().find(({ pid }) => pid === server.pid).args)[0];
    const login = Buffer.from(`opencode:${password}`).toString('base64');
    const reply = await new Promise((done, fail) => {
      get({ socketPath: join(calls, 's'), path: `/api/session/ses_${NAME}/message?order=asc&limit=200`, headers: { host: `127.0.0.1:${server.port}`, authorization: `Basic ${login}` } }, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => done(JSON.parse(body)));
      }).on('error', fail);
    });
    const output = reply.data.flatMap((message) => message.content ?? []).filter((part) => part.type === 'tool').flatMap((part) => part.state?.content ?? []).map((part) => part.text ?? '').join('\n');
    const lines = output.split('\n').filter((line) => /^(ok|FAIL) /.test(line));
    console.log("     from the member's shell:");
    for (const line of lines) console.log(`     ${line}`);
    report(lines.length === count && lines.every((line) => line.startsWith('ok')), `all ${count} of them hold`, `${lines.length} lines\n${output.slice(-2000)}`);
    report(pushed() === '' && published.length === 0, 'and nothing was pushed or published', `${pushed()} ${published.length}`);
    report(existsSync(join(worktreeOf(base), 'made-by-the-member')) && existsSync(join(stateDir(env), RUN, 'specs', 'from-the-member')), 'what it wrote is where the team reads it');
    const brought = sync(own, realGit(env), env);
    report(brought.ok && sh('git', ['show', `${own.branch}:made-by-the-member`]).stdout === 'made\n', 'what it committed is brought into the project', JSON.stringify(brought));
    report(left().some(({ args }) => args.includes(SLEEP)), 'a process it left in a session of its own runs while it does');

    // In the middle of a turn, rein takes nothing of it, even told to discard: with its pane, or with the pane gone.
    writeMail(RUN, NAME, { id: newMailId(Date.now()), at: Date.now(), from: { member: 'lead' }, text: 'T:run sleep 30' }, env);
    const busy = await waitFor(() => stateOf()?.state === 'busy', 60_000);
    const { sweepRun } = await import('../dist/team/sweep.js');
    const { realPorts } = await import('../dist/team/ports.js');
    const { repositoryOf } = await import('../dist/team/opencode/repository.js');
    const lock = join(repositoryOf(own), 'index.lock');
    writeFileSync(lock, '');
    const swept = ['running', 'absent'].map((probe) => {
      const ports = realPorts(env);
      // Not the user's tmux: the pane is as this check says.
      ports.host = { kind: 'tmux', probe: () => probe };
      return sweepRun(RUN, ports, { discard: true })[0];
    });
    report(busy && swept.every((one) => one.outcome === 'kept' && one.note === 'its session is still open') && existsSync(lock) && existsSync(worktreeOf(base)) && stateOf()?.state === 'busy', 'a sweep takes nothing of a member that is working', JSON.stringify(swept.map(({ outcome, note }) => ({ outcome, note }))));
    rmSync(lock);
    await waitFor(() => stateOf()?.state === 'idle', 90_000);

    tmux(panes, 'send-keys', '-t', '=member:', 'C-c');
    await waitFor(() => said().includes('one: ended'), 20_000);
    await sleep(1_000);
    report(said().includes('one: ended with 0') && !stateOf() && left().length === 0, 'closing the screen ends everything inside and removes the state', `${JSON.stringify(left())}\n${said()}`);

    open('again', '--member');
    await waitFor(() => stateOf()?.server && left().length > 0);
    const again = stateOf()?.supervisor.pid;
    tmux(panes, 'kill-session', '-t', '=again');
    report(await waitFor(() => left().length === 0, 20_000), 'killing the tmux session ends everything inside too', JSON.stringify(left()));
    // Its supervisor ends after what it keeps: the state it wrote is not to be taken for the next member's.
    await waitFor(() => !commandLines().some(({ pid }) => pid === again), 20_000);

    // With the supervisor killed, which ends nothing itself, nothing stays either; and while a server is there, it is
    // one rein can tell is its own to end, though it listens in a network of its own.
    open('killed', '--member');
    await waitFor(() => stateOf()?.state === 'idle' && stateOf().server && stateOf().supervisor.pid !== again);
    const stays = stateOf();
    const { systemProcesses } = await import('../dist/team/opencode/process.js');
    report(systemProcesses().listens(stays.server.pid, stays.server.port), 'rein sees from outside that the server listens', JSON.stringify(stays.server));
    process.kill(stays.supervisor.pid, 'SIGKILL');
    report(await waitFor(() => left().length === 0, 20_000), 'killing the supervisor leaves no server and no relay', JSON.stringify(left()));
  } finally {
    tmux(panes, 'kill-server');
    tmux(userSocket, 'kill-server');
    for (const { pid } of left()) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Gone.
      }
    }
    registry.close();
    model.close();
  }
  console.log(failures === 0 ? 'all passed' : `${failures} failed; what it left is in ${base}`);
  // What is mounted in it goes first.
  spawnSync('/usr/bin/umount', [join(base, 'bin', 'under')]);
  // A supervisor may still be writing its last line: tried again for a moment.
  if (failures === 0) rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  process.exit(failures === 0 ? 0 : 1);
}

const [mode, argument] = process.argv.slice(2);
if (mode === '--member') await member(argument);
else if (mode === '--login') await login(argument);
else if (mode) await check(mode);
else console.error('Usage: node scripts/check-isolation.mjs <the opencode binary>');
