/**
 * The person's yes to a setup that a session drafted (ADR 0033, section 4), in their terminal and never in a session. Any
 * session with a shell can write the draft, so it is read once, checked whole again, and quoted: no line of it can pass for
 * one of rein's. What gives power or reach is said right above the answers, in rein's own words.
 */
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { answerLanguage } from '../answer-language.js';
import { saidOf } from '../bring-command.js';
import { filesOf, personalOf } from '../bring-draft.js';
import { shownAs, whenOf } from '../guard-names.js';
import { askBeforeLines, checkText, personaLines } from '../context-review.js';
import { shownOps } from '../context-view.js';
import { UsageError } from '../errors.js';
import { tildePath } from '../file-place.js';
import { plain } from '../fs-util.js';
import type { Message } from '../message.js';
import { matchLang } from '../lang.js';
import { skillsNeedAsking } from '../memory/install.js';
import { keepScreens, keptScreens, LANG_LABELS } from '../menu-language.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from '../menu-texts.js';
import { DEFAULT_LANG, DEFAULT_TIER } from '../options.js';
import { resolveVariant } from '../personas.js';
import { quoted, wrapped, type Part, type Question } from '../question-screen.js';
import { saidIn } from '../say.js';
import { shown } from '../project.js';
import { whyNotIsolated } from '../isolation.js';
import { repoOnlySession } from '../repo-only.js';
import { checkoutRoot } from '../locations.js';
import { QUOTA_WINDOWS } from '../shared/quota.js';
import { DEFAULT_DYNAMIC_MAX } from '../team/definition.js';
import { escaped, hardChars, type Op, splitLines } from '../text-lines.js';
import { type Applied, type ApplyPorts, applyPlan, changedSince, type PlannedFile, type Preview, previewPlan } from './apply.js';
import type { Bringing } from './bring.js';
import { type Committed, commitFiles } from './commit.js';
import { deletePlan, type PlannedSession, type PlannedTeam, type PlanWorld, readPlan, type SetupPlan } from './plan.js';

type Texts = MenuTexts['setup'];

export interface ReviewPorts extends ApplyPorts {
  ask: <T extends string>(question: Question<T>) => Promise<T | 'leave' | 'cancel'>;
  show: (message: Message) => void;
  /** rein was told the language of `texts`: the draft's `conversation` does not change it. */
  keepTexts?: boolean;
  /** Whether what the plan starts is started after a yes: not where a team is coming back already. */
  starts: boolean;
  /** Whether "Change it with Claude" is offered: where rein opened the conversation that made the plan, and can go back to it. */
  changes?: boolean;
}

/** What came of the draft. `applied` has what the plan starts; after `stopped`, nothing is to be started. */
export type Reviewed = { kind: 'none' | 'later' | 'change' | 'deleted' | 'stopped' | 'cancel' } | { kind: 'applied'; plan: SetupPlan };

const ROUNDS = 3;

// ---- What the plan says, in rein's words ----

type Lines<T> = { [K in keyof Required<T>]: (value: T[K]) => string };

/** One line for each field of a team; a field with none does not compile. */
const teamLines = (t: Texts, texts: MenuTexts): Lines<Omit<PlannedTeam, 'members'>> => ({
  dynamic: (dynamic) => (dynamic ? t.recruits(dynamic.max ?? DEFAULT_DYNAMIC_MAX) : t.noRecruits),
  lang: (lang) => answerLanguage(texts, lang),
  tier: (tier) => tier ?? t.byDefault(DEFAULT_TIER),
  permission: (mode) => permissionLine(mode!, texts),
  worktrees: (own = true) => (own ? t.ownFolders : t.sameFolder),
  quota: (quota) => QUOTA_WINDOWS.flatMap((window) => (quota?.limits?.[window] === undefined ? [] : [t.limit(window, quota.limits[window])])).join(` ${t.and} `) || t.noLimit,
});

