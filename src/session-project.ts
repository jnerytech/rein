/** What every session with a persona does to its project as it opens: the record, the memory's questions and its files. */
import { requireClaude } from './claude-bin.js';
import { openProject } from './context-command.js';
import { MenuCancelled } from './errors.js';
import type { ReviewAccount } from './memory/background.js';
import { installAtStart, sayOldSkills, startMemory } from './memory/start.js';
import { textsFor } from './menu-texts.js';
import { complementNames, type PersonaCatalog } from './personas.js';
import { RUN_ENV } from './shared/run-record.js';

/** What opening a session's project takes from the session and its terminal. */
export interface OpenedSession {
  env?: NodeJS.ProcessEnv;
  /** Whether someone can answer: by default, whether this is a terminal. */
  tty?: boolean;
  answer?: (message: string) => Promise<boolean>;
  /** What the session gives claude. */
  passthrough?: string[];
  account?: ReviewAccount;
  /** A session that only writes context or personas. */
  guided?: boolean;
  /** An isolated session (ADR 0028). */
  repoOnly?: boolean;
}

/**
 * `openProject` as a session opens from this terminal, in the session's language: it asks only when
 * someone can answer, which is never in a team's session. Then what the user is told and asked about the memory
 * (ADR 0026, section 2): `passthrough` is what the session gives claude. Then rein's memory files are installed in the
 * repository (section 4), but not for a `guided` session, which only writes context or personas. With no claude
 * installed it stops first, so nothing is asked or written for a session that cannot start.
 */
export async function openSessionProject(cwd: string, catalog: PersonaCatalog, lang: string, session: OpenedSession = {}): Promise<void> {
  const { env = process.env, tty = Boolean(process.stdin.isTTY && process.stdout.isTTY), answer, passthrough = [], account, guided = false, repoOnly } = session;
  requireClaude(env);
  const texts = textsFor(lang);
  const reply =
    answer ??
    (async (message: string) => {
      // The menus' question is loaded by the few starts that ask one.
      const [{ confirm }, { ask }] = await Promise.all([import('./clack.js'), import('./prompts.js')]);
      return ask(confirm({ message, active: texts.yes, inactive: texts.no }), texts);
    });
  await openProject(cwd, { personas: complementNames(), env, texts, confirm: tty && !env[RUN_ENV] ? reply : undefined, repoOnly });
  if (await startMemory(cwd, env, texts.memory, passthrough, undefined, account)) throw new MenuCancelled();
  if (!guided) installAtStart(cwd, env, texts.memory, passthrough);
  sayOldSkills(cwd, env, texts.memory, passthrough);
}
