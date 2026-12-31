/**
 * A lead that is to open again, in the person's terminal (ADR 0033, section 5): what waits for a yes is asked, the lead
 * is closed only after an answer, the idle members whose instructions changed restart, and the lead comes back with the
 * same conversation. The questions go to the person's terminal, before rein hands it to tmux (ADR 0027); where that
 * terminal is itself a tmux pane, a shell in tmux can type in it, as for rein's other questions.
 */
import { toldLang, recordedTexts, recordedLang } from '../menu-language.js';
import { markContextSeen, type UnseenContext, unseenContextChanges } from '../context-command.js';
import { checkText } from '../context-review.js';
import { shownOps } from '../context-view.js';
import { UsageError } from '../errors.js';
import { checkoutRoot } from '../locations.js';
import { askOnScreen, type Part, quoted, wrapped } from '../question-screen.js';
import { type MenuTexts } from '../menu-texts.js';
import { attention } from '../message.js';
import { askWaiting, hasDuePreference } from '../memory/start.js';
import type { PersonaCatalog } from '../personas.js';
import { saidIn } from '../say.js';
import { canAnswer, offerPlan, projectCatalog } from '../setup/offer.js';
import { hasPlan } from '../setup/plan.js';
import { escaped, hardChars, splitLines } from '../text-lines.js';
import { shownPath } from '../terminal.js';
import { checkOpencodeRefresh } from './add-opencode.js';
import { closingNotice, openLead } from './lead-open.js';
import { markReopened } from './lead-wait.js';
import { leadSessionId } from './lead-place.js';
import { openState } from './member-row.js';
import type { RestartFrom, TeamPorts } from './ports.js';
import { refreshMembers } from './refresh.js';
import { activeMembers, type TeamRun } from './registry.js';
import { catalogFor, personasOf } from './repo-only.js';
import { sessionResumeId, warnIfStalePrompt } from './session-args.js';
import { launchLead } from './start.js';

/** How long the closed lead has to end its conversation before it can be opened again. */
const CLOSE_TIMEOUT_MS = 10_000;
const CLOSE_POLL_MS = 100;

interface Asking {
  run: TeamRun;
  catalog: PersonaCatalog;
  texts: MenuTexts;
  ports: TeamPorts;
  occasion: RestartFrom['occasion'];
}

/** What came of one thing that waits: nothing did, a yes to load it, left for later, or an answer without which nothing restarts. */
type Answer = 'none' | 'yes' | 'later' | 'held' | 'cancel';

/** The draft of a setup a session left (section 4). */
async function askDraft({ run, catalog, texts }: Asking): Promise<Answer> {
  const reviewed = await offerPlan({ cwd: run.cwd, catalog, texts, keepTexts: toldLang(run.options), starts: false });
  if (reviewed.kind === 'none' || reviewed.kind === 'cancel') return reviewed.kind;
  if (reviewed.kind === 'applied') return 'yes';
  return reviewed.kind === 'stopped' ? 'held' : 'later';
}

/** The context files that are not as rein last saw them: the difference of each, then one answer for all. */
const unseenOf = ({ run, ports }: Pick<Asking, 'run' | 'ports'>): UnseenContext[] => unseenContextChanges(run.cwd, new Set(personasOf(run)), ports.env, run.options.repoOnly);

const readable = (line: string): string => (hardChars(line).length ? escaped(line) : line);

/** One changed file as the screen quotes it: whole when it is new or rein kept no copy, else what changes. */
function fileParts(file: UnseenContext, root: string, texts: MenuTexts): Part[] {
  const t = texts.restart;
  const path = shownPath(file.path, root);
  const { findings, ops } = checkText(file.before, file.now ?? '');
  const flags = new Set(findings.flags.map((flag) => flag.n));
  const whole = (text: string, sign: string) => splitLines(text).map((line, i) => ({ line: `${sign}${readable(line)}`, at: i + 1 }));
  let title = file.isNew ? t.added(path) : t.changed(path);
  let rows: { line: string; at?: number }[];
  if (file.now === undefined) {
    title = file.isUnreadable ? t.unreadable(path) : t.removed(path);
    rows = whole(file.before ?? '', '- ');
  } else if (file.before === undefined) rows = whole(file.now, '');
  else rows = shownOps(ops).map((op) => (op ? { line: `${op.t} ${readable(op.line)}`, ...(op.t === '-' ? {} : { at: op.at }) } : { line: '…' }));
  const marked = new Set(rows.flatMap(({ at }, i) => (file.now !== undefined && at !== undefined && flags.has(at) ? [i + 1] : [])));
  const isWhole = !file.isNew && file.now !== undefined && file.before === undefined;
  return [
    '',
    ...wrapped(title),
    ...(isWhole ? wrapped(t.whole) : []),
    ...(rows.length && rows.some(({ line }) => line.trim()) ? [{ lines: quoted(rows.map(({ line }) => line).join('\n'), texts.setup.empties, marked), above: title }] : []),
  ];
}