const sessionLines = (t: Texts, texts: MenuTexts): Lines<PlannedSession> => ({
  persona: (persona) => persona ?? t.noPersona,
  permission: (mode) => permissionLine(mode, texts),
  model: (model) => model ?? t.unset,
  effort: (effort) => effort ?? t.unset,
});

const permissionLine = (mode: PlannedSession['permission'], texts: MenuTexts): string => `${mode}: ${texts.session.permissionHints[mode]}`;

/** No plan decides it (ADR 0036, section 2): the project's choice and the folder do. */
const startsIsolated = ({ cwd, env }: PlanWorld): boolean => whyNotIsolated({ cwd, env }) === undefined;
const isolation = (t: Texts, world: PlanWorld): string => (startsIsolated(world) ? t.isolated : t.notIsolated);

/** The lines of the plan, name and value. */
function fieldLines({ plan, place, specs }: Preview, t: Texts, texts: MenuTexts, world: PlanWorld): string[] {
  const rows: [string, string][] = [];
  const { fields } = t;
  if (plan.team) {
    const { name, def } = plan.team;
    const line = teamLines(t, texts);
    rows.push(
      [fields.team, `${name}: ${def.members.map((member) => member.persona).join(', ') || '-'}`],
      [fields.recruit, line.dynamic(def.dynamic)],
      [fields.lang, line.lang(def.lang)],
      [fields.tier, line.tier(def.tier)],
      [fields.permission, line.permission(def.permission)],
      [fields.worktrees, line.worktrees(def.worktrees)],
      [fields.isolated, isolation(t, world)],
      [fields.limit, line.quota(def.quota)],
    );
  }
  if (plan.single) {
    const line = sessionLines(t, texts);
    const { persona, permission, model, effort } = plan.single;
    rows.push(
      [fields.session, line.persona(persona)],
      [fields.lang, answerLanguage(texts, plan.lang)],
      [fields.permission, line.permission(permission)],
      [fields.isolated, isolation(t, world)],
      [fields.model, line.model(model)],
      [fields.effort, line.effort(effort)],
    );
  }
  // Always, also when the plan changes nothing there: where the files are is what a person misses.
  let inSpecs = '';
  if (specs !== undefined) inSpecs = specs ? `; ${t.specsIn}` : `; ${t.specsOut}`;
  rows.push([fields.files, `${t.place[place.outcome]}: ${tildePath(place.path, homedir())}${inSpecs}`]);
  const wide = Math.max(0, ...rows.map(([name]) => name.length)) + 3;
  const exposes = place.outcome === 'git' ? wrapped(t.exposes) : [];
  return [...rows.flatMap(([name, value]) => wrapped(`${name.padEnd(wide)}${value}`)), ...exposes];
}

/** The personas the plan starts whose text, in the language of its sessions, is the repository's: whoever wrote it decides what they do. */
function repositoryPersonas({ team, single, lang = DEFAULT_LANG }: SetupPlan, catalog: PlanWorld['catalog']): string[] {
  const names = new Set([...(team?.def.members ?? []).map((member) => member.persona), ...(single?.persona ? [single.persona] : [])]);
  return [...names].filter((name) => {
    const persona = catalog.get(name);
    return persona !== undefined && resolveVariant(persona, lang).variant.source === 'project';
  });
}

/** The person's guards that do not work in an isolated team, named as the start of such a team does. */
function brokenGuards({ cwd, env }: PlanWorld, texts: MenuTexts): string | undefined {
  try {
    return repoOnlySession(cwd, env).brokenGuards(texts);
  } catch (err) {
    // A folder or a rule that such a team cannot start with: the start says it, and starts nothing.
    if (!(err instanceof UsageError)) throw err;
    return undefined;
  }
}

