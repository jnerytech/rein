/**
 * What of a text of a setup is in a text from outside the project (ADR 0033, section 9): what is above the project and
 * the person's own instructions may belong to another client or employer, and the session that drafted the setup is what
 * may be confused, so rein compares them itself.
 */
import { lstatSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { byCode } from '../by-code.js';
import { claudeConfigDir } from '../claude-store.js';
import { tildePath } from '../file-place.js';
import { safeRead } from '../fs-util.js';
import { checkoutRoot } from '../locations.js';
import { textsAbovePaths } from '../repo-only.js';
import { splitLines } from '../text-lines.js';
import type { PlanWorld } from './plan.js';

const MAX_OUTSIDE_BYTES = 64 * 1024;
const MAX_OUTSIDE_FILES = 200;
/** A shorter line, as a heading, says nothing of where a text came from. */
const MIN_LINE = 20;

export interface Outside {
  /** The lines of a planned text, by the file's name, that are in one outside. */
  same: { name: string; lines: number[]; from: string }[];
  /** Whether there is such a text at all: it may be said in other words. */
  hasTexts: boolean;
  unread: string[];
}

/** A line without its list mark, capitals and repeated spaces. */
const bare = (line: string): string => line.replace(/^\s*(?:(?:[-*+>]|#+|\d+[.)])\s+)*/, '').replaceAll(/\s+/g, ' ').trim().toLowerCase();

/** `path` itself, or the Markdown files below it; a link is named as it is, to be said as not read. */
function markdownUnder(path: string): string[] {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return stat ? [path] : [];
  let names: string[];
  try {
    names = readdirSync(path).toSorted(byCode);
  } catch {
    return [path];
  }
  return names.flatMap((name) => {
    const inside = join(path, name);
    const isFolder = lstatSync(inside, { throwIfNoEntry: false })?.isDirectory();
    return isFolder || name.endsWith('.md') ? markdownUnder(inside) : [];
  });
}

/** Compares `texts`, each with the name the screen calls it, with the files outside the project. Reads through no link. */
export function outsideOf({ cwd, env }: Pick<PlanWorld, 'cwd' | 'env'>, texts: readonly { name: string; text: string }[]): Outside {
  const out: Outside = { same: [], hasTexts: false, unread: [] };
  if (!texts.length) return out;
  const claudeDir = claudeConfigDir(env);
  const roots = [...textsAbovePaths(checkoutRoot(cwd), claudeDir), join(claudeDir, 'CLAUDE.md'), join(claudeDir, 'rules')];
  const planned = texts.map(({ name, text }) => ({ name, lines: splitLines(text).map(bare) }));
  for (const path of [...new Set(roots.flatMap(markdownUnder))].slice(0, MAX_OUTSIDE_FILES)) {
    const read = safeRead(path, MAX_OUTSIDE_BYTES);
    const shown = tildePath(path, homedir());
    if (!('text' in read)) {
      if (read.unreadable !== 'missing') out.unread.push(shown);
      continue;
    }
    out.hasTexts = true;
    const theirs = new Set(splitLines(read.text).map(bare).filter((line) => line.length >= MIN_LINE));
    for (const { name, lines } of planned) {
      const equal = lines.flatMap((line, i) => (theirs.has(line) ? [i + 1] : []));
      if (equal.length) out.same.push({ name, lines: equal, from: shown });
    }
  }
  return out;
}