async function askContext(asking: Asking): Promise<Answer> {
  const { run, texts, ports } = asking;
  const changes = unseenOf(asking);
  if (!changes.length) return 'none';
  const t = texts.restart;
  const root = checkoutRoot(run.cwd);
  const answer = await askOnScreen<'load' | 'not'>({
    parts: [...wrapped(t.changedOutside), ...changes.flatMap((file) => fileParts(file, root, texts))],
    options: [{ value: 'load', label: t.load }, { value: 'not', label: t.notNow }],
    initialValue: 'not',
    keys: t.keys,
    about: 'restart',
  });
  if (answer === 'cancel') return 'cancel';
  if (answer !== 'load') return 'held';
  // What is marked as seen is what was shown: a shell may have written since.
  const texted = (list: UnseenContext[]): string => JSON.stringify(list.map((file) => [file.path, file.now ?? null]));
  if (texted(unseenOf(asking)) !== texted(changes)) {
    ports.out.show(attention(t.changedMeanwhile));
    return 'held';
  }
  markContextSeen(run.cwd, changes.map((file) => ({ layer: file.layer, name: file.name, lang: file.lang, text: file.now })), ports.env, (line) => ports.out.warn(line));
  return 'yes';
}

/** The preferences and the facts that wait (ADR 0026): all of them for a `/restart`, else the preferences that are due. */
const askMemory = ({ run, texts, ports, occasion }: Asking): Promise<Answer> => askWaiting(run.cwd, ports.env, texts.memory, occasion === 'asked');

/** What can wait for the person, asked in this order: one more is one more entry. */
const ASKERS: readonly ((asking: Asking) => Promise<Answer>)[] = [askDraft, askMemory, askContext];

/**
 * Whether to open the lead again, asked where nothing was approved. In a plain terminal the lead has closed already. `first`
 * is what Enter picks: to leave it, where opening it loads what got no yes.
 */
async function askOpenAgain({ texts }: Asking, isClosed: boolean, parts: string[], first: 'open' | 'stay'): Promise<'restart' | 'stay' | 'cancel'> {
  const t = texts.restart;
  const answer = await askOnScreen<'open' | 'stay'>({
    parts,
    options: [{ value: 'open', label: t.open, hint: t.openHint }, { value: 'stay', label: isClosed ? t.leaveClosed : t.goOn }],
    initialValue: first,
    keys: t.keys,
    about: 'restart',
  });
  if (answer === 'cancel') return 'cancel';
  return answer === 'open' ? 'restart' : 'stay';
}

/** `lead`: the lead opens again and no member restarts. */
type Verdict = 'restart' | 'lead' | 'stay' | 'cancel';

/** Everything that waits, asked, and what that says of the lead. */
async function askWhatWaits(asking: Asking, from: RestartFrom): Promise<Verdict> {
  const answers = new Set<Answer>();
  for (const ask of ASKERS) {
    const answer = await ask(asking);
    if (answer === 'cancel') return 'cancel';
    answers.add(answer);
  }
  const t = asking.texts.restart;
  const isClosed = from.hostId === undefined;
  if (answers.has('held')) {
    asking.ports.out.show(attention(t.held));
    if (!isClosed || from.occasion !== 'asked') return 'stay';
    // A closed lead has to come back somehow: the question says that it loads them, and no member restarts.
    const answer = await askOpenAgain(asking, isClosed, [...wrapped(t.again), ...wrapped(t.openLater), `  rein team resume ${asking.run.run}`], 'stay');
    return answer === 'restart' ? 'lead' : answer;
  }
  if (answers.has('yes')) return 'restart';
  if (from.occasion !== 'asked') return 'stay';
  // "Later" to all: a lead in tmux is only attached to again, and one that closed is opened again.
  if (answers.has('later')) return isClosed ? 'restart' : 'stay';
  return askOpenAgain(asking, isClosed, wrapped(t.nothing), 'open');
}

/** Waits until Claude Code has closed the lead's conversation. */
function waitUntilClosed(run: TeamRun, ports: TeamPorts): boolean {
  let waited = 0;
  while (ports.claude.liveState(run.lead.session) !== undefined) {
    if (waited >= CLOSE_TIMEOUT_MS) return false;
    ports.sleep(CLOSE_POLL_MS);
    waited += CLOSE_POLL_MS;
  }
  return true;
}

