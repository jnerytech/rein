/**
 * `rein read` (ADR 0031, section 1): writes one page with the project's documents into rein's state folder, folder 0700
 * and file 0600, says where it is and what was left out, and opens nothing. It changes no file of the project.
 */
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { hasOldCopy, readCopy, type CopySource, type CopyStore } from '../copies/store.js';
import { plain, shellQuote, writeFileAtomic } from '../fs-util.js';
import { matchLang } from '../lang.js';
import { reinStateDir } from '../locations.js';
import type { MenuTexts } from '../menu-texts.js';
import { projectKeyDir, projectPaths } from '../project.js';
import { refused } from '../say.js';
import { printOut, printWhole } from '../terminal.js';
import { collect, type Source } from './collect.js';
import { readPage, type ReadLang } from './page.js';
import { renderDocuments, type Copied } from './render.js';
import { textLang } from './text-lang.js';

export interface ReadPorts {
  cwd: string;
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** The language of the menu, for the page's own words. */
  lang: string;
  texts: MenuTexts['read'];
  /** The ids of the project's recorded teams, for their boards. */
  runs: readonly string[];
}

/** Writes `page` over rein's own page of this project, through no link. */
function writePage(env: NodeJS.ProcessEnv, key: string, page: string): string {
  const folder = join(reinStateDir(env), 'read');
  const file = join(folder, `${key}.html`);
  const at = (path: string) => lstatSync(path, { throwIfNoEntry: false });
  const notOurs = (path: string) => refused((t) => t.read.refused(plain(path)));
  if (at(folder)?.isDirectory() === false) throw notOurs(folder);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
  if (at(file)?.isFile() === false) throw notOurs(file);
  writeFileAtomic(file, page, 0o600);
  return file;
}

/** `<user>@<host>`, the host as the connection reached this machine. */
function sshTarget(env: NodeJS.ProcessEnv): string {
  const address = env.SSH_CONNECTION?.split(' ')[2];
  let host = address ?? hostname();
  if (host.includes(':')) host = `[${host}]`;
  return `${userInfo().username}@${host}`;
}

/** What to do with the written file: nothing is opened, and over SSH it is on another machine. */
function sayNext(file: string, { env, platform = process.platform, texts: t }: ReadPorts): void {
  if (env.SSH_CONNECTION || env.SSH_TTY) {
    printOut(t.scp);
    const from = `${sshTarget(env)}:${file}`;
    printWhole(`  scp ${shellQuote(from)} .`);
    printOut(t.scpAddress);
    return;
  }
  printOut(t.open);
  // A browser installed as a snap sees no hidden folder of the home.
  if (platform === 'linux' && /\/\./.test(file)) {
    printOut(t.snap);
    printWhole(`  cp ${shellQuote(file)} ~/rein-read.html`);
  }
}

/** `source` as the store of copies knows it; undefined for a document that has none (ADR 0034, section 8). */
const copySource = ({ copies, file, path, text }: Source): CopySource | undefined => copies && { group: copies, name: basename(file), label: path, text };

/** What there is of `source` in the language of the copies in `store`. */
function copyIn(store: CopyStore, lang: ReadLang, source: Source): Copied | undefined {
  const known = copySource(source);
  if (!known || textLang(source.text) === lang) return undefined;
  return readCopy(store, known) ?? (hasOldCopy(store, known) ? 'changed' : 'new');
}

export function runRead(ports: ReadPorts): void {
  const { cwd, env, platform = process.platform, texts: t } = ports;
  const lang = (matchLang(ports.lang, ['en', 'pt-BR']) ?? 'en') as ReadLang;
  const { project, sources, leftOut } = collect(cwd, env, ports.runs, lang);
  const sayLeftOut = () => {
    if (!leftOut.length) return;
    printOut(t.leftOut(leftOut.length));
    for (const { path, why } of leftOut) printWhole(`  ${plain(path)}: ${t.why[why]}`);
  };
  if (!sources.length) {
    printOut(t.nothing);
    sayLeftOut();
    return;
  }
  const { key } = projectPaths(cwd, env, () => {});
  const store: CopyStore = { folder: join(projectKeyDir(key, env), 'copies', lang), env };
  const documents = renderDocuments(sources, lang, (source) => (lang === 'en' ? undefined : copyIn(store, lang, source)));
  const file = writePage(env, key, readPage({ project, made: new Date(), lang, documents, leftOut }));
  printOut(t.written(sources.length));
  printWhole(`  ${plain(file)}`);
  printOut(platform === 'win32' ? `${t.private} ${t.windows}` : t.private);
  sayLeftOut();
  sayNext(file, ports);
}
