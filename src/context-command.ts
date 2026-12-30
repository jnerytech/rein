/** `rein context` and what a session does with a project's context as it opens: edit, promote, show, offer the setup and tell of changes (ADR 0003; ADR 0015). */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, resolve, sep, toNamespacedPath } from 'node:path';
import { insideSession } from './connection.js';
import { editorCommand } from './editor-command.js';
import { unknownPersona } from './args.js';
import { type ContextLayer, CONTEXT_SEGMENTS, contextBase, contextDirs, contextFolder, lineCount, MAX_CONTEXT_LINES, projectName, readContextFile, projectPersonaFiles, readPersonaText } from './context.js';
import { globalInstructions } from './bring.js';
import { byCode } from './by-code.js';
import { configPathProblem } from './rein-path.js';
import { checkoutRoot, git, projectReinDir } from './locations.js';
import { copyNewFile, plain, safeRead, shellQuote, writeFileAtomic, writeNewFile } from './fs-util.js';
import { MENU_TEXTS, type MenuTexts } from './menu-texts.js';
import { contextCopyMarks, markLabel } from './prompt-copy.js';
import { badLine, refused, saidIn, drawnRefused } from './say.js';
import { asRein, printErr, printOut, shownPath } from './terminal.js';
import { assertReinPath, inWorkTree, isIgnored, REIN_DIR } from './storage.js';
import {
  isProject,
  type ProjectRecord,
  type ProjectLookup,
  originRemote,
  projectKeyDir,
  projectPrivateDir,
  recordFile,
  readRecord,
  readRecords,
  writeRecord,
  lookupProject,
  linkProject,
  ignoreReinDir,
  projectStorage,
  movedHint,
  contextFiles,
} from './project.js';

/** Opens the user's editor on `path`, chosen as git does, so it may carry arguments (`code --wait`). */
export function openEditor(path: string, env: NodeJS.ProcessEnv): void {
  const editor = editorCommand(path, env);
  // Ctrl+C reaches the editor too; rein waits for it to end, to clean up.
  const ignore = (): void => {};
  process.on('SIGINT', ignore);
  const { status, error } = spawnSync(editor.command, editor.args, { stdio: 'inherit', env: editor.env, windowsVerbatimArguments: editor.windowsVerbatimArguments });
  process.off('SIGINT', ignore);
  if (error) throw error;
  if (status !== 0) throw refused((t) => t.contextErrors.editorFailed(editor.name));
}

/** Writes a project record, or says why not: that must not keep the user from what they came to do. */
function trySave(write: () => void, warn: (line: string) => void, texts: MenuTexts = MENU_TEXTS.en): boolean {
  try {
    write();
    return true;
  } catch (err) {
    warn(asRein(texts.contextSay.notRecorded((err as Error).message)));
    return false;
  }
}

/** Records the folder of a project under its key. */
function recordProject({ root, key, recorded }: ProjectLookup, env: NodeJS.ProcessEnv, texts: MenuTexts, warn: (line: string) => void): boolean {
  const saved = trySave(() => writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root) }), warn, texts);
  if (!recorded && !git(root, 'rev-parse', '--git-dir')) {
    warn(texts.launch.notInGit(root, `rein context link ${shellQuote(key)}`));
  }
  return saved;
}

