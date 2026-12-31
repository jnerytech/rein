/**
 * What a sweep did, as messages (ADR 0032): what was done, then what rein kept, one row for each member, and what to
 * type. `rein team stop`, `remove` and `sweep` give it the title of their result.
 */
import { recordedTexts } from '../menu-language.js';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { tildePath } from '../file-place.js';
import { shellQuote } from '../fs-util.js';
import type { Message, Row, Words } from '../message.js';
import { type MenuTexts } from '../menu-texts.js';
import { withPath } from '../terminal.js';
import type { TeamPorts } from './ports.js';
import type { ReadRun, TeamRun } from './registry.js';
import { sweepRun, type Holding, type SweepEntry } from './sweep.js';

type Next = NonNullable<Message['next']>[number];
type SweepTexts = MenuTexts['sweep'];

/** More commands of one kind than this and only the first is given, "and the same for the others". */
const MOST_COMMANDS = 3;

/** What a sweep says beside the result of the command that ran it. */
export interface Swept {
  /** What was done, and what needs nothing of the person. */
  rows: Row[];
  text: Words[];
  next: Next[];
  /** What rein kept that the person should know of. */
  warnings: Message[];
}

const listed = (names: readonly string[], and: string): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')}${and}${names.at(-1)}`);

function headText(head: NonNullable<Holding['head']>, base: string, t: SweepTexts): string[] {
  switch (head.at) {
    case 'base':
      return [];
    case 'none':
      return [t.onNoBranch(head.commit!)];
    case 'branch':
      return [t.onBranch(head.commit!, head.name)];
    case 'tag':
      return [t.inTag(head.commit!, head.name)];
    case 'unknown':
      return [t.unchecked(head.commit, base)];
  }
}

/** Each part of what a worktree holds that the base does not. */
function heldParts(holds: Holding, base: string, t: SweepTexts): string[] {
  return [
    ...(holds.commits === undefined ? [] : [holds.commits ? t.commits(holds.commits, base) : t.content(base)]),
    ...(holds.changed ? [t.changed(holds.changed)] : []),
    ...(holds.other ?? []),
    ...(holds.submodules ? [t.submodules(holds.submodules.length, holds.submodules.join(', '))] : []),
    ...(holds.head ? headText(holds.head, base, t) : []),
  ];
}

/** Whether the folder is off its branch, and all it has is in the base: nothing to warn of. */
export function allInBase(e: SweepEntry, t: SweepTexts): boolean {
  return e.outcome === 'kept' && e.holds?.head?.at === 'base' && !e.note && !e.submodule && heldParts(e.holds, e.base, t).length === 0;
}

/** Nothing was read of a folder that is not there, not confirmed as the member's, or not said yes to. */
const unread = (e: SweepEntry): boolean => e.away === true || e.refused === true || e.unconfirmed !== undefined;

/** A row of one member: its name, what is said of it, and for a pipe its branch and folder. */
const row = (e: SweepEntry, said: Words): Row => ({ cells: [e.member, said], piped: [e.branch, e.path] });

/** What a worktree holds in one line: part by part, or as the sweep said it when it has no parts. */
function heldText(e: SweepEntry, t: SweepTexts): string | undefined {
  return e.holds ? heldParts(e.holds, e.base, t).join(', ') : e.work;
}

/** What a kept worktree holds and why it stays, with how to free one that a submodule keeps. */
function keptCell(e: SweepEntry, t: SweepTexts): string {
  const free = e.leaving ? t.submoduleLeaving : t.submoduleStays;
  const said = [unread(e) ? undefined : heldText(e, t), e.note, e.submodule ? free(e.member) : undefined].filter(Boolean);
  return said.length ? said.join('; ') : t.notChanged;
}

/** Where the folders of a warning are: one sentence for one folder they share, else each one in its row. */
function placed(entries: readonly SweepEntry[], t: SweepTexts): { rows: Row[]; text: Words[] } {
  const parents = new Set(entries.map((e) => dirname(e.path)));
  const rows = entries.map((e) => row(e, keptCell(e, t)));
  if (entries.length === 1) return { rows, text: [withPath(t.folder, entries[0]!.path)] };
  if (parents.size === 1) return { rows, text: [withPath(t.folders, [...parents][0]!)] };
  // In a pipe the folder is already a cell of its own.
  return { rows: entries.map((e) => row(e, { shown: `${keptCell(e, t)}; ${tildePath(e.path, homedir())}`, piped: keptCell(e, t) })), text: [] };
}

/** The commands of one kind: all of them, or the first when there are many. */
function commandsFor(entries: readonly SweepEntry[], say: (all: boolean) => string, command: (e: SweepEntry) => string): Next[] {
  if (!entries.length) return [];
  const all = entries.length <= MOST_COMMANDS;
  return [{ say: say(all), commands: (all ? entries : entries.slice(0, 1)).map(command) }];
}

