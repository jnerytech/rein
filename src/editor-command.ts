/**
 * What `rein context edit` starts for the user's editor (ADR 0003). Linux and macOS run it through `sh`, as git does.
 * Native Windows has no `sh`: rein finds the program itself, in the folders `PATH` names in full, and hands it the file
 * as one argument. Only a `.cmd` or `.bat` editor goes through `cmd.exe`, which never gets the file's path as text.
 * What is left: a batch file that uses `%~1` outside quotes runs what follows an `&` in the path, a defect of that editor.
 */
import { statSync } from 'node:fs';
import { win32 } from 'node:path';
import { byCode } from './by-code.js';
import { RefusedError } from './errors.js';
import { shown } from './claude-bin.js';
import { lookUpOnPathOnly } from './program-lookup.js';
import { isFull, pathFolders } from './program-path.js';

export interface EditorCommand {
  /** The editor as the user named it, for messages. */
  name: string;
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  windowsVerbatimArguments?: boolean;
}

/** What Windows starts without a script host, in the order it tries them. */
const EXTENSIONS = ['.com', '.exe', '.bat', '.cmd'];

const onDisk = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** A variable of Windows, whose name has any letters. */
function variable(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env)
    .filter((k) => k.toUpperCase() === name)
    .toSorted(byCode)[0];
  return key === undefined ? undefined : env[key];
}

/** Where Windows keeps `cmd.exe` and Notepad. Never a bare name: the system would search folders that rein does not. */
function system32(env: NodeJS.ProcessEnv): string {
  const root = variable(env, 'SYSTEMROOT');
  if (!root || !isFull(root)) throw new RefusedError('SystemRoot is not set to a full path, so rein cannot find cmd.exe or Notepad.');
  return win32.join(root, 'System32');
}

/** The words of `text`: split at spaces, except between double quotes, which go. A backslash is only a backslash. */
function words(text: string): string[] {
  if (text.split('"').length % 2 === 0) throw new RefusedError(`the editor "${text}" has a quote that is not closed; check VISUAL and EDITOR`);
  return (text.match(/(?:"[^"]*"|[^\s"])+/g) ?? []).map((word) => word.replaceAll('"', ''));
}

/** The file that `name` starts: a full path, or a name looked up in PATH. Never one of the current folder. */
function findProgram(name: string, env: NodeJS.ProcessEnv, isFile: (path: string) => boolean): string | undefined {
  // '' stands for no folder: `name` is a full path already.
  const asGiven = isFull(name) ? [''] : [];
  const folders = /[\\/:]/.test(name) ? asGiven : pathFolders(env);
  const extensions = EXTENSIONS.includes(win32.extname(name).toLowerCase()) ? [''] : EXTENSIONS;
  for (const folder of folders) {
    for (const extension of extensions) {
      const file = folder ? win32.join(folder, name + extension) : name + extension;
      if (isFile(file)) return file;
    }
  }
  return undefined;
}

/** An argument of the user's own in the line of `cmd.exe`; a backslash before the closing quote would take the quote with it. */
const forCmd = (word: string): string => (/^[\w.:\\/+@-]+$/.test(word) ? word : `"${word.replace(/(?<!\\)\\+$/, '$&$&')}"`);

function windowsEditor(file: string, env: NodeJS.ProcessEnv, isFile: (path: string) => boolean): EditorCommand {
  // `cmd.exe` ends its line at a line break, so no control character gets near it.
  if (/\p{Cc}/u.test(file)) throw new RefusedError(`the path of the file has a control character, so no editor is started: ${shown(file)}`);
  const child = { ...env };
  // A batch file that starts a bare `node` or `git` must not take one from the current folder.
  lookUpOnPathOnly('win32', child);
  const value = env.VISUAL?.trim() ? env.VISUAL : env.EDITOR;
  const editor = value?.trim();
  if (!value || !editor) return { name: 'notepad', command: win32.join(system32(env), 'notepad.exe'), args: [file], env: child };
  if (/\p{Cc}/u.test(value)) throw new RefusedError(`the editor "${shown(value)}" has a control character; check VISUAL and EDITOR`);
  // People give a full path with spaces and no quotes.
  const whole = isFull(editor) && EXTENSIONS.includes(win32.extname(editor).toLowerCase()) && isFile(editor);
  const [name = '', ...args] = whole ? [editor] : words(editor);
  const program = findProgram(name, env, isFile);
  if (!program) throw new RefusedError(`the editor "${editor}" was not found; in VISUAL or EDITOR, give a program in PATH or its full path, in double quotes if it has spaces`);
  if (!/\.(bat|cmd)$/i.test(program)) return { name: editor, command: program, args: [...args, file], env: child };
  // A batch file that passes its arguments on with `call` reads `%NAME%` in them again.
  if (file.includes('%')) throw new RefusedError(`the editor "${editor}" is a batch file, which could read the % in ${file} as a variable: set VISUAL to an editor that is an .exe.`);
  // Node starts no batch file itself. The two paths go as variables: `cmd.exe` puts each in once, between quotes, so
  // nothing in them is a command (a name in Windows cannot hold a quote). A variable of the same name in other letters
  // could win over these, so it goes.
  for (const key of Object.keys(child)) if (/^REIN_EDIT_(PROGRAM|FILE)$/i.test(key)) delete child[key];
  child.REIN_EDIT_PROGRAM = program;
  child.REIN_EDIT_FILE = file;
  const line = ['"%REIN_EDIT_PROGRAM%"', ...args.map(forCmd), '"%REIN_EDIT_FILE%"'].join(' ');
  return { name: editor, command: win32.join(system32(env), 'cmd.exe'), args: ['/d', '/v:off', '/s', '/c', `"${line}"`], env: child, windowsVerbatimArguments: true };
}

export function editorCommand(file: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform, isFile: (path: string) => boolean = onDisk): EditorCommand {
  if (platform === 'win32') return windowsEditor(file, env, isFile);
  const editor = env.VISUAL || env.EDITOR || 'vi';
  return { name: editor, command: '/bin/sh', args: ['-c', `${editor} "$@"`, editor, file], env };
}
