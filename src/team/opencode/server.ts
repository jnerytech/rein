/**
 * The opencode server of one member (ADR 0021, sections 1 and 7): started on a free port of `127.0.0.1` with a password
 * that is kept in memory and given by environment, one server at a time under a lock of rein's, since two on a new or
 * just upgraded database crash. It is not detached: it stays in the pane's process group, so closing the tmux session,
 * or the death of the supervisor that leads it, hangs it up too. A supervisor killed with KILL where it does not lead a
 * terminal still leaves it running, and so may a server that ignores the hang-up: `endServer` clears it at the next start.
 * A server that runs where the user's logins cannot be seen (`jail.ts`) is kept by the outer process: its own pid is of
 * the inside, and killing the outer one ends all of it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError } from '../../errors.js';
import { plain } from '../../fs-util.js';
import { takeLock } from '../registry.js';
import { opencodeApi, ROUTES, type Api } from './api.js';
import type { Isolation } from './member-view.js';
import { endServer, systemProcesses, type ProcessPorts } from './process.js';
import { refused } from '../../say.js';

export interface ServerOptions {
  bin: string;
  cwd: string;
  /** What the guards give, and the member's settings in `OPENCODE_CONFIG_CONTENT`; the password is added here. */
  env: NodeJS.ProcessEnv;
  /** The folder of the lock that lets one server start at a time. */
  lockDir: string;
  /** How long the server has to answer. */
  startMs?: number;
  processes?: ProcessPorts;
  /** The command the server is run by, where it is not run as it is. */
  wrap?: Wrap;
  /** The port and socket file of a server in a network of its own. */
  reach?: { port: number; socket: string };
  /** Told the server's process as soon as there is one, before it answers. */
  onSpawn?(child: ChildProcess): void;
}

/** The command that runs `bin args`, when that is not the command itself. */
export type Wrap = (bin: string, args: readonly string[]) => { file: string; args: string[] };

/** How a server is started inside an isolation, where there is one. */
export function confined(isolation: Pick<Isolation, 'server' | 'wrap'> | undefined, cwd: string): Pick<ServerOptions, 'reach' | 'wrap'> {
  if (!isolation) return {};
  return {
    ...(isolation.server ? { reach: isolation.server } : {}),
    wrap: (file, args) => isolation.wrap(file, args, { cwd, detached: true }),
  };
}

export interface OpencodeServer {
  api: Api;
  port: number;
  /** The server's own pid, as it says it: a launcher in between would have another. Of a wrapped one, the outer pid. */
  pid: number;
  /** The environment of the server and its screen. */
  env: NodeJS.ProcessEnv;
  url: string;
  /** Settles when the server's process ends. */
  exited: Promise<void>;
  /** The last lines the server printed, safe to show. */
  output(): string;
  /** Ends the server: asked first, killed if it stays. Says which process was left alone, when one was. */
  stop(): Promise<string | undefined>;
}

const START_MS = 90_000;
const STOP_MS = 5_000;
const KEPT_OUTPUT = 4_000;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The loopback addresses added to the proxies' exceptions: the password of the server never goes to a proxy. */
function withoutProxy(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const listed = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').filter(Boolean);
  const all = [...new Set([...listed, '127.0.0.1', 'localhost'])].join(',');
  return { ...env, NO_PROXY: all, no_proxy: all };
}

/** `outer`: the child keeps an isolation, which ignores a request to end and takes all inside with it when killed. */
async function stopChild(child: ChildProcess, exited: Promise<void>, outer: boolean): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill(outer ? 'SIGKILL' : 'SIGTERM');
  const killer = setTimeout(() => child.kill('SIGKILL'), STOP_MS);
  try {
    await exited;
  } finally {
    clearTimeout(killer);
  }
}

