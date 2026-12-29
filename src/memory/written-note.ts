/**
 * What a note with a subject has to say of itself before rein keeps it (ADR 0026, section 1): where it came from and how to
 * check it. A session's note (team/notes.ts) and a candidate of the curator (mcp/curator-tools.ts) are held to the same.
 */
import { posix } from 'node:path';
import { RefusedError } from '../errors.js';
import { SECRET_NAME } from '../fs-util.js';
import { keyLine, MAX_SOURCE, oneLine, type Note } from '../notes.js';
import { clean } from '../shared/clean-text.js';
import { FACT_TYPES, MAX_PATH, MAX_PATHS, repositoryPath } from './checks.js';

const MAX_CHECK_TEXT = 200;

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

/** Where a note with a subject came from, and how to check it. */
export type Origin = Pick<Note, 'source' | 'type' | 'paths' | 'check'>;

/** The same as a caller writes it, each a text. */
export interface WrittenOrigin {
  source?: string;
  type?: string;
  paths?: string;
  check_file?: string;
  check_text?: string;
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
export function originOf(request: WrittenOrigin): Origin {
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