/** One thing the yes brings, as rein says it, then the model's reason and, for everyone, the text that goes. */
function bringingLines(one: Bringing, t: Texts, texts: MenuTexts, cwd: string): string[] {
  const { thing } = one;
  const from = thing.from ? [t.bring.from(plain(tildePath(thing.from, homedir())))] : [];
  const said = [whenOf(texts, [thing.name]), saidOf(thing, texts, false)].filter(Boolean).join('; ');
  const lines = [...indented('  ', [`${thing.kind} ${plain(shownAs(thing))}: ${said}`, ...from].join(', '))];
  if (one.for === 'everyone' && one.to !== undefined) lines.push(...indented('    ', t.bring.everyone(pathOf(one.to, cwd))));
  if (one.dropped.length) lines.push(...indented('    ', texts.bring.draft.dropped(one.dropped.map(plain).join(', '))));
  if (one.left?.length) lines.push(...indented('    ', texts.bring.draft.left(one.left.map(plain).join(', '))));
  const personal = personalOf({ personal: one.personal ?? [] }, texts);
  if (personal.length) lines.push(...indented('    ', texts.bring.draft.personal), ...personal.map((line) => `  ${line}`));
  if (one.why) lines.push(...indented('    ', t.bring.claudeSays(readable(plain(one.why)))));
  // All of it: this screen prints above the question what does not fit.
  if (one.text !== undefined) lines.push(...[...filesOf({ files: one.files ?? [] }, texts.bring.draft), ...quoted(one.text, t.empties)].map((line) => `  ${line}`), ...indented('    ', texts.bring.draft.looksOnly));
  return lines;
}

const indented = (margin: string, text: string): string[] => wrapped(text).map((line) => `${margin}${line}`);

/** What of the person's own comes in, the guards apart. */
function bringLines({ bring }: Preview, t: Texts, texts: MenuTexts, cwd: string): string[] {
  if (!bring) return [];
  const group = (title: string, entries: readonly Bringing[]): string[] => (entries.length ? ['', ...wrapped(title), ...entries.flatMap((one) => bringingLines(one, t, texts, cwd))] : []);
  const guards = bring.entries.filter((one) => one.thing.isGuard);
  return [
    ...group(t.bring.guards, guards),
    ...group(t.bring.also, bring.entries.filter((one) => !one.thing.isGuard)),
    ...(bring.entries.length ? [] : ['', ...wrapped(t.bring.nothing)]),
    ...(bring.isAnswer ? wrapped(t.bring.answers) : []),
  ];
}

/** What of it gives reach: what stops protecting, what passes, and what others get. */
function bringPower({ bring }: Preview, t: Texts, texts: MenuTexts, cwd: string): string[] {
  if (!bring) return [];
  const passes = bring.variables.length && bring.entries.some(({ kind }) => kind === 'hook' || kind === 'plugin');
  const shared = bring.entries.flatMap(({ for: who, to }) => (who === 'everyone' && to !== undefined ? [pathOf(to, cwd)] : []));
  return [
    // By when it runs too, since the same script may come in for another moment.
    ...bring.leftGuards.map((guard) => {
      const when = whenOf(texts, [guard.name]);
      const at = when ? ` (${when})` : '';
      return t.bring.leftGuard(`${guard.kind} ${plain(shownAs(guard))}${at}`);
    }),
    ...(passes ? [t.bring.variables(bring.variables.map(plain).join(', '))] : []),
    ...(shared.length ? [t.bring.inRepository(shared.join(', '))] : []),
  ];
}

/** The most rows of named files and lines that the question itself holds: more would push its answers off a small terminal. */
const MAX_NAMED_ROWS = 8;
/** The rows a terminal gives the rest of the question and its answers, the commit's apart. */
const QUESTION_ROWS = 16;

