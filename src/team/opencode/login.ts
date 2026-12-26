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
import type { Api } from './api.js';
import { checkVersion, findOpencode } from './binary.js';
import { listed, projectStateDir, recordLogin } from './consent.js';
import { checkSettingsFolder, memberEnvironment, memberPolicies, screenFolder, settingsDir } from './guards.js';
import { canIsolate, isolationReasons, type Reason } from './isolation.js';
import { isolate } from './member-view.js';
import { startServer, type OpencodeServer } from './server.js';
import { textsFor } from './texts.js';

const PROVIDER = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface LoginOptions {
  cwd: string;
  provider: string;
  env: NodeJS.ProcessEnv;
  /** Whether a person is at a terminal. */
  terminal: boolean;
  lang?: string;
  say?: (line: string) => void;
  startMs?: number;
  /** Why this system cannot hide the user's logins whole, instead of looking. */
  reasons?: () => Reason[];
}

type Integration = { id?: unknown; connections?: { type?: unknown; id?: unknown }[] };

/** The ids of the logins the server's database holds for the provider, a key in the environment not among them. Nothing else is read. */
const saved = (one: Integration | undefined): string[] => (one?.connections ?? []).filter((connection) => connection.type === 'credential').map((connection) => String(connection.id));

export async function loginOpencode(options: LoginOptions): Promise<void> {
  const { cwd, provider, env: seen, lang } = options;
  const say = options.say ?? ((line: string) => console.error(line));
  const t = textsFor(lang);
  if (!options.terminal || insideSession(seen)) throw new RefusedError(t.loginNeedsTerminal(`rein opencode login ${plain(provider)}`));
  if (!PROVIDER.test(provider)) throw new RefusedError(t.badProvider(plain(provider)));
  checkSettingsFolder(settingsDir(seen), t);
  const guarded = memberEnvironment({ cwd, env: seen, lang, provider, folders: [] });
  const bin = findOpencode(guarded);
  checkVersion(bin, guarded);
  // Where this system can hide the user's logins, the login runs there too, and sees no project. Nothing of a model runs
  // here, so a system that cannot asks nothing.
  const screen = screenFolder(cwd, seen);
  const isolation = canIsolate((options.reasons ?? isolationReasons)())
    ? isolate({ env: guarded, seen, state: projectStateDir(cwd, seen), settings: settingsDir(seen), screen, bin, lang })
    : undefined;
  const env = { ...(isolation?.env ?? guarded), OPENCODE_CONFIG_CONTENT: JSON.stringify(memberPolicies(provider)) };
  const from = isolation ? screen : cwd;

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
    server = await startServer({
      bin,
      cwd: from,
      env,
      lockDir: join(reinStateDir(seen), 'opencode'),
      startMs: options.startMs,
      ...(isolation ? { wrap: (file: string, args: readonly string[]) => isolation.wrap(file, args, { cwd: from, detached: true }) } : {}),
    });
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
