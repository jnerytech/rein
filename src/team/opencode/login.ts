/**
 * The login of a project's opencode members (ADR 0021, section 6): opencode's own login against a server started for it,
 * with the settings a member gets, so no plugin or setting of the repository runs while the key is typed. The person types
 * the key into opencode: rein never reads, copies or exports it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { RefusedError } from '../../errors.js';
import { insideSession } from '../../connection.js';
import { plain } from '../../fs-util.js';
import { reinStateDir } from '../../locations.js';
import { checkVersion, findOpencode } from './binary.js';
import { listed, projectStateDir, recordLogin } from './consent.js';
import { checkSettingsFolder, memberEnvironment, memberPolicies, PROVIDER_NAME, screenFolder, settingsDir } from './guards.js';
import { canIsolate, isolationReasons, type Reason } from './isolation.js';
import { isolate, type Isolation, type IsolationRequest } from './member-view.js';
import { memberNetwork } from './network.js';
import { confined, startServer, type OpencodeServer } from './server.js';
import { textsFor } from './texts.js';

/** What a server for a project's members is started with: a member's settings, and nothing of the repository's. */
export interface SettingsOptions {
  cwd: string;
  provider: string;
  env: NodeJS.ProcessEnv;
  lang?: string;
  /** Why this system cannot hide the user's logins whole, instead of looking. */
  reasons?: () => Reason[];
}

export interface LoginOptions extends SettingsOptions {
  /** Whether a person is at a terminal. */
  terminal: boolean;
  say?: (line: string) => void;
  startMs?: number;
}

type Integration = { id?: unknown; connections?: { type?: unknown; id?: unknown }[] };

/** The ids of the logins the server's database holds for the provider, a key in the environment not among them. Nothing else is read. */
const saved = (one: Integration | undefined): string[] => (one?.connections ?? []).filter((connection) => connection.type === 'credential').map((connection) => String(connection.id));

export interface ServerHere {
  bin: string;
  /** The folder the server starts in, and is asked about. */
  from: string;
  /** The folder opencode's screen and its login start in. */
  screen: string;
  /** The view the login runs in; none for a server with no way out, which has one of its own for each start. */
  isolation?: Isolation;
  start(startMs?: number): Promise<OpencodeServer>;
}

/** The checks of opencode itself, which need no server: rein's settings folder for it, the program and its version. */
export function installedOpencode({ cwd, provider, env: seen, lang }: Pick<SettingsOptions, 'cwd' | 'provider' | 'env' | 'lang'>): { bin: string; guarded: NodeJS.ProcessEnv } {
  checkSettingsFolder(settingsDir(seen), textsFor(lang));
  const guarded = memberEnvironment({ cwd, env: seen, lang, provider, folders: [] });
  const bin = findOpencode(guarded);
  checkVersion(bin, guarded);
  return { bin, guarded };
}

/**
 * The program and the settings of such a server, checked: the login and the consent each start one. Where this system can
 * hide the user's logins, it runs there too, and sees no project. Nothing of a model runs here, so a system that cannot
 * asks nothing.
 *
 * `noWayOut`: for a server that is only asked what its settings say. In its isolation it gets a member's network with
 * nobody at the end of the way out, so that a turn left in its database could reach nothing (ADR 0021, step 2a).
 */