/** What git gets, and what of it the person had better know of: each file and line by name. */
function namedLines({ seen, kept, personal, outside, commit }: Preview, texts: MenuTexts, cwd: string): string[] {
  const t = texts.setup;
  const heldAt = ({ from, line }: Preview['kept'][number]): string => {
    const at = line ? `:${line}` : '';
    return `${pathOf(from, cwd)}${at}`;
  };
  const lines = [
    ...(kept.length ? [`${texts.storage.unfitStays} ${kept.map(heldAt).join(', ')}`] : []),
    ...(seen.length ? [t.gitSees(seen.length, seen.map((path) => pathOf(path, cwd)).join(', '))] : []),
    ...personal.map(({ path, line, what }) => t.personalAt(pathOf(path, cwd), line, what)),
    ...outside.same.map(({ name, lines: at, from }) => t.sameOutside(name, listOf(at, t.and), at.length > 1, from)),
    ...outside.unread.map((path) => t.outsideUnread(path)),
    ...(outside.hasTexts ? [t.otherWords] : []),
    ...(commit && 'why' in commit ? [t.noCommit[commit.why]] : []),
    ...(commit && 'out' in commit && commit.out.length ? [t.outOfCommit(commit.out.map((path) => pathOf(path, cwd)).join(', '))] : []),
  ];
  return lines.flatMap((line) => wrapped(`! ${line}`));
}

/** What the question says of the named lines: all of them, or that they are above. `taken`: the rows of what gives power. */
function namedInQuestion(preview: Preview, texts: MenuTexts, cwd: string, taken: number): { inBody: string[]; inQuestion: string[] } {
  const named = namedLines(preview, texts, cwd);
  const answers = preview.commit && 'files' in preview.commit ? 2 : 0;
  const room = (process.stderr.rows || 24) - QUESTION_ROWS - answers - taken;
  // Two rows are what the short line takes.
  if (named.length <= Math.max(2, Math.min(MAX_NAMED_ROWS, room))) return { inBody: [], inQuestion: named };
  return { inBody: ['', ...named], inQuestion: wrapped(`! ${texts.setup.namedAbove(preview.seen.length)}`) };
}

const listOf = (numbers: readonly number[], and: string): string => (numbers.length < 2 ? String(numbers[0]) : `${numbers.slice(0, -1).join(', ')} ${and} ${numbers.at(-1)}`);

/** What raises power or reach, whatever the model told the person before. */
function powerLines(preview: Preview, texts: MenuTexts, world: PlanWorld): string[] {
  const { plan, team, storage, stops } = preview;
  const { cwd, catalog } = world;
  const t = texts.setup;
  const lines: string[] = [];
  if (stops.length) lines.push(t.stops(stops.join(', '), stops.map((run) => `rein team resume ${run}`).join(', '), stops.length));
  const mode = plan.team?.def.permission ?? plan.single?.permission;
  const acts = mode && t.power[mode]?.(plan.team !== undefined);
  if (acts) lines.push(acts);
  const theirs = repositoryPersonas(plan, catalog);
  if (theirs.length) lines.push(t.ofRepository(theirs.join(', '), theirs.length));
  if (plan.team && startsIsolated(world)) {
    // That the rest stays out is the usual case, and in the lines above.
    const broken = brokenGuards(world, texts);
    if (broken !== undefined) lines.push(texts.repoOnly.teamFound(broken));
  }
  if (plan.team && !plan.team.def.quota) lines.push(t.unlimited);
  if (plan.team?.def.dynamic) lines.push(t.addsMembers(plan.team.def.dynamic.max ?? DEFAULT_DYNAMIC_MAX));
  if (team?.before !== undefined) lines.push(t.replacesTeam(pathOf(team.path, cwd)));
  if (team?.stays) lines.push(t.teamStays(tildePath(team.stays, homedir())));
  if (storage?.moves.length) lines.push(t.moves(storage.moves.length));
  return [...bringPower(preview, t, texts, cwd), ...lines].flatMap((line) => wrapped(`! ${line}`));
}

const pathOf = (path: string, cwd: string): string => shown(checkoutRoot(cwd), path);

// ---- The texts of the plan ----

/** A line as the screen quotes it; one with a character that does not show has it written out. */
const readable = (line: string): string => (hardChars(line).length ? escaped(line) : line);

/** A line of a change, with its number in the new text when it is in it. */
function changeRow(op: Op | undefined): { line: string; at?: number } {
  if (!op) return { line: '…' };
  const line = `${op.t} ${readable(op.line)}`;
  return op.t === '-' ? { line } : { line, at: op.at };
}

