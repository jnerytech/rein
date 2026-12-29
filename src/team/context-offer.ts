/**
 * The offers of a guided context session around a team's start and resume (ADR 0015, sections 3 and 5): the one for a
 * project with no context, and `resume --context`. The session itself is passed in, so a test runs these without Claude.
 */
import { normalizeLang } from '../lang.js';
import { comparable } from '../locations.js';
import { insideSession } from '../connection.js';
import { existsSync, realpathSync } from 'node:fs';
import { RefusedError } from '../errors.js';
import type { ContextSessionResult } from '../context-session.js';
import type { SessionEnd } from '../launch.js';
import { textsFor } from '../menu-texts.js';
import { complementNames, type PersonaCatalog } from '../personas.js';
import { setGitignore } from '../project-storage.js';
import { contextInUse, declineSetup, gitQuestionRoot, pendingSetup } from '../context-command.js';
import { saidIn } from '../say.js';
import { realPorts, type TeamPorts } from './ports.js';
import { refreshedMessage, restartMembers, type RestartOutcome, type Told } from './refresh.js';
import { activeMembers, type TeamRun } from './registry.js';
import { contextOutOfReach } from './repo-only.js';
import { planResume } from './resume.js';

export interface OfferDeps {
  catalog: PersonaCatalog;
  lang: string;
  /** The guided session for these names (`all` and personas), reviewed. */
  session: (names: string[]) => Promise<ContextSessionResult>;
  cwd?: string;
  /** The team that starts takes its context from the repository alone (ADR 0028). */
  repoOnly?: boolean;
  /** Throws away what the terminal holds unread before a question, so a key typed ahead cannot answer it. */
  drop?: () => Promise<void>;
}

/** `all`, then each built-in persona once: a persona of the user's own has no complement, its file is the persona (ADR 0017). */
function contextNames(personas: readonly string[]): string[] {
  const complements = complementNames();
  return ['all', ...new Set(personas.filter((name) => complements.has(name)))];
}

/** A session that did not end with 0, or was ended by a signal: the team does not start after it. */
function failed(end: SessionEnd): boolean {
  return 'signal' in end || end.code !== 0;
}

/** Records that the user does not want the setup offered here; a project that seems to have moved records nothing. */
function recordDecline(cwd: string, ports: TeamPorts): void {
  try {
    declineSetup(cwd, false, ports.env, () => {});
  } catch (err) {
    if (!(err instanceof RefusedError)) throw err;
  }
}

/**
 * Before a team starts in a project with no context: asks once, in a terminal, to set it up now (ADR 0015, section 3).
 * Yes asks the git question and runs the guided session for `all` and the team's personas, with its review. No, or a
 * session in which nothing is kept, records the decline. Returns how the session ended when the team must not start.
 */
export async function offerSetup(personas: readonly string[], deps: OfferDeps, ports: TeamPorts = realPorts()): Promise<SessionEnd | undefined> {
  const cwd = deps.cwd ?? process.cwd();
  const { env, ask, out } = ports;
  const words = textsFor(deps.lang);
  const t = words.contextOffer;
  // What would be written outside the repository, a team of --repo-only never reads.
  if (!ask || insideSession(env) || contextOutOfReach(deps.repoOnly, cwd, env) || !pendingSetup(cwd, complementNames(), env)) return undefined;
  const yes = async (question: string): Promise<boolean> => {
    await deps.drop?.();
    return ask(question, words.connection.answerHint, words.connection.yesAnswers);
  };
  // What a yes does, before the question that asks for it.
  out.info(t.about);
  if (!(await yes(t.setup))) {
    recordDecline(cwd, ports);
    out.info(t.declined);
    return undefined;
  }
  const root = gitQuestionRoot(cwd, env);
  if (root && (await yes(t.git))) {
    try {
      for (const line of setGitignore(root, false, { env, texts: words.storage })) out.info(line);
      out.info(t.gitDone);
    } catch (err) {
      if (!(err instanceof RefusedError)) throw err;
      out.warn(t.gitRefused(saidIn(err, words)));
    }
  }
  const { end } = await deps.session(contextNames(personas));
  if (failed(end)) {
    out.warn(t.sessionEnded);
    return end;
  }
  if (!contextInUse(cwd, complementNames(), env)) {
    recordDecline(cwd, ports);
    out.info(t.nothingKept);
  }
  return undefined;
}

/**
 * `rein team resume --context` and the menu's second choice: the guided session for the team's personas, its review, and
 * what the team does with what was kept (ADR 0015, section 5). Returns how the session ended when the team must not resume.
 */
export async function offerUpdate(run: TeamRun, deps: OfferDeps, ports: TeamPorts = realPorts()): Promise<SessionEnd | undefined> {
  const { ask, out } = ports;
  const words = textsFor(deps.lang);
  const t = words.contextOffer;
  if (!ask || insideSession(ports.env)) throw new RefusedError(t.needsTerminal);
  // The session writes the files of this folder, and the members it restarts are this run's.
  const here = deps.cwd ?? process.cwd();
  const real = (path: string): string => (existsSync(path) ? realpathSync(path) : path);
  if (comparable(real(run.cwd)) !== comparable(real(here))) throw new RefusedError(t.otherFolder(run.run, run.cwd));
  if (contextOutOfReach(run.options.repoOnly, run.cwd, ports.env)) {
    out.info(t.outOfReach(run.run));
    return undefined;
  }
  const { end, kept } = await deps.session(contextNames([run.lead.persona, ...activeMembers(run).map((m) => m.persona)]));
  if (failed(end)) {
    out.warn(t.sessionEnded);
    return end;
  }
  const names = [...new Set(kept.map((file) => file.name))];
  if (!names.length) {
    out.info(t.keptNothing(run.run));
    return undefined;
  }
  const decision = planResume(run, undefined, ports);
  const up = decision.members.filter((plan) => plan.action === 'keep').map((plan) => plan.member);
  await deps.drop?.();
  if (up.length && ask(t.restart, words.connection.answerHint, words.connection.yesAnswers)) {
    const told: Told[] = [];
    const report = (name: string, outcome: RestartOutcome): void => {
      if ('done' in outcome) told.push({ name, outcome });
      else out.warn(outcome.kind === 'busy' ? t.busy(name) : outcome.refused);
    };
    try {
      const rest = restartMembers(run.run, up, false, deps.catalog, report, ports);
      if (rest.length) out.warn(t.notTried(rest.join(', ')));
    } finally {
      if (told.length) out.show(refreshedMessage(run.run, told, textsFor(run.options.lang).refresh));
    }
  }
  if (decision.lead.action === 'alive') out.info(t.leadOpen);
  else if (!up.length) out.info(t.keptDown(new Intl.ListFormat(normalizeLang(deps.lang), { style: 'long', type: 'conjunction' }).format(names), run.run));
  return undefined;
}
