/**
 * A stand-in for `opencode` in tests (ADR 0021): `--version`, `serve` with the routes rein uses, the screen
 * (`--server <url> -s <id>`) and `auth login <provider> --server <url>`. No model and no network but 127.0.0.1. `FAKE_*` variables set how it misbehaves, and
 * `/test/*` lets a test drive what the server says.
 */
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [mode, ...rest] = process.argv.slice(2);
const env = process.env;
const log = (line) => env.FAKE_LOG && appendFileSync(env.FAKE_LOG, `${line}\n`);

const ROUTES = [
  ['get', '/api/info'],
  ['get', '/api/event'],
  ['get', '/api/model'],
  ['get', '/api/provider'],
  ['get', '/api/integration'],
  ['post', '/api/session'],
  ['get', '/api/session'],
  ['get', '/api/session/active'],
  ['get', '/api/session/{sessionID}'],
  ['patch', '/api/session/{sessionID}'],
  ['post', '/api/session/{sessionID}/agent'],
  ['post', '/api/session/{sessionID}/model'],
  ['post', '/api/session/{sessionID}/move'],
  ['get', '/api/session/{sessionID}/message'],
  ['get', '/api/session/{sessionID}/inbox'],
  ['get', '/api/session/{sessionID}/permission'],
  ['get', '/api/session/{sessionID}/form'],
  ['post', '/api/session/{sessionID}/prompt'],
  ['post', '/api/session/{sessionID}/interrupt'],
];

function serve() {
  const state = { sessions: {}, active: {}, messages: {}, inbox: {}, permissions: [], forms: [], models: [{ id: 'm1', providerID: 'fake', limit: { context: 128000 } }] };
  // The real list holds the key too: rein takes the address only.
  state.providers = [{ id: 'fake', settings: { baseURL: env.FAKE_BASE_URL ?? 'https://api.fake.example/v1', apiKey: 'sk-fake-never-shown' } }];
  // A login saved before, when a test sets the provider it is for.
  state.integrations = [{ id: 'fake', connections: [] }];
  if (env.FAKE_LOGGED_IN) state.integrations.push({ id: env.FAKE_LOGGED_IN, connections: [{ type: 'credential', id: 'cred_old' }] });
  const streams = new Set();
  // A session the server already has, as after a restart.
  if (env.FAKE_SESSION) state.sessions[JSON.parse(env.FAKE_SESSION).id] = JSON.parse(env.FAKE_SESSION);
  // Sessions beside the member's, as a database that others wrote holds them.
  for (const one of JSON.parse(env.FAKE_OTHERS ?? '[]')) state.sessions[one.id] = one;
  // Prompts it had accepted and not read, by session.
  if (env.FAKE_INBOX) state.inbox = JSON.parse(env.FAKE_INBOX);
  const emit = (event) => {
    for (const stream of streams) stream.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  const password = env.OPENCODE_PASSWORD;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const send = (status, value) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (req.headers.authorization !== `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`) return send(401, {});
      const url = new URL(req.url, 'http://x');
      const json = body ? JSON.parse(body) : undefined;
      const [, api, kind, id, sub] = url.pathname.split('/');
      if (url.pathname === '/openapi.json') {
        const paths = {};
        for (const [method, path] of ROUTES) if (path !== env.FAKE_NO_ROUTE) (paths[path] ??= {})[method] = {};
        return send(200, { openapi: '3.1.0', paths });
      }
      if (url.pathname === '/api/info') return send(200, { version: '2.6.7', pid: Number(env.FAKE_INFO_PID) || process.pid, urls: [], paths: {} });
      if (url.pathname === '/api/event') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ type: 'server.connected', data: {} })}\n\n`);
        streams.add(res);
        return res.on('close', () => streams.delete(res));
      }
      // What a test reads and drives: the state is patched, then the events are sent.
      if (url.pathname === '/test/state') return send(200, state);
      if (url.pathname === '/test/do') {
        Object.assign(state, json.state ?? {});
        for (const event of json.events ?? []) emit(event);
        if (json.drop) for (const stream of streams) stream.destroy();
        return send(200, {});
      }
      if (url.pathname === '/api/model') return state.noModels ? send(500, {}) : send(200, { data: state.models });
      if (url.pathname === '/api/provider') return send(200, { data: state.providers });
      if (url.pathname === '/api/integration') return send(200, { data: state.integrations });
      if (api !== 'api' || kind !== 'session') return send(404, {});
      if (id === undefined && req.method === 'POST') {
        const now = Date.now();
        state.sessions[json.id] ??= { ...json, cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: now, updated: now } };
        return send(200, { data: state.sessions[json.id] });
      }
      if (id === undefined) {
        log(`list ${JSON.stringify({ query: url.search })}`);
        return send(200, { data: Object.values(state.sessions), cursor: {} });
      }
      if (id === 'active') return send(200, { data: state.active });
      if (!state.sessions[id]) return send(404, { _tag: 'SessionNotFoundError' });
      // A change to a session, as the member or rein makes it: kept, and logged.
      if (req.method === 'PATCH' || ['agent', 'model', 'move'].includes(sub)) {
        log(`change ${JSON.stringify({ session: id, what: sub ?? 'patch', ...json })}`);
        // As the real one: a move wakes a prompt that waits, which then counts as a turn.
        if (sub === 'move' && state.inbox[id]?.length) {
          state.messages[id] = [...(state.messages[id] ?? []), ...state.inbox[id].splice(0)];
          state.active[id] = { type: 'running' };
          Object.assign(state.sessions[id].time, { busy: Date.now() });
        }
        Object.assign(state.sessions[id], sub === 'move' ? { location: json } : json);
        res.writeHead(204);
        return res.end();
      }
      if (sub === undefined) return send(200, { data: state.sessions[id] });
      if (sub === 'message') {
        const type = url.searchParams.get('type');
        const found = (state.messages[id] ?? []).filter((message) => !type || message.type === type);
        if (url.searchParams.get('order') !== 'asc') found.reverse();
        return send(200, { data: found.slice(0, Number(url.searchParams.get('limit') ?? found.length)), cursor: {} });
      }
      if (sub === 'inbox') return send(200, { data: state.inbox[id] ?? [] });
      if (sub === 'permission') return send(200, { data: state.permissions });
      if (sub === 'form') return send(200, { data: state.forms });
      if (sub === 'interrupt') {
        log(`interrupt ${JSON.stringify({ session: id })}`);
        const interrupted = Object.hasOwn(state.active, id);
        // A test sets this: a session that runs again, as one whose helper just ended.
        if (!state.wakesAgain) delete state.active[id];
        if (interrupted) state.sessions[id].outcome = 'interrupted';
        return send(200, { interrupted });
      }
      if (sub === 'prompt') {
        if (env.FAKE_DIE_AT_PROMPT) process.exit(1);
        log(`prompt ${JSON.stringify({ session: id, ...json })}`);
        // A test sets these: the server says no, or goes without a word.
        if (state.dropPrompt) return req.socket.destroy();
        if (state.promptReply) {
          res.writeHead(state.promptReply.status);
          return res.end(state.promptReply.body ?? '');
        }
        (state.messages[id] ??= []).push({ type: 'user', text: json.text });
        return send(200, { data: { id: `msg_${Date.now()}`, sessionID: id, type: 'user', payload: { text: json.text }, delivery: json.delivery ?? 'steer' } });
      }
      return send(404, {});
    });
  });
  if (env.FAKE_EXIT) {
    console.log(env.FAKE_EXIT);
    process.exit(1);
  }
  server.listen(Number(rest[rest.indexOf('--port') + 1]) || 0, '127.0.0.1', () => {
    log(`start ${process.pid} ${JSON.stringify({ args: process.argv.slice(2), config: env.OPENCODE_CONFIG_CONTENT, noProxy: env.NO_PROXY, run: env.REIN_TEAM_RUN, member: env.REIN_TEAM_MEMBER, ceiling: env.GIT_CEILING_DIRECTORIES })}`);
    if (env.FAKE_SILENT) return;
    console.log(`server listening on http://127.0.0.1:${server.address().port}`);
    log(`ready ${process.pid}`);
  });
  if (env.FAKE_STAY) process.on('SIGTERM', () => {});
}

