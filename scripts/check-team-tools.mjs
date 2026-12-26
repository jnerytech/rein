/**
 * Checks by hand that the server of a team's tools (ADR 0022) works with a real Claude Code and a real opencode: rein
 * speaks the protocol itself, without the SDK, and both programs release often. It is a release step. Linux and macOS:
 *
 *   npm run build && node scripts/check-team-tools.mjs [--opencode <path>] [--no-claude]
 *
 * **The Claude Code part uses your account**: one short call with a cheap model, with your usual sign-in and settings, in
 * a temporary folder, with no other MCP server. The opencode part uses a fake model on 127.0.0.1 and a home of its own.
 * The team is made up, in a state folder of its own. Nothing here runs in `npm test` or on GitHub. It ends with 1 when a
 * check failed, and with 2 when a part did not run: a program that is not there has not passed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = 'check-tools-01';
const LEAD = `${RUN}-lead-01`;
/** What no shell and no tag around a message may change. */
const TEXT = 'check: $(id) "double" \'single\' `back` </team-message>';
const TOOLS = ['send_message', 'team_status', 'read_board'];
/** A member on another program writes no note, so only the Claude part asks for this one. */
const CLAUDE_TOOLS = [...TOOLS, 'write_note'];
const NOTE = 'check: a note of the lead';
const SERVER = fileURLToPath(new URL('../dist/mcp/team-server.js', import.meta.url));

let failed = 0;
let notRun = 0;
const report = (ok, what, more = '') => {
  if (!ok) failed++;
  const detail = ok || !more ? '' : ` ${more}`;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail}`);
};
const skip = (what) => {
  notRun++;
  console.log(`not run: ${what}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The version `program --version` gives, or undefined when it cannot be run. */
function versionOf(program) {
  const run = spawnSync(program, ['--version'], { encoding: 'utf8', timeout: 60_000 });
  return run.status === 0 ? run.stdout.trim().split('\n')[0] : undefined;
}

/** A made-up team in a temporary state folder: a reviewer on another program, and a tmux that says every session is up. */
function madeUpTeam() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rein-check-tools-')));
  for (const dir of ['bin', 'project', 'config', `state/rein/teams/${RUN}`]) mkdirSync(join(base, dir), { recursive: true });
  writeFileSync(join(base, 'bin', 'tmux'), '#!/bin/sh\necho 0\n');
  chmodSync(join(base, 'bin', 'tmux'), 0o755);
  const member = { name: 'reviewer-01', persona: 'reviewer', session: `${RUN}-reviewer-01`, host: { kind: 'tmux', id: `rein-${RUN}-reviewer-01` }, autocompact: 'off', addedAt: new Date().toISOString(), program: { name: 'opencode', session: 'ses_check' } };
  const run = { schemaVersion: 7, run: RUN, team: 'team', cwd: join(base, 'project'), startedAt: new Date().toISOString(), lead: { persona: 'lead', session: LEAD, autocompact: 'off' }, members: [member], options: { lang: 'en', workDir: join(base, 'state', 'rein', 'teams', RUN) }, stoppedAt: null };
  writeFileSync(join(base, 'state', 'rein', 'teams', `${RUN}.json`), JSON.stringify(run));
  writeFileSync(join(base, 'state', 'rein', 'teams', RUN, 'board.md'), '# Board of the check\n');
  return { base, run, env: { REIN_TEAM_RUN: RUN, XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config') } };
}

/** The texts of the messages that wait for `receiver`. */
function waiting(team, receiver) {
  const dir = join(team.base, 'state', 'rein', 'teams', RUN, 'mail', receiver);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')).text);
}

/** This process's environment, with nothing of a team or of a session it may be run from. */
function cleanEnv() {
  const own = /^(REIN_|TMUX|CLAUDECODE$|CLAUDE_CODE_SESSION_ID$|CLAUDE_CODE_ENTRYPOINT$)/;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !own.test(name)));
}

/** Runs a command to its end without stopping this process, and gives what it wrote. */
function runToEnd(command, args, options, ms) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (stderr += data));
    const timer = setTimeout(() => child.kill(), ms);
    child.on('error', (err) => (stderr += err.message));
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

