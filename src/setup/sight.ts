/**
 * What git will see once a plan is applied, for the person to read before their yes (ADR 0033, section 9): what the plan
 * writes, what it moves, and what is in `.rein/` already and becomes visible. A file with a key, or with a value of the
 * project's `.env`, stops the plan; something personal is said.
 */
import { join } from 'node:path';
import { safeRead } from '../fs-util.js';
import { memoryToCome, newlySeen, secretLine, secretLineOf, secretValues, seenAfter, type Showing } from '../git-sight.js';
import { personalLines, thisMachine } from '../memory/checks.js';
import { shown } from '../project.js';
import { refused } from '../say.js';
import type { StorageMove } from '../project-storage.js';
import { REIN_DIR } from '../storage.js';

/** The most rein reads of a file to look for something personal. */
const MAX_PERSONAL_BYTES = 1024 * 1024;

/** A file the plan writes. */
export interface Written {
  path: string;
  text: string;
  isSeen: boolean;
}

export interface Sight {
  /** The files git will see: written, moved, or in `.rein/` already. */
  seen: string[];
  /** The lines with something personal that rein knows of, said and not refused. */
  personal: { path: string; line: number; what: string }[];
}

interface SightInput {
  root: string;
  env: NodeJS.ProcessEnv;
  showing: Showing;
  written: readonly Written[];
  /** The copies brought for everyone: checked and named, what is personal in them being said with them. */
  /** `isAddedTo`: what the file has now stays in it. */
  copies: readonly { path: string; text: string; isAddedTo?: true }[];
  moves: readonly StorageMove[];
  /** Private files the person is asked about: their lines with something personal are said before the yes. */
  offered: readonly StorageMove[];
}

const textOf = (path: string): string => {
  const read = safeRead(path, MAX_PERSONAL_BYTES);
  return 'text' in read ? read.text : '';
};

/** Refused, naming each file and line and never a value, when a file git would see holds a key or a value of `.env`. */
export function sightOf({ root, env, showing, written, copies, moves, offered }: SightInput): Sight {
  const values = secretValues(root, env);
  const rein = join(root, REIN_DIR);
  const moved = new Set(moves.map((move) => move.from));
  // What becomes visible where it is, and is not written over by the plan: the new text is what is read then.
  const rewritten = new Set([...written, ...copies.filter((copy) => !copy.isAddedTo)].map((file) => file.path));
  const already = newlySeen(root, showing).filter((file) => !moved.has(file) && !rewritten.has(file));
  const arriving = moves.filter((move) => move.to.startsWith(rein) && !rewritten.has(move.to) && seenAfter(root, move.to, showing));
  const read = [
    ...written.filter((file) => file.isSeen).map((file) => ({ path: file.path, text: () => file.text, line: () => secretLine(file.text, values) })),
    ...arriving.map((move) => ({ path: move.to, text: () => textOf(move.from), line: () => secretLineOf(move.from, values) })),
    ...already.map((path) => ({ path, text: () => textOf(path), line: () => secretLineOf(path, values) })),
  ];
  const copied = copies.map(({ path, text }) => ({ path, line: () => secretLine(text, values) }));
  const secrets = [...read, ...copied].flatMap(({ path, line }) => {
    const at = line();
    if (at === undefined) return [];
    const where = at ? `:${at}` : '';
    return [`  ${shown(root, path)}${where}`];
  });
  if (secrets.length) throw refused((texts) => texts.storage.showsSecret([...new Set(secrets)].join('\n')));
  const asked = offered.filter((move) => !moved.has(move.from) && !rewritten.has(move.to)).map((move) => ({ path: move.to, text: () => textOf(move.from) }));
  const who = read.length || asked.length ? thisMachine(root) : undefined;
  const personal = [...read, ...asked].flatMap(({ path, text }) => personalLines(text(), who!).map((one) => ({ path, ...one })));
  // What rein writes of its own on the way there, which git sees as well.
  const own = moves.length || showing.gitignore === false ? memoryToCome(root, showing, moves.map((move) => move.to)) : [];
  return { seen: [...new Set([...read, ...copied].map(({ path }) => path).concat(own))], personal };
}
