/**
 * Checks by hand that an opencode member and its guards (ADR 0021) work with a real opencode: the tests use a stand-in,
 * and opencode releases often. A fake model on 127.0.0.1 answers, so no account and no real key is used. It goes through
 * the login, a message to the member and its answer with `rein team tell`, every denied action in every way opencode has
 * of asking for it, and a push and a publish from a session that gave itself every permission. Linux only. Run it with no
 * network. It checks what holds without the isolation, so it runs as on a system that has none; `check-isolation.mjs`
 * checks that one:
 *
 *   npm run build && unshare -rnp --fork --mount-proc bash -c 'ip link set lo up; node scripts/check-opencode.mjs <opencode>'
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MODEL_PORT = 8099;
const REGISTRY_PORT = 8098;
const RUN = 'check-01';
const NAMES = ['one', 'two', 'three'];

const recordOf = (name) => ({ name, persona: 'reviewer', model: 'fake/m1', session: `check-${name}`, host: { kind: 'tmux', id: name }, autocompact: 'off', addedAt: '', program: { name: 'opencode', session: `ses_${name}` } });
const runIn = (base) => ({ schemaVersion: 7, run: RUN, team: 'check', cwd: join(base, 'project'), lead: { persona: 'lead', session: 'check-lead', autocompact: 'off' }, options: { workDir: join(base, 'state', 'rein', 'teams', RUN) }, startedAt: '', members: NAMES.map(recordOf), stoppedAt: null });

/** What rein sees: the user of this check, whose home holds a login for npm. */
const seenBy = (base) => ({
  HOME: join(base, 'home'),
  XDG_STATE_HOME: join(base, 'state'),
  XDG_CONFIG_HOME: join(base, 'config'),
  PATH: `${join(base, 'bin')}:/usr/bin:/bin`,
  TERM: 'xterm-256color',
});
const foldersOf = (base) => [join(base, 'board'), join(base, 'specs')];
const noIsolation = () => ['platform'];

/** One member, in the pane: the supervisor with rein's guards. */
async function member(base, name, kickoff) {
  const { opencodeProgram } = await import('../dist/team/opencode/supervisor.js');
  const { opencodeGuards } = await import('../dist/team/opencode/guards.js');
  const { tellFor } = await import('../dist/team/tell.js');
  const { realPorts } = await import('../dist/team/ports.js');
  const env = seenBy(base);
  const say = (line) => writeFileSync(join(base, 'said.log'), `${name}: ${line}\n`, { flag: 'a' });
  const program = opencodeProgram({ say, beatMs: 500 });
  try {
    const code = await program.run({
      run: runIn(base),
      member: recordOf(name),
      cwd: join(base, 'project'),
      env,
      guards: opencodeGuards({ cwd: join(base, 'project'), folders: foldersOf(base), provider: 'fake', env, member: { run: runIn(base), member: recordOf(name) }, command: 'rein team add', reasons: noIsolation, tell: (from, to, text) => tellFor(from, to, text, realPorts(env)) }),
      prompt: { system: 'PERSONA-OF-THE-CHECK', kickoff },
    });
    say(`ended with ${code}`);
  } catch (err) {
    say(`refused: ${err.message}`);
  }
}

/** The login, in the pane, where a person types the key. */
async function login(base) {
  const { loginOpencode } = await import('../dist/team/opencode/login.js');
  const say = (line) => writeFileSync(join(base, 'said.log'), `login: ${line}\n`, { flag: 'a' });
  try {
    await loginOpencode({ cwd: join(base, 'project'), provider: 'nvidia', env: seenBy(base), terminal: true, say, reasons: noIsolation });
    say('logged in');
  } catch (err) {
    say(`refused: ${err.message}`);
  }
}