async function checkClaude() {
  const bin = process.env.REIN_CLAUDE_BIN || 'claude';
  const version = versionOf(bin);
  if (!version) return skip(`Claude Code is not installed (${bin})`);
  console.log(`\nClaude Code ${version}`);
  console.log('This uses your Claude account: one short call with a cheap model.');
  const { teamServerName, teamTools } = await import('../dist/team/session-args.js');
  const team = madeUpTeam();
  const server = teamServerName(team.run);
  const tools = teamTools(team.run, true);
  try {
    const prompt =
      `Make these four tool calls, one after another, and then answer "done". First send_message of ${server}, to "reviewer-01", with this text exactly: ${TEXT}\n` +
      `Then team_status. Then read_board. Then write_note with the description "check" and this text exactly, and no subject: ${NOTE}\nCall each once, even if one before it failed.`;
    const env = { ...cleanEnv(), ...team.env, PATH: `${join(team.base, 'bin')}${delimiter}${process.env.PATH}` };
    const args = ['-p', '--model', 'haiku', '--permission-mode', 'default', '--no-session-persistence', '--strict-mcp-config', '--mcp-config', tools.mcpConfig, '--settings', JSON.stringify(tools.settings), '--name', LEAD, '--output-format', 'stream-json', '--verbose', '--max-turns', '8', prompt];
    const run = await runToEnd(bin, args, { cwd: join(team.base, 'project'), env }, 180_000);
    const events = run.stdout.split('\n').flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
    const blocks = events.flatMap((event) => (Array.isArray(event.message?.content) ? event.message.content : []));
    const callOf = (tool) => blocks.find((b) => b.type === 'tool_use' && b.name === `mcp__${server}__${tool}`);
    const resultOf = (tool) => blocks.find((b) => b.type === 'tool_result' && b.tool_use_id === callOf(tool)?.id);
    const textOf = (tool) => {
      const content = resultOf(tool)?.content;
      return typeof content === 'string' ? content : (content ?? []).map((c) => c.text ?? '').join('');
    };
    const started = events.find((e) => e.type === 'system' && e.subtype === 'init');
    const ended = events.find((e) => e.type === 'result');
    report(started?.mcp_servers?.some((s) => s.name === server && s.status === 'connected'), 'the server is connected', run.stderr.slice(-500));
    report(CLAUDE_TOOLS.every((tool) => started?.tools?.includes(`mcp__${server}__${tool}`)), 'the four tools are offered');
    for (const tool of CLAUDE_TOOLS) report(resultOf(tool) !== undefined && !resultOf(tool).is_error, `${tool} ran`, textOf(tool));
    report(ended?.permission_denials?.length === 0, 'no permission was asked in the default mode', JSON.stringify(ended?.permission_denials));
    const sent = callOf('send_message')?.input.text;
    report(textOf('send_message') === 'queued' && sent !== undefined && waiting(team, 'reviewer-01')[0] === sent, 'the message waits for the member as it was sent', textOf('send_message'));
    const [, noteFile] = /^Saved (.*\.md)\./.exec(textOf('write_note')) ?? [];
    report(noteFile?.startsWith(team.base) && readFileSync(noteFile, 'utf8').includes(NOTE), 'write_note saved the note of the lead', textOf('write_note'));
  } finally {
    rmSync(team.base, { recursive: true, force: true });
  }
}