/** Creates `path` empty; false when something is already there. */
function createFile(path: string): boolean {
  try {
    writeNewFile(path, '');
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

/** Whether the context file has text: spaces and line breaks are none. */
const hasText = (path: string): boolean => existsSync(path) && readFileSync(path, 'utf8').trim() !== '';

/** Waits until the person says, in the terminal, that they are done in the editor. */
export type EditorDone = () => void;

/**
 * Removes a new context file that got no text, with the `.gitignore` written for it (`ignore`), and
 * the folders made for it (`madeDir` is the first) while they are empty. False when the file has text.
 */
function discardEmpty(path: string, madeDir: string | undefined, ignore?: string): boolean {
  if (hasText(path)) return false;
  rmSync(path, { force: true });
  if (ignore !== undefined) rmSync(ignore, { force: true });
  if (madeDir === undefined) return true;
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    try {
      rmdirSync(dir);
    } catch {
      return true; // Not empty: something else is in it.
    }
    // On Windows `mkdirSync` gives the folder it made in the `\\?\` form.
    if (toNamespacedPath(resolve(dir)) === toNamespacedPath(resolve(madeDir))) return true;
  }
}

/** Where a context file goes without a flag: the repository's `.rein/personas/en/` for a project that keeps its files there, else this project's private folder. */
export function defaultContextLayer(cwd: string, env: NodeJS.ProcessEnv): ContextLayer {
  return projectStorage(cwd, env).mode === 'repo' ? 'repo' : 'project';
}

/** Records the text of a file the user has just edited by hand as seen; false when there is none to record. */
function markEdited(cwd: string, layer: ContextLayer, name: string, path: string, env: NodeJS.ProcessEnv, warn: (line: string) => void): boolean {
  try {
    const text = readContextFile(path);
    if (text === undefined) return false;
    markContextSeen(cwd, [{ layer, name, text }], env, warn);
    return true;
  } catch {
    return false; // A file that cannot be used is not recorded; the next session says why.
  }
}

/**
 * Refuses a write through a symbolic link on the way to a context file: in the repository's `.rein/`, where git commits
 * links, and in the user's layers, where any session of the user can write one. A link above the layer's root is the
 * user's own choice.
 */
function assertNoLinkAt(path: string, layer: ContextLayer): void {
  if (layer === 'repo') {
    assertReinPath(repoRootOf(path), ...CONTEXT_SEGMENTS, basename(path));
    return;
  }
  const base = contextBase(path);
  const problem = base === undefined ? undefined : configPathProblem(base, ...CONTEXT_SEGMENTS, basename(path));
  if (problem) throw refused((t) => t.contextErrors.link(problem.path));
}

/** After an edit that left a file: says when only this machine has it, or records the project whose private folder holds it. */
function keepEdited(cwd: string, layer: ContextLayer, path: string, env: NodeJS.ProcessEnv, out: (line: string) => void, texts: MenuTexts): void {
  if (layer === 'repo' && isIgnored(path)) out(asRein(texts.storage.onlyHere, process.stdout));
  if (layer !== 'project') return;
  // So the file is still found if the folder moves. A project that seems to have moved is left
  // unrecorded, or no session would ask about it again.
  const project = lookupProject(cwd, env);
  if (!project.moved) recordProject(project, env, texts, out);
}

function editContext(cwd: string, name: string, chosen: ContextLayer | undefined, env: NodeJS.ProcessEnv, out: (line: string) => void, texts: MenuTexts, done?: EditorDone): void {
  const t = texts.contextSay;
  const said = (line: string): void => out(asRein(line, process.stdout));
  const { paths, notes } = contextFiles(cwd, name, env, texts);
  const layer = chosen ?? defaultContextLayer(cwd, env);
  // The default moved to the repository's folder: a private file at the old place is still read, so say where it is.
  if (chosen === undefined && layer === 'repo' && statSync(paths.project, { throwIfNoEntry: false })?.isFile()) {
    said(t.alsoPrivate(paths.project));
  }
  if (layer === 'project') notes.forEach(out);
  const path = paths[layer];
  assertNoLinkAt(path, layer);
  const madeDir = mkdirSync(dirname(path), { recursive: true });
  const created = createFile(path);
  const root = repoRootOf(path);
  const ignore = layer === 'repo' && ignoreReinDir(root, env) ? join(root, REIN_DIR, '.gitignore') : undefined;
  said(t.editing(shownPath(path, checkoutRoot(cwd), process.stderr)));
  // Set while the editor may still have the file open: rein removes nothing then.
  let open = false;
  try {
    openEditor(path, env);
    // Notepad, or `code` without `--wait`, can hand the terminal back with the file still open. So the person says when
    // they are done, before rein reads what is there: on Windows always, elsewhere before a new empty file is removed.
    if (process.platform === 'win32' || (created && !hasText(path))) {
      open = true;
      if (done) {
        done();
        open = false;
      }
    }
  } finally {
    // An edit that wrote nothing leaves nothing, which would otherwise block a later `promote`.
    if (created && !open && discardEmpty(path, madeDir, ignore)) said(t.removed(path));
    else keepEdited(cwd, layer, path, env, out, texts);
    // This text came from the user's own hand: it is not a change made outside rein.
    markEdited(cwd, layer, name, path, env, out);
  }
}

/** The file `rein context new` has Claude write. */
export interface ContextTarget {
  path: string;
  layer: ContextLayer;
  /** Whether the file is there already: Claude reads it and proposes changes. */
  exists: boolean;
  /** What to tell the user before the session opens. */
  notes: string[];
}

/** Refuses a path with a control character: it goes into a prompt and the terminal, where a newline in a folder name could carry text of its own. */
export function assertPlainPath(path: string): void {
  if (/\p{Cc}/u.test(path)) throw refused((t) => t.contextErrors.contextControl(JSON.stringify(path)));
}

/**
 * Where the `name` context file goes for `layer`, the same place `rein context edit` resolves; without a layer, the repository's
 * `.rein/personas/en/` for a project that keeps its files there, else the private folder of this project. Writes nothing.
 */
export function contextTarget(cwd: string, name: string, layer: ContextLayer | undefined, env: NodeJS.ProcessEnv = process.env): ContextTarget {
  const chosen = layer ?? defaultContextLayer(cwd, env);
  const { paths, notes } = contextFiles(cwd, name, env);
  const path = paths[chosen];
  // The path goes into a prompt and the terminal: a control character (a newline in a folder name) could carry text of its own.
  assertPlainPath(path);
  return { path, layer: chosen, exists: statSync(path, { throwIfNoEntry: false })?.isFile() === true, notes: chosen === 'project' ? notes : [] };
}

/** Makes the target's folder ready, and git ignores `.rein/` until the user chooses; returns the lines to tell. */
export function prepareContextFile(cwd: string, target: ContextTarget, env: NodeJS.ProcessEnv = process.env, texts: MenuTexts = MENU_TEXTS.en): string[] {
  const { path, layer } = target;
  const t = texts.contextSay;
  // The notes of the target were worded in English when it was made: said again in the person's language.
  const out = target.notes.length ? [...contextFiles(cwd, basename(path, '.md'), env, texts).notes] : [];
  assertNoLinkAt(path, layer);
  mkdirSync(dirname(path), { recursive: true });
  if (layer === 'repo') ignoreReinDir(repoRootOf(path), env);
  if (layer === 'project') {
    const project = lookupProject(cwd, env);
    if (!project.moved) recordProject(project, env, texts, (line) => out.push(line));
  }
  const exists = target.exists ? ` (${t.exists})` : '';
  out.push(asRein(`${t.layers[layer]}: ${path}${exists}`));
  if (layer === 'repo' && isIgnored(path)) out.push(asRein(t.staysHere));
  return out;
}

/** The lines of each persona's own complement, summed over the user's, the project's private and the repository's layers as a session reads them, for the persona lists. */
export function personaContextLines(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): Map<string, number> {
  const lines = new Map<string, number>();
  try {
    const { key } = lookupProject(cwd, env);
    for (const [, dir] of contextDirs(checkoutRoot(cwd), key, env)) {
      for (const name of personas) {
        try {
          const text = readContextFile(join(dir, `${name}.md`));
          if (text !== undefined) lines.set(name, (lines.get(name) ?? 0) + lineCount(text));
        } catch {
          // A file that cannot be used is not instructions; `rein context status` says why.
        }
      }
    }
  } catch {
    // A list must not fail for a project it cannot read.
  }
  return lines;
}

/**
 * Moves the user's private file of this project into the repository, which must not have one. With
 * `replace` it goes to the main checkout's `.rein/personas/en/` and takes the place of the file there, and
 * its content counts as seen: the user approved that text before it came here (ADR 0007, section 5).
 */
function promoteContext(cwd: string, name: string, replace: boolean, env: NodeJS.ProcessEnv, out: (line: string) => void, texts: MenuTexts): void {
  const { paths, notes } = contextFiles(cwd, name, env, texts);
  notes.forEach(out);
  const { project: from } = paths;
  if (!statSync(from, { throwIfNoEntry: false })?.isFile()) throw refused((t) => t.contextErrors.promoteNone(from));
  if (replace) {
    replaceContext(cwd, name, from, env, out, texts);
    return;
  }
  const to = paths.repo;
  assertReinPath(repoRootOf(to), ...CONTEXT_SEGMENTS, basename(to));
  ignoreReinDir(repoRootOf(to), env);
  mkdirSync(dirname(to), { recursive: true });
  try {
    // Fails when anything is there, even a broken link. A rename would replace it, and cannot cross filesystems.
    copyNewFile(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    throw refused((t) => t.contextErrors.promoteExists(to, from));
  }
  unlinkSync(from);
  markContextSeen(cwd, [{ layer: 'project', name }], env, out);
  markEdited(cwd, 'repo', name, to, env, out);
  sayMoved(texts.contextSay.moved(from, to), to, out, texts);
}

/** After a file went into the repository's `.rein/`: what that means for git. */
function sayMoved(moved: string, to: string, out: (line: string) => void, texts: MenuTexts): void {
  if (!isIgnored(to)) out(asRein(`${moved} ${texts.contextSay.shared}`, process.stdout));
  else {
    out(asRein(moved, process.stdout));
    out(asRein(texts.storage.onlyHere, process.stdout));
  }
}

/** The project's root, from the path of a context file of its repository (`<root>/.rein/personas/en/<name>.md`). */
function repoRootOf(path: string): string {
  return dirname(contextBase(path)!);
}

/** The file of a persona's context in the repository, as the record of seen files names it: `.rein/personas/en/<name>.md`. */
function repoContextFile(name: string): string {
  return [REIN_DIR, ...CONTEXT_SEGMENTS, `${name}.md`].join('/');
}

function replaceContext(cwd: string, name: string, from: string, env: NodeJS.ProcessEnv, out: (line: string) => void, texts: MenuTexts): void {
  const project = lookupProject(cwd, env);
  const file = repoContextFile(name);
  const to = join(project.root, file);
  assertReinPath(project.root, ...CONTEXT_SEGMENTS, `${name}.md`);
  ignoreReinDir(project.root, env);
  mkdirSync(dirname(to), { recursive: true });
  // Through a temporary file and a rename, so a reader sees the old text or the new, never half.
  // The file keeps the mode of the one it comes from (a private 0600 text stays private), as the copy before it did.
  writeFileAtomic(to, readFileSync(from), statSync(from).mode & 0o777);
  const text = readContextFile(to);
  if (text !== undefined) markContextSeen(cwd, [{ layer: 'repo', name, text }], env, out);
  unlinkSync(from);
  markContextSeen(cwd, [{ layer: 'project', name }], env, out);
  sayMoved(texts.contextSay.replaced(from, to), to, out, texts);
}

/** Remembers that the person chose another row of the menu than the setup with Claude (ADR 0033): it no longer starts there. */
export function passSetup(cwd: string, env: NodeJS.ProcessEnv = process.env): void {
  try {
    // The project's own folder, never the worktree's: a record that names a worktree loses the project once that is gone.
    const { root, key, moved } = lookupProject(cwd, env);
    if (!moved && isProject(cwd)) writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root), setupPassed: true });
  } catch {
    // Where the cursor starts is a convenience: it never blocks a start.
  }
}

