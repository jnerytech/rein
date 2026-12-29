/**
 * Reading the passwords and keys of a project's `.env` and `.env.local` (ADR 0037): the main checkout's, also from a
 * worktree. Apart from adding a name, so that the hook on a message loads little.
 */
import { join } from 'node:path';
import { readDotenvFile, type DotenvUnreadable } from './dotenv-file.js';
import { contextRoot } from './locations.js';
import { parseEnv, type EnvEntry } from './secret-env.js';

/** In this order: what `.env.local` sets counts over `.env`. */
export const SECRET_FILES = ['.env', '.env.local'] as const;

/** rein's own settings, gateway keys among them: hidden like any value, never added or handed out. */
export const isReinName = (name: string): boolean => /^REIN_/i.test(name);

export interface FileEntry extends EnvEntry {
  /** The full path. */
  file: string;
}

export interface Secrets {
  /** The folder whose files these are. */
  root: string;
  /** Every line of both files, in the order in which each counts over the one before. */
  entries: FileEntry[];
  /** Files that are there and were not read. */
  unread: { file: string; why: Exclude<DotenvUnreadable, 'missing'> }[];
}

export function readSecrets(cwd: string): Secrets {
  const root = contextRoot(cwd);
  const secrets: Secrets = { root, entries: [], unread: [] };
  for (const name of SECRET_FILES) {
    const file = join(root, name);
    const read = readDotenvFile(file);
    if (!('unreadable' in read)) secrets.entries.push(...parseEnv(read.text).map((entry) => ({ ...entry, file })));
    else if (read.unreadable !== 'missing') secrets.unread.push({ file, why: read.unreadable });
  }
  return secrets;
}

/** The line that counts for each name a command may be given. */
export function secretsByName({ entries }: Secrets): Map<string, FileEntry> {
  return new Map(entries.filter(({ name }) => !isReinName(name)).map((entry) => [entry.name, entry]));
}