/** Restarts the idle members whose instructions changed, names the busy ones, and gives those that restarted. */
async function restartChanged(run: TeamRun, catalog: PersonaCatalog, texts: MenuTexts, ports: TeamPorts): Promise<string[]> {
  const isOld = (member: { session: string }): boolean => ports.sessions.isContextOutOfDate(run.run, member.session);
  const old = activeMembers(run).flatMap((member) => {
    const state = isOld(member) ? openState(run, member, ports) : undefined;
    return state === undefined ? [] : [{ member, isIdle: state === 'idle' || state === 'error' }];
  });
  const idle = old.filter((one) => one.isIdle).map((one) => one.member);
  if (idle.length) {
    const names = idle.map((member) => member.name);
    try {
      const programs = await checkOpencodeRefresh(run, names, {}, ports);
      refreshMembers(run, names, { programs }, catalog, ports);
    } catch (err) {
      // One that could not restart is said and stops nothing: the lead still comes back.
      if (!(err instanceof UsageError)) throw err;
      ports.out.show(attention(saidIn(err, texts)));
    }
  }
  const busy = old.filter((one) => !one.isIdle).map((one) => one.member.name);
  if (busy.length) {
    const t = texts.restart;
    ports.out.show({ mark: 'attention', title: t.busy(busy.join(', '), busy.length === 1), next: [{ say: t.later, commands: [`rein team refresh ${busy.join(' ')} --run ${run.run}`] }] });
  }
  return idle.filter((member) => !isOld(member)).map((member) => member.name);
}

/** Closes the lead, restarts who needs it, and opens the lead with the same conversation, in tmux where it was there. */
async function reopen({ run, catalog, texts, ports }: Asking, from: RestartFrom, withMembers: boolean): Promise<void> {
  const t = texts.restart;
  if (from.hostId !== undefined) {
    markReopened(run.run, ports);
    ports.host.stop(leadSessionId(run.run));
  }
  if (!waitUntilClosed(run, ports)) {
    ports.out.show({ mark: 'attention', title: t.notClosed, next: [{ say: t.tryAgain, commands: [`rein team resume ${run.run}`] }] });
    process.exitCode = 1;
    return;
  }
  let latest = ports.runs.read(run.run);
  if (latest.stoppedAt) return closingNotice(latest.run, recordedLang(latest.options), ports);
  // Asked again: a shell may have written since the answers, and no member loads what waits for one.
  const restarted = withMembers && !unseenOf({ run: latest, ports }).length ? await restartChanged(latest, catalog, texts, ports) : [];
  latest = ports.runs.read(run.run);
  const conversation = sessionResumeId(latest, latest.lead, ports);
  if (conversation !== undefined) warnIfStalePrompt(ports);
  ports.chdir(latest.cwd);
  launchLead(latest, catalog, conversation, { at: ports.now(), restarted, fresh: [] }, ports, from.hostId !== undefined);
}

/** Leaves the lead as it is: attached to again in tmux; where it closed, the terminal says how to come back. */
function stay(run: TeamRun, from: RestartFrom, isCancelled: boolean, ports: TeamPorts): void {
  if (isCancelled) process.exitCode = 130;
  if (from.hostId === undefined || isCancelled) return closingNotice(run.run, recordedLang(run.options), ports);
  const code = openLead({ run: run.run, hostId: from.hostId, lang: recordedLang(run.options) }, ports);
  if (code !== 0) process.exitCode = code;
}

/** Whether something waits for a person who can answer here: what an attach, or an `/exit`, asks before it goes on. */
export function restartWaits(id: string, what: 'draft' | 'all', ports: TeamPorts): boolean {
  if (!canAnswer(ports.env)) return false;
  try {
    const run = ports.runs.read(id);
    if (hasPlan({ cwd: run.cwd, env: ports.env })) return true;
    return what === 'all' && (unseenOf({ run, ports }).length > 0 || hasDuePreference(run.cwd, ports.env));
  } catch {
    // A run that is gone, or what cannot be looked at, stops nothing: the launch's own notices tell of it.
    return false;
  }
}

/** Asks what waits in the person's terminal and does what the answers say. */
export async function restartLead(from: RestartFrom, ports: TeamPorts): Promise<void> {
  const run = ports.runs.read(from.run);
  if (!canAnswer(ports.env)) return stay(run, from, false, ports);
  const texts = recordedTexts(run.options);
  const catalog = catalogFor(run, projectCatalog(run.cwd, ports.env));
  const asking: Asking = { run, catalog, texts, ports, occasion: from.occasion };
  const verdict = await askWhatWaits(asking, from);
  if (verdict === 'stay' || verdict === 'cancel') return stay(run, from, verdict === 'cancel', ports);
  // A plan may have written a persona: read again.
  await reopen({ ...asking, catalog: catalogFor(run, projectCatalog(run.cwd, ports.env)) }, from, verdict === 'restart');
}