/** Whether the person chose another row than the setup with Claude before, in this project. */
export const setupPassed = (cwd: string, env: NodeJS.ProcessEnv = process.env): boolean => readRecord(recordFile(env, lookupProject(cwd, env).key))?.setupPassed === true;

/**
 * Records that the user does not want the lead to set this project up, or takes that back (`undo`).
 * A project that seems to have moved is refused: recording it would end the question about the move.
 */
export function declineSetup(cwd: string, undo: boolean, env: NodeJS.ProcessEnv, out: (line: string) => void, texts: MenuTexts = MENU_TEXTS.en): void {
  const t = texts.contextSay;
  const said = (line: string): void => out(asRein(line, process.stdout));
  const { root, key, moved, warnings } = lookupProject(cwd, env);
  warnings.forEach(out);
  if (moved) {
    throw drawnRefused(
      (x) => x.contextErrors.nothing(movedHint(moved, x)),
      (x) => ({
        mark: 'failed',
        title: x.contextSay.looksMoved(plain(moved.path)),
        text: [x.contextSay.nothingChanged],
        next: [{ say: x.contextSay.keepContext, commands: [`rein context link ${shellQuote(moved.key)}`] }],
      }),
    );
  }
  if (!undo) {
    writeRecord(env, key, { name: projectName(root), path: root, remote: originRemote(root), setup: 'declined' });
    said(t.declined(root));
    out(t.takeBack);
    out('  rein context decline --undo');
  } else if (readRecord(recordFile(env, key))?.setup === 'declined') {
    writeRecord(env, key, { setup: undefined });
    said(t.offersAgain(root));
  } else {
    said(t.notDeclined(root));
  }
}