/** How rein reads a persona the plan writes, and what it asks first. */
function personaScreen({ text, before, name }: PlannedFile, texts: MenuTexts): string[] {
  const { contextReview } = texts;
  const asks = askBeforeLines(text, name, contextReview, (line) => wrapped(readable(line)).map((one) => `  ${one}`), wrapped);
  return [...personaLines(text, before, contextReview).flatMap((line) => wrapped(line)), ...asks];
}

/** The text of a file, quoted: whole when it is new, else what changes, the lines that need a second look marked. */
function fileLines(file: PlannedFile, t: Texts, texts: MenuTexts, cwd: string): { lines: string[]; isFlagged: boolean } {
  const path = pathOf(file.path, cwd);
  const { ops } = checkText(file.before, file.text);
  // All of a text that was private, or that git does not have yet, is new to who reads the repository.
  const isAllNew = file.isShared || file.isNewToGit;
  const { findings } = checkText(isAllNew ? undefined : file.before, file.text);
  const flags = new Set(findings.flags.map((flag) => flag.n));
  const title = wrapped(file.isPersona ? t.maintainer : t.context(file.name));
  if (file.before !== undefined && !file.isShared && ops.every((op) => op.t === ' ')) return { lines: ['', ...title, ...wrapped(t.sameText(path))], isFlagged: false };
  const isNew = file.before === undefined;
  const changes = isAllNew ? ops : shownOps(ops);
  const rows = isNew ? splitLines(file.text).map((line, i) => ({ line: readable(line), at: i + 1 })) : changes.map((op) => changeRow(op));
  const marked = new Set(rows.flatMap(({ at }, i) => (at !== undefined && flags.has(at) ? [i + 1] : [])));
  return {
    lines: [
      '',
      ...title,
      ...wrapped(isNew ? t.newFile(path) : t.changedFile(path)),
      ...(file.isShared ? wrapped(`! ${t.wasPrivate}`) : []),
      ...(file.isNewToGit ? wrapped(`! ${t.notInGit}`) : []),
      ...quoted(rows.map(({ line }) => line).join('\n'), t.empties, marked),
      ...(file.isStale ? wrapped(t.stale) : []),
      ...(file.isPersona ? personaScreen(file, texts) : []),
    ],
    isFlagged: marked.size > 0,
  };
}

/** The whole plan, printed above the question when it does not fit, and what gives power or reach, which is always in it. */
function screenOf(preview: Preview, t: Texts, texts: MenuTexts, world: PlanWorld, isAgain: boolean): Part[] {
  const { cwd } = world;
  const files = preview.files.map((file) => fileLines(file, t, texts, cwd));
  const powers = powerLines(preview, texts, world);
  const named = namedInQuestion(preview, texts, cwd, powers.length);
  const project = basename(checkoutRoot(cwd));
  const lines = [
    ...wrapped(t.title(project)),
    '',
    ...fieldLines(preview, t, texts, world),
    ...bringLines(preview, t, texts, cwd),
    ...files.flatMap((file) => file.lines),
    ...(files.some((file) => file.isFlagged) ? ['', ...wrapped(t.flagged)] : []),
    ...named.inBody,
  ];
  const power = [...powers, ...named.inQuestion];
  return [
    ...(isAgain ? [...wrapped(`! ${t.changed}`), ''] : []),
    { lines, above: wrapped(t.above(project, lines.length)).join('\n') },
    ...(power.length ? ['', ...power] : []),
    '',
    t.question,
  ];
}

// ---- The questions ----

function applyLabel({ team, single }: SetupPlan, t: Texts, starts: boolean): string {
  if (starts && team) return t.applyTeam;
  return starts && single ? t.applySession : t.apply;
}

