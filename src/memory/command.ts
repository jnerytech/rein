/**
 * `rein memory` (ADR 0026): asks the user about the preferences that wait (section 2), says how the project's memory is,
 * looks after it now or as by itself, takes one back, and puts rein's files in the repository or takes them out (section 4).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../locations.js';
import { MENU_TEXTS, type MenuTexts } from '../menu-texts.js';
import type { Message, Words } from '../message.js';
import { droppedOrigin, factRoot, listFacts, notesProblem, stateOf } from '../notes.js';
import { lookupProject, notesFolder, projectKeyDir } from '../project.js';
import { badLine, refused } from '../say.js';
import { REIN_DIR } from '../storage.js';
import { withPath } from '../terminal.js';
import { factsOf, reviewDir } from './accepted.js';
import { FACTS, filesOfFacts } from './facts.js';
import { startAsked } from './background.js';
import { costByMonth, countUndone, curatorFailure, leftFacts, MAX_ASKED, type NotRun, reviewCounts, runReview, setAutoReview, TRIGGER_COUNT, TRIGGER_DAYS, waitingFacts, wording, type ReviewOptions, consent, memoryChoice, turnedOff } from './auto.js';
import type { Plan } from './apply.js';
import { factsHeld, oldFiles } from './holds.js';
import { installMemory, type Left as LeftFile, type MemorySkip, setMemoryEverywhere, uninstallMemory } from './install.js';
import { staleFacts, staleWords, thisMachine, type Stale } from './checks.js';
import { historyState, isRead } from './history-record.js';
import { historyFigures } from './history-run.js';
import { listCandidates } from './inbox.js';
import type { Caller } from '../claude-call.js';
import { insideSession } from '../connection.js';
import { placeOf } from '../copies/place.js';
import { isReviewName, listReviews, undoReview } from './undo.js';
import { isKept, preferencesDir, takeBack } from './preferences.js';

const USAGE = 'Usage: rein memory [status | curate [--auto | --off | --on] [--all-projects] [--profile <name> | --no-env] | undo [<review>] | install [--all-projects] | uninstall [--all-projects]]';

/** What a review needs from who runs the command: the lock, and the account and profile to ask as. */
export interface CuratePorts {
  lock: ReviewOptions['lock'];
  /** `origin` is the address of the profile, when there is one; `close` stops what was started for the call, such as its translator. */
  reviewer: (profile: { name?: string; noEnv?: boolean }) => Promise<{ reviewer: Caller; origin?: string; close?: () => Promise<void> }>;
  /** The session that asks is of a team whose quota limit warns or stops. */
  overQuota?: boolean;
  /** A person reads what is printed here: without one, `--on` tells nobody about the conversations. */
  terminal?: boolean;
}

type Texts = MenuTexts['memory'];

interface Context {
  cwd: string;
  env: NodeJS.ProcessEnv;
  now: Date;
  texts: Texts;
}

/** The project's memory folder; it throws, as a problem of what `doing` does there, when rein does not use it. */
function memoryFolder({ cwd, env }: Context, doing: 'noteRead' | 'noteWrite'): string {
  const folder = notesFolder({ cwd, options: {} }, env);
  const problem = notesProblem(folder);
  if (problem) throw refused((t) => t.contextErrors[doing](folder, t.contextErrors.notesProblem[problem]));
  return folder;
}

/**
 * The facts that `rein project store` left outside the repository (ADR 0026, section 1): sessions read one folder, so
 * they load nowhere while it is another, and this is where the user still sees them.
 */
function leftOutside(folder: string, key: string, env: NodeJS.ProcessEnv): { count: number; folder: string } {
  const kept = join(projectKeyDir(key, env), 'memory');
  return { count: folder === kept ? 0 : filesOfFacts(join(kept, FACTS)).length, folder: join(kept, FACTS) };
}

/** What `status` says of the person's conversations. */
function conversations({ cwd, env, texts }: Context, key: string): string[] {
  const t = texts.status.conversations;
  const choice = memoryChoice(cwd, env);
  if (choice === 'off') return [];
  if (choice === 'without') return [t.without];
  if (historyState(key, env).told === undefined) return [t.notTold];
  const { others, over, unmarked } = historyFigures(key, env, lookupProject(cwd, env).root);
  return [t.read, others ? t.others(others) : '', over ? t.over(over) : '', unmarked ? t.unmarked(unmarked) : ''];
}

