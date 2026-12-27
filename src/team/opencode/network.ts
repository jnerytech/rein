/**
 * The network of one isolated member (ADR 0021, section 5, item 6): its isolation has its own `127.0.0.1` and nothing
 * else. Two socket files are all that pass it, each in a folder of its own under one folder outside: in `way` the
 * supervisor's proxy listens, which the member reaches through its relay; in `calls` the relay listens, and the
 * supervisor and opencode's screen reach the server through it.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Forward } from './relay.js';

/** Where the folders of the socket files are, inside. */
export const NETWORK_INSIDE = '/rein-net';
const WAY = 'way';
const CALLS = 'calls';
const SOCKET = 's';

/** An address of this machine or of its network that the user opened for the project's members. */
export interface Opened {
  host: string;
  port: number;
}

export interface MemberNetwork {
  /** The port of the opencode server, inside its network and inside the screen's. */
  port: number;
  /** Outside: the socket file the supervisor calls the server by. */
  calls: string;
  /** Outside: where the proxy listens. */
  way: string;
  /** Outside: the two folders, as the views show them. */
  folders: { way: string; calls: string };
  /** The relay of the server, which runs the member's commands, and the one of the screen. */
  forwards: { server: readonly Forward[]; screen: readonly Forward[] };
  /** `env` with every program that takes a proxy led to rein's. */
  environment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  /** Removes the folders. A rein killed outright (SIGKILL) runs nothing: its folders stay in `/tmp`, with their socket files, and so may the server of a check. */
  remove(): void;
}

/** A program on `127.0.0.1` or `localhost` uses no proxy: for one of these, opened, the relay listens on the same port. */
const LOCAL = new Set(['127.0.0.1', 'localhost']);

const SERVER_PORT = 4096;

function freeFrom(port: number, taken: ReadonlySet<number>): number {
  while (taken.has(port)) port++;
  return port;
}

/** `env` with `settings` added to what git reads from the environment, which wins over its files. */
export function gitSettings(env: NodeJS.ProcessEnv, settings: Record<string, string>): NodeJS.ProcessEnv {
  let count = Number(env.GIT_CONFIG_COUNT ?? 0);
  const result: NodeJS.ProcessEnv = { ...env };
  for (const [key, value] of Object.entries(settings)) {
    result[`GIT_CONFIG_KEY_${count}`] = key;
    result[`GIT_CONFIG_VALUE_${count}`] = value;
    count++;
  }
  result.GIT_CONFIG_COUNT = String(count);
  return result;
}

export function memberNetwork(opened: readonly Opened[]): MemberNetwork {
  // Under `/tmp`, as the channel: the name of a socket holds some hundred bytes.
  const folder = mkdtempSync('/tmp/rein-net-');
  chmodSync(folder, 0o700);
  const folders = { way: join(folder, WAY), calls: join(folder, CALLS) };
  for (const one of [folders.way, folders.calls]) mkdirSync(one, { mode: 0o700 });

  const local = opened.filter((one) => LOCAL.has(one.host));
  // Inside, every port but the opened ones is free.
  const taken = new Set(local.map((one) => one.port));
  const port = freeFrom(SERVER_PORT, taken);
  const proxyPort = freeFrom(port + 1, taken);
  const proxy = `http://127.0.0.1:${proxyPort}`;

  const way = { socket: `${NETWORK_INSIDE}/${WAY}/${SOCKET}` };
  const calls = { socket: `${NETWORK_INSIDE}/${CALLS}/${SOCKET}` };
  const ports = [...new Map(local.map((one) => [one.port, one])).values()];
  return {
    port,
    calls: join(folders.calls, SOCKET),
    way: join(folders.way, SOCKET),
    folders,
    forwards: {
      server: [{ from: { port: proxyPort }, to: way }, { from: calls, to: { port } }, ...ports.map((one) => ({ from: { port: one.port }, to: way, connect: `${one.host}:${one.port}` }))],
      screen: [{ from: { port }, to: calls }],
    },
    environment(env) {
      const local = '127.0.0.1,localhost,::1';
      const result: NodeJS.ProcessEnv = {
        ...env,
        HTTP_PROXY: proxy,
        HTTPS_PROXY: proxy,
        http_proxy: proxy,
        https_proxy: proxy,
        NO_PROXY: local,
        no_proxy: local,
        // `fetch` of Node takes the variables above only with this.
        NODE_USE_ENV_PROXY: '1',
        // npm reads a proxy of its settings files before the variables above, and these before the files.
        npm_config_proxy: proxy,
        npm_config_https_proxy: proxy,
        npm_config_noproxy: local,
      };
      for (const name of ['ALL_PROXY', 'all_proxy']) delete result[name];
      return gitSettings(result, { 'http.proxy': proxy });
    },
    remove: () => rmSync(folder, { recursive: true, force: true }),
  };
}