/** Private files that git would see from now on: a yes of its own, for each project. */
async function askShare({ storage, files }: Preview, taken: readonly string[] | undefined, t: Texts, cwd: string, ports: ReviewPorts): Promise<string[] | 'cancel' | 'later'> {
  const exposed = storage?.exposed ?? [];
  if (!exposed.length) return [];
  const names = quoted(exposed.map(({ from, to }) => `${pathOf(from, cwd)} -> ${pathOf(to, cwd)}`).join('\n'), t.empties);
  const answer = await ports.ask<'yes' | 'no'>({
    about: 'setup',
    // The answer that commits was given with a number: what a yes adds to it is said.
    parts: [...wrapped(t.share), ...(taken ? wrapped(t.shareCommitted(new Set([...taken, ...exposed.map(({ to }) => to)]).size)) : []), '', { lines: names, above: t.share }],
    options: [{ value: 'yes', label: t.shareYes }, { value: 'no', label: t.shareNo }],
    initialValue: 'no',
    keys: t.keys,
  });
  if (answer === 'cancel') return 'cancel';
  if (answer === 'leave') return 'later';
  if (answer === 'yes') return exposed.map(({ from }) => from);
  // The new text was written from the private one, so the "no" is to it too.
  const written = files.filter((file) => file.isShared);
  if (!written.length) return [];
  ports.show({ mark: 'attention', title: t.notShared(written.map((file) => pathOf(file.path, cwd)).join(', ')) });
  return 'later';
}

/** The draft rein cannot show, or cannot apply now: it can only go, or stay. */
async function askUnusable(parts: readonly string[], raw: string | undefined, world: PlanWorld, ports: ReviewPorts): Promise<Reviewed> {
  const t = ports.texts.setup;
  const answer = await ports.ask<'delete' | 'later'>({
    about: 'setup',
    parts,
    options: [{ value: 'delete', label: t.delete }, { value: 'later', label: t.later, hint: t.laterHint }],
    initialValue: 'later',
    keys: t.keys,
  });
  return answer === 'delete' ? deleted(world, raw, ports) : { kind: answer === 'cancel' ? 'cancel' : 'later' };
}

function deleted(world: PlanWorld, raw: string | undefined, { show, texts }: ReviewPorts): Reviewed {
  const isGone = deletePlan(world, raw);
  show(isGone ? { mark: 'done', title: texts.setup.deleted } : { mark: 'attention', title: texts.setup.newer });
  return { kind: isGone ? 'deleted' : 'later' };
}

/**
 * A message of the storage once rein has made the commit: without what speaks of a commit still to come. The removal of
 * what left the repository is not in that commit, so the person keeps the steps for it.
 */
function committedMessage(message: Message, t: MenuTexts['storage']): Message {
  const isRemovalLeft = message.text?.includes(t.commitRemoval) === true;
  return {
    ...message,
    text: message.text?.filter((line) => line !== t.gitSeesThem && line !== t.gitSeesThere),
    next: message.next?.filter((step) => step.say !== t.undoBeforeCommit && step.say !== t.hideAgain && (isRemovalLeft || !step.commands.includes('git commit'))),
  };
}

/** What was written, and what stopped it. */
function sayApplied({ written, storage, stopped }: Applied, world: PlanWorld, { show, texts }: ReviewPorts, isCommitted: boolean, keptLang?: string): void {
  const t = texts.setup;
  const rows = written.map((path) => ({ cells: [pathOf(path, world.cwd)] }));
  const stays = keptLang === undefined ? {} : { text: [t.screensStay(LANG_LABELS[keptLang]!)] };
  if (!stopped) show({ mark: 'done', title: t.done(basename(checkoutRoot(world.cwd))), rows, ...stays });
  // What `rein project store` says of the files it moved.
  for (const message of storage) show(isCommitted ? committedMessage(message, texts.storage) : message);
  if (!stopped) return;
  show({
    mark: 'failed',
    title: t.stopped(pathOf(stopped.at, world.cwd)),
    rows,
    text: [stopped.why ?? t.changedNow, written.length || storage.length ? t.written : t.nothingWritten, stopped.isKept ? t.rest : t.whole],
    next: [{ say: t.again, commands: ['rein setup'] }],
  });
}

