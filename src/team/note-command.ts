/**
 * `rein note`, and the text piped to it or to `rein team tell`. A module of its own: sessions run the command many
 * times, and it loads no other command (ADR 0026).
 */
import { dropGitRepositoryEnv } from '../locations.js';
import { HANDOFF } from '../notes.js';
import { refused, usage } from '../say.js';
import { MAX_MAIL_TEXT } from '../shared/mail.js';
import { SOLO_PERSONA_ENV } from '../solo-notes.js';
import { printOut } from '../terminal.js';
import { writeNote, type NoteRequest } from './notes.js';
import { RUN_ENV } from './session-args.js';

/** What is piped to `rein team tell`, `rein note` or `rein setup save`; reading stops soon after `most`, what a message or a note holds. */
export async function textFromInput(command: string, input: NodeJS.ReadStream = process.stdin, most = MAX_MAIL_TEXT): Promise<string> {
  if (input.isTTY) throw usage((t) => t.commandErrors.noText(command));
  input.setEncoding('utf8');
  let text = '';
  for await (const chunk of input) {
    text += chunk as string;
    if (text.length > most) break;
  }
  return text;
}

/** The lines that say where a note with a subject came from and how to check it, right after its description. */
const NOTE_HEADER = /^(source|type|paths|check_file|check_text):(.*)$/;

/** `rein note [<subject>]`: writes a note of the project from standard input, as a session of a team or a single one. */
export async function runNote(argv: readonly string[]): Promise<void> {
  dropGitRepositoryEnv();
  const [subject, ...extra] = argv;
  // Never an argument, as for `rein team tell`: the description and the text come from a file.
  if (subject?.startsWith('-') || extra.length) throw usage((t) => t.commandErrors.noteUsage);
  // Said before the text is read, so that nobody writes one for nothing.
  if (!process.env[RUN_ENV] && !process.env[SOLO_PERSONA_ENV]) {
    throw refused((t) => t.commandErrors.noteOutside);
  }
  const input = await textFromInput('rein note [<subject>]');
  // Reading stopped there: what is left would be cut off.
  if (input.length > MAX_MAIL_TEXT) throw usage((t) => t.commandErrors.noteTooLong);
  const [description = '', ...body] = input.replaceAll(/\r\n?/g, '\n').split('\n');
  const origin: Pick<NoteRequest, 'source' | 'type' | 'paths' | 'check_file' | 'check_text'> = {};
  // A session's own note and the handoff have no origin: such a line is text there.
  while (subject && subject !== HANDOFF) {
    const [, key, value = ''] = NOTE_HEADER.exec(body[0] ?? '') ?? [];
    if (!key) break;
    origin[key as keyof typeof origin] = value.trim();
    body.shift();
  }
  const text = body.join('\n').trim();
  // An empty file deletes the note; one with a first line alone is more likely a mistake than a wish to delete.
  if (!text && input.trim()) throw usage((t) => t.commandErrors.noteNoBody);
  printOut(writeNote({ description: description.trim(), text, ...(subject ? { subject } : {}), ...origin }));
}