/** The project's root when the git question of the offer is worth asking: a work tree where this machine did not choose to track `.rein/` (ADR 0015, section 3). */
export function gitQuestionRoot(cwd: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const { root, tracking } = projectStorage(cwd, env);
  return inWorkTree(root) && !tracking ? root : undefined;
}

/** The context files in `dir` that some session would load: `all.md` first, then one per persona. */
function contextNames(dir: string, isPersona: (name: string) => boolean): string[] {
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return [];
  }
  const names = files.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
  return [...(names.includes('all') ? ['all'] : []), ...names.filter((n) => n !== 'all' && isPersona(n)).sort((a, b) => (a < b ? -1 : 1))];
}

/** Whether there is something in the context file, usable or not. */
function hasContent(path: string): boolean {
  try {
    return readContextFile(path) !== undefined;
  } catch {
    return true;
  }
}

/** Whether `dir` holds context that some session here would take. */
function isUsed(dir: string, personas: ReadonlySet<string>): boolean {
  return contextNames(dir, (n) => personas.has(n)).some((name) => hasContent(join(dir, `${name}.md`)));
}

/** What the lead of a team needs to set a project up (ADR 0003, section 3). */
export interface ProjectSetup {
  /** The private context folder of the project, where the lead writes. */
  context: string;
  /** The user's folder for every project, while it does not exist: then the lead suggests creating it. */
  global?: string;
}

/**
 * The setup a team in `cwd` should be offered, or undefined: the project has context already, private
 * or in the repository, the user declined, or it seems to have moved and its context is under another
 * key until it is linked. Writes nothing.
 */
export function pendingSetup(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): ProjectSetup | undefined {
  const { key, moved } = lookupProject(cwd, env);
  if (moved || readRecords(env).get(key)?.setup === 'declined') return undefined;
  const dirs = Object.fromEntries(contextDirs(checkoutRoot(cwd), key, env)) as Record<ContextLayer, string>;
  if (isUsed(dirs.project, personas) || isUsed(dirs.repo, personas)) return undefined;
  return {
    context: `${dirs.project}${sep}`,
    global: existsSync(dirs.global) ? undefined : `${dirs.global}${sep}`,
  };
}

/**
 * The folder of the user's context for this project, when sessions here already take some context
 * (from any layer); undefined while they take none, or while the project looks moved (a file written
 * under the new key would be left behind). With `repoOnly`, the user's for every project count when they brought one (ADR 0036).
 */
export function contextInUse(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env, repoOnly = false): string | undefined {
  const { key, moved } = lookupProject(cwd, env);
  if (moved) return undefined;
  const dirs = contextDirs(checkoutRoot(cwd), key, env);
  const brought = globalInstructions(repoOnly, cwd, env);
  if (!dirs.some(([layer, dir]) => (layer !== 'global' || !brought || brought.size > 0) && isUsed(dir, personas))) return undefined;
  return `${dirs.find(([layer]) => layer === 'project')![1]}${sep}`;
}

