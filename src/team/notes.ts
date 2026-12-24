/**
 * Writing the team's notes (ADR 0023, section 1a): who calls, what that session may change, the limits and the index.
 * `write_note` of the team's tools and `rein note` are both this one function, and `rein note` is also a single session's
 * (ADR 0024). The sender is a claim, as for `tell`.
 */
import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RefusedError, UsageError } from '../args.js';
import { removeFile, writeFileAtomic } from '../fs-util.js';
import {
  HANDOFF,
  isHandoff,
  keyLine,
  listNotes,
  MAX_DESCRIPTION,
  MAX_HANDOFF_BYTES,
  MAX_NOTE_BYTES,
  MAX_NOTES,
  NOTE_NAME,
  noteFile,
  noteText,
  NOTES_PROBLEMS,
  notesProblem,
  oneLine,
  readNote,
  SOLO,
  SOLO_SESSION_ENV,
  writeIndex,
  type Note,
} from '../notes.js';
import { ignoreReinDir, lookupProject, notesFolder, withProjectLock } from '../project.js';
import { clean } from '../shared/clean-text.js';
import { maySoloNoteBe, SOLO_FOLDER_ENV, SOLO_PERSONA_ENV, soloNoteName } from '../solo-notes.js';
import { prepareSelfIgnored, REIN_DIR } from '../storage.js';
import { isRunActive } from './run-state.js';
import { LEAD_NAME, LEAD_PERSONA } from './definition.js';
import { realPorts, type TeamPorts } from './ports.js';
import type { TeamRun } from './registry.js';
import { RUN_ENV } from './session-args.js';
import { senderOf, TellRefusal } from './tell.js';

/** Longer than a project's lock is usually waited for: every member of a team may write at once. */
const LOCK_MS = 20_000;
const MAX_SUBJECT = 64;
/** `memory` is the index on a disk that does not tell capitals apart; the others are devices on Windows. */
const RESERVED = /^(memory|con|prn|aux|nul|com\d|lpt\d)$/;

export type NoteCode =
  | 'no_team_session'
  | 'not_a_session'
  | 'another_program'
  | 'bad_subject'
  | 'bad_description'
  | 'bad_text'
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
}

interface Writer {
  /** The project's folder and the notes folder the session started with, as a team's record has them. */
  project: { cwd: string; options: { memory?: string } };
  /** The run of the team, or `solo` for a single session. */
  run: string;
  /** `<run>_<member>`, the name of its own note. */
  id: string;
  lead: boolean;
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
  return { project: run, run: run.run, id: `${run.run}_${sender.member?.name ?? LEAD_NAME}`, lead: !sender.member };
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
  if (run === SOLO) {
    if (target === writer.id) return;
    // A single session that is closed leaves its note to any single session, or to a team's lead.
    if (deleting && (writer.lead || writer.run === SOLO) && !soloOpen(target, ports)) return;
    throw new NoteRefusal('not_yours', `${target} is another session's note: only that session writes it. Once it is closed, a single session or a lead may delete it.`);
  }
  if (writer.run === SOLO) throw new NoteRefusal('not_yours', `${target} is a team's note: a session outside a team does not change it.`);
  if (run === writer.run) {
    if (isHandoff(target)) {
      if (!writer.lead) throw new NoteRefusal('lead_only', 'The handoff is the lead\'s note.');
      return;
    }
    if (target === writer.id || (writer.lead && deleting)) return;
    throw new NoteRefusal('not_yours', `${target} is another session's note: only that session writes it.`);
  }
  // A team that is over leaves its notes to the lead of any team of the project.
  if (writer.lead && deleting && !isLive(recordOf(run, ports), ports)) return;
  throw new NoteRefusal('not_yours', `${target} is another team's note: only a lead deletes it, once that team has no live session.`);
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

/** The text and index line a note is stored with, or why it is refused. */
function checked(target: string, request: NoteRequest): { description: string; text: string } {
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
  return { description, text };
}

/** Makes the folder, so that git does not see it, and refuses one rein would not read. */
function prepare(folder: string, root: string, env: NodeJS.ProcessEnv): void {
  const refuse = (): void => {
    const problem = notesProblem(folder);
    if (problem) throw new NoteRefusal('unsafe_folder', `rein writes no note in ${folder}: ${NOTES_PROBLEMS[problem]}.`);
  };
  refuse();
  if (folder === join(root, REIN_DIR, 'memory')) {
    ignoreReinDir(root, env);
    prepareSelfIgnored(root, 'memory');
  } else mkdirSync(folder, { recursive: true });
  refuse();
}

/** Said when a note was written over another's: the writer may not have known it was there. */
function replaced(note: Note | undefined): string {
  if (!note?.author) return ' It replaced a note that no session wrote.';
  const day = note.modified.slice(0, 10);
  const on = day ? ` on ${day}` : '';
  return ` It replaced a note that ${note.author} wrote${on}.`;
}

/** Writes or deletes a note as the session that calls, rewrites the index, and says what was done. */
export function writeNote(request: NoteRequest, ports: TeamPorts = realPorts()): string {
  const writer = writerOf(ports);
  const deleting = request.text.trim() === '';
  const target = targetOf(writer, request.subject, deleting);
  const folder = notesFolder(writer.project, ports.env);
  const { root, key } = lookupProject(writer.project.cwd, ports.env);
  const note = deleting ? undefined : checked(target, request);

  const change = (): string => {
    prepare(folder, root, ports.env);
    const file = noteFile(folder, target);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw new NoteRefusal('unsafe_folder', `rein writes no note over ${file}: it is not a plain file.`);
    const existing = stat ? readNote(folder, target) : undefined;
    refuseRights(writer, target, existing, deleting, ports);
    if (!note) {
      if (!stat) throw new NoteRefusal('no_note', `There is no note ${target}.`);
      removeFile(file);
      writeIndex(folder);
      return `Deleted ${target}.md.`;
    }
    if (!stat && !isHandoff(target) && listNotes(folder).filter((other) => !isHandoff(other.name)).length >= MAX_NOTES) {
      throw new NoteRefusal('too_many', `There are ${MAX_NOTES} notes already. Delete an old one, or write in one of yours.`);
    }
    writeFileAtomic(file, noteText({ name: target, description: note.description, author: writer.id, modified: ports.now().toISOString() }, note.text));
    writeIndex(folder);
    // A single session's name can be typed again, or given again: its own note may be another session's work.
    const over = stat && (existing?.author !== writer.id || (writer.run === SOLO && target === writer.id));
    return `Saved ${file}. The index has its line.${over ? replaced(existing) : ''}`;
  };

  try {
    return withProjectLock(key, ports.env, change, undefined, LOCK_MS);
  } catch (err) {
    // The project's lock, held by another rein.
    if (err instanceof RefusedError && !(err instanceof NoteRefusal)) throw new NoteRefusal('busy', err.message);
    throw err;
  }
}
