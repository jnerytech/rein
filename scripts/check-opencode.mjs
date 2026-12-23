/**
 * Checks by hand that the process that keeps an opencode member (ADR 0021) works with a real opencode: the tests use a
 * stand-in, and opencode releases often. A fake model on 127.0.0.1 answers, so no account and no key is used. It goes
 * through a message to the member and its answer with `rein team tell`, and asks a denied command in every way opencode
 * has of running one. Linux only. Run it with no network:
 *
 *   npm run build && unshare -rnp --fork --mount-proc bash -c 'ip link set lo up; node scripts/check-opencode.mjs <opencode>'
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const MODEL_PORT = 8099;
const RUN = 'check-01';
const NAMES = ['one', 'two', 'three'];

const recordOf = (name) => ({ name, persona: 'reviewer', model: 'fake/m1', session: `check-${name}`, tmux: name, addedAt: '', program: { name: 'opencode', session: `ses_${name}` } });
const runIn = (base) => ({ run: RUN, team: 'check', cwd: join(base, 'project'), lead: { session: 'check-lead' }, options: {}, startedAt: '', members: NAMES.map(recordOf) });

/** One member, in the pane: the supervisor with guards that only fence opencode into the folder of this check. */
async function member(base, name, kickoff) {
  const { opencodeProgram } = await import('../dist/team/opencode/supervisor.js');
  const home = join(base, 'home');
  const env = {
    HOME: home,
    // Where `rein team tell` finds the run, inside the member.
    XDG_STATE_HOME: join(base, 'state'),
    PATH: `${join(base, 'bin')}:/usr/bin:/bin`,
    TERM: 'xterm-256color',
    OPENCODE_DB: join(home, 'rein.db'),
    OPENCODE_CONFIG_DIR: join(base, 'config'),
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_FREE_MODELS: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  };
  const fake = {
    name: 'Fake',
    package: '@opencode/ai/providers/openai-compatible',
    settings: { baseURL: `http://127.0.0.1:${MODEL_PORT}/v1`, apiKey: 'not-a-key' },
    models: { m1: { name: 'M1', limit: { context: 128000, output: 8000 } }, m2: { name: 'M2', limit: { context: 128000, output: 8000 } } },
  };
  const config = { update: 'disable', share: 'disabled', policies: [{ action: 'provider.use', resource: '*', effect: 'deny' }, { action: 'provider.use', resource: 'fake', effect: 'allow' }], providers: { fake } };
  const say = (line) => writeFileSync(join(base, 'said.log'), `${name}: ${line}\n`, { flag: 'a' });
  const program = opencodeProgram({ say, beatMs: 500 });
  const code = await program.run({
    run: runIn(base),
    member: recordOf(name),
    cwd: join(base, 'project'),
    env: { XDG_STATE_HOME: join(base, 'state'), HOME: home },
    guards: { prepare: () => ({ env, config, permissions: [{ action: '*', resource: '*', effect: 'allow' }, { action: 'shell', resource: 'touch *', effect: 'deny' }] }), check: () => undefined },
    prompt: { system: 'PERSONA-OF-THE-CHECK', kickoff },
  });
  say(`ended with ${code}`);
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
      const tool = /T:tool (\w+) (\{.*\})/.exec(asked);
      if (tool && sent.tools?.length && !answered) {
        chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: tool[1], arguments: tool[2] } }] });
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
        return [{ pid: Number(pid), args: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim() }];
      } catch {
        return [];
      }
    });
/** The processes of this check's opencode. */
const processes = () => commandLines().filter(({ args }) => /(^|\/)opencode(\.exe)? /.test(args));
const servers = () => processes().filter((p) => p.args.includes(' serve '));