export function serverHere({ cwd, provider, env: seen, lang, reasons = isolationReasons }: SettingsOptions, { noWayOut = false } = {}): ServerHere {
  const t = textsFor(lang);
  if (!PROVIDER_NAME.test(provider)) throw new RefusedError(t.badProvider(plain(provider)));
  const { bin, guarded } = installedOpencode({ cwd, provider, env: seen, lang });
  const screen = screenFolder(cwd, seen);
  const isolates = canIsolate(reasons());
  const view = (network?: IsolationRequest['network']): Isolation => isolate({ env: guarded, seen, state: projectStateDir(cwd, seen), settings: settingsDir(seen), screen, bin, lang, network });
  const from = isolates ? screen : cwd;
  const startIn = (isolation: Isolation | undefined, startMs: number | undefined): Promise<OpencodeServer> =>
    startServer({
      bin,
      cwd: from,
      env: { ...(isolation?.env ?? guarded), OPENCODE_CONFIG_CONTENT: JSON.stringify(memberPolicies(provider)) },
      lockDir: join(reinStateDir(seen), 'opencode'),
      startMs,
      ...confined(isolation, from),
    });
  if (isolates && noWayOut) return { bin, from, screen, start: (startMs) => startWithNoWayOut((network) => startIn(view(network), startMs)) };
  const isolation = isolates ? view() : undefined;
  return { bin, from, screen, isolation, start: (startMs) => startIn(isolation, startMs) };
}

/** Starts a server in a network of its own, whose folder goes when the server ends or does not start. No proxy listens there. */
async function startWithNoWayOut(start: (network: NonNullable<IsolationRequest['network']>) => Promise<OpencodeServer>): Promise<OpencodeServer> {
  const network = memberNetwork([]);
  const remove = removedWithRein(network.remove);
  try {
    const server = await start({ ...network, serve: () => () => {} });
    return {
      ...server,
      stop: async () => {
        try {
          return await server.stop();
        } finally {
          remove();
        }
      },
    };
  } catch (err) {
    remove();
    throw err;
  }
}

/**
 * A signal, as of Ctrl+C, ends rein with nothing after it run: `remove` runs first, and the signal is then taken as it
 * would have been. Returns what runs it at the normal end.
 */
function removedWithRein(remove: () => void): () => void {
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  const done = (): void => {
    for (const signal of signals) process.off(signal, taken);
    remove();
  };
  const taken = (signal: NodeJS.Signals): void => {
    done();
    process.kill(process.pid, signal);
  };
  for (const signal of signals) process.on(signal, taken);
  return done;
}

export async function loginOpencode(options: LoginOptions): Promise<void> {
  const { cwd, provider, env: seen, lang } = options;
  const say = options.say ?? ((line: string) => console.error(line));
  const t = textsFor(lang);
  if (!options.terminal || insideSession(seen)) throw new RefusedError(t.loginNeedsTerminal(`rein opencode login ${plain(provider)}`));
  const { bin, from, screen, isolation, start } = serverHere(options);

  let server: OpencodeServer | undefined;
  let login: ChildProcess | undefined;
  let cancelled = false;
  // Ctrl+C reaches the login, which ends; before there is one it cancels. rein stays to end the server either way.
  const stay = (): void => {
    cancelled ||= login === undefined;
  };
  const end = (): void => {
    cancelled = true;
    // An isolation ignores the request to end, and takes what is inside with it when killed.
    login?.kill(isolation ? 'SIGKILL' : 'SIGTERM');
  };
  process.on('SIGINT', stay);
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, end);
  try {
    server = await start(options.startMs);
    const [known] = await listed<Integration>(server.api, '/api/integration', from, (one) => one.id === provider);
    const before = saved(known);
    if (cancelled) throw new RefusedError(t.loginFailed(provider));
    const typed = ['auth', 'login', provider, '--server', server.url];
    const command = isolation?.wrap(bin, typed, { cwd: screen, detached: false }) ?? { file: bin, args: typed };
    login = spawn(command.file, command.args, { cwd: screen, env: server.env, stdio: 'inherit' });
    await new Promise<void>((resolve, reject) => {
      login!.once('exit', () => resolve());
      login!.once('error', reject);
    });
    // opencode ends with 0 whether it saved a login or not, and one saved before is still there.
    const added = await listed<Integration>(server.api, '/api/integration', from, (one) => one.id === provider && saved(one).some((id) => !before.includes(id)));
    if (added.length === 0) throw new RefusedError(t.loginFailed(provider));
    recordLogin(cwd, provider, seen);
  } finally {
    process.off('SIGINT', stay);
    for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.off(signal, end);
    const left = await server?.stop();
    if (left) say(`rein: ${left}`);
  }
}