async function screen() {
  const url = mode === '--server' ? rest[0] : undefined;
  const reply = await fetch(`${url}/api/info`, { headers: { authorization: `Basic ${Buffer.from(`opencode:${env.OPENCODE_PASSWORD}`).toString('base64')}` } });
  if (!reply.ok) process.exit(1);
  // The password comes by environment; a test takes it from here to drive the server.
  log(`screen ${process.pid} ${JSON.stringify({ args: process.argv.slice(2), password: env.OPENCODE_PASSWORD, cwd: process.cwd() })}`);
  // It stays until a test says it was closed.
  setInterval(async () => {
    const { existsSync } = await import('node:fs');
    if (env.FAKE_CLOSE && existsSync(env.FAKE_CLOSE)) process.exit(0);
  }, 20);
}

/** `auth login`: says what it was run with and, as a test sets it, saves a login in the server. It ends with 0 either way. */
async function login() {
  const [, provider, , url] = rest;
  const authorization = `Basic ${Buffer.from(`opencode:${env.OPENCODE_PASSWORD}`).toString('base64')}`;
  log(`login ${process.pid} ${JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), db: env.OPENCODE_DB, data: env.XDG_DATA_HOME, settings: env.OPENCODE_CONFIG_DIR, noProject: env.OPENCODE_DISABLE_PROJECT_CONFIG, token: env.GH_TOKEN ?? env.NPM_TOKEN })}`);
  if (env.FAKE_LOGIN_SAVES) await fetch(`${url}/test/do`, { method: 'POST', headers: { authorization }, body: JSON.stringify({ state: { integrations: [{ id: provider, connections: [{ type: 'credential', id: 'cred_new' }, { type: 'credential', id: 'cred_old' }] }] } }) });
}

if (mode === '--version') console.log(`opencode v${env.FAKE_VERSION ?? '2.6.7'}`);
else if (mode === 'serve') serve();
else if (mode === 'auth') await login();
else await screen();