/** What `rein context status` shows: the key, each layer's files and the lines each persona gets. */
function contextStatus(cwd: string, personas: ReadonlySet<string>, only: string | undefined, env: NodeJS.ProcessEnv, texts: MenuTexts): string[] {
  const t = texts.contextStatus;
  const { root, key, moved, warnings } = lookupProject(cwd, env);
  const out = [...warnings, `${t.project} ${key}`, `${t.root} ${shownPath(root)}`];
  if (moved) out.push(movedHint(moved, texts));
  out.push('');

  const wanted = (name: string) => (only === undefined ? personas.has(name) : name === only);
  // Counts up to 99 line up.
  const count = (lines: number) => `${lines < 10 ? ' ' : ''}${t.lines(lines)}`;
  /** Lines of each name's files, in every layer together. */
  const sizes = new Map<string, number>();
  for (const [layer, dir] of contextDirs(checkoutRoot(cwd), key, env)) {
    out.push(`${layer.padEnd(9)}${shownPath(dir, root)}`);
    const rows: string[] = [];
    for (const name of contextNames(dir, wanted)) {
      const file = `${name}.md`.padEnd(14);
      const row = (text: string) => rows.push(`         ${file} ${text}`);
      try {
        const text = readContextFile(join(dir, `${name}.md`));
        if (text === undefined) continue;
        const lines = lineCount(text);
        sizes.set(name, (sizes.get(name) ?? 0) + lines);
        const marks = contextCopyMarks(cwd, name, env).filter((mark) => mark.layer === layer);
        row([count(lines), ...marks.map((mark) => markLabel(mark, texts.promptCopy))].join('  '));
      } catch (err) {
        row(t.skipped((err as Error).message));
      }
    }
    out.push(...(rows.length ? rows : [`         ${t.noFiles}`]));
  }

  const shared = sizes.get('all') ?? 0;
  const row = (name: string, lines: number) => {
    const over = lines > MAX_CONTEXT_LINES ? `  ${t.over(MAX_CONTEXT_LINES)}` : '';
    return `  ${name.padEnd(18)} ${count(lines)}${over}`;
  };
  out.push('', t.composed);
  const own = only === undefined ? [...sizes.keys()].filter((name) => name !== 'all').sort((a, b) => (a < b ? -1 : 1)) : [only];
  for (const name of own) out.push(row(name, shared + (sizes.get(name) ?? 0)));
  if (only === undefined) out.push(row(t.anyOther, shared));
  return out;
}

/**
 * Refuses a command that writes context, or changes which context is read, inside a Claude Code session and with no
 * terminal (ADR 0015, section 1): what every later session reads is the user's to approve, in a terminal of their own.
 * A session keeps `CLAUDECODE` in the `!` shortcut too, so the user runs these from another terminal.
 */
export function refuseContextWrite(command: string, env: NodeJS.ProcessEnv, terminal: boolean): void {
  if (insideSession(env)) {
    throw refused((t) => t.contextErrors.insideSession(command));
  }
  if (!terminal) {
    throw refused((t) => t.contextErrors.needsTerminal(command));
  }
}

/** The name of a context file: `all` or a persona's. */
function fileName(name: string, personas: ReadonlySet<string>): string {
  const names = new Set(['all', ...personas]);
  if (!names.has(name)) throw unknownPersona(name, names);
  return name;
}

function printStatus(cwd: string, personas: ReadonlySet<string>, persona: string | undefined, env: NodeJS.ProcessEnv, out: (line: string) => void, texts: MenuTexts): void {
  if (persona !== undefined && !personas.has(persona)) throw unknownPersona(persona, personas);
  for (const line of contextStatus(cwd, personas, persona, env, texts)) out(line);
}

/**
 * `rein context …`, from the arguments after "context". `terminal` is whether stdin and stdout are terminals, false unless the
 * caller says so; the real command passes it. `done` asks the person after `edit`; without it, a new file is never removed
 * when the editor may still be open.
 */
export function runContext(
  argv: string[],
  personas: ReadonlySet<string>,
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
  out: (line: string) => void = (line) => printOut(line),
  terminal = false,
  { done, texts = MENU_TEXTS.en }: { done?: EditorDone; texts?: MenuTexts } = {},
): void {
  const [command = 'status', ...args] = argv;
  // A Map: what was typed may be the name of a property every object has.
  const known = new Map([['edit', ['--repo', '--global', '--project']], ['decline', ['--undo']], ['promote', ['--replace']]]).get(command) ?? [];
  const flags = args.filter((arg) => known.includes(arg));
  const [argument, ...rest] = args.filter((arg) => !flags.includes(arg));
  const named = argument !== undefined && !argument.startsWith('-');
  if (command === 'edit' || command === 'promote' || command === 'link' || command === 'decline') refuseContextWrite(`context ${command}`, env, terminal);

  if (!rest.length && command === 'status') {
    printStatus(cwd, personas, argument, env, out, texts);
    return;
  }
  if (!rest.length && command === 'edit' && named && flags.length <= 1) {
    const layer = (['repo', 'global', 'project'] as const).find((name) => flags[0] === `--${name}`);
    editContext(cwd, fileName(argument, personas), layer, env, out, texts, done);
    return;
  }
  if (!rest.length && command === 'promote' && named && flags.length <= 1) {
    promoteContext(cwd, fileName(argument, personas), flags.length === 1, env, out, texts);
    return;
  }
  if (command === 'decline' && argument === undefined && flags.length <= 1) {
    declineSetup(cwd, flags.length === 1, env, out, texts);
    return;
  }
  if (!rest.length && command === 'link' && argument !== undefined) {
    const root = linkProject(cwd, argument, env);
    out(asRein(texts.contextSay.linked(root, argument), process.stdout));
    return;
  }
  throw badLine(
    'Usage: rein context [status [<persona>]] | new [<all|persona>...] [--repo|--project|--global] | review | edit <all|persona> [--repo|--project|--global] | promote <all|persona> [--replace] | link <key> | decline [--undo]',
  );
}

/** The folder of the copies a guided session keeps until its review is done (ADR 0015, section 4). */
export function contextPrevDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(projectPrivateDir(cwd, env), 'context-prev');
}

