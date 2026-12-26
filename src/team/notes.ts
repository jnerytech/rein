/**
 * Writing the team's notes (ADR 0023, section 1a): who calls, what that session may change, the limits and the index.
 * `write_note` of the team's tools and `rein note` are both this one function, and `rein note` is also a single session's
 * (ADR 0024). The sender is a claim, as for `tell`. A note with a subject is a candidate for a fact: it says where it
 * came from and how to check it, and waits in the inbox for a review (ADR 0026, section 1).
 */
import { lstatSync, mkdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { RefusedError, UsageError } from '../errors.js';
import { removeFile, SECRET_NAME, writeFileAtomic } from '../fs-util.js';
import { FACT_TYPES, MAX_PATH, MAX_PATHS, repositoryPath, toCheck } from '../memory/checks.js';
import { FACTS } from '../memory/facts.js';
import { addCandidate, closeCandidate, inboxDir, listCandidates } from '../memory/inbox.js';
import { isAccepted, listPreferences, MAX_RULE, MAX_WAITING, preferencesDir, ruleLine, savePreference } from '../memory/preferences.js';
import {
  factRoot,
  HANDOFF,
  isHandoff,
  keyLine,
  listNotes,
  MAX_DESCRIPTION,
  MAX_HANDOFF_BYTES,
  MAX_NOTE_BYTES,
  MAX_NOTES,
  MAX_SOURCE,
  NOTE_NAME,
  noteFile,
  noteText,
  NOTES_PROBLEMS,
  notesProblem, notesTracked,
  oneLine,
  readNote,
  SOLO,
  SOLO_SESSION_ENV,
  writeIndex,
  type Note,
} from '../notes.js';
import { askReinIgnore, lookupProject, notesFolder } from '../project.js';
import { withProjectLock } from '../project-storage.js';
import { clean } from '../shared/clean-text.js';
import { maySoloNoteBe, SOLO_FOLDER_ENV, SOLO_PERSONA_ENV, soloNoteName } from '../solo-notes.js';
import { prepareSelfIgnored, REIN_DIR } from '../storage.js';
import { LEAD_PERSONA } from '../personas.js';
import { isRunActive } from './run-state.js';
import { LEAD_NAME } from './definition.js';
import { realPorts, type TeamPorts } from './ports.js';
import type { TeamRun } from './registry.js';
import { RUN_ENV } from './session-args.js';
import { senderOf, TellRefusal } from './tell.js';
import { teamReview } from './review.js';

/**
 * Longer than a project's lock is usually waited for: every member of a team may write at once, each holds the lock
 * through a few git calls, and those are slow on Windows. Under the two minutes a session gives a command, and well
 * under the time a call of `write_note` has (`CALL_MS` in mcp/team-tools.ts).
 */
export const LOCK_MS = 60_000;
const MAX_SUBJECT = 64;
const MAX_CHECK_TEXT = 200;
/** `memory` is the index on a disk that does not tell capitals apart; the others are devices on Windows. */
const RESERVED = /^(memory|con|prn|aux|nul|com\d|lpt\d)$/;

export type NoteCode =
  | 'no_team_session'
  | 'not_a_session'
  | 'another_program'
  | 'bad_subject'
  | 'bad_description'
  | 'bad_text'
  | 'bad_source'
  | 'bad_type'
  | 'bad_path'
  | 'bad_check'
  | 'too_long'
  | 'too_many'
  | 'has_key'
  | 'not_yours'
  | 'lead_only'
  | 'no_note'
  | 'reads_only'
  | 'unsafe_folder'
  | 'busy';

/** A refusal of a note. Its message names notes, sessions and line numbers, never what a note holds. */
export class NoteRefusal extends RefusedError {
  constructor(
    readonly code: NoteCode,
    message: string,
  ) {
    super(message);
  }
}

export interface NoteRequest {
  /** The note's line in the index. */
  description: string;
  /** Empty: the note is deleted. */
  text: string;
  /** Left out: the caller's own session note. */
  subject?: string;
  /**
   * The rest is of a note with a subject, and ignored without one, but for the type `preference`: a rule of the user's
   * that waits for their yes (ADR 0026, section 2). Where its writer knows it from: it has to say.
   */
  source?: string;
  type?: string;
  /** Paths from the repository's root, between commas or lines: once a commit changes one, the note is to check. */
  paths?: string;
  /** A committed file, and a plain text in it: once the text is gone, the note is to check. Both or neither. */
  check_file?: string;
  check_text?: string;
}

/** Where a note with a subject came from, and how to check it. */
type Origin = Pick<Note, 'source' | 'type' | 'paths' | 'check'>;

interface Writer {
  /** The project's folder and the notes folder the session started with, as a team's record has them. */
  project: { cwd: string; options: { memory?: string } };
  /** The run of the team, or `solo` for a single session. */
  run: string;
  /** `<run>_<member>`, the name of its own note. */
  id: string;
  lead: boolean;
  /** A team's writer: its run and the profile its session uses. */
  team?: { run: TeamRun; gateway?: string };
}

/** A single session (ADR 0024): the live one `CLAUDE_CODE_SESSION_ID` names, which rein started with a persona. */
function soloWriter(ports: TeamPorts): Writer {
  // rein sets both together. The folder of the session's record is not taken for its own note: a session changes folder.
  const persona = ports.env[SOLO_PERSONA_ENV];
  const folder = ports.env[SOLO_FOLDER_ENV];
  if (!persona || !folder) throw new NoteRefusal('no_team_session', 'rein note works in a session of a team, or in one rein started with a persona. This is neither, and nothing was written.');
  if (persona === LEAD_PERSONA) throw new NoteRefusal('reads_only', "Outside a team, the lead's persona reads the notes and writes none.");
  const started = ports.env[SOLO_SESSION_ENV];
  if (started && started !== ports.env.CLAUDE_CODE_SESSION_ID) throw new NoteRefusal('not_a_session', 'This `claude` was opened from inside a session: only the session rein started writes notes. Nothing was written.');
  const session = ports.claude.liveSessions().find((live) => live.id === ports.env.CLAUDE_CODE_SESSION_ID);
  if (!session) throw new NoteRefusal('not_a_session', 'rein finds no open Claude Code session that this command is run from.');
  return { project: { cwd: folder, options: {} }, run: SOLO, id: soloNoteName(session, folder), lead: false };
}

function writerOf(ports: TeamPorts): Writer {
  const id = ports.env[RUN_ENV];
  if (!id) return soloWriter(ports);
  const run = ports.runs.read(id);
  let sender;
  try {
    sender = senderOf(run, ports);
  } catch (err) {
    if (err instanceof TellRefusal) throw new NoteRefusal('not_a_session', `rein does not know this session as one of team ${run.run}.`);
    throw err;
  }
  if (sender.member?.program) throw new NoteRefusal('another_program', 'A member on another program cannot write notes yet: tell the lead what it would say.');
  const team = { run, gateway: (sender.member ?? run.lead).gateway };
  return { project: run, run: run.run, id: `${run.run}_${sender.member?.name ?? LEAD_NAME}`, lead: !sender.member, team };
}

/** The note a request is about. The name is checked before it becomes a path. */
function targetOf(writer: Writer, subject: string | undefined, deleting: boolean): string {
  if (subject === undefined) return writer.id;
  if (subject === HANDOFF) {
    if (writer.run === SOLO) throw new NoteRefusal('lead_only', 'The handoff is the note of a team\'s lead.');
    return `${writer.run}_${HANDOFF}`;
  }
  // `<run>_<name>` names a session's note, to delete it.
  const fits = subject.length <= (deleting ? 2 : 1) * MAX_SUBJECT && NOTE_NAME.test(subject) && !RESERVED.test(subject) && (deleting || !subject.includes('_'));
  if (!fits) {
    const byName = deleting ? " To delete a session's note, give its name: <run>_<member>." : '';
    throw new NoteRefusal('bad_subject', `A subject is at most ${MAX_SUBJECT} small letters, digits and hyphens, and not a reserved name such as "memory".${byName}`);
  }
  return subject;
}

/** The record of run `id`; undefined when there is none, 'unreadable' when it is there and rein cannot read it. */
function recordOf(id: string, ports: TeamPorts): TeamRun | 'unreadable' | undefined {
  try {
    return ports.runs.read(id);
  } catch (err) {
    // A RefusedError is a UsageError too, and it is about a record that is there.
    return err instanceof UsageError && !(err instanceof RefusedError) ? undefined : 'unreadable';
  }
}

/** Whether a run has a live session. Only one with no record is surely over. */
const isLive = (run: TeamRun | 'unreadable' | undefined, ports: TeamPorts): boolean => run === 'unreadable' || (run !== undefined && isRunActive(run, ports));

/** Whether a single session whose note `note` may be is open. */
const soloOpen = (note: string, ports: TeamPorts): boolean => ports.claude.liveSessions().some((session) => maySoloNoteBe(note, session));

/** Whether the author of a note may still be at work: a member of a team, or an open single session. */
function isActive(author: string, ports: TeamPorts): boolean {
  const [id = '', name = ''] = author.split('_');
  if (id === SOLO) return soloOpen(author, ports);
  const run = recordOf(id, ports);
  if (run === undefined || !isLive(run, ports)) return false;
  return run === 'unreadable' || name === LEAD_NAME || run.members.some((member) => member.name === name && !member.removedAt);
}

/** Refuses what `writer` may not do with `target`, a note of a session or a handoff. */
function refuseSessionNote(writer: Writer, target: string, deleting: boolean, ports: TeamPorts): void {
  const [run = ''] = target.split('_');
  if (run === SOLO) return refuseSoloNote(writer, target, deleting, ports);
  if (writer.run === SOLO) throw new NoteRefusal('not_yours', `${target} is a team's note: a session outside a team does not change it.`);
  if (run === writer.run) return refuseOwnTeamNote(writer, target, deleting);
  // A team that is over leaves its notes to the lead of any team of the project.
  if (writer.lead && deleting && !isLive(recordOf(run, ports), ports)) return;
  throw new NoteRefusal('not_yours', `${target} is another team's note: only a lead deletes it, once that team has no live session.`);
}

/** The note of a single session, for any writer. */
function refuseSoloNote(writer: Writer, target: string, deleting: boolean, ports: TeamPorts): void {
  if (target === writer.id) return;
  // A single session that is closed leaves its note to any single session, or to a team's lead.
  if (deleting && (writer.lead || writer.run === SOLO) && !soloOpen(target, ports)) return;
  throw new NoteRefusal('not_yours', `${target} is another session's note: only that session writes it. Once it is closed, a single session or a lead may delete it.`);
}

/** A note or the handoff of the writer's own team. */
function refuseOwnTeamNote(writer: Writer, target: string, deleting: boolean): void {
  if (isHandoff(target)) {
    if (!writer.lead) throw new NoteRefusal('lead_only', 'The handoff is the lead\'s note.');
    return;
  }
  if (target === writer.id || (writer.lead && deleting)) return;
  throw new NoteRefusal('not_yours', `${target} is another session's note: only that session writes it.`);
}

/** Refuses what `writer` may not do with the note `target`, `existing` when it is there. */
function refuseRights(writer: Writer, target: string, existing: Note | undefined, deleting: boolean, ports: TeamPorts): void {
  if (target.includes('_')) {
    refuseSessionNote(writer, target, deleting, ports);
    return;
  }
  const author = existing?.author;
  if (!author || author === writer.id) return;
  if (writer.lead && author.startsWith(`${writer.run}_`)) return;
  if (!isActive(author, ports)) return;
  throw new NoteRefusal('not_yours', `The note ${target} is ${author}'s. Write one with another subject, or send them a message.`);
}

/** A path of `paths` or of `check_file`, or why it is refused. */
function pathOf(written: string): string {
  const path = repositoryPath(written);
  if (!path || path.length > MAX_PATH) {
    throw new NoteRefusal('bad_path', `A path is from the root of the repository, without "..", and at most ${MAX_PATH} characters.`);
  }
  return path;
}

/** The origin a note with a subject is stored with, or why it is refused. */
function originOf(request: NoteRequest): Origin {
  const source = oneLine(request.source ?? '');
  if (!source || [...source].length > MAX_SOURCE) {
    const how = `\`source\`, one line of 1 to ${MAX_SOURCE} characters; with \`rein note\`, a line \`source: …\` right after the description`;
    const older = 'A `write_note` with no `source` argument is from before an update of rein: use `rein note` until the session is restarted.';
    throw new NoteRefusal('bad_source', `A note with a subject says where it comes from: ${how}. ${older}`);
  }
  const asked = oneLine(request.type ?? '');
  const type = FACT_TYPES.find((one) => one === asked);
  if (asked && !type) throw new NoteRefusal('bad_type', `\`type\` is one of: ${FACT_TYPES.join(', ')}.`);

  const paths = (request.paths ?? '').split(/[,\n]/).map((path) => path.trim()).filter(Boolean).map(pathOf);
  if (paths.length > MAX_PATHS) throw new NoteRefusal('bad_path', `A note watches at most ${MAX_PATHS} paths.`);

  const file = request.check_file?.trim() ?? '';
  const text = clean(request.check_text ?? '').trim();
  let check: Origin['check'];
  if (file || text) {
    if (!file || !text || text.includes('\n') || text.length > MAX_CHECK_TEXT) {
      throw new NoteRefusal('bad_check', `A check is \`check_file\` with \`check_text\`, one line of plain text of at most ${MAX_CHECK_TEXT} characters.`);
    }
    check = { file: pathOf(file), text };
    if (SECRET_NAME.test(posix.basename(check.file))) throw new NoteRefusal('bad_check', 'rein searches no file whose name says it may hold a secret: check another one.');
  }

  if ([source, ...paths, check?.file ?? '', check?.text ?? ''].some((value) => keyLine(value) !== undefined)) {
    throw new NoteRefusal('has_key', 'The source, a path or the check looks like it holds a key. Nothing was written: take it out.');
  }
  return { source, ...(type ? { type } : {}), ...(paths.length ? { paths } : {}), ...(check ? { check } : {}) };
}

/** What a note is stored with, or why it is refused. */
function checked(target: string, request: NoteRequest): Origin & { description: string; text: string } {
  const text = clean(request.text).trim();
  const description = oneLine(request.description);
  if (!text) throw new NoteRefusal('bad_text', 'A note has some text.');
  if (!description || [...description].length > MAX_DESCRIPTION) {
    throw new NoteRefusal('bad_description', `A description is one line of 1 to ${MAX_DESCRIPTION} characters.`);
  }
  const max = isHandoff(target) ? MAX_HANDOFF_BYTES : MAX_NOTE_BYTES;
  const bytes = Buffer.byteLength(text);
  if (bytes > max) throw new NoteRefusal('too_long', `This note is ${bytes} bytes, and the most is ${max}. Nothing was written: make it shorter.`);
  const line = keyLine(clean(request.text));
  if (line !== undefined) throw new NoteRefusal('has_key', `Line ${line} of the text looks like a key. Nothing was written: take it out.`);
  if (keyLine(description) !== undefined) throw new NoteRefusal('has_key', 'The description looks like it holds a key. Nothing was written: take it out.');
  return { description, text, ...(target.includes('_') ? {} : originOf(request)) };
}

/**
 * Refuses a folder rein would not read, and returns what makes it, so that git does not see it, under the project's
 * lock. git is asked here, before the lock: it is slow to start on Windows, and every writer waits for whoever holds the
 * lock. The lock covered nothing of it, as `git add` takes no lock of rein's.
 */
function preparation(folder: string, root: string, env: NodeJS.ProcessEnv): () => void {
  let answer: boolean | undefined;
  const tracked = (): boolean => (answer ??= notesTracked(folder));
  const refuse = (): void => {
    const problem = notesProblem(folder, tracked);
    if (problem) throw new NoteRefusal('unsafe_folder', `rein writes no note in ${folder}: ${NOTES_PROBLEMS[problem]}.`);
  };
  refuse();
  const ignore = folder === join(root, REIN_DIR, 'memory') ? askReinIgnore(root, env) : undefined;
  return () => {
    // Again: a link may have been put in the way while the lock was waited for.
    refuse();
    if (ignore) {
      ignore();
      prepareSelfIgnored(root, 'memory');
    } else mkdirSync(folder, { recursive: true });
    refuse();
  };
}

/** Said when a note was written over another's: the writer may not have known it was there. */
function replaced(note: Note | undefined): string {
  if (!note?.author) return ' It replaced a note that no session wrote.';
  const day = note.modified.slice(0, 10);
  const on = day ? ` on ${day}` : '';
  return ` It replaced a note that ${note.author} wrote${on}.`;
}

/** The type that makes a request a preference of the user's, not a note. */
const PREFERENCE = 'preference';

/** `change` under the project's lock, so that two sessions do not write over each other. */
function locked<T>(key: string, ports: TeamPorts, change: () => T): T {
  try {
    return withProjectLock(key, ports.env, change, undefined, LOCK_MS);
  } catch (err) {
    // The project's lock, held by another rein.
    if (err instanceof RefusedError && !(err instanceof NoteRefusal)) throw new NoteRefusal('busy', err.message);
    throw err;
  }
}

/** Puts the preference a lead or a single session proposes with those that wait for the user. */
function proposePreference(writer: Writer, request: NoteRequest, ports: TeamPorts): string {
  if (writer.run !== SOLO && !writer.lead) {
    throw new NoteRefusal('lead_only', "A preference of the user is proposed by the team's lead: tell the lead what the user said.");
  }
  const name = request.subject === undefined ? '' : targetOf(writer, request.subject, false);
  if (!name || name === HANDOFF || name.includes('_')) throw new NoteRefusal('bad_subject', 'A preference has a `subject`, which names it.');
  const rule = ruleLine(request.text);
  if (!rule || [...rule].length > MAX_RULE || request.text.trim().includes('\n')) {
    throw new NoteRefusal('bad_text', `The text of a preference is its rule: one line of at most ${MAX_RULE} characters.`);
  }
  const { source = '' } = originOf({ ...request, type: undefined, paths: undefined, check_file: undefined, check_text: undefined });
  if (keyLine(rule) !== undefined) throw new NoteRefusal('has_key', 'The rule looks like it holds a key. Nothing was written: take it out.');
  const { key } = lookupProject(writer.project.cwd, ports.env);
  const dir = preferencesDir(key, ports.env);
  return locked(key, ports, () => {
    if (isAccepted(dir, name, rule)) return 'The user accepted this preference already.';
    const waiting = listPreferences(dir, 'waiting');
    if (waiting.length >= MAX_WAITING && !waiting.some((one) => one.name === name)) {
      throw new NoteRefusal('too_many', `${MAX_WAITING} preferences wait for the user already.`);
    }
    savePreference(dir, 'waiting', { name, rule, source, author: writer.id });
    return `Proposed the preference ${name}. No session loads it before the user says yes in a terminal, at the next start or with \`rein memory\`: tell the user.`;
  });
}

/** The inbox of `folder`, or why nothing is read from it or written in it. */
function inboxOf(folder: string): string {
  const dir = inboxDir(folder);
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new NoteRefusal('unsafe_folder', `rein writes no note in ${dir}: it is not a plain folder.`);
  return dir;
}

/** Said at once of a check that does not hold: its text may be one that is not committed yet, or not in the file at all. */
function staleness(subject: string, note: Origin, folder: string, cwd: string, ports: TeamPorts): string {
  if (!note.check) return '';
  const fact = { ...note, name: subject, description: '', modified: ports.now().toISOString() };
  const why = toCheck([fact], factRoot(folder, cwd), ports.now()).get(subject);
  return why ? ` It reads as to check already: ${why}.` : '';
}

/**
 * Keeps a note with a subject as a candidate. A writer replaces its own; another's stays beside the new one, for the
 * review to judge.
 */
function propose(writer: Writer, folder: string, subject: string, note: Origin & { description: string; text: string }, stale: string, ports: TeamPorts): string {
  const inbox = inboxOf(folder);
  const own = readNote(inbox, subject)?.author === writer.id;
  if (!own && listCandidates(folder).length >= MAX_NOTES) {
    throw new NoteRefusal('too_many', `${MAX_NOTES} candidates wait for a review already. Nothing was written: tell the user, who can run \`rein memory review\`.`);
  }
  const { text, ...rest } = note;
  const stored: Note = { ...rest, name: subject, author: writer.id, modified: ports.now().toISOString() };
  const name = addCandidate(folder, stored, text);
  const renamed = name === subject ? '' : ` The name ${subject} is taken, so this one is ${name}.`;
  const over = own && name === subject ? ' It replaced your candidate of that name.' : '';
  return `Saved ${noteFile(inbox, name)} as a candidate: a review decides whether it becomes a fact, and no session loads it before. Who needs it now has to be told.${over}${renamed}${stale}`;
}

/**
 * An empty text with a subject takes a candidate back. Undefined when there is none, and a note from before reviews of
 * that subject is deleted as any other.
 */
function takeBack(writer: Writer, folder: string, subject: string, ports: TeamPorts): string | undefined {
  const candidate = readNote(inboxOf(folder), subject);
  if (candidate) {
    refuseRights(writer, subject, candidate, true, ports);
    closeCandidate(folder, subject);
    return `Took back the candidate ${subject}.`;
  }
  const kept = lstatSync(noteFile(folder, subject), { throwIfNoEntry: false });
  if (!kept && lstatSync(noteFile(join(folder, FACTS), subject), { throwIfNoEntry: false })) {
    throw new NoteRefusal('reads_only', `${subject} is a reviewed fact: only a review changes it. Write what is wrong with it as a candidate, with the same subject.`);
  }
  return undefined;
}

/** Removes the note, which must be there, and rewrites the index. */
function deleteNote(folder: string, target: string, there: boolean): string {
  if (!there) throw new NoteRefusal('no_note', `There is no note ${target}.`);
  removeFile(noteFile(folder, target));
  writeIndex(folder);
  return `Deleted ${target}.md.`;
}

/** Writes or deletes a note as the session that calls, rewrites the index, and says what was done. */
export function writeNote(request: NoteRequest, ports: TeamPorts = realPorts()): string {
  const writer = writerOf(ports);
  if (oneLine(request.type ?? '') === PREFERENCE) return proposePreference(writer, request, ports);
  const deleting = request.text.trim() === '';
  const target = targetOf(writer, request.subject, deleting);
  const folder = notesFolder(writer.project, ports.env);
  const { root, key } = lookupProject(writer.project.cwd, ports.env);
  const note = deleting ? undefined : checked(target, request);
  const prepare = preparation(folder, root, ports.env);
  // It asks git too, so before the lock.
  const stale = note && !target.includes('_') ? staleness(target, note, folder, writer.project.cwd, ports) : '';

  const change = (): string => {
    prepare();
    // A session's note and the handoff have a `_` in their name; a subject has none.
    if (!target.includes('_')) {
      if (note) return propose(writer, folder, target, note, stale, ports);
      const taken = takeBack(writer, folder, target, ports);
      if (taken) return taken;
    }
    const file = noteFile(folder, target);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw new NoteRefusal('unsafe_folder', `rein writes no note over ${file}: it is not a plain file.`);
    const existing = stat ? readNote(folder, target) : undefined;
    refuseRights(writer, target, existing, deleting, ports);
    if (!note) return deleteNote(folder, target, stat !== undefined);
    if (!stat && !isHandoff(target) && listNotes(folder).filter((other) => !isHandoff(other.name)).length >= MAX_NOTES) {
      throw new NoteRefusal('too_many', `There are ${MAX_NOTES} notes already. Delete an old one, or write in one of yours.`);
    }
    const { text, ...rest } = note;
    const stored: Note = { ...rest, name: target, author: writer.id, modified: ports.now().toISOString() };
    writeFileAtomic(file, noteText(stored, text));
    writeIndex(folder);
    // A single session's name can be typed again, or given again: its own note may be another session's work.
    const over = stat && (existing?.author !== writer.id || (writer.run === SOLO && target === writer.id));
    return `Saved ${file}. The index has its line.${over ? replaced(existing) : ''}`;
  };

  const said = locked(key, ports, change);
  // A team may stay open for days: a candidate it writes can make a review due.
  if (note && !target.includes('_') && writer.team) teamReview(writer.team.run, ports, writer.team);
  return said;
}