/** What came of the commit the person chose. */
function sayCommitted(done: Committed, { cwd }: PlanWorld, { show, texts }: ReviewPorts): void {
  const t = texts.setup;
  const left = done.out.map(({ path, why }) => t.leftOut[why](pathOf(path, cwd)));
  if (done.kind === 'done') {
    const added = done.added.length ? [t.hookAdded(done.added.map((path) => pathOf(path, cwd)).join(', '))] : [];
    show({ mark: left.length || added.length ? 'attention' : 'done', title: t.committed(done.count, done.branch, done.hash), text: [...added, ...left] });
    return;
  }
  if (done.kind === 'nothing') {
    show({ mark: left.length ? 'attention' : 'done', title: t.nothingToCommit, text: left });
    return;
  }
  const said = typeof done.why === 'string' ? splitLines(done.why).slice(-20).map(readable) : [t.noCommit[done.why.no]];
  const why = said.some(Boolean) ? said : [t.noReason];
  show({ mark: 'attention', title: t.notCommitted, text: [...(done.isSlow ? [t.tooSlow] : []), ...why, ...(done.lock ? [t.lockLeft(done.lock)] : []), ...left] });
}

/**
 * rein's screens go on in the language the person has just read the plan in (ADR 0009, note of 2026-12-30): the one kept
 * now, or undefined when nothing changes. Not where rein was told a language, so the screen was in that one, and never
 * over a choice the person made in Project settings.
 */
function keepLang(spoken: string | undefined, { env }: PlanWorld, { keepTexts }: ReviewPorts): string | undefined {
  const lang = spoken === undefined || keepTexts ? undefined : matchLang(spoken, Object.keys(MENU_TEXTS));
  const was = keptScreens(env);
  if (lang === undefined || was?.chosen || lang === (was?.lang ?? DEFAULT_LANG)) return undefined;
  return keepScreens(env, lang) ? lang : undefined;
}

/** Writes what was on the screen, commits it when that was chosen, and says what came of it. */
async function carryOut(preview: Preview, { share, isCommit }: Yes, raw: string, world: PlanWorld, ports: ReviewPorts): Promise<Reviewed> {
  const applied = applyPlan(preview, world, ports, share);
  // Before it is said, so that a stop in between does not offer again what is done.
  if (!applied.stopped) deletePlan(world, raw);
  const { commit } = preview;
  // After everything is written and before a team starts: its members work from the last commit.
  const moved = (preview.storage?.exposed ?? []).filter(({ from }) => share.includes(from)).map(({ to }) => to);
  const committed = isCommit && !applied.stopped && commit && 'files' in commit ? await commitFiles(world, { files: [...new Set([...commit.files, ...moved])] }) : undefined;
  const keptLang = applied.stopped ? undefined : keepLang(preview.plan.conversation, world, ports);
  // With a file left out, the person still has the steps to commit it.
  sayApplied(applied, world, ports, committed?.kind === 'done' && !committed.out.length && commit !== undefined && 'out' in commit && !commit.out.length, keptLang);
  if (committed) sayCommitted(committed, world, ports);
  if (!applied.stopped && skillsNeedAsking(world.cwd, world.env)) sayMemorySkills(ports);
  return applied.stopped ? { kind: 'stopped' } : { kind: 'applied', plan: preview.plan };
}

/** What the person said yes to, beside the plan. */
interface Yes {
  share: readonly string[];
  isCommit: boolean;
}

/** Stops the teams the screen named; false when one of them goes on. `stopped` gets those that were told to. */
async function stopTeams({ stops, root }: Preview, ports: ReviewPorts, stopped: string[]): Promise<boolean> {
  for (const run of stops) {
    // Said from here on: a stop that fails halfway may have closed sessions.
    stopped.push(run);
    try {
      await ports.stop!(run);
    } catch (err) {
      ports.show({ mark: 'attention', title: saidIn(err, ports.texts) });
    }
  }
  const going = ports.activeRuns(root).filter((run) => stops.includes(run));
  if (going.length) ports.show({ mark: 'failed', title: ports.texts.setup.notStopped(going.join(', ')) });
  return !going.length;
}

