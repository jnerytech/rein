/**
 * `rein read` with this terminal and this account (ADR 0031, ADR 0034): what the command and the menu both run. The account
 * is that of a session opened here: the person's own, or the project's profile.
 */
import { insideSession } from './connection.js';
import type { menuLanguage } from './menu-language.js';
import { runRead } from './read/command.js';
import type { TranslationPorts } from './read/translation.js';
import { cleanState } from './shared/quota.js';
import { watchStopKeys } from './stop-keys.js';
import { projectRuns } from './team/active-runs.js';
import { realPorts } from './team/ports.js';
import { printOut, printOver } from './terminal.js';
import { atTerminal } from './typed-input.js';

/** Whether a team of `runs` stopped at its usage limit. */
function overLimit(runs: readonly string[]): boolean {
  const { runs: records } = realPorts();
  return runs.some((id) => {
    try {
      return cleanState(records.read(id).quotaState)?.level === 'stopped';
    } catch {
      return false; // A record that is gone stops nothing.
    }
  });
}

function translationPorts(language: ReturnType<typeof menuLanguage>, runs: readonly string[]): TranslationPorts {
  return {
    connect: async () => {
      const [{ reviewerFor }, { soloProfile }] = await Promise.all([import('./memory/reviewer.js'), import('./solo-command.js')]);
      const profile = await soloProfile(undefined, [], 'default', language.texts);
      const close = profile?.close && (() => profile.close!());
      try {
        return { caller: reviewerFor(profile), ...(profile ? { origin: profile.origin.text } : {}), ...(close ? { close } : {}) };
      } catch (err) {
        await close?.();
        throw err;
      }
    },
    overLimit: () => overLimit(runs),
    ask: async (question) => (await import('./question-screen.js')).askOnScreen(question),
    keys: watchStopKeys,
    out: (line) => printOut(line),
    progress: printOver,
  };
}

export async function readCommand(language: ReturnType<typeof menuLanguage>, translate?: boolean): Promise<void> {
  const { env } = process;
  const cwd = process.cwd();
  const runs = projectRuns(cwd);
  // From a session or a script nobody can say yes, nor stop it.
  const answers = atTerminal() && !insideSession(env) && !env.CI;
  await runRead({ cwd, env, lang: language.lang, texts: language.texts, runs, translate, ...(answers ? { translation: translationPorts(language, runs) } : {}) });
}