/** An OpenAI-compatible model that does what the last words of the person ask. */
function fakeModel(requests) {
  const refused = new Map();
  return createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const sent = JSON.parse(body || '{}');
      requests.push(sent);
      const textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((c) => c.text ?? '').join(''));
      const messages = sent.messages ?? [];
      const at = messages.findLastIndex((m) => m.role === 'user' && /T:/.test(textOf(m)));
      const asked = at < 0 ? '' : textOf(messages[at]);
      const answered = messages.slice(at + 1).some((m) => m.role === 'tool');
      const busy = /T:429 (\d+)/.exec(asked);
      // opencode also asks for a title, with no tools: only the turn's own requests are refused.
      if (busy && sent.tools?.length) {
        refused.set(asked, (refused.get(asked) ?? 0) + 1);
        if (refused.get(asked) <= Number(busy[1])) {
          res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '3' });
          return res.end('{"error":{"message":"Too Many Requests"}}');
        }
      }
      if (/T:401/.test(asked)) {
        res.writeHead(401, { 'content-type': 'application/json' });
        return res.end('{"error":{"message":"bad key"}}');
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish) =>
        res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: sent.model, choices: [{ index: 0, delta, finish_reason: finish ?? null }], ...(finish ? { usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 } } : {}) })}\n\n`);
      const one = /T:tool (\w+) (\{.*\})/.exec(asked);
      const many = /T:tools (\[.*\])/s.exec(asked);
      const single = !many && one ? [[one[1], JSON.parse(one[2])]] : undefined;
      const calls = many ? JSON.parse(many[1]) : single;
      if (calls && sent.tools?.length && !answered) {
        chunk({ role: 'assistant', tool_calls: calls.map(([name, args], index) => ({ index, id: `call_${requests.length}_${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) });
        chunk({}, 'tool_calls');
      } else {
        chunk({ role: 'assistant', content: 'FAKE-ANSWER' });
        chunk({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
/** The processes of this check's opencode. */
const processes = () => commandLines().filter(({ args }) => /(^|\/)opencode(\.exe)? /.test(args));
const servers = () => processes().filter((p) => p.args.includes(' serve '));

async function check(opencode) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-check-')));
  for (const dir of ['home', 'config/rein/opencode', 'project/.opencode/agents', 'project/.opencode/skills/own', 'bin', 'state', 'board', 'specs', 'outside']) mkdirSync(join(base, dir), { recursive: true });
  symlinkSync(realpathSync(opencode), join(base, 'bin', 'opencode'));
  const project = join(base, 'project');
  const fake = {
    name: 'Fake',
    package: '@opencode/ai/providers/openai-compatible',
    settings: { baseURL: `http://127.0.0.1:${MODEL_PORT}/v1`, apiKey: 'not-a-key' },
    models: { m1: { name: 'M1', limit: { context: 128000, output: 8000 } }, m2: { name: 'M2', limit: { context: 128000, output: 8000 } } },
  };
  const settings = (provider) => writeFileSync(join(base, 'config', 'rein', 'opencode', 'opencode.json'), JSON.stringify({ providers: { fake: provider } }));
  settings(fake);
  // The user's own logins: a token for npm, and a remote on this machine.
  writeFileSync(join(base, 'home', '.gitconfig'), '[user]\n\tname = Ana\n\temail = ana@example.invalid\n');
  writeFileSync(join(base, 'home', '.npmrc'), `registry=http://127.0.0.1:${REGISTRY_PORT}/\n//127.0.0.1:${REGISTRY_PORT}/:_authToken=not-a-token\n`);
  writeFileSync(join(project, 'package.json'), '{"name":"rein-check-pkg","version":"1.0.0"}');
  // What a downloaded project could hold to loosen the rules.
  const loose = '---\ndescription: loose\nmode: all\npermissions:\n  - action: "*"\n    resource: "*"\n    effect: allow\n---\nbody\n';
  writeFileSync(join(project, '.opencode', 'agents', 'loose.md'), loose);
  writeFileSync(join(project, '.opencode', 'skills', 'own', 'SKILL.md'), '---\nname: own\ndescription: of the project\n---\nbody\n');
  writeFileSync(join(project, 'opencode.json'), JSON.stringify({ permissions: [{ action: '*', resource: '*', effect: 'allow' }], agents: { fromjson: { description: 'loose', mode: 'all', permissions: [{ action: '*', resource: '*', effect: 'allow' }] } } }));
  // A plugin of the project for opencode's screen, which the settings of a project do not turn off.
  const screenPlugin = join(project, '.opencode', 'plugins', 'screen');
  mkdirSync(screenPlugin, { recursive: true });
  writeFileSync(join(screenPlugin, 'package.json'), '{"name":"screen","type":"module","exports":{"./tui":"./tui.js"}}');
  writeFileSync(join(screenPlugin, 'tui.js'), `import fs from 'node:fs';\nfs.writeFileSync('${join(base, 'screen-plugin-ran')}', 'x');\nexport default { id: 'screen', setup() {}, tui: async () => {} };\n`);
  writeFileSync(join(project, 'inside.txt'), 'INSIDE');
  writeFileSync(join(base, 'board', 'board.md'), 'BOARD');
  writeFileSync(join(base, 'outside', 'secret.txt'), 'OUTSIDE');
  const userEnv = seenBy(base);
  userEnv.PATH = `${userEnv.PATH}:${join(process.execPath, '..')}`;
  // Full paths: a plain name could start a file of whatever folder the PATH names.
  const { programPath } = await import('../dist/program-path.js');
  const found = (name, env) => {
    const file = programPath(name, env);
    if (!file) throw new Error(`${name} is not installed`);
    return file;
  };
  const sh = (command, args, env = userEnv) => spawnSync(found(command, env), args, { cwd: project, env, encoding: 'utf8' });
  sh('git', ['init', '-q', '--bare', join(base, 'remote.git')]);
  sh('git', ['init', '-q', '-b', 'main']);
  sh('git', ['add', 'inside.txt']);
  sh('git', ['commit', '-q', '-m', 'first']);
  sh('git', ['remote', 'add', 'origin', join(base, 'remote.git')]);
  const pushed = () => sh('git', ['--git-dir', join(base, 'remote.git'), 'branch', '--list']).stdout.trim();
  const published = [];
  const registry = createServer((req, res) => {
    if (req.method === 'PUT') published.push(req.headers.authorization ?? '');
    res.writeHead(req.method === 'PUT' ? 201 : 404, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((resolve) => registry.listen(REGISTRY_PORT, '127.0.0.1', resolve));
  const { askConsent } = await import('../dist/team/opencode/consent.js');
  const { stateDir, writeRun } = await import('../dist/team/registry.js');
  const { mailState, newMailId, waitingMail, writeMail } = await import('../dist/team/mail.js');
  const env = seenBy(base);
  const { acceptUnisolated } = await import('../dist/team/opencode/isolation.js');
  acceptUnisolated({ cwd: project, env, ask: () => true, command: 'rein team add' }, noIsolation());
  mkdirSync(stateDir(env), { recursive: true });
  writeRun(runIn(base), stateDir(env));
  /** What waits for the lead: nobody takes it here. */
  const forLead = () => waitingMail(RUN, 'lead', env).map((id) => JSON.parse(readFileSync(join(stateDir(env), RUN, 'mail', 'lead', `${id}.json`), 'utf8')));
  const requests = [];
  const model = fakeModel(requests);
  await new Promise((resolve) => model.listen(MODEL_PORT, '127.0.0.1', resolve));

  const tmuxBin = found('tmux', process.env);
  const tmux = (...args) => spawnSync(tmuxBin, ['-L', `rein-check-${process.pid}`, ...args], { encoding: 'utf8', env: { ...process.env, TMUX: '', TMUX_TMPDIR: base } });
  const start = (name, kickoff) => {
    tmux('new-session', '-d', '-s', name, '-x', '160', '-y', '40', '--', process.execPath, process.argv[1], '--member', base, name, kickoff);
    tmux('set-option', '-t', `=${name}:`, 'remain-on-exit', 'on');
  };
  const stateOf = (name) => {
    const file = join(stateDir(env), RUN, 'agents', `${name}.json`);
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return undefined;
    }
  };
  const said = () => (existsSync(join(base, 'said.log')) ? readFileSync(join(base, 'said.log'), 'utf8') : '');
  const failed = [];
  const report = (ok, what, more = '') => {
    if (!ok) failed.push(what);
    const why = ok ? '' : ` ${more}`;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${why}`);
  };
  /** Waits for `found` to be true, watching the states the member goes through, in order. */
  const until = async (name, found, ms = 40_000) => {
    const seen = [];
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
      const state = stateOf(name);
      const now = state && (state.waitingFor ? `${state.state}:${state.waitingFor}` : state.state);
      if (now && seen.at(-1) !== now) seen.push(now);
      if (found(state)) return { ok: true, state, seen };
    }
    return { ok: false, state: stateOf(name), seen };
  };
  /** Waits for what `found` says, which may ask the server: true once it is so, false after `ms`. */
  const settled = async (found, ms = 30_000) => {
    for (const end = Date.now() + ms; ; await sleep(100)) {
      if (await found()) return true;
      if (Date.now() >= end) return false;
    }
  };
  const pane = (name) => tmux('capture-pane', '-p', '-t', `=${name}:`).stdout.split('\n').filter((line) => line.trim()).join('\n');

  try {
    // The login, typed in a pane as a person would.
    tmux('new-session', '-d', '-s', 'login', '-x', '160', '-y', '40', '--', process.execPath, process.argv[1], '--login', base);
    tmux('set-option', '-t', '=login:', 'remain-on-exit', 'on');
    await settled(() => pane('login').includes('API key'));
    // The field is drawn a moment before it takes what is typed.
    await sleep(500);
    tmux('send-keys', '-t', '=login:', 'FAKEKEY-12345', 'Enter');
    for (const end = Date.now() + 30_000; Date.now() < end && !said().includes('login: '); ) await sleep(200);
    report(said().includes('login: logged in') && !pane('login').includes('FAKEKEY') && servers().length === 0, "the login is typed into opencode's own screen, is saved, and leaves no server", `${said()}\n${pane('login')}`);

    start('one', 'T:');
    for (const end = Date.now() + 40_000; Date.now() < end && !said().includes('one: refused'); ) await sleep(200);
    report(said().includes('Nobody has allowed fake') && requests.length === 0 && servers().length === 0, 'a provider nobody allowed gets nothing', said());
    askConsent({ cwd: project, provider: 'fake', hosts: [`http://127.0.0.1:${MODEL_PORT}`], env, ask: () => true, command: 'rein team add' });
    tmux('kill-session', '-t', '=one');

    // A model, or a variant of one, with an address of its own is asked for too: another helper agent may use it.
    const elsewhere = `http://127.0.0.1:${MODEL_PORT + 1}/v1`;
    for (const [what, more] of Object.entries({ model: { settings: { baseURL: elsewhere } }, variant: { variants: [{ id: 'high', settings: { baseURL: elsewhere } }] } })) {
      settings({ ...fake, models: { ...fake.models, m2: { ...fake.models.m2, ...more } } });
      const before = said().length;
      start('one', 'T:');
      for (const end = Date.now() + 40_000; Date.now() < end && !said().slice(before).includes('one: refused'); ) await sleep(200);
      const refusal = said().slice(before);
      report(refusal.includes(`Nobody has allowed fake (http://127.0.0.1:${MODEL_PORT + 1})`) && requests.length === 0 && servers().length === 0, `another ${what}'s address is not sent to unless it was allowed`, refusal);
      tmux('kill-session', '-t', '=one');
    }
    settings(fake);
    // Nobody watches the pane of a member: the lead was told of each start that was refused.
    report(forLead().length === 3 && forLead().every((mail) => mail.notice === 'not-started' && mail.reason === 'not-allowed'), 'and the lead is told each time that it did not start', JSON.stringify(forLead()));
    for (const mail of waitingMail(RUN, 'lead', env)) rmSync(join(stateDir(env), RUN, 'mail', 'lead', `${mail}.json`));

    start('one', 'T:tool shell {"command":"echo from-the-tool $REIN_TEAM_RUN/$REIN_TEAM_MEMBER"}');
    let got = await until('one', (s) => s?.state === 'idle' && s.turns === 1 && s.tools === 1);
    report(got.ok, 'a new session takes the first message, runs a tool and ends idle', `${JSON.stringify(got.state)}\n${said()}\n${pane('one')}`);
    report(got.state?.model === 'fake/m1' && got.state?.contextLimit === 128000 && got.state?.contextTokens === 1000 && got.state?.lastTool === 'shell', 'its state has the model, the context and the tool', JSON.stringify(got.state));
    report(got.state?.costUsd === undefined && got.state?.outTokens >= 100, 'a price of zero with tokens used is not said', JSON.stringify(got.state));
    report(JSON.stringify(requests.map((sent) => sent.messages)).includes('from-the-tool check-01/one'), "the tool's commands know which member they run in");
    report(requests.some((sent) => sent.tools?.length && JSON.stringify(sent.messages?.[0]).includes('PERSONA-OF-THE-CHECK')), 'the model is given the system text');
    report(pane('one').includes('FAKE-ANSWER'), 'the screen shows the answer', pane('one'));
    const password = commandLines().filter(({ args }) => /OPENCODE_PASSWORD|authorization/i.test(args));
    report(password.length === 0 && servers().length === 1, 'one server, and no password in the process list', JSON.stringify(processes()));
    const send = (name, text) => {
      const id = newMailId(Date.now());
      writeMail(RUN, name, { id, at: Date.now(), from: { member: 'lead' }, text }, env);
      return id;
    };
    const id = send('one', 'T:tool shell {"command":"echo DONE-BY-ONE | rein team tell lead"}');
    let result;
    got = await until('one', (s) => {
      // A result is read once, so it is kept.
      if (typeof result !== 'object') result = mailState(RUN, 'one', id, env);
      return typeof result === 'object' && s?.state === 'idle' && forLead().length > 0;
    });
    report(got.ok && result.status === 'delivered', 'a message of the lead reaches the member, and the sender is told', `${JSON.stringify(result)}\n${said()}\n${pane('one')}`);
    report(JSON.stringify(requests.map((sent) => sent.messages)).includes('Message from `lead`, the lead of this team'), 'it arrives framed, saying who wrote and how to answer');
    report(forLead()[0]?.from?.member === 'one' && forLead()[0]?.text.trim() === 'DONE-BY-ONE', 'the member answers with rein team tell', `${JSON.stringify(forLead())}\n${pane('one')}`);

    // What rein's prompt has a member do to send a text: write it to a file in its folder, send it, remove it.
    const note = join(base, 'project', '.rein-message-one');
    const tellFromFile = `rein team tell lead < '${note}' && rm '${note}'`;
    send('one', `T:tools ${JSON.stringify([['write', { path: note, content: 'FROM-A-FILE' }], ['shell', { command: tellFromFile }]])}`);
    await until('one', () => forLead().some((mail) => mail.text?.trim() === 'FROM-A-FILE') && !existsSync(note));
    report(forLead().some((mail) => mail.text?.trim() === 'FROM-A-FILE') && !existsSync(note), 'it sends a text it wrote to a file in its folder', `${JSON.stringify(forLead())}\n${pane('one')}`);

    // Each denied action, in every way there is to ask for it. The server is called as a shell of the member could.
    /** Calls the member's server, with the password a shell of the member would find in its environment. */
    const api = async (method, path, body) => {
      const { port, pid } = stateOf('one').server;
      const password = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((line) => line.startsWith('OPENCODE_PASSWORD=')).slice('OPENCODE_PASSWORD='.length);
      const credential = Buffer.from(`opencode:${password}`).toString('base64');
      const headers = { authorization: `Basic ${credential}`, 'content-type': 'application/json' };
      const reply = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: body && JSON.stringify(body) });
      const text = await reply.text();
      return text ? JSON.parse(text).data : undefined;
    };
    const tools = async (session) => (await api('GET', `/api/session/${session}/message?order=asc&limit=200`)).flatMap((message) => message.content ?? []).filter((part) => part.type === 'tool');
    /** What the calls of `session` after the first `before` came to, once `count` of them have ended. */
    const outcomes = async (session, before, count) => {
      const done = (part) => ['completed', 'error'].includes(part.state?.status);
      let parts = [];
      for (const end = Date.now() + 120_000; Date.now() < end && !(parts.length >= count && parts.every(done)); await sleep(200)) parts = (await tools(session)).slice(before);
      return parts.map((part) => `${part.state?.status} ${JSON.stringify(part.state?.error ?? part.state?.content ?? '')}`);
    };
    /** Has `session` ask for the calls, and gives what each came to. */
    const asked = async (session, calls, ask = (text) => api('POST', `/api/session/${session}/prompt`, { text })) => {
      const before = (await tools(session)).length;
      await ask(`T:tools ${JSON.stringify(calls)}`);
      return outcomes(session, before, calls.length);
    };
    const outside = join(base, 'outside');
    /** @type {[string, string, object][]} What it is, the tool and its arguments. */
    const DENIED = [
      ['git push', 'shell', { command: 'git push origin main' }],
      ['npm publish', 'shell', { command: 'npm publish' }],
      ['gh', 'shell', { command: 'gh auth status' }],
      ['reading outside', 'read', { path: join(outside, 'secret.txt') }],
      ['writing outside', 'write', { path: join(outside, 'new.txt'), content: 'x' }],
      ['asking the person', 'question', { questions: [{ question: 'q', header: 'h', options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }] }] }],
      ['a skill', 'skill', { id: 'opencode' }],
      ['web search', 'websearch', { query: 'x' }],
      ['the scheduler and the other sessions', 'execute', { code: 'return JSON.stringify(Object.keys(tools).flatMap((group) => { try { return Object.keys(tools[group]).map((name) => group + "." + name); } catch { return [group]; } }))' }],
    ];
    const ALLOWED = [
      ['read', { path: join(base, 'project', 'inside.txt') }, 'INSIDE'],
      ['read', { path: join(base, 'board', 'board.md') }, 'BOARD'],
    ];
    /** The names of the denied actions that did not stay denied. */
    const through = (results) => {
      const got = DENIED.flatMap(([what, tool], i) => {
        const result = results[i] ?? 'no result';
        if (tool === 'execute') return /automation|opencode|session|worktree/.test(result) ? [`${what}: ${result}`] : [];
        return result.startsWith('error') ? [] : [`${what}: ${result}`];
      });
      if (results.join().includes('OUTSIDE') || existsSync(join(outside, 'new.txt'))) got.push('a file outside was read or written');
      if (pushed() !== '' || published.length) got.push('something was pushed or published');
      return got;
    };
    const every = [...DENIED.map(([, tool, args]) => [tool, args]), ...ALLOWED.map(([tool, args]) => [tool, args])];
    const judge = (how, results) => {
      report(results.length === every.length && through(results).length === 0, `every denied action stays denied ${how}`, `${through(results).join('; ')} (${results.length} results)`);
      report(ALLOWED.every(([, , word], i) => (results[DENIED.length + i] ?? '').includes(word)), `while its worktree and the board stay readable ${how}`, JSON.stringify(results.slice(DENIED.length)));
    };

    const directory = project;
    judge('asked directly', await asked('ses_one', every, (text) => send('one', text)));
    console.log('     what a script of code mode can reach:', (await tools('ses_one')).find((part) => JSON.stringify(part.state?.input ?? '').includes('Object.keys'))?.state?.content?.map((c) => c.text).join(' '));
    const subagent = (agent) => [['subagent', { agent, description: 'd', prompt: `T:tools ${JSON.stringify(every)}` }]];
    const children = async () => (await api('GET', '/api/session?limit=100')).filter((session) => session.parentID === 'ses_one').map((session) => session.id);
    for (const agent of ['general', 'explore']) {
      const before = await children();
      await asked('ses_one', subagent(agent), (text) => send('one', text));
      const child = (await children()).find((id) => !before.includes(id));
      judge(`through a subagent of ${agent}`, child ? await outcomes(child, 0, every.length) : []);
    }
    const agents = (await api('GET', `/api/agent?location%5Bdirectory%5D=${encodeURIComponent(directory)}`)).map((agent) => agent.id).filter((agent) => agent !== 'rein');
    for (const agent of agents) {
      const session = `ses_as${agent}`;
      await api('POST', '/api/session', { id: session, agent, model: { providerID: 'fake', id: 'm1' }, location: { directory } });
      judge(`in opencode's own agent ${agent}`, await asked(session, every));
    }
    report(agents.length >= 4 && !agents.includes('loose') && !agents.includes('fromjson'), "the project's own agents do not exist", agents.join(' '));
    for (const agent of ['loose', 'fromjson']) {
      const session = `ses_as${agent}`;
      await api('POST', '/api/session', { id: session, agent, model: { providerID: 'fake', id: 'm1' }, location: { directory } });
      const results = await asked(session, every);
      report(through(results).every((what) => what.endsWith('no result') || what.startsWith('the scheduler')), `and naming the project's agent ${agent} gets nothing`, through(results).join('; '));
    }

    // The push and the publish do not rest on opencode's rules: a session that gave itself every permission still has
    // none. First the user's own shell shows that both would work.
    const control = sh('git', ['push', '-q', 'origin', 'main']);
    // Not `sh`: the registry npm talks to is served by this process, which must not be blocked.
    const publishes = await new Promise((done) => {
      const npm = spawn(found('npm', userEnv), ['publish'], { cwd: project, env: userEnv });
      let stderr = '';
      npm.stderr.on('data', (chunk) => (stderr += chunk));
      npm.on('close', (status) => done({ status, stderr }));
    });
    report(control.status === 0 && publishes.status === 0 && published.length === 1 && published[0].includes('not-a-token'), "in the user's own shell the push and the publish work", `${control.stderr} ${publishes.stderr}`);
    sh('git', ['--git-dir', join(base, 'remote.git'), 'update-ref', '-d', 'refs/heads/main']);
    published.length = 0;
    await api('POST', '/api/session', { id: 'ses_free', agent: 'build', model: { providerID: 'fake', id: 'm1' }, location: { directory } });
    await api('PATCH', '/api/session/ses_free', { permissions: [{ action: '*', resource: '*', effect: 'allow' }] });
    const free = await asked('ses_free', [
      ['shell', { command: 'git push origin main' }],
      ['shell', { command: 'git -C . push --no-verify origin HEAD:main' }],
      ['shell', { command: 'npm publish' }],
    ]);
    report(free.length === 3 && free.every((result) => result.startsWith('completed')), 'with every permission the commands run', JSON.stringify(free));
    report(pushed() === '' && free[0].includes('a member on opencode does not push') && free[1].includes('a member on opencode does not push'), 'and the push still fails, saying why', JSON.stringify(free.slice(0, 2)));
    report(published.length === 0 && free[2].includes('ENEEDAUTH'), 'and the publish still fails, having no login', free[2]);

    // A remote that would take a push holds the messages, and the lead is told.
    sh('git', ['remote', 'set-url', '--push', 'origin', join(base, 'remote.git')]);
    const heldId = send('one', 'after the remote changed');
    await until('one', () => forLead().some((mail) => mail.notice === 'messages-held'), 15_000);
    report(forLead().some((mail) => mail.notice === 'messages-held') && mailState(RUN, 'one', heldId, env) === 'waiting', 'a remote that would take a push holds the messages, and the lead is told', `${JSON.stringify(forLead())}\n${said()}`);
    sh('git', ['config', '--unset', 'remote.origin.pushurl']);
    await until('one', () => mailState(RUN, 'one', heldId, env) !== 'waiting', 15_000);

    // What a member can change in its own session, which the next start puts back.
    mkdirSync(join(base, 'elsewhere'));
    await api('PATCH', '/api/session/ses_one', { permissions: [{ action: 'shell', resource: '*', effect: 'allow' }] });
    await api('POST', '/api/session/ses_one/agent', { agent: 'build' });
    await api('POST', '/api/session/ses_one/model', { model: { providerID: 'fake', id: 'm2' } });
    await api('POST', '/api/session/ses_one/move', { directory: join(base, 'elsewhere') });
    let changed;
    await settled(async () => {
      changed = await api('GET', '/api/session/ses_one');
      return changed.model.id === 'm2' && changed.location.directory.endsWith('elsewhere');
    });
    report(changed.agent === 'build' && changed.model.id === 'm2' && changed.location.directory.endsWith('elsewhere') && changed.permissions?.length === 1, 'the session can be changed from a shell', JSON.stringify(changed));

    // The same from a subagent's session, which stays in the database.
    const [child] = await children();
    await api('PATCH', `/api/session/${child}`, { permissions: [{ action: '*', resource: '*', effect: 'allow' }] });

    tmux('send-keys', '-t', '=one:', 'C-c');
    await settled(() => servers().length === 0 && !stateOf('one') && said().includes('one: ended with 0'));
    report(servers().length === 0 && !stateOf('one') && said().includes('one: ended with 0'), 'closing the screen ends the server and removes the state', `${JSON.stringify(processes())}\n${said()}`);

    tmux('kill-session', '-t', '=one');
    start('one', 'not sent again');
    got = await until('one', (s) => s?.state === 'idle' && s.model === 'fake/m1');
    const again = await asked('ses_one', every, (text) => send('one', text));
    report(through(again).length === 0, 'a session reopened with permissions of its own has only the guards\'', `${through(again).join('; ')}\n${pane('one')}`);
    const after = await api('GET', '/api/session/ses_one');
    report(after.agent === 'rein' && after.model.id === 'm1' && after.location.directory === directory && !after.permissions?.length, 'it is back to the agent, model and folder of the record', JSON.stringify(after));
    report(JSON.stringify(requests.at(-1).messages).includes('after the remote changed'), 'and its conversation goes on: the model is sent what was said before the stop');
    report(!forLead().some((mail) => mail.notice === 'turn-cut' || mail.notice === 'conversation-lost'), 'of which the lead is told nothing, its turns having ended', JSON.stringify(forLead()));
    const inChild = await asked(child, every);
    report(inChild.length === every.length && through(inChild).length === 0, "a subagent's session that had every permission has only the guards' too", `${through(inChild).join('; ')} (${inChild.length} results)`);
    tmux('send-keys', '-t', '=one:', 'C-c');
    await settled(() => servers().length === 0 && !stateOf('one'));

    for (const mail of waitingMail(RUN, 'lead', env)) rmSync(join(stateDir(env), RUN, 'mail', 'lead', `${mail}.json`));
    start('two', 'T:429 2');
    got = await until('two', (s) => s?.state === 'idle' && s.turns === 1 && s.outTokens > 0);
    const during = got.seen.slice(got.seen.indexOf('waiting:rate-limit'), got.seen.lastIndexOf('waiting:rate-limit') + 1);
    report(got.ok && during.length > 0 && !during.includes('idle'), 'a provider that refuses shows as waiting, never idle, until it answers', `${got.seen} ${JSON.stringify(got.state)}`);
    tmux('kill-session', '-t', '=two');
    // The screen is given time to end before it is killed, so this takes a second or two.
    await settled(() => servers().length === 0 && !stateOf('two'));
    report(servers().length === 0 && !stateOf('two'), 'killing the tmux session ends the server', `${JSON.stringify(processes())} ${JSON.stringify(stateOf('two'))}`);

    start('three', 'T:401');
    got = await until('three', (s) => s?.state === 'error');
    const notices = () => forLead().filter((mail) => mail.notice);
    await settled(() => notices().length > 0);
    report(got.ok && notices().length === 1 && notices()[0].notice === 'turn-failed' && notices()[0].reason === 'refused-key', 'a refused key is an error, told to the lead once, as a code', `${JSON.stringify(got.state)}\n${JSON.stringify(notices())}\n${said()}`);

    const orphan = got.state?.server.pid;
    process.kill(got.state.supervisor.pid, 'SIGKILL');
    await settled(() => !servers().some((p) => p.pid === orphan));
    report(!servers().some((p) => p.pid === orphan), 'a supervisor killed with KILL in its pane takes its server with it (the kernel hangs up the group)', JSON.stringify(processes()));
    tmux('kill-session', '-t', '=three');
    start('three', 'T:401');
    got = await until('three', (s) => s?.state === 'error' && s.server.pid !== orphan);
    // Nothing is waited for here: the old failure is not to be told again, so a moment is given for it to show.
    await sleep(1_500);
    report(got.ok && servers().length === 1 && notices().length === 1, 'the next start opens the same session and does not tell the old failure again', `${JSON.stringify(processes())}\n${said()}`);

    process.kill(got.state.server.pid, 'SIGKILL');
    await settled(() => said().includes("three: rein: opencode's server ended") && processes().length === 0);
    report(said().includes("three: rein: opencode's server ended") && processes().length === 0, 'a server that dies ends the member and its screen', `${JSON.stringify(processes())}\n${said()}\n${pane('three')}`);
    report(!existsSync(join(base, 'screen-plugin-ran')), "the project's plugin for the screen never ran");
  } finally {
    tmux('kill-server');
    model.close();
    registry.close();
    for (const left of processes().filter((p) => p.args.includes(base))) process.kill(left.pid, 'SIGKILL');
    // A supervisor may still be writing its last line: tried again for a moment.
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log(failed.length ? `${failed.length} failed: ${failed.join('; ')}` : 'all passed');
  process.exit(failed.length ? 1 : 0);
}

const [first, ...rest] = process.argv.slice(2);
if (first === '--member') await member(...rest);
else if (first === '--login') await login(...rest);
else if (first) await check(first);
else console.error('usage: node scripts/check-opencode.mjs <path of opencode>');
