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
import { saveTranslation, translationChoice } from '../project-answers.js';
import { refused } from '../say.js';
import { printOut, printWhole } from '../terminal.js';
import { collect, type Source } from './collect.js';
import { readPage, type ReadLang } from './page.js';
import { renderDocuments, type Copied } from './render.js';
import { textLang } from './text-lang.js';
import { translateForReading, writeKnownCopies, type TranslationPorts } from './translation.js';

export interface ReadPorts {
  cwd: string;
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** The language of the menu, for the page's own words. */
  lang: string;
  texts: MenuTexts;
  /** The ids of the project's recorded teams, for their boards. */
  runs: readonly string[];
  /** Turns the translation of this project's documents on or off (ADR 0034). */
  translate?: boolean;
  /** There where a person can answer and stop it. */
  translation?: TranslationPorts;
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
function sayNext(file: string, { env, platform = process.platform, texts: { read: t } }: ReadPorts): void {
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
function copyIn(store: CopyStore, lang: ReadLang, source: Source, off: boolean): Copied | undefined {
  const known = copySource(source);
  if (!known || textLang(source.text) === lang) return undefined;
  const copy = readCopy(store, known);
  // Where nothing is translated, a document in English lacks nothing.
  if (copy || off) return copy;
  return hasOldCopy(store, known) ? 'changed' : 'new';
}

/** Keeps the person's choice, and says it. */
function chooseTranslation({ cwd, env, texts: { read: t }, translate, translation }: ReadPorts, lang: ReadLang): void {
  if (translate === undefined) return;
  // Off needs nobody: it sends less.
  if (translate && !translation) throw refused((x) => x.read.translation.person);
  saveTranslation(cwd, { off: !translate }, env);
  printOut(translate ? t.translation.on : t.translation.off);
  if (translate && lang !== 'pt-BR') printOut(t.translation.english);
}

/** The newest first: what the person is most likely to open. */
function newestFirst(sources: readonly Source[]): Source[] {
  const changed = new Map(sources.map(({ file }) => [file, lstatSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0]));
  return sources.toSorted((a, b) => changed.get(b.file)! - changed.get(a.file)!);
}

export async function runRead(ports: ReadPorts): Promise<void> {
  const { cwd, env, platform = process.platform, texts: { read: t } } = ports;
  const lang = (matchLang(ports.lang, ['en', 'pt-BR']) ?? 'en') as ReadLang;
  chooseTranslation(ports, lang);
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
  const { off } = translationChoice(cwd, env);
  const write = (): string => {
    const documents = renderDocuments(sources, lang, (source) => (lang === 'en' ? undefined : copyIn(store, lang, source, off)));
    return writePage(env, key, readPage({ project, made: new Date(), lang, documents, leftOut }));
  };
  const translation = lang === 'pt-BR' && ports.translation && !off ? { cwd, env, store, lang, texts: ports.texts, ports: ports.translation } : undefined;
  const known = translation && (await writeKnownCopies(newestFirst(sources).flatMap((source) => copySource(source) ?? []), translation));
  const file = write();
  printOut(t.written(sources.length));
  printWhole(`  ${plain(file)}`);
  printOut(platform === 'win32' ? `${t.private} ${t.windows}` : t.private);
  sayLeftOut();
  sayNext(file, ports);
  known?.sayKnown();
  if (translation && known?.plans.length && (await translateForReading(known.plans, translation))) write();
}