/** The work rein kept: the commits to merge, and the ones to keep that are on no branch. */
function workWarning(entries: readonly SweepEntry[], texts: MenuTexts): Message {
  const t = texts.sweep;
  const takers = entries.filter((e) => e.leaving && e.take !== undefined);
  const headless = entries.filter((e) => e.leaving && e.holds?.head?.at === 'none');
  const changed = entries.some((e) => e.holds?.changed);
  const unchecked = entries.some((e) => e.holds?.head?.at === 'unknown');
  const next = [
    ...commandsFor(
      takers,
      (all) => t.merge(takers[0]!.take!, !all, changed),
      (e) => `git merge ${shellQuote(e.branch)}`,
    ),
    ...commandsFor(
      headless,
      (all) => (all ? t.keep(listed(headless.map((e) => e.member), texts.prune.and), headless.length) : t.keepFirst),
      (e) => {
        const name = `keep-${e.member}`;
        return `git branch ${shellQuote(name)} ${e.holds!.head!.commit!}`;
      },
    ),
  ];
  return { mark: 'attention', title: t.notInBase(entries.length, entries[0]!.base, unchecked), ...placed(entries, t), next };
}

/** One thing done, or nothing to do, to the folder of a member; a kill line for a member that is stuck. */
function doneRow(e: SweepEntry, t: SweepTexts): { row: Row; next?: Next } {
  switch (e.outcome) {
    case 'reset':
      return { row: row(e, t.resetRow(e.base)) };
    case 'unchanged':
      return { row: row(e, t.unchangedRow(e.base)) };
    case 'removed':
      return { row: row(e, t.removedRow(e.note!)) };
    case 'discarded':
      return { row: row(e, [t.discardedRow(heldText(e, t)), e.note].filter(Boolean).join('; ')) };
    case 'busy':
      return e.stuck === undefined ? { row: row(e, t.busyRow) } : { row: row(e, t.stuckRow), next: { say: t.goOn(e.member), commands: [`kill -CONT ${e.stuck}`] } };
    case 'kept':
      return { row: row(e, e.work ? t.inProgress(keptCell(e, t)) : t.notChanged) };
  }
}

/** Sorts the entries of a sweep into what was done and what rein kept (spec output-texts, screen 1). */
export function swept(entries: readonly SweepEntry[], texts: MenuTexts): Swept {
  const t = texts.sweep;
  const inBase: string[] = [];
  const work: SweepEntry[] = [];
  const untouched: SweepEntry[] = [];
  const done: SweepEntry[] = [];
  let removed = 0;
  for (const e of entries) {
    if (e.outcome === 'removed' && !e.note) removed += Number(!e.already);
    else if (allInBase(e, t)) inBase.push(e.member);
    // Kept with something to say: work that would be lost, or why rein did not look or change.
    else if (e.outcome !== 'kept' || !(e.leaving || e.note)) done.push(e);
    else if (e.work && !unread(e)) work.push(e);
    else untouched.push(e);
  }
  const rows = done.map((e) => doneRow(e, t));
  const base = entries[0]?.base ?? '';
  return {
    rows: rows.map((r) => r.row),
    text: [...(inBase.length ? [t.inBase(listed(inBase, texts.prune.and), base)] : []), ...(removed ? [t.removedFolders(removed, base)] : [])],
    next: rows.flatMap((r) => (r.next ? [r.next] : [])),
    warnings: [
      ...(work.length ? [workWarning(work, texts)] : []),
      ...(untouched.length ? [{ mark: 'attention' as const, title: t.untouched(untouched.length), ...placed(untouched, t) }] : []),
    ],
  };
}

/** Shows the result with what the sweep did, then what it kept; `last` is what to type under all of it. */
export function showSwept(ports: TeamPorts, result: Message, parts: Swept, last: readonly Next[] = []): void {
  const messages: Message[] = [
    { ...result, rows: parts.rows, text: [...(result.text ?? []), ...parts.text], next: [...parts.next, ...(result.next ?? [])] },
    ...parts.warnings,
  ];
  const end = messages.at(-1)!;
  messages[messages.length - 1] = { ...end, next: [...(end.next ?? []), ...last] };
  for (const message of messages) ports.out.show(message);
}

/** `rein team sweep`: sweeps the worktrees and says what became of each. */
export function sweepShown(run: TeamRun, members: string[] | undefined, ports: TeamPorts): void {
  const texts = recordedTexts(run.options);
  const entries = sweepRun(run.run, ports, { members, quiet: true });
  if (entries.length) showSwept(ports, { mark: 'done', title: texts.sweep.checked(run.run) }, swept(entries, texts));
  // A record of a newer rein was not looked at, and the sweep said so: nothing is known of its worktrees.
  else if (!(run as ReadRun).newer) ports.out.show({ title: texts.sweep.nothing(run.run) });
}
