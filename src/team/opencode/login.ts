/**
 * The login of a project's opencode members (ADR 0021, section 6): opencode's own login against a server started for it,
 * with the settings a member gets, so no plugin or setting of the repository runs while the key is typed. The person types
 * the key into opencode: rein never reads, copies or exports it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { RefusedError } from '../../args.js';
import { insideSession } from '../../connection.js';
import { plain } from '../../fs-util.js';
import { reinStateDir } from '../../locations.js';
import type { Api } from './api.js';
import { checkVersion, findOpencode } from './binary.js';
import { listed } from './consent.js';
import { checkSettingsFolder, memberEnvironment, memberPolicies, screenFolder, settingsDir } from './guards.js';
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
}

type Integration = { id?: unknown; connections?: { type?: unknown; id?: unknown }[] };

/** The ids of the logins the server's database holds for the provider, a key in the environment not among them. Nothing else is read. */
const saved = (one: Integration | undefined): string[] => (one?.connections ?? []).filter((connection) => connection.type === 'credential').map((connection) => String(connection.id));

/** What a server for a project's members is started with: a member's settings, and nothing of the repository's. */
export interface SettingsOptions {
  cwd: string;
  provider: string;
  env: NodeJS.ProcessEnv;
  lang?: string;
}

/** The environment and program of such a server, checked: the login and the consent each start one. */
export function memberProgramHere({ cwd, provider, env: seen, lang }: SettingsOptions): { bin: string; env: NodeJS.ProcessEnv; lockDir: string } {
  const t = textsFor(lang);
  if (!PROVIDER.test(provider)) throw new RefusedError(t.badProvider(plain(provider)));
  checkSettingsFolder(settingsDir(seen), t);
  const env = { ...memberEnvironment({ cwd, env: seen, lang, provider, folders: [] }), OPENCODE_CONFIG_CONTENT: JSON.stringify(memberPolicies(provider)) };
  const bin = findOpencode(env);
  checkVersion(bin, env);
  return { bin, env, lockDir: join(reinStateDir(seen), 'opencode') };
}

export async function loginOpencode(options: LoginOptions): Promise<void> {
  const { cwd, provider, env: seen, lang } = options;
  const say = options.say ?? ((line: string) => console.error(line));
  const t = textsFor(lang);
  if (!options.terminal || insideSession(seen)) throw new RefusedError(t.loginNeedsTerminal(`rein opencode login ${plain(provider)}`));
  const { bin, env, lockDir } = memberProgramHere({ cwd, provider, env: seen, lang });

  let server: OpencodeServer | undefined;
  let login: ChildProcess | undefined;
  let cancelled = false;
  // Ctrl+C reaches the login, which ends; before there is one it cancels. rein stays to end the server either way.
  const stay = (): void => {
    cancelled ||= login === undefined;
  };
  const end = (): void => {
    cancelled = true;
    login?.kill('SIGTERM');
  };
  process.on('SIGINT', stay);
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, end);
  try {
    server = await startServer({ bin, cwd, env, lockDir, startMs: options.startMs });
    const [known] = await listed<Integration>(server.api, '/api/integration', cwd, (one) => one.id === provider);
    const before = saved(known);
    if (cancelled) throw new RefusedError(t.loginFailed(provider));
    login = spawn(bin, ['auth', 'login', provider, '--server', server.url], { cwd: screenFolder(cwd, seen), env: server.env, stdio: 'inherit' });
    await new Promise<void>((resolve, reject) => {
      login!.once('exit', () => resolve());
      login!.once('error', reject);
    });
    // opencode ends with 0 whether it saved a login or not, and one saved before is still there.
    const added = await listed<Integration>(server.api, '/api/integration', cwd, (one) => one.id === provider && saved(one).some((id) => !before.includes(id)));
    if (added.length === 0) throw new RefusedError(t.loginFailed(provider));
  } finally {
    process.off('SIGINT', stay);
    for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.off(signal, end);
    const left = await server?.stop();
    if (left) say(`rein: ${left}`);
  }
}