/** The facts whose check or paths rein cannot read, with what to do about each kind. */
function unreadable(folder: string, stale: ReadonlyMap<string, Stale>, t: Texts['status']['cannot']): string[] {
  const files = [...filesOfFacts(join(folder, FACTS)), ...filesOfFacts(folder).filter((file) => !stateOf(file.name))];
  const dropped = files.map(({ name, text }) => ({ name, ...droppedOrigin(text) }));
  const of = (cause: 'secret' | 'unread' | 'git'): string[] => [...stale].flatMap(([name, why]) => (why.code === 'unchecked' && why.cause === cause ? [name] : []));
  const toEdit = [
    [t.secret, of('secret')],
    [t.unread, of('unread')],
    [t.check, dropped.filter((one) => one.check).map((one) => one.name)],
    [t.paths, dropped.filter((one) => one.paths).map((one) => one.name)],
  ] as const;
  const lines = toEdit.flatMap(([say, names]) => (names.length ? [say(names)] : []));
  const git = of('git');
  return [...lines, lines.length ? t.edited : '', git.length ? t.git(git) : ''];
}

function status(context: Context): Message {
  const { cwd, env, now } = context;
  const t = context.texts.status;
  const folder = memoryFolder(context, 'noteRead');
  const { key } = lookupProject(cwd, env);
  // The notes with a subject from before there were reviews are facts until a review takes them as candidates.
  const facts = [...filesOfFacts(join(folder, FACTS)).map((fact) => fact.note), ...listFacts(folder)];
  const candidates = listCandidates(folder).length;
  const { reviews, known, undone } = reviewCounts(key, env);
  const costs = costByMonth(key, env).slice(0, 3);
  const noLook = curatorFailure(key, env);
  const outside = leftOutside(folder, key, env);
  const stale = staleFacts(facts, factRoot(folder, cwd), now);
  const unchecked = facts.filter((fact) => !fact.check).length;
  const held = factsOf(folder, key, env).waiting;
  // One with a key loads by no yes.
  const waits = waitingFacts(folder, key, env) + held.filter((one) => one.why !== 'key').length;
  return {
    title: t.title(facts.length, stale.size),
    rows: facts.flatMap((fact) => {
      const why = stale.get(fact.name);
      return why ? [{ cells: [fact.name, t.line(fact.source ?? t.unsourced, staleWords(why, t.why))] }] : [];
    }),
    text: [
      withPath(t.folder, folder),
      unchecked ? t.unchecked(unchecked) : '',
      ...unreadable(folder, stale, t.cannot),
      candidates ? t.candidates(candidates, leftFacts(folder, key, env).length) : '',
      held.length ? t.notLoaded(held.map((one) => (one.why === 'key' ? t.holdsKey(one.name) : one.name)).join(', ')) : '',
      reviews ? t.reviews(reviews, known, undone) : '',
      noLook ? t.noLook(noLook.day, noLook.why) : '',
      ...conversations(context, key),
      costs.length ? t.cost(costs) : '',
      outside.count ? withPath((path) => t.outside(outside.count, path), outside.folder) : '',
    ],
    next: [
      ...(waits ? [{ say: t.answer, commands: ['rein memory'] }] : []),
      ...(outside.count
        ? [
            { say: t.move, commands: ['rein project store repo'] },
            { say: t.readThere, commands: ['rein project store external'] },
          ]
        : []),
    ],
  };
}

/** Takes back a yes to a preference, which is the person's: from a session it would change what they decided. */
function undoPreference(name: string, key: string, { env, texts }: Context): Message {
  if (insideSession(env)) throw refused((t) => t.commandErrors.preferenceBySession(name));
  return texts.undo.preference(name, takeBack(preferencesDir(key, env), name).before);
}

function undo(named: string | undefined, context: Context): Message {
  const { cwd, env, texts } = context;
  const { root, key } = lookupProject(cwd, env);
  const folder = memoryFolder(context, 'noteWrite');
  if (named !== undefined && !isReviewName(named) && isKept(preferencesDir(key, env), named)) return undoPreference(named, key, context);
  const done = undoReview(folder, key, thisMachine(root), named, env);
  if (!done) {
    const ids = listReviews(key, env).filter((review) => !review.undone && review.changes.length).map((review) => review.id);
    throw refused((t) => (ids.length ? t.contextErrors.noReviewNamed(String(named), ids.join(', ')) : t.contextErrors.noReview));
  }
  const stay = done.left.join(', ');
  if (done.restored.length === 0) return texts.undo.nothing(done.id, stay);
  if (!done.person) countUndone(key, env);
  return texts.undo.done(done.id, done.restored.length, stay);
}