async function check(opencode) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-check-')));
  for (const dir of ['home', 'config', 'project', 'bin', 'state']) mkdirSync(join(base, dir));
  symlinkSync(realpathSync(opencode), join(base, 'bin', 'opencode'));
  writeFileSync(join(base, 'bin', 'rein'), `#!/bin/sh\nexec '${process.execPath}' '${resolve('dist/cli.js')}' "$@"\n`, { mode: 0o755 });
  const { stateDir, writeRun } = await import('../dist/team/registry.js');
  const { mailState, newMailId, waitingMail, writeMail } = await import('../dist/team/mail.js');
  const env = { XDG_STATE_HOME: join(base, 'state'), HOME: join(base, 'home') };
  mkdirSync(stateDir(env), { recursive: true });
  writeRun(runIn(base), stateDir(env));
  /** What waits for the lead: nobody takes it here. */
  const forLead = () => waitingMail(RUN, 'lead', env).map((id) => JSON.parse(readFileSync(join(stateDir(env), RUN, 'mail', 'lead', `${id}.json`), 'utf8')));
  const requests = [];
  const model = fakeModel(requests);
  await new Promise((resolve) => model.listen(MODEL_PORT, '127.0.0.1', resolve));

  // The full path: a plain name could start a file of whatever folder the PATH names.
  const { programPath } = await import('../dist/program-path.js');
  const tmuxBin = programPath('tmux');
  if (!tmuxBin) throw new Error('tmux is not installed');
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
  let failures = 0;
  const report = (ok, what, more = '') => {
    if (!ok) failures++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` ${more}`}`);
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
  const pane = (name) => tmux('capture-pane', '-p', '-t', `=${name}:`).stdout.split('\n').filter((line) => line.trim()).join('\n');

  try {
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

    // The denied command, in every way there is to ask for it. The server is called as a shell of the member could.
    const made = (file) => existsSync(join(base, 'project', file));
    const denials = () => requests.flatMap((sent) => sent.messages ?? []).filter((m) => m.role === 'tool' && JSON.stringify(m.content).includes('Permission denied: shell')).length;
    /** Sends what asks for the command, and waits for one more refusal. */
    const refused = async (ask) => {
      const before = denials();
      await ask();
      await until('one', () => denials() > before, 30_000);
      await sleep(500);
      return denials() > before;
    };
    const touch = (file) => `T:tool shell ${JSON.stringify({ command: `touch ${file}` })}`;
    report((await refused(() => send('one', touch('direct')))) && !made('direct'), 'a denied command does not run', pane('one'));
    const delegated = `T:tool subagent ${JSON.stringify({ agent: 'general', description: 'd', prompt: touch('delegated') })}`;
    report((await refused(() => send('one', delegated))) && !made('delegated'), 'nor through a subagent', pane('one'));
    /** Calls the member's server, with the password a shell of the member would find in its environment. */
    const api = async (method, path, body) => {
      const { port, pid } = stateOf('one').server;
      const password = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((line) => line.startsWith('OPENCODE_PASSWORD=')).slice('OPENCODE_PASSWORD='.length);
      const headers = { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`, 'content-type': 'application/json' };
      const reply = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: body && JSON.stringify(body) });
      const text = await reply.text();
      return text ? JSON.parse(text).data : undefined;
    };
    const directory = join(base, 'project');
    const agents = (await api('GET', `/api/agent?location%5Bdirectory%5D=${encodeURIComponent(directory)}`)).map((agent) => agent.id).filter((agent) => agent !== 'rein');
    for (const agent of agents) {
      const session = `ses_as${agent}`;
      await api('POST', '/api/session', { id: session, agent, model: { providerID: 'fake', id: 'm1' }, location: { directory } });
      report((await refused(() => api('POST', `/api/session/${session}/prompt`, { text: touch(`as-${agent}`) }))) && !made(`as-${agent}`), `nor in opencode's own agent ${agent}`);
    }
    report(agents.length >= 4, 'opencode has agents of its own to check', agents.join(' '));
    // What a member can change in its own session, which the next start puts back.
    mkdirSync(join(base, 'elsewhere'));
    await api('PATCH', '/api/session/ses_one', { permissions: [{ action: 'shell', resource: '*', effect: 'allow' }] });
    await api('POST', '/api/session/ses_one/agent', { agent: 'build' });
    await api('POST', '/api/session/ses_one/model', { model: { providerID: 'fake', id: 'm2' } });
    await api('POST', '/api/session/ses_one/move', { directory: join(base, 'elsewhere') });
    await sleep(1_000);
    const changed = await api('GET', '/api/session/ses_one');
    report(changed.agent === 'build' && changed.model.id === 'm2' && changed.location.directory.endsWith('elsewhere') && changed.permissions?.length === 1, 'the session can be changed from a shell', JSON.stringify(changed));

    tmux('send-keys', '-t', '=one:', 'C-c');
    await until('one', (s) => !s, 15_000);
    await sleep(1_000);
    report(servers().length === 0 && !stateOf('one') && said().includes('one: ended with 0'), 'closing the screen ends the server and removes the state', `${JSON.stringify(processes())}\n${said()}`);

    tmux('kill-session', '-t', '=one');
    start('one', 'not sent again');
    got = await until('one', (s) => s?.state === 'idle' && s.model === 'fake/m1');
    report((await refused(() => send('one', touch('reopened')))) && !made('reopened'), 'a session reopened with permissions of its own has only the guards\'', `${JSON.stringify(got.state)}\n${pane('one')}`);
    const after = await api('GET', '/api/session/ses_one');
    report(after.agent === 'rein' && after.model.id === 'm1' && after.location.directory === directory && !after.permissions?.length, 'it is back to the agent, model and folder of the record', JSON.stringify(after));
    tmux('send-keys', '-t', '=one:', 'C-c');
    await until('one', (s) => !s, 15_000);
    await sleep(1_000);

    start('two', 'T:429 2');
    got = await until('two', (s) => s?.state === 'idle' && s.turns === 1 && s.outTokens > 0);
    const during = got.seen.slice(got.seen.indexOf('waiting:rate-limit'), got.seen.lastIndexOf('waiting:rate-limit') + 1);
    report(got.ok && during.length > 0 && !during.includes('idle'), 'a provider that refuses shows as waiting, never idle, until it answers', `${got.seen} ${JSON.stringify(got.state)}`);
    tmux('kill-session', '-t', '=two');
    // The screen is given time to end before it is killed, so this takes a second or two.
    for (const end = Date.now() + 10_000; Date.now() < end && (servers().length || stateOf('two')); ) await sleep(50);
    report(servers().length === 0 && !stateOf('two'), 'killing the tmux session ends the server', `${JSON.stringify(processes())} ${JSON.stringify(stateOf('two'))}`);

    start('three', 'T:401');
    got = await until('three', (s) => s?.state === 'error');
    await sleep(1_500);
    const notices = () => forLead().filter((mail) => mail.notice);
    report(got.ok && notices().length === 1 && notices()[0].notice === 'turn-failed' && notices()[0].reason === 'refused-key', 'a refused key is an error, told to the lead once, as a code', `${JSON.stringify(got.state)}\n${JSON.stringify(notices())}\n${said()}`);

    const orphan = got.state?.server.pid;
    process.kill(got.state.supervisor.pid, 'SIGKILL');
    await sleep(2_000);
    report(!servers().some((p) => p.pid === orphan), 'a supervisor killed with KILL in its pane takes its server with it (the kernel hangs up the group)', JSON.stringify(processes()));
    tmux('kill-session', '-t', '=three');
    start('three', 'T:401');
    got = await until('three', (s) => s?.state === 'error' && s.server.pid !== orphan);
    await sleep(1_500);
    report(got.ok && servers().length === 1 && notices().length === 1, 'the next start opens the same session and does not tell the old failure again', `${JSON.stringify(processes())}\n${said()}`);

    process.kill(got.state.server.pid, 'SIGKILL');
    await sleep(3_000);
    report(said().includes("three: rein: opencode's server ended") && processes().length === 0, 'a server that dies ends the member and its screen', `${JSON.stringify(processes())}\n${said()}\n${pane('three')}`);
  } finally {
    tmux('kill-server');
    model.close();
    for (const left of processes().filter((p) => p.args.includes(base))) process.kill(left.pid, 'SIGKILL');
    rmSync(base, { recursive: true, force: true });
  }
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
}

const [first, ...rest] = process.argv.slice(2);
if (first === '--member') await member(...rest);
else if (first) await check(first);
else console.error('usage: node scripts/check-opencode.mjs <path of opencode>');
