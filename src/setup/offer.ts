/** Where a setup that waits is shown by itself (ADR 0033, section 4): before a menu, `rein setup` and a team that comes back. */
import { insideSession } from '../connection.js';
import { RefusedError } from '../errors.js';
import { askOnScreen } from '../question-screen.js';
import { textsFor, type MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG } from '../options.js';
import { loadPersonas, projectPersonaDir, type PersonaCatalog } from '../personas.js';
import { privatePersonasOf } from '../project.js';
import { saidIn } from '../say.js';
import { RUN_ENV } from '../shared/run-record.js';
import { activeRuns } from '../team/active-runs.js';
import { showMessage } from '../terminal.js';
import { hasPlan, readPlan } from './plan.js';
import { type Reviewed, reviewPlan } from './review.js';

/** The personas of a project, read again after a plan wrote one. */
export const projectCatalog = (cwd: string, env: NodeJS.ProcessEnv = process.env): PersonaCatalog => loadPersonas(undefined, undefined, projectPersonaDir(cwd), privatePersonasOf(cwd, env));

/** Whether a person can answer here: never in a session, whatever it says of its terminal. */
export const canAnswer = (env: NodeJS.ProcessEnv = process.env): boolean => Boolean(process.stdin.isTTY && process.stdout.isTTY) && !insideSession(env) && !env[RUN_ENV];

/** Whether a team's language was told to rein, so the draft's `conversation` does not change its screens. */
export const toldLang = ({ lang, langChosen }: { lang: string; langChosen?: true }): boolean => langChosen === true || lang !== DEFAULT_LANG;

/** The texts of the conversation that drafted the setup waiting in the project of `cwd`; `texts` with none. For what is asked before the draft is shown. */
export function waitingTexts(cwd: string, catalog: PersonaCatalog, texts: MenuTexts, env: NodeJS.ProcessEnv = process.env): MenuTexts {
  try {
    const draft = hasPlan({ cwd, env }) ? readPlan({ cwd, env, catalog }) : undefined;
    const spoken = draft && 'plan' in draft ? draft.plan.conversation : undefined;
    return spoken === undefined ? texts : textsFor(spoken);
  } catch {
    // A draft rein does not read says nothing of a language; showing it says why.
    return texts;
  }
}

/** Shows the draft of the project of `cwd` when a person can answer; `none` with none. `keepTexts`: rein was told the language of `texts`. */
export async function offerPlan({ cwd, catalog, texts, starts, changes, keepTexts, stop }: { cwd: string; catalog: PersonaCatalog; texts: MenuTexts; starts: boolean; changes?: boolean; keepTexts?: boolean; stop?: (run: string) => Promise<void> }): Promise<Reviewed> {
  const { env } = process;
  if (!canAnswer(env)) return { kind: 'none' };
  try {
    if (!hasPlan({ cwd, env })) return { kind: 'none' };
    return await reviewPlan({ cwd, env, catalog }, { texts, keepTexts, starts, changes, stop, activeRuns, ask: askOnScreen, show: showMessage });
  } catch (err) {
    // A link in the place of the draft, say: it is told, and stops no command.
    if (!(err instanceof RefusedError)) throw err;
    showMessage({ mark: 'attention', title: saidIn(err, texts) });
    return { kind: 'none' };
  }
}