/** A project set up in git gets `/remember` only when the person installs it (ADR 0026). */
function sayMemorySkills({ show, texts }: ReviewPorts): void {
  const t = texts.setup.memorySkills;
  show({ mark: 'attention', title: t.title, next: [{ say: t.install, commands: ['rein memory install'] }] });
}

/** The answer that also commits, where rein makes a commit here. */
function commitOption({ plan, commit }: Preview, t: Texts, starts: boolean): { value: 'commit'; label: string }[] {
  if (!commit || !('files' in commit)) return [];
  let then: 'team' | 'session' | undefined;
  if (starts && plan.team) then = 'team';
  else if (starts && plan.single) then = 'session';
  return [{ value: 'commit', label: t.applyCommit(commit.files.length, commit.branch, then) }];
}

/** Asks about a plan that can be applied. `changed`: what is there is no longer what the person saw. */
async function askPlan(preview: Preview, raw: string, isAgain: boolean, world: PlanWorld, ports: ReviewPorts, stopped: string[]): Promise<Reviewed | { changed: ReturnType<typeof previewPlan> }> {
  const { texts, starts, changes } = ports;
  const t = texts.setup;
  const { plan } = preview;
  const answer = await ports.ask<'apply' | 'commit' | 'change' | 'delete' | 'later'>({
    about: 'setup',
    parts: screenOf(preview, t, texts, world, isAgain),
    options: [
      { value: 'apply', label: applyLabel(plan, t, starts) },
      ...commitOption(preview, t, starts),
      ...(changes ? [{ value: 'change' as const, label: t.change }] : []),
      { value: 'delete', label: t.delete },
      { value: 'later', label: t.later, hint: t.laterHint },
    ],
    initialValue: 'later',
    keys: t.keys,
  });
  if (answer === 'delete') return deleted(world, raw, ports);
  if (answer === 'change') return { kind: 'change' };
  if (answer !== 'apply' && answer !== 'commit') return { kind: answer === 'cancel' ? 'cancel' : 'later' };
  const taken = answer === 'commit' && preview.commit && 'files' in preview.commit ? preview.commit.files : undefined;
  const share = await askShare(preview, taken, t, world.cwd, ports);
  if (!Array.isArray(share)) return { kind: share };
  // Only now: nothing stops for a setup that is left for later.
  if (!(await stopTeams(preview, ports, stopped))) return { kind: 'stopped' };
  // The yes was to what was on the screen.
  const now = previewPlan(plan, world, ports);
  if ('reason' in now || changedSince(preview, now)) return { changed: now };
  return carryOut(preview, { share, isCommit: answer === 'commit' }, raw, world, ports);
}

/** Shows the draft of this project, takes the person's answer and carries it out. */
export async function reviewPlan(world: PlanWorld, given: ReviewPorts): Promise<Reviewed> {
  const draft = readPlan(world);
  if (!draft) return { kind: 'none' };
  // Whoever spoke another language to the session that wrote the draft reads it in that one, unless rein was told a language.
  const spoken = 'plan' in draft ? draft.plan.conversation : undefined;
  const ports = spoken === undefined || given.keepTexts ? given : { ...given, texts: textsFor(spoken) };
  const t = ports.texts.setup;
  const project = basename(checkoutRoot(world.cwd));
  if ('problems' in draft) return askUnusable(wrapped(t.invalid(project)), draft.raw, world, ports);
  let preview = previewPlan(draft.plan, world, ports);
  const stopped: string[] = [];
  try {
    for (let round = 0; round < ROUNDS; round++) {
      if ('reason' in preview) return await askUnusable([...wrapped(t.blocked(project)), ...wrapped(preview.reason)], draft.raw, world, ports);
      const answered = await askPlan(preview, draft.raw, round > 0, world, ports, stopped);
      if (!('changed' in answered)) return answered;
      preview = answered.changed;
    }
    ports.show({ mark: 'attention', title: t.changedAgain });
    return { kind: 'later' };
  } finally {
    // Whatever came of the yes, and also when the person leaves the screen that comes back.
    for (const run of stopped) ports.show({ mark: 'attention', title: t.resume(run) });
  }
}