const textHash = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The key of a file seen: `<layer>/<name>.md` for context, `<layer>/personas/<lang>/<name>.md` for a persona. */
const seenKey = (layer: ContextLayer, name: string, lang?: string): string => (lang === undefined ? `${layer}/${name}.md` : `${layer}/personas/${lang}/${name}.md`);
const isPersonaKey = (file: string): boolean => file.includes('/personas/');

/** The copy of the text last seen of such a file, by its key: what a later difference is shown against. */
const seenCopy = (env: NodeJS.ProcessEnv, key: string, file: string): string => join(projectKeyDir(key, env), 'context-seen', file.replaceAll('/', '-'));

function dropSeenCopy(env: NodeJS.ProcessEnv, key: string, file: string): void {
  try {
    rmSync(seenCopy(env, key, file), { force: true });
  } catch {
    // A copy left behind is compared by its hash, and no record names it.
  }
}

/** Keeps that copy. Without it the whole text is shown instead of a difference, so a folder that cannot be written stops nothing. */
function keepSeenCopy(env: NodeJS.ProcessEnv, key: string, file: string, text: string): void {
  try {
    writeFileAtomic(seenCopy(env, key, file), text, 0o600);
  } catch {
    // Shown whole the next time.
  }
}

/** Marks a project persona file that the person kept in a review as seen, one removed included; any other path is let be. */
export function markPersonaSeen(cwd: string, path: string, text: string | undefined, env: NodeJS.ProcessEnv, warn: (line: string) => void): void {
  const found = contextDirs(checkoutRoot(cwd), lookupProject(cwd, env).key, env).find(([layer, dir]) => layer !== 'global' && dirname(dirname(path)) === dirname(dir));
  if (found) markContextSeen(cwd, [{ layer: found[0], name: basename(path, '.md'), lang: basename(dirname(path)), text }], env, warn);
}

/**
 * Records the text of these context files as seen: the hash for the detection of a change made outside rein, and, for
 * the repository layer, the hash the notice of new repository context knows (`seenRepo`). One with no text was removed
 * and is forgotten. A project that seems to have moved records nothing.
 */
export function markContextSeen(cwd: string, files: readonly { layer: ContextLayer; name: string; lang?: string; text?: string }[], env: NodeJS.ProcessEnv, warn: (line: string) => void): void {
  const project = lookupProject(cwd, env);
  if (project.moved || !files.length) return;
  const record = readRecord(recordFile(env, project.key));
  const seenContext = { ...record?.seenContext };
  let seenRepo = record?.seenRepo;
  for (const { layer, name, lang, text } of files) {
    const key = seenKey(layer, name, lang);
    if (text === undefined) {
      delete seenContext[key];
      dropSeenCopy(env, project.key, key);
      continue;
    }
    const hash = textHash(text);
    seenContext[key] = hash;
    keepSeenCopy(env, project.key, key, text);
    if (layer === 'repo' && lang === undefined) {
      const file = repoContextFile(name);
      const known = [seenRepo?.[file] ?? []].flat();
      if (!known.includes(hash)) seenRepo = { ...seenRepo, [file]: [...known, hash] };
    }
  }
  trySave(() => writeRecord(env, project.key, { name: projectName(project.root), path: project.root, remote: originRemote(project.root), seenContext, ...(seenRepo ? { seenRepo } : {}) }), warn);
}

/** The text of each context file of every layer that can be used, by `<layer>/<name>.md`; with `repoOnly`, not the user's for every project. */
function contextTexts(cwd: string, personas: ReadonlySet<string>, key: string, env: NodeJS.ProcessEnv, repoOnly = false): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const [layer, dir] of contextDirs(checkoutRoot(cwd), key, env)) {
    if (repoOnly && layer === 'global') continue;
    for (const name of contextNames(dir, (n) => personas.has(n))) {
      try {
        const text = readContextFile(join(dir, `${name}.md`));
        if (text !== undefined) texts[`${layer}/${name}.md`] = text;
      } catch {
        // A file that cannot be used is not instructions; `rein context status` says why.
      }
    }
  }
  // Every persona of the project's, whoever asks: a session's `personas` may name none of them.
  for (const file of projectPersonaFiles(checkoutRoot(cwd), key, env)) {
    const text = readPersonaText(file.path);
    if (text !== undefined) texts[seenKey(file.layer, file.name, file.lang)] = text;
  }
  return texts;
}

/** The context files as they are, beside what the project's record says was seen of them. */
function besideSeen(cwd: string, personas: ReadonlySet<string>, key: string, env: NodeJS.ProcessEnv, repoOnly = false) {
  const texts = contextTexts(cwd, personas, key, env, repoOnly);
  const now = Object.fromEntries(Object.entries(texts).map(([file, text]) => [file, textHash(text)]));
  const record = readRecord(recordFile(env, key));
  const seen = record?.seenContext;
  // The repository's files also count as seen for every content the notice of new repository context knows.
  const known = (file: string): boolean => seen?.[file] === now[file] || (!isPersonaKey(file) && [record?.seenRepo?.[repoContextFile(basename(file, '.md'))] ?? []].flat().includes(now[file]!));
  return { texts, now, seen, known };
}