/** The route paths the server describes, as `METHOD /path`. */
function describedRoutes(spec: unknown): Set<string> {
  const paths = (spec as { paths?: Record<string, Record<string, unknown>> } | null)?.paths ?? {};
  return new Set(Object.entries(paths).flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`)));
}

/** Throws when a route rein uses is gone from this version of opencode. */
export async function checkRoutes(api: Api): Promise<void> {
  const served = describedRoutes(await api.call('GET', '/openapi.json'));
  const gone = ROUTES.map(([method, path]) => `${method} ${path}`).filter((route) => !served.has(route));
  if (gone.length) throw refused((t) => t.teamErrors.routesGone(gone.join(', ')));
}

/** A start lock with no pid in it this long after it was made is left over. */
const LOCK_STALE_MS = 5_000;

/** Waits for the start lock. `takeLock` waits without giving up the thread, so here it only tries, and the wait is this one. */
async function startLock(lock: string, waitMs: number): Promise<() => void> {
  const busy = refused((t) => t.teamErrors.stillStarting(lock));
  for (const deadline = Date.now() + waitMs; ; await delay(200)) {
    try {
      return takeLock(lock, () => busy, { timeoutMs: 0, staleMs: LOCK_STALE_MS });
    } catch (err) {
      if (err !== busy || Date.now() >= deadline) throw err;
    }
  }
}

export async function startServer(opts: ServerOptions): Promise<OpencodeServer> {
  mkdirSync(opts.lockDir, { recursive: true, mode: 0o700 });
  const startMs = opts.startMs ?? START_MS;
  // Others may be starting before this one: each takes at most `startMs`.
  const release = await startLock(join(opts.lockDir, 'start.lock'), startMs * 4);
  try {
    return await bringUp(opts, startMs);
  } finally {
    release();
  }
}

async function bringUp(opts: ServerOptions, startMs: number): Promise<OpencodeServer> {
  const password = randomBytes(32).toString('base64url');
  const env = { ...withoutProxy(opts.env), OPENCODE_PASSWORD: password };
  // Port 0: the server takes a free one and says which. In a network of its own every port is free.
  const serve = ['serve', '--hostname', '127.0.0.1', '--port', String(opts.reach?.port ?? 0)];
  const command = opts.wrap?.(opts.bin, serve) ?? { file: opts.bin, args: serve };
  const child = spawn(command.file, command.args, { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  opts.onSpawn?.(child);
  let printed = '';
  let listening: (port: number) => void;
  const port = new Promise<number>((resolve) => (listening = resolve));
  const keep = (chunk: Buffer): void => {
    printed = (printed + chunk.toString('utf8')).slice(-KEPT_OUTPUT);
    const found = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(printed);
    if (found) listening(Number(found[1]));
  };
  // Read for as long as it runs: a full pipe would stop the server.
  child.stdout!.on('data', keep);
  child.stderr!.on('data', keep);
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('error', (err) => {
      printed += `\n${err.message}`;
      resolve();
    });
  });
  const output = (): string =>
    printed
      .trim()
      .split('\n')
      .slice(-15)
      .map((line) => plain(line))
      .join('\n');
  const failed = (why: 'serverEnded' | 'serverSlow'): RefusedError => {
    const said = output();
    const rest = said ? `\n${said}` : '';
    return refused((t) => t.teamErrors[why](rest));
  };

  try {
    const deadline = Date.now() + startMs;
    const ended = exited.then(() => {
      throw failed('serverEnded');
    });
    ended.catch(() => {});
    const within = async <T>(work: Promise<T>): Promise<T> => {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(failed('serverSlow')), Math.max(0, deadline - Date.now()));
      });
      try {
        return await Promise.race([work, ended, late]);
      } finally {
        clearTimeout(timer);
      }
    };
    const at = await within(port);
    const api = opencodeApi(opts.reach ?? at, password);
    // It listens before it can answer (503 while it makes its database).
    let info: { pid?: unknown } | undefined;
    while (!info) {
      try {
        info = (await within(api.call('GET', '/api/info'))) as { pid?: unknown };
      } catch (err) {
        if (err instanceof RefusedError) throw err;
        await within(delay(200));
      }
    }
    await within(checkRoutes(api));
    const said = typeof info.pid === 'number' && Number.isInteger(info.pid) && info.pid > 1 ? info.pid : undefined;
    // What a wrapped server says of itself is a number of the inside, where rein signals nothing.
    const pid = opts.wrap || said === undefined ? child.pid! : said;
    const processes = opts.processes ?? systemProcesses();
    const start = pid === child.pid ? undefined : processes.startOf(pid);
    const stop = async (): Promise<string | undefined> => {
      // A launcher that does not become the server leaves it running under another pid. That number is only what the
      // server says of itself, so it is checked like a server left behind, while it still listens.
      const left = pid === child.pid ? undefined : await endServer({ pid, start, port: at }, processes);
      await stopChild(child, exited, opts.wrap !== undefined);
      return left?.kept;
    };
    return { api, port: at, pid, env, url: `http://127.0.0.1:${at}`, exited, output, stop };
  } catch (err) {
    await stopChild(child, exited, opts.wrap !== undefined);
    throw err;
  }
}
