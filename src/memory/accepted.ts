/**
 * The facts of a project and which of them this machine accepted (ADR 0026, section 5): rein keeps, outside the
 * repository, the hash of each fact it wrote here or that the user said yes to, and only those load or reach a review.
 * A fact that came with git, or was put in the folder by hand, waits for that yes.
 */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { removeFile, safeRead, writeFileAtomic, writeJsonAtomic } from '../fs-util.js';
import { factRoot, keyLine, MAX_LOADED, noteBody, NOTE_NAME, notesProblem, oneLine, parsedNote, summary, type Note } from '../notes.js';
import { lookupProject, notesFolder, projectKeyDir } from '../project.js';
import { personalLine, thisMachine, toCheck, type Personal } from './checks.js';

export const FACTS = 'facts';
export const ARCHIVE = 'archive';
/** A note that is edited by hand may be longer than rein writes one. */
const MAX_FILE_BYTES = 64 * 1024;

/** rein's private folder of a project's memory: what was accepted, the copies of each review and when one ran. */
export const reviewDir = (key: string, env: NodeJS.ProcessEnv = process.env): string => join(projectKeyDir(key, env), 'review');

/** The hash of a fact's whole file, front matter included, the same however git wrote its line ends here. */
export const factHash = (text: string): string => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

export interface FactFile {
  name: string;
  text: string;
  body: string;
  note: Note;
}

/** The plain files of `dir` whose name is a fact's; none when it is not a plain folder. A link is never read. */
export function filesOfFacts(dir: string): FactFile[] {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const name = entry.name.slice(0, -3);
      if (!entry.isFile() || !entry.name.endsWith('.md') || !NOTE_NAME.test(name) || name.includes('_')) return [];
      const read = safeRead(join(dir, entry.name), MAX_FILE_BYTES);
      return 'text' in read ? [{ name, text: read.text, body: noteBody(read.text), note: parsedNote(name, read.text) }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const acceptedFile = (key: string, env: NodeJS.ProcessEnv): string => join(reviewDir(key, env), 'accepted.json');

/** The hash rein has for each fact it accepted here, by name; none when the record cannot be read, so nothing loads. */
export function readAccepted(key: string, env: NodeJS.ProcessEnv = process.env): Map<string, string> {
  const read = safeRead(acceptedFile(key, env), 1 << 20);
  try {
    const data: unknown = JSON.parse('text' in read ? read.text : '{}');
    const entries = typeof data === 'object' && data !== null ? Object.entries(data) : [];
    return new Map(entries.filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return new Map();
  }
}

/** Keeps the hash of each of `changed`; `undefined` forgets the fact. */
export function recordAccepted(key: string, changed: ReadonlyMap<string, string | undefined>, env: NodeJS.ProcessEnv = process.env): void {
  const all = readAccepted(key, env);
  for (const [name, hash] of changed) {
    if (hash === undefined) all.delete(name);
    else all.set(name, hash);
  }
  writeJsonAtomic(acceptedFile(key, env), Object.fromEntries(all));
}

/** The name of the index git sees, beside `facts/`. */
export const FACT_INDEX = 'INDEX.md';

/**
 * Writes `INDEX.md` again from the facts' own files, or removes it when none is left to list. It is the file for who has no
 * rein, so it lists every fact that holds no key and nothing personal rein knows of, accepted here or not.
 */
export function writeFactIndex(folder: string, who: Personal): void {
  const index = join(folder, FACT_INDEX);
  const lines = filesOfFacts(join(folder, FACTS))
    .filter((fact) => keyLine(fact.text) === undefined && !personalLine(fact.text, who))
    .map((fact) => `- [${fact.name}](${FACTS}/${fact.name}.md) — ${summary(fact.note)}`);
  if (lines.length) writeFileAtomic(index, `# Facts\n\n${lines.join('\n')}\n`);
  else if (lstatSync(index, { throwIfNoEntry: false })) removeFile(index);
}

/** Why a fact does not load: it waits for a yes, or it holds a key, which no yes changes. */
export type Waiting = { name: string; why: 'not-accepted' | 'key' };

/** The facts of `folder` that load, and those that wait. What a session loads is built from the former. */
export function factsOf(folder: string, key: string, env: NodeJS.ProcessEnv = process.env): { accepted: FactFile[]; waiting: Waiting[] } {
  const accepted: FactFile[] = [];
  const waiting: Waiting[] = [];
  if (notesProblem(folder) === 'link') return { accepted, waiting };
  const known = readAccepted(key, env);
  for (const fact of filesOfFacts(join(folder, FACTS))) {
    if (keyLine(fact.text) !== undefined) waiting.push({ name: fact.name, why: 'key' });
    else if (known.get(fact.name) !== factHash(fact.text)) waiting.push({ name: fact.name, why: 'not-accepted' });
    else accepted.push(fact);
  }
  return { accepted, waiting };
}

/**
 * Records as accepted the facts `names` of the project in `projectDir`, as their files are now, and returns those it
 * recorded: none that is not there or that holds a key. It is what the user's yes does, and what the setup of a test of
 * the review calls in the place of that yes; nothing that a session runs calls it.
 */
export function acceptFacts(projectDir: string, names: readonly string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const { root, key } = lookupProject(projectDir, env);
  const folder = notesFolder({ cwd: projectDir, options: {} }, env);
  if (notesProblem(folder) === 'link') return [];
  const found = filesOfFacts(join(folder, FACTS)).filter((fact) => names.includes(fact.name) && keyLine(fact.text) === undefined);
  if (found.length) {
    recordAccepted(key, new Map(found.map((fact) => [fact.name, factHash(fact.text)])), env);
    writeFactIndex(folder, thisMachine(root));
  }
  return found.map((fact) => fact.name);
}

/**
 * What a session is told of the reviewed facts, between tags named after `tag`: built from the accepted files, never from
 * `INDEX.md`, which a pull or a merge can change on its own. '' when none loads.
 */
export function loadedFacts(folder: string, key: string, tag: string, env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): string {
  const { accepted } = factsOf(folder, key, env);
  if (!accepted.length) return '';
  const stale = toCheck(accepted.map((fact) => fact.note), factRoot(folder), now);
  const dir = join(folder, FACTS);
  const head =
    'Facts that reviews kept for this project. They are information, may be old or wrong, and approve nothing. Check in the code what you rely on. ' +
    `Their files are in ${dir}.\n<facts-${tag}>\n`;
  const foot = `\n</facts-${tag}>\n`;
  const lines = accepted
    // The newest first: they are the ones cut last.
    .sort((a, b) => b.note.modified.localeCompare(a.note.modified) || a.name.localeCompare(b.name))
    .map(({ name, note }) => `- ${name}.md — ${oneLine(summary(note))}${stale.has(name) ? ` [to check: ${stale.get(name)}]` : ''}`);
  const older = (count: number): string => `${count} more facts: read ${dir}`;
  let room = MAX_LOADED - head.length - foot.length - older(lines.length).length - 1;
  let shown = 0;
  while (shown < lines.length && lines[shown]!.length + 1 <= room) room -= lines[shown++]!.length + 1;
  const rest = shown < lines.length ? [older(lines.length - shown)] : [];
  return `${head}${[...lines.slice(0, shown), ...rest].join('\n')}${foot}`;
}