const asPath = (path: string): Words => withPath((shown) => shown, path);

/** The files rein left, each with why. */
const leftRows = (left: readonly LeftFile[], texts: Texts['install']): [Words, string][] => left.map(({ path, why }) => [asPath(path), texts.why[why]]);

function install({ cwd, env, texts: { install: t } }: Context): Message[] {
  const done = installMemory(cwd, { env, asked: true });
  if ('skipped' in done) throw refused((t) => t.contextErrors.notInstalled((t.contextErrors.memorySkip as Partial<Record<MemorySkip, string>>)[done.skipped] ?? done.skipped));
  const { hidden, written, tracked = [], left } = done;
  const unseen = written.filter((path) => !tracked.includes(path));
  return [...(unseen.length ? [t.written(unseen.map(asPath), hidden)] : []), ...(tracked.length ? [t.changed(tracked.map(asPath))] : []), ...(left.length ? [t.left(leftRows(left, t))] : []), ...(written.length || left.length ? [] : [t.there])];
}

function uninstall({ cwd, env, texts: { install: t } }: Context): Message[] {
  const { removed, left } = uninstallMemory(cwd, { env });
  const { root } = lookupProject(cwd, env);
  const facts = `${REIN_DIR}/memory`;
  const out = t.removed(removed.map(asPath));
  return [{ ...out, next: [...(git(root, 'ls-files', '--', facts) ? [{ say: t.tracked, commands: [`git rm -r --cached ${facts}`] }] : []), ...(out.next ?? [])] }, ...(left.length ? [t.stay(leftRows(left, t))] : [])];
}

/** `rein memory install` and `uninstall`, for this project or, with `--all-projects`, whether rein installs by itself at all. */
function inRepository(command: 'install' | 'uninstall', flags: readonly string[], context: Context): Message[] {
  if (!flags.length) return command === 'install' ? install(context) : uninstall(context);
  if (flags.length > 1 || flags[0] !== '--all-projects') throw badLine(USAGE);
  const on = command === 'install';
  setMemoryEverywhere(on, context.env);
  return [context.texts.install[on ? 'everywhere' : 'nowhere']()];
}

function switchAuto(on: boolean, everywhere: boolean, terminal: boolean, { cwd, env, now, texts }: Context): Message {
  // It would undo a person's `--off`, and says yes to a cost.
  if (on && insideSession(env)) throw refused((t) => t.commandErrors.curateOnBySession);
  const forgot = setAutoReview(on, cwd, env, everywhere, !insideSession(env));
  const off = turnedOff(cwd, env);
  if (!on) {
    // Off in every project too: `--on` alone would not turn it on here.
    const message = texts.curate.off(everywhere, !everywhere && off.everywhere);
    return forgot ? { ...message, text: [...(message.text ?? []), texts.curate.forgot] } : message;
  }
  // Their `--on` for one project is kept, and nothing runs while every project is off.
  if (off.everywhere) return texts.curate.offEverywhere();
  const message = everywhere && off.some ? texts.curate.onWhereNotOff(off.here) : texts.curate.on(everywhere);
  // Their `--on` is their yes to what the line says, where they read it: it is said in full the first time.
  if (terminal && consent(cwd, env, now)) {
    const line = texts.readsToo();
    return { ...message, text: [...(message.text ?? []), line.title!, ...(line.text ?? [])] };
  }
  return isRead(historyState(lookupProject(cwd, env).key, env)) ? { ...message, text: [...(message.text ?? []), texts.curate.reads] } : message;
}

function notRunWhy(why: Exclude<NotRun, 'notes'>, t: Texts['curate']['why']): string {
  if (why === 'few') return t.few(TRIGGER_COUNT, TRIGGER_DAYS);
  return why === 'often' ? t.often(MAX_ASKED) : t[why];
}

/** Why a run left a candidate for the person, in one sentence. */
function leftWhy({ why, code }: Plan['left'][number], { judge: { why: t }, curate }: Texts): string {
  switch (code?.code) {
    case 'said':
      return `${t.said} ${code.words}`;
    case 'known':
      return t.known(code.fact);
    case 'unchecked':
      return t.unchecked(code.file);
    case 'program':
      return t.program(code.program);
    case 'key':
    case 'personal':
    case 'long':
      return curate.left[code.code];
    case 'discard':
    case 'change':
    case 'silent':
    case 'unfit':
    case 'heard':
      return t[code.code];
    default:
      return why;
  }
}