/** The file a key of the record names, among the layers of this checkout and `personas`; undefined when it is none of them. */
function seenFile(key: string, dirs: ReadonlyMap<ContextLayer, string>, personas: ReadonlySet<string>): { layer: ContextLayer; name: string; lang?: string; path: string } | undefined {
  const [, layer, lang, name] = /^(global|project|repo)\/(?:personas\/([a-z]{2}(?:-[A-Z]{2})?)\/)?([a-z0-9-]+)\.md$/.exec(key) ?? [];
  const dir = dirs.get(layer as ContextLayer);
  if (dir === undefined) return undefined;
  if (lang !== undefined) return { layer: layer as ContextLayer, name: name!, lang, path: join(dirname(dir), lang, `${name}.md`) };
  // A name that is none of rein's is not in a record rein wrote.
  if (name !== 'all' && !personas.has(name!)) return undefined;
  return { layer: layer as ContextLayer, name: name!, path: join(dir, `${name}.md`) };
}

/** Whether nothing is at `path`: a file that is there and cannot be used is not gone. */
function isGone(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

/**
 * A context file that is not as rein last saw it: `now` is missing for one removed and for one that cannot be read,
 * `before` where rein kept no copy.
 */
export interface UnseenContext {
  layer: ContextLayer;
  /** A persona file's language; none for a context file. */
  lang?: string;
  name: string;
  path: string;
  isNew: boolean;
  isUnreadable?: true;
  now?: string;
  before?: string;
}

/**
 * The context files that changed, appeared or went away since rein last saw them (ADR 0033, section 5). Nothing is
 * recorded here; with nothing recorded yet, or a project that seems to have moved, there is nothing to compare with.
 */
export function unseenContextChanges(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv, repoOnly = false): UnseenContext[] {
  const project = lookupProject(cwd, env);
  if (project.moved) return [];
  const { texts, seen, known } = besideSeen(cwd, personas, project.key, env, repoOnly);
  if (!seen) return [];
  const dirs = new Map(contextDirs(checkoutRoot(cwd), project.key, env));
  const files = [...new Set([...Object.keys(texts).filter((file) => !known(file)), ...Object.keys(seen).filter((file) => !(file in texts))])];
  return files.toSorted(byCode).flatMap((file) => {
    const found = seenFile(file, dirs, personas);
    // A persona none of these sessions runs waits for one that does.
    if (!found || (repoOnly && found.layer === 'global') || (found.lang !== undefined && !personas.has(found.name))) return [];
    const copy = safeRead(seenCopy(env, project.key, file));
    // A copy that is not the text that was recorded says nothing of what was seen.
    const before = 'text' in copy && textHash(copy.text) === seen[file] ? copy.text : undefined;
    const isUnreadable = !(file in texts) && !isGone(found.path);
    return [{ ...found, isNew: seen[file] === undefined, ...(isUnreadable ? { isUnreadable } : {}), now: texts[file], before }];
  });
}

/** A file as the line of what to review names it: the repository's by its path in the checkout, another by its key. */
const reviewName = (key: string): string => {
  if (key.startsWith('repo/personas/')) return `.rein/${key.slice('repo/'.length)}`;
  return key.startsWith('repo/') ? repoContextFile(basename(key, '.md')) : key;
};

/**
 * Tells of a context file of any layer that is not as rein last saw it, whoever wrote it (ADR 0015, step 7), in one line with
 * `news`, the repository's files that were just found new, by their key: each is said once. The first time there is nothing
 * recorded: the files are taken as they are, in a line of their own, so a user with hand-written context hears of it once,
 * but a persona the repository brings is one to review.
 * With `repoOnly`, the user's for every project are neither said nor recorded: the next session that reads them tells.
 */
export function announceContextChanges(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv, texts: MenuTexts['contextReview']['announce'], warn: (line: string) => void, news: ReadonlyMap<string, string> = new Map(), repoOnly = false): void {
  const review = [...news.values()];
  try {
    compareWithSeen(cwd, personas, env, repoOnly, news, (list) => review.push(...list.filter((key) => !news.has(key)).map(reviewName)), { texts, warn });
  } finally {
    // What is new in the repository is said whatever goes wrong with the record.
    if (review.length) warn(texts.review(review.join(', ')));
  }
}

/** `announceContextChanges`: gives `toReview` the keys of the files that are, and records what was seen. */
function compareWithSeen(cwd: string, personas: ReadonlySet<string>, env: NodeJS.ProcessEnv, repoOnly: boolean, news: ReadonlyMap<string, string>, toReview: (keys: string[]) => void, { texts, warn }: { texts: MenuTexts['contextReview']['announce']; warn: (line: string) => void }): void {
  const project = lookupProject(cwd, env);
  if (project.moved) return;
  const { texts: found, now, seen, known } = besideSeen(cwd, personas, project.key, env, repoOnly);
  const keys = Object.keys(now);
  // A start runs without a file that was removed, so it is forgotten: an attach would ask about it for ever.
  const dirs = new Map(contextDirs(checkoutRoot(cwd), project.key, env));
  const gone = Object.keys(seen ?? {}).filter((key) => {
    const file = keys.includes(key) ? undefined : seenFile(key, dirs, personas);
    // With `repoOnly` the user's for every project were not looked at, so none of them is forgotten.
    return file !== undefined && !(repoOnly && file.layer === 'global') && isGone(file.path);
  });
  if (!keys.length && !gone.length) return;
  const changed = seen ? keys.filter((key) => seen[key] !== undefined && !known(key)) : [];
  const fresh = seen ? keys.filter((key) => seen[key] === undefined && !known(key)) : [];
  if (seen && !changed.length && !fresh.length && !gone.length && keys.every(known)) return;
  if (!seen) {
    const taken = keys.filter((key) => !known(key));
    const brought = taken.filter((key) => key.startsWith('repo/personas/'));
    toReview(brought);
    const own = taken.filter((key) => !brought.includes(key) && !news.has(key));
    if (own.length) warn(texts.baseline(own.join(', ')));
  }
  toReview([...changed, ...fresh]);
  for (const file of keys) keepSeenCopy(env, project.key, file, found[file]!);
  for (const file of gone) dropSeenCopy(env, project.key, file);
  const seenContext = { ...Object.fromEntries(Object.entries(seen ?? {}).filter(([key]) => !gone.includes(key))), ...now };
  trySave(() => writeRecord(env, project.key, { name: projectName(project.root), path: project.root, remote: originRemote(project.root), seenContext }), warn);
}

/**
 * Each repository context file with a content the user was never told about (ADR 0003, section 6): every hash seen of those
 * files, to record, since worktrees with different content must not take turns being news; and each as the line of what to
 * review names it, by its key.
 */
function announceRepoContext(
  checkout: string,
  personas: ReadonlySet<string>,
  seen: ProjectRecord['seenRepo'],
  texts: MenuTexts,
): { hashes: Record<string, string[]>; news: Map<string, string> } {
  const hashes: Record<string, string[]> = {};
  const news = new Map<string, string>();
  const dir = contextFolder(projectReinDir(checkout));
  for (const name of contextNames(dir, (n) => personas.has(n))) {
    let text: string | undefined;
    try {
      text = readContextFile(join(dir, `${name}.md`));
    } catch {
      continue; // The session that would load it says why it does not.
    }
    if (text === undefined) continue;
    const file = repoContextFile(name);
    const hash = createHash('sha256').update(text).digest('hex');
    // A single hash is how rein 0.21 and 0.22 recorded it.
    const known = [seen?.[file] ?? []].flat();
    if (known.includes(hash)) continue;
    hashes[file] = [...known, hash];
    news.set(`repo/${name}.md`, `${file} (${texts.contextStatus.lines(lineCount(text))})`);
  }
  return { hashes, news };
}

export interface OpenProjectOptions {
  /** The names in the persona catalog: the repository files a session would load. */
  personas: ReadonlySet<string>;
  env?: NodeJS.ProcessEnv;
  /** Asks a yes/no question; left out when nobody can answer. */
  confirm?: (question: string) => Promise<boolean>;
  warn?: (line: string) => void;
  /** How the question about a moved project is worded; English when left out. */
  texts?: MenuTexts;
  /** The session takes its context from the repository alone (ADR 0028). */
  repoOnly?: boolean;
}

/**
 * Records the project of `cwd` as a session opens in it, and tells of new repository context. A
 * project that seems to have moved is asked about once; with nobody to ask, nothing is recorded, so
 * the question stays for a terminal. In `repo` mode the session is given paths under `.rein/`, so
 * git is made to ignore it first (`ignoreReinDir`).
 */
export async function openProject(cwd: string, opts: OpenProjectOptions): Promise<void> {
  const { personas, env = process.env, confirm, warn = (line: string) => printErr(line), texts = MENU_TEXTS.en, repoOnly = false } = opts;
  const project = lookupProject(cwd, env);
  const { root, key, moved, warnings } = project;
  for (const line of warnings) warn(line);
  if (!existsSync(root)) return;
  const announce = (record: string | undefined): void => {
    // After the question about a move: the key may now be one that chose to track `.rein/`.
    try {
      const { mode, root: main } = projectStorage(cwd, env, texts.storage);
      if (mode === 'repo') ignoreReinDir(main, env);
    } catch (err) {
      warn(`rein: ${saidIn(err, texts)}`);
    }
    // A key given here was just written, so its record reads.
    const seen = record === undefined ? undefined : readRecord(recordFile(env, record))?.seenRepo;
    const { hashes, news } = announceRepoContext(checkoutRoot(cwd), personas, seen, texts);
    if (record && news.size) trySave(() => writeRecord(env, record, { seenRepo: { ...seen, ...hashes } }), warn);
    // With those new repository files, a file of any layer that changed outside rein.
    try {
      announceContextChanges(cwd, personas, env, texts.contextReview.announce, warn, news, repoOnly);
    } catch (err) {
      // With no record to compare with, `recordProject` has already said why.
      if (record !== undefined) warn(`rein: ${saidIn(err, texts)}`);
    }
  };
  if (moved) {
    if (!confirm) {
      const link = `rein context link ${shellQuote(moved.key)}`;
      warn(`rein: ${texts.launch.movedNotice(moved.path, link)}`);
      announce(undefined);
      return;
    }
    if (await confirm(texts.launch.movedProject(moved.path))) {
      announce(trySave(() => linkProject(root, moved.key, env), warn) ? moved.key : undefined);
      return;
    }
  }
  announce(recordProject(project, env, texts, warn) ? key : undefined);
}
