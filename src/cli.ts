#!/usr/bin/env node
// First: it says where programs are looked up, and every import after it may start one.
import './program-lookup.js';
import { fileURLToPath } from 'node:url';
import { InputClosed, MenuCancelled, RefusedError, UsageError } from './errors.js';
import { ignoredFolderVariables, keepGitPlaces } from './locations.js';
import { version } from './version.js';

/**
 * The entry of `rein`. A command is loaded when it is asked for: what is imported above is paid by every one of them,
 * `rein --version` included (tests/cli-loads.test.ts counts it).
 */

/** The language of what the entry itself says: its modules hold every text, so they are loaded only to say something. */
async function menuTexts() {
  const [{ languageFlag }, { menuLanguage }] = await Promise.all([import('./args.js'), import('./menu-language.js')]);
  // Used for what goes to the error output, so that is the terminal looked at.
  return menuLanguage(languageFlag(process.argv.slice(2)), process.env, 'err').texts;
}

/** Said once, before anything reads a folder of rein's. The names alone: a value may hold anything. */
async function warnRelativeFolders(): Promise<void> {
  const names = ignoredFolderVariables();
  if (!names.length) return;
  const [texts, { printErr }] = await Promise.all([menuTexts(), import('./terminal.js')]);
  printErr(`rein: ${texts.launch.relativeFolders(names.join(', '))}`);
}

/** Finds the project's folder of logs and writes the `start` of this run. A folder rein may not log in is said once. */
async function startLog(): Promise<void> {
  const log = await import('./log.js');
  if (log.logOn()) {
    const { projectLogsDir } = await import('./log-place.js');
    log.useLogPlace(() => projectLogsDir(process.cwd()));
    let why: ReturnType<typeof log.prepareLogs>;
    try {
      why = log.prepareLogs(log.logsDir());
    } catch {
      // A folder that cannot be made has no log, and the command goes on.
    }
    // `rein log` says it itself.
    if (why && log.commandWords(process.argv.slice(2))[0] !== 'log') {
      const [texts, { printErr }] = await Promise.all([menuTexts(), import('./terminal.js')]);
      printErr(texts.log.notKept[why]);
    }
  }
  log.logRun(process.argv.slice(2));
  // A team's server of rein lives as long as its session: old debug logs go while a team runs for days.
  if (process.argv[2] === 'mcp') setInterval(() => log.tidyClaudeLogs(log.logsDir()), 60 * 60 * 1000).unref();
}

async function main(): Promise<void> {
  await warnRelativeFolders();
  const [command, ...rest] = process.argv.slice(2);
  if (rest.length === 0 && (command === '--version' || command === 'version')) {
    console.log(version());
    return;
  }
  // The log's place asks git where the repository is, and the command asks the same: once for both. Not in a team's
  // server, which lives on.
  if (command !== 'mcp') keepGitPlaces();
  // The log of this run (ADR 0035). Not for `--version`, above, which loads nothing more.
  await startLog();
  // `rein note` is run by sessions, many times: it needs no persona, menu or other command.
  if (command === 'note' && !rest.includes('-h') && !rest.includes('--help')) {
    const { runNote } = await import('./team/note-command.js');
    await runNote(rest);
    return;
  }
  // `rein team status` too.
  if (command === 'team' && rest[0] === 'status' && !rest.includes('-h') && !rest.includes('--help')) {
    const { runStatus } = await import('./team/status-command.js');
    if (runStatus(rest)) return;
  }
  const { runCommand } = await import('./cli-commands.js');
  await runCommand(fileURLToPath(import.meta.url));
}

/** Says that the input ended at a question, on a line of its own. What was done before that question stays done. */
async function sayInputClosed(): Promise<void> {
  process.stdout.write(`\n${(await menuTexts()).inputClosed}\n`);
}

/** The `error` line of the log: the name of the text of a refusal, else where rein failed. */
async function noteError(err: unknown): Promise<void> {
  try {
    const [{ errorFields, logEvent }, { textNameOf }] = await Promise.all([import('./log.js'), import('./say.js')]);
    const worded = err instanceof UsageError ? err.localized : undefined;
    logEvent('error', { ...errorFields(err, !(err instanceof UsageError)), text: worded && textNameOf(worded) });
  } catch {
    // A cut install: what failed is still said.
  }
}

/** What a command refused, or written the wrong way, says before it leaves. */
async function failUsage(err: UsageError): Promise<never> {
  const { printErr, showMessage } = await import('./terminal.js');
  // What the catalog does not word stays English, with its hint. So does `rein mcp`, whose usage is English only.
  const [{ errorShown, saidIn }, { MENU_TEXTS }, { mcpArgv }] = await Promise.all([import('./say.js'), import('./menu-texts.js'), import('./args.js')]);
  const worded = err.localized && !mcpArgv(process.argv.slice(2));
  const texts = worded ? await menuTexts() : MENU_TEXTS.en;
  // A message in parts says itself what to type, so it has no line about the help.
  if (worded && err.drawn) {
    showMessage(err.drawn(texts));
    process.exit(2);
  }
  const message = saidIn(err, texts);
  const hint = err instanceof RefusedError ? '' : `\n${texts.problems.usageHint}`;
  // A pipe keeps the short form, and so does a message of several lines, which has a layout of its own.
  if (process.stderr.isTTY && !message.includes('\n')) showMessage(errorShown(message, hint !== '', texts));
  else printErr(`rein: ${message}${hint}`);
  process.exit(2);
}

/** What a failed command says, and its exit code. */
async function fail(err: unknown): Promise<never> {
  if (err instanceof InputClosed) await sayInputClosed();
  if (err instanceof MenuCancelled) process.exit(130);
  await noteError(err);
  if (err instanceof UsageError) await failUsage(err);
  const { printErr } = await import('./terminal.js');
  if (err instanceof Error) printErr(`rein: ${err.message}`);
  else console.error(err);
  process.exit(1);
}

// Ctrl+D closes the input of a menu's question, which is then never answered. With nothing left to run and `main` still
// waiting, this leaves as a cancel does, and puts back the cursor the menu hid.
let over = false;
process.once('beforeExit', () => {
  if (over) return;
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  if (process.stdout.isTTY) process.stdout.write('\u001b[?25h');
  process.exitCode = 130;
  void sayInputClosed();
});

// Not awaited at the top level: Node warns of an await that never settled, and ends with 13.
main().then(() => {
  over = true;
}).catch(fail);