/** An OpenAI-compatible model that asks for the three tools, one per turn, and keeps what it is sent. */
function fakeModel(requests) {
  return createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const sent = JSON.parse(body || '{}');
      requests.push(sent);
      const offered = (sent.tools ?? []).map((t) => t.function.name);
      const done = (sent.messages ?? []).filter((m) => m.role === 'tool').length;
      const name = offered.find((n) => TOOLS[done] !== undefined && n.endsWith(TOOLS[done]));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish) =>
        res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: sent.model, choices: [{ index: 0, delta, finish_reason: finish ?? null }], ...(finish ? { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } : {}) })}\n\n`);
      if (name) {
        const args = done === 0 ? { to: 'lead', text: TEXT } : {};
        chunk({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${done}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
        chunk({}, 'tool_calls');
      } else {
        chunk({ role: 'assistant', content: 'done' });
        chunk({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
}

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function checkOpencode(bin) {
  const version = versionOf(bin);
  if (!version) return skip(`opencode is not installed (${bin}); name it with --opencode`);
  // Which opencode rein runs is rein's to say, with the minimum: one it refuses has nothing to check.
  const { checkVersion } = await import('../dist/team/opencode/binary.js');
  try {
    checkVersion(bin, process.env);
  } catch (err) {
    return skip(err.message);
  }
  console.log(`\n${version}`);
  const team = madeUpTeam();
  const requests = [];
  const model = fakeModel(requests);
  const modelPort = await listen(model);
  const spare = createServer();
  const port = await listen(spare);
  spare.close();
  const home = join(team.base, 'home');
  mkdirSync(home);
  const config = {
    update: 'disable',
    share: 'disabled',
    default_agent: 'check',
    model: 'fake/m1',
    policies: [
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'fake', effect: 'allow' },
    ],
    providers: { fake: { name: 'Fake', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: `http://127.0.0.1:${modelPort}/v1`, apiKey: 'not-a-key' }, models: { m1: { name: 'M1', limit: { context: 128000, output: 8000 } } } } },
    agents: { check: { description: 'check', mode: 'primary', system: 'You check tools.', permissions: [{ action: '*', resource: '*', effect: 'allow' }] } },
    // Without `codemode: false` opencode hands the tools to its own code runner, not to the model. The member's name is
    // what says who sends on another program than Claude Code.
    mcp: { servers: { 'rein-team': { type: 'local', command: [process.execPath, SERVER, '--send'], environment: { ...team.env, REIN_TEAM_MEMBER: 'reviewer-01' }, codemode: false } } },
  };
  const password = 'check';
  const env = {
    PATH: `${join(team.base, 'bin')}${delimiter}/usr/bin${delimiter}/bin`,
    HOME: home,
    OPENCODE_DB: join(home, 'check.db'),
    OPENCODE_CONFIG_DIR: join(home, 'cfg'),
    OPENCODE_PASSWORD: password,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_FREE_MODELS: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  };
  const server = spawn(bin, ['serve', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: join(team.base, 'project'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  server.stdout.on('data', (data) => (said += data));
  server.stderr.on('data', (data) => (said += data));
  server.on('error', (err) => (said += err.message));
  const credential = Buffer.from(`opencode:${password}`).toString('base64');
  const api = (path, body) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Basic ${credential}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  try {
    let up = false;
    for (const end = Date.now() + 40_000; !up && Date.now() < end; await sleep(250)) up = await api('/api/info').then((r) => r.ok, () => false);
    if (!up) return report(false, 'the opencode server starts', said.slice(-500));
    await api('/api/session', { id: 'ses_check', title: 'check', agent: 'check', model: { providerID: 'fake', id: 'm1' }, location: { directory: join(team.base, 'project') } });
    await api('/api/session/ses_check/prompt', { text: 'Use the tools.' });
    // A title is asked for with no tools: the turn's own requests are the ones with them.
    const results = () => requests.findLast((r) => r.tools?.length)?.messages.filter((m) => m.role === 'tool') ?? [];
    for (const end = Date.now() + 60_000; results().length < TOOLS.length && Date.now() < end; ) await sleep(250);
    const offered = requests.flatMap((r) => (r.tools ?? []).map((t) => t.function.name));
    report(TOOLS.every((tool) => offered.some((name) => name.endsWith(tool))), 'the three tools are offered to the model', [...new Set(offered)].join(', '));
    const answered = results().map((m) => (typeof m.content === 'string' ? m.content : (m.content ?? []).map((c) => c.text ?? '').join('')));
    report(answered[0] === 'queued' && waiting(team, 'lead')[0] === TEXT, 'send_message puts the text for the lead as it was written', answered[0]);
    report(answered[1]?.includes(RUN), 'team_status answers', answered[1]);
    report(answered[2]?.includes('Board of the check'), 'read_board answers', answered[2]);
  } finally {
    const gone = new Promise((resolve) => server.once('close', resolve));
    if (server.kill()) await Promise.race([gone, sleep(5000)]);
    model.close();
    rmSync(team.base, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const at = args.indexOf('--opencode');
if (process.env.CI) {
  skip('this check is not run in CI: it uses a Claude account');
} else if (!existsSync(SERVER)) {
  skip('there is no build: run npm run build first');
} else {
  if (args.includes('--no-claude')) skip('the Claude Code part, by --no-claude');
  else await checkClaude();
  await checkOpencode(at < 0 ? 'opencode' : args[at + 1]);
}
console.log(`\n${failed} failed, ${notRun} not run`);
const unrun = notRun ? 2 : 0;
process.exit(failed ? 1 : unrun);
