/**
 * The files of `.rein/memory/facts/` and `archive/`, the reviewed facts of a project (ADR 0026, section 1): how they
 * are read, which of them hold what must not be shared, and the index git may see.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { removeFile, safeRead, writeFileAtomic } from '../fs-util.js';
import { FACT_INDEX, keyLine, noteBody, NOTE_NAME, parsedNote, summary, type Note } from '../notes.js';
import { personalLine, type Personal } from './checks.js';

export const FACTS = 'facts';
export const ARCHIVE = 'archive';
/** A note that is edited by hand may be longer than rein writes one. */
const MAX_FILE_BYTES = 64 * 1024;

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

/** The first line of `text` with a key or something personal that rein knows of. */
const unfitLine = (text: string, who: Personal): number | undefined => keyLine(text) ?? personalLine(text, who)?.line;

/** Whether `file` of a memory folder, as a path from that folder, is one git may be let see: a fact's, or an archived one's. */
export const isFactFile = (file: string): boolean => [FACTS, ARCHIVE].includes(dirname(file)) && file.endsWith('.md');

/**
 * What stands in the way of git seeing `file`: the line with a key, or one with something personal, which the user's yes
 * can still let through (`never` false). Line 0 when rein cannot read the file to tell. Undefined when nothing does.
 */
export function unfitAt(file: string, who: Personal): { line: number; never: boolean } | undefined {
  const read = safeRead(file, MAX_FILE_BYTES);
  if (!('text' in read)) return { line: 0, never: true };
  const key = keyLine(read.text);
  if (key !== undefined) return { line: key, never: true };
  const personal = personalLine(read.text, who)?.line;
  return personal === undefined ? undefined : { line: personal, never: false };
}

/**
 * The facts of the memory `folder`, archived ones too, that hold a key or something personal, as `facts/<name>.md:<line>`:
 * said when git is given `.rein/`, since one may have been accepted while the folder was hidden.
 */
export function unfitFacts(folder: string, who: Personal): string[] {
  return [FACTS, ARCHIVE].flatMap((dir) =>
    filesOfFacts(join(folder, dir)).flatMap((fact) => {
      const line = unfitLine(fact.text, who);
      return line === undefined ? [] : [`${dir}/${fact.name}.md:${line}`];
    }),
  );
}

/**
 * Writes `INDEX.md` again from the facts' own files, or removes it when none is left to list. It is the file for who has no
 * rein, so it lists every fact that holds no key and nothing personal rein knows of, accepted here or not.
 */
export function writeFactIndex(folder: string, who: Personal): void {
  const index = join(folder, FACT_INDEX);
  const lines = filesOfFacts(join(folder, FACTS))
    .filter((fact) => unfitLine(fact.text, who) === undefined)
    .map((fact) => `- [${fact.name}](${FACTS}/${fact.name}.md) — ${summary(fact.note)}`);
  if (lines.length) writeFileAtomic(index, `# Facts\n\n${lines.join('\n')}\n`);
  else if (lstatSync(index, { throwIfNoEntry: false })) removeFile(index);
}