async function curate(flags: readonly string[], context: Context, ports: CuratePorts): Promise<Message> {
  const { cwd, env, now, texts } = context;
  const everywhere = flags.includes('--all-projects');
  const noEnv = flags.includes('--no-env');
  const at = flags.indexOf('--profile');
  const name = at < 0 ? undefined : flags[at + 1];
  if (at >= 0 && (!name || name.startsWith('-'))) throw badLine(USAGE);
  const rest = flags.filter((flag, i) => flag !== '--all-projects' && flag !== '--no-env' && (at < 0 || (i !== at && i !== at + 1)));
  const [flag, ...extra] = rest;
  if (extra.length || (flag !== undefined && !['--auto', '--off', '--on', '--start'].includes(flag)) || (everywhere && flag !== '--off' && flag !== '--on')) throw badLine(USAGE);
  if (flag === '--off' || flag === '--on') {
    return switchAuto(flag === '--on', everywhere, ports.terminal === true, context);
  }
  // Of the panel's `/curate` alone, so the usage does not name it.
  if (flag === '--start') {
    const running = (): boolean => {
      const dir = reviewDir(lookupProject(cwd, env).key, env);
      mkdirSync(dir, { recursive: true });
      try {
        ports.lock(join(dir, 'review.lock'))();
        return false;
      } catch {
        return true;
      }
    };
    // The hub reads the word alone.
    return { title: startAsked(cwd, env, { profile: name, overQuota: ports.overQuota === true, running }, now) };
  }
  const auto = flag === '--auto';
  const folder = memoryFolder(context, 'noteRead');
  let close: (() => Promise<void>) | undefined;
  let origin: string | undefined;
  try {
    const result = await runReview({
      cwd, env, now, auto,
      lock: ports.lock,
      // Started only when there is something to send, after the run has said that it is due.
      reviewer: async () => {
        const started = await ports.reviewer({ ...(name ? { name } : {}), ...(noEnv ? { noEnv } : {}) });
        ({ close, origin } = started);
        return started.reviewer;
      },
      fixedPrice: (reviewer) => placeOf(reviewer, origin).kind === 'account',
      ...(ports.overQuota ? { overQuota: true } : {}),
    });
    // Its folder was looked at above.
    if (!result.ran) return texts.curate.notRun(result.why === 'notes' ? '' : notRunWhy(result.why, texts.curate.why));
    const message = wording(result.said, texts);
    // With nothing changed: whether the memory has anything, and where it goes.
    const unchanged = 'added' in result.said && !(result.said.added + result.said.replaced + result.said.changed + result.said.discarded);
    const held = unchanged ? factsHeld(cwd, env, texts.holds) : [];
    const waits = waitingFacts(folder, lookupProject(cwd, env).key, env);
    return {
      ...message,
      text: [...(message.text ?? []), ...held],
      rows: (result.plan?.left ?? []).map((one) => ({ cells: [one.id, leftWhy(one, texts)] })),
      next: [...(message.next ?? []), ...(waits ? [{ say: texts.toDecide(waits), commands: ['rein memory'] }] : [])],
    };
  } finally {
    await close?.();
  }
}

/** What `rein memory <argv>`, run in `cwd`, says. */
export function runMemory(argv: readonly string[], cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, now: Date = new Date(), { memory: texts }: MenuTexts = MENU_TEXTS.en): Message[] {
  const [command, ...rest] = argv;
  const context: Context = { cwd, env, now, texts };
  if (command === 'status' && !rest.length) return [status(context), ...oldFiles(cwd, env, texts)];
  if (command === 'undo' && rest.length <= 1 && !rest[0]?.startsWith('-')) return [undo(rest[0], context)];
  if (command === 'install' || command === 'uninstall') return inRepository(command, rest, context);
  throw badLine(USAGE);
}

/** `rein memory curate`, which waits for the call to the model. */
export function runMemoryCurate(argv: readonly string[], ports: CuratePorts, cwd: string = process.cwd(), env: NodeJS.ProcessEnv = process.env, now: Date = new Date(), { memory: texts }: MenuTexts = MENU_TEXTS.en): Promise<Message> {
  return curate(argv, { cwd, env, now, texts }, ports);
}
