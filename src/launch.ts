import { menuLanguage, recordedLang, recordedTexts } from './menu-language.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { claudeDebugFile } from './log-place.js';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { typedAgain, unknownPersona } from './args.js';
import { LocalizedError } from './errors.js';
import { readBlock, replyInstruction } from './blocks.js';
import { globalInstructions } from './bring.js';
import { backgroundFilesDir, backgroundSessions, removeGoneBackgroundFiles } from './background-files.js';
import { claudeProgram } from './claude-bin.js';
import { claudeConfigDir } from './claude-store.js';
import { buildClaudeArgs, detachFlag, formatCommand, forwardsFlag, modeOf, MCP_PRIVATE_PREFIX, NO_BACKGROUND_ENV, PROMPT_FILE_PREFIX, resumesConversation, shouldNameSession, terminalShell } from './command.js';
import {
  ADDRESS_VAR,
  type ConnectionContext,
  fixedSettings,
  holdsSecret,
  joinSettings,
  readUserSettings,
  resolveConnection,
  SETTINGS_FILE_PREFIX,
  SETTINGS_PRIVATE_PREFIX,
  readSettingsFile,
  takeSettingsFlag,
  teamCacheTtl,
  userSettingsFile,
} from './connection.js';
import { projectFiles } from './project-connection.js';
import { contextBlock, contextFolder, linesLabel, loadContext, MAX_CONTEXT_LINES, type ContextFile } from './context.js';
import { checkoutRoot, forgetGitPlaces, reinStateDir } from './locations.js';
import { textsFor, type MenuTexts } from './menu-texts.js';
import { writeNewFile } from './fs-util.js';
import { DEFAULT_LANG, type LaunchOptions, type Tier } from './options.js';
import {
  complementNames,
  personaTuning,
  pickTuning,
  privatePersonaDir,
  projectPersonaDir,
  renderPersona,
  resolveVariant,
  userPersonaDir,
  type PersonaCatalog,
} from './personas.js';
import { loopbackNoProxy } from './profile-session.js';
import { ignoreReinDir, lookupProject, projectPaths } from './project.js';
import { refused, refusedWhole, saidIn } from './say.js';
import { attention, type Message } from './message.js';
import { printErr, showMessage, shownPath } from './terminal.js';
import { SOLO_SESSION_ENV } from './notes.js';
import { suggestSessionName } from './session-name.js';
import { preferencesBlock } from './memory/preferences.js';
import { envDenyRules, hooksOff, hooksOffMessage, TYPED_OFF } from './hooks-off.js';
import { secretsNote, secretsOn } from './secret-switch.js';
import { memorySettings, notedNames, SOLO_FOLDER_ENV, SOLO_LANG_ENV, SOLO_PERSONA_ENV } from './solo-notes.js';
import { anchorSettings, bypassWarning, managedMcpFile, mergeSettings, personaSettings, secretSettings } from './claude-settings.js';
import { added, repoOnlySession, type RepoOnlySession } from './repo-only.js';
import { withRepositoryServers } from './repo-servers.js';
import { atTerminal, newsOf, started } from './start-notice.js';
import { prepareSelfIgnored, REIN_DIR } from './storage.js';
import { findTemplate, templateWarning } from './templates.js';

export { claudeBin } from './claude-bin.js';

export interface LaunchHooks {
  /** Extra environment for claude, merged over the current one; `undefined` values are removed. */
  env?: Record<string, string | undefined>;
  /** Runs after claude exits, before rein exits with its code. */
  onExit?: (end: SessionEnd) => void;
  /** Runs after a claude that left its session in the background, with the conversations its job has of this start's files. */
  onDetached?: (claudeDir: string, sessions: string[]) => void;
  /** Asked once everything of the session was stopped: true when this process goes on, so rein does not end as claude did. */
  follow?: () => boolean;
  /** Runs when claude never ran: `before` failed or was cut short, a session file could not be written, or it could not be started. */
  onNotStarted?: () => void;
  /** Runs every `TICK_MS` while claude runs, on a timer that does not keep rein alive (the team's quota watcher). */
  tick?: () => void;
  /** Starts what runs beside claude, given its process, and returns what stops it (a member's watch of its pane). */
  beside?: (claude: ChildProcess) => () => void;
  /** Runs when claude has ended or did not start, and is waited for before `runSession` resolves: it stops the translator of an `openai` profile. */
  close?: () => Promise<void>;
  /**
   * Runs first, inside `runSession`, for a session that needs something started before `claude` (the translator of a team's
   * `openai` profile, ADR 0019, section 2): gives the arguments to run, more environment, and what stops what it started.
   * When it throws, `claude` does not run, nothing of `onExit` runs, and the error reaches the caller. A SIGTERM or SIGHUP
   * while it runs ends the session as that signal, after `close`.
   */
  before?: () => Promise<{ args: string[]; env?: Record<string, string | undefined>; close?: () => Promise<void> }>;
}

/** How often `LaunchHooks.tick` runs, in milliseconds. */
export const TICK_MS = 15_000;

/** Where the `--settings` files of sessions are kept, in rein's state folder: `settings/<rein's process id>-<n>.json`. */
export function settingsFilesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinStateDir(env), 'settings');
}

/** Whether a process with this id still runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Where the system prompt files of sessions are kept, in rein's state folder: `prompts/<rein's process id>-<n>.md`. */
export function promptFilesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinStateDir(env), 'prompts');
}

/** A folder of its own, so that two files of one session never get one name. */
export function mcpFilesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinStateDir(env), 'mcp-files');
}

/** Deletes the session files of rein processes that are gone: killed ones did not delete theirs. */
export function removeStaleSessionFiles(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const pid = /^(\d+)-\d+\.(?:json|md)$/.exec(name)?.[1];
    if (pid === undefined || alive(Number(pid))) continue;
    try {
      rmSync(join(dir, name), { force: true });
    } catch {
      // Not a file rein wrote (a folder), or one that cannot be deleted: no reason to stop the start.
    }
  }
}

/**
 * Writes the value of `flag` that starts with `prefix` to a file of mode 600, since it may hold a key or private text and an argument
 * is visible to other processes. Returns the arguments with the file's path, and the file to delete when the session ends.
 * With `kept`, `dir` holds files that outlive their session (`background-files.ts`).
 */
function intoFile(args: string[], dir: string, flag: string, prefixes: readonly string[], extension: string, kept = false): { args: string[]; file?: string } {
  // Every start deletes what killed processes left, whether or not this one writes a file.
  if (!kept) removeStaleSessionFiles(dir);
  const at = args.findIndex((arg, i) => args[i - 1] === flag && prefixes.some((prefix) => arg.startsWith(prefix)));
  if (at === -1) return { args };
  const prefix = prefixes.find((one) => args[at]!.startsWith(one))!;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${process.pid}-${Date.now()}.${extension}`);
  try {
    writeNewFile(file, args[at]!.slice(prefix.length), 0o600);
  } catch (err) {
    // A full disk leaves part of the text in the file; a file that was already there is not this write's to delete.
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') rmSync(file, { force: true });
    throw err;
  }
  return { args: args.map((arg, i) => (i === at ? file : arg)), file };
}

/** A `--settings` value marked to go in a file (`SETTINGS_FILE_PREFIX`, `SETTINGS_PRIVATE_PREFIX`), in one: it may hold a key. */
export function withSettingsFile(args: string[], dir: string, kept?: boolean): { args: string[]; file?: string } {
  return intoFile(args, dir, '--settings', [SETTINGS_FILE_PREFIX, SETTINGS_PRIVATE_PREFIX], 'json', kept);
}

/** A marked `--mcp-config` (`MCP_PRIVATE_PREFIX`), in a file: a definition of the repository's may hold a key. */
export function withMcpFile(args: string[], dir: string, kept?: boolean): { args: string[]; file?: string } {
  return intoFile(args, dir, '--mcp-config', [MCP_PRIVATE_PREFIX], 'json', kept);
}

/**
 * rein's system prompt (`PROMPT_FILE_PREFIX`) in a file, so that its length is no part of the command line's. Where the file cannot
 * be written, the text is the argument after all: the session still opens wherever the system takes a command line that long.
 */
export function withPromptFile(args: string[], dir: string): { args: string[]; file?: string } {
  try {
    return intoFile(args, dir, '--append-system-prompt-file', [PROMPT_FILE_PREFIX], 'md');
  } catch (err) {
    printErr(`rein: could not write the system prompt file, so the text goes as an argument: ${(err as Error).message}`);
    const at = args.findIndex((arg, i) => args[i - 1] === '--append-system-prompt-file' && arg.startsWith(PROMPT_FILE_PREFIX));
    const text = args[at]!.slice(PROMPT_FILE_PREFIX.length);
    return {
      args: args.map((arg, i) => {
        if (i === at - 1) return '--append-system-prompt';
        return i === at ? text : arg;
      }),
    };
  }
}

/** How a session ended: with an exit code, or killed by a signal. A claude that did not start ends with code 127. */
export type SessionEnd = { code: number } | { signal: NodeJS.Signals };

/**
 * Runs claude in the foreground and resolves when it has ended, with how it ended. rein does not exit: the caller
 * may go on (ADR 0015: the review after a guided session). The terminal's Ctrl+C is left to claude, a closed
 * terminal's hang-up and a termination are passed on to it, and the session's files and the tick are cleaned up first.
 */
export async function runSession(bin: string, args: string[], hooks: LaunchHooks = {}): Promise<SessionEnd> {
  if (!hooks.before) return runClaude(bin, args, hooks);
  // `claude` does not exist yet to pass a signal to: a termination or hang-up now ends the session once what `before` started is stopped.
  let signal: NodeJS.Signals | undefined;
  const onTerm = (): void => {
    signal ??= 'SIGTERM';
  };
  const onHup = (): void => {
    signal ??= 'SIGHUP';
  };
  process.on('SIGTERM', onTerm);
  process.on('SIGHUP', onHup);
  let ready;
  try {
    ready = await hooks.before();
  } catch (err) {
    hooks.onNotStarted?.();
    throw err;
  } finally {
    process.off('SIGTERM', onTerm);
    process.off('SIGHUP', onHup);
  }
  if (signal) {
    hooks.onNotStarted?.();
    await (ready.close?.() ?? Promise.resolve()).catch(() => {});
    return { signal };
  }
  const { before: _before, ...rest } = hooks;
  return runClaude(bin, ready.args, { ...rest, env: { ...hooks.env, ...ready.env }, close: ready.close ?? hooks.close });
}

function runClaude(bin: string, args: string[], hooks: LaunchHooks): Promise<SessionEnd> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    // What a single session's settings say of it (ADR 0024) is not for a `claude` started from inside it.
    delete env[SOLO_PERSONA_ENV];
    delete env[SOLO_FOLDER_ENV];
    delete env[SOLO_LANG_ENV];
    delete env[SOLO_SESSION_ENV];
    for (const [key, value] of Object.entries(hooks.env ?? {})) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
    let program: string;
    try {
      program = claudeProgram(bin, env);
    } catch (err) {
      // No claude that rein may start (native Windows): said before any file is written.
      printErr(`rein: ${saidIn(err, menuLanguage(undefined, env, 'err').texts)}`);
      hooks.onNotStarted?.();
      void (hooks.close?.() ?? Promise.resolve()).catch(() => {}).then(() => resolve({ code: 127 }));
      return;
    }
    const files: string[] = [];
    const removeFiles = (): void => {
      for (const file of files) rmSync(file, { force: true });
    };
    // A session that starts in the background reads its files again after rein has ended (`background-files.ts`).
    const detached = startsDetached(args);
    const claudeDir = claudeConfigDir(env);
    let child: ChildProcess;
    try {
      removeGoneBackgroundFiles(claudeDir);
      const settings = withSettingsFile(args, detached ? backgroundFilesDir(claudeDir, 'settings') : settingsFilesDir(), detached);
      if (settings.file) {
        files.push(settings.file);
        // One sent to the background later would read the file after rein has deleted it (see `prepare`).
        if (!detached) env[NO_BACKGROUND_ENV] = '1';
      }
      const servers = withMcpFile(settings.args, detached ? backgroundFilesDir(claudeDir, 'mcp-files') : mcpFilesDir(), detached);
      if (servers.file) files.push(servers.file);
      const prompt = withPromptFile(servers.args, promptFilesDir());
      if (prompt.file) files.push(prompt.file);
      // The session may last for days.
      forgetGitPlaces();
      // So that claude's banner is not glued to what rein said.
      if (atTerminal(args)) printErr('');
      child = spawn(program, prompt.args, { stdio: 'inherit', env });
      // What the start said counts as said only now that claude runs.
      child.once('spawn', started);
    } catch (err) {
      // A file that cannot be written, or a command line the system refuses: nothing would delete what was written.
      removeFiles();
      hooks.onNotStarted?.();
      void (hooks.close?.() ?? Promise.resolve()).catch(() => {}).then(() => reject(err));
      return;
    }
    // claude reads the prompt file as it starts; it stays until claude ends, as the settings file does.
    const cleanUp = (): void => {
      if (timer) clearInterval(timer);
      if (!detached) removeFiles();
    };
    // Where claude did not leave the session running, the files go unless a job took them all the same.
    const settleDetached = (left: boolean): void => {
      if (!detached) return;
      const sessions = files.length > 0 ? backgroundSessions(claudeDir, files) : [];
      if (left) hooks.onDetached?.(claudeDir, sessions);
      else if (sessions.length === 0) removeFiles();
    };
    const timer = hooks.tick ? setInterval(hooks.tick, TICK_MS) : undefined;
    timer?.unref();
    // The terminal sends Ctrl+C to claude too; rein just waits for it to finish.
    const ignore = (): void => {};
    process.on('SIGINT', ignore);
    // A closed terminal sends SIGHUP: rein passes it on, and goes on to delete the file when claude ends. A process
    // stopped by a signal handles none until it is continued; Windows has no such state, and no SIGCONT.
    const stopBeside = hooks.beside?.(child);
    const pass = (signal: NodeJS.Signals): void => {
      stopBeside?.();
      child.kill(signal);
      if (process.platform !== 'win32') child.kill('SIGCONT');
    };
    const passTerm = (): void => pass('SIGTERM');
    const passHup = (): void => pass('SIGHUP');
    process.on('SIGTERM', passTerm);
    process.on('SIGHUP', passHup);
    const release = (): void => {
      stopBeside?.();
      process.off('SIGINT', ignore);
      process.off('SIGTERM', passTerm);
      process.off('SIGHUP', passHup);
    };

    // The translator stops whether claude ended, was killed or never started; a failure to stop it is not the session's.
    const finish = (end: SessionEnd): void => {
      void (hooks.close?.() ?? Promise.resolve()).catch(() => {}).then(() => resolve(end));
    };
    child.on('error', (err: NodeJS.ErrnoException) => {
      release();
      cleanUp();
      // An error of a claude that did start says nothing of what it left.
      if (child.pid === undefined) settleDetached(false);
      if (err.code === 'ENOENT') {
        printErr(`rein: ${menuLanguage(undefined, env, 'err').texts.claudeBin.notFound(bin)}`);
      } else {
        printErr(`rein: could not start ${bin}: ${err.message}`);
      }
      // An error of a claude that did start (a signal that could not be sent) is not this.
      if (child.pid === undefined) hooks.onNotStarted?.();
      finish({ code: 127 });
    });
    child.on('exit', (code, signal) => {
      // Without taking them off, the signal rein raises on itself would be passed on to nobody, and rein would not end as claude did.
      release();
      cleanUp();
      settleDetached(code === 0);
      const end: SessionEnd = signal ? { signal } : { code: code ?? 0 };
      hooks.onExit?.(end);
      finish(end);
    });
  });
}

/** Runs claude in the foreground and exits rein as claude ended: with its exit code, or by the same signal. */
export function launch(bin: string, args: string[], hooks: LaunchHooks = {}): void {
  const end = (how: SessionEnd): void => {
    if (!hooks.follow?.()) endLike(how);
  };
  void runSession(bin, args, hooks).then(end, (err: unknown) => {
    printErr(`rein: ${saidIn(err, menuLanguage(undefined, process.env, 'err').texts)}`);
    process.exit(1);
  });
}

/** Ends rein as the session did: with its exit code, or by the same signal. */
export function endLike(end: SessionEnd): void {
  if ('signal' in end) process.kill(process.pid, end.signal);
  else process.exit(end.code);
}

/** The longest system prompt rein builds: what one argument can carry on Linux, where the text still is one beside a user's file. */
const MAX_PROMPT_BYTES = 128 * 1024 - 1;

/** What an isolated session leaves out of what the user keeps in rein, by number (ADR 0036, section 1). */
interface ReinOwn {
  context: number;
}

/** The number of the user's context files for every project the sessions of `personas` would have had, and that they did not bring. */
function reinOwn(cwd: string, key: string, personas: readonly string[], env: NodeJS.ProcessEnv): ReinOwn {
  const brought = globalInstructions(true, cwd, env)!;
  const files = personas.flatMap((persona) => loadContext(checkoutRoot(cwd), key, persona, env).files.filter((file) => file.layer === 'global' && !brought.has(basename(file.path))).map((file) => file.path));
  return { context: new Set(files).size };
}

/**
 * `prompt`, then the project context of `persona`, then `appendix`: the system prompt, and the
 * context files it takes, which are also listed on stderr. One that would make it longer than
 * `MAX_PROMPT_BYTES` is left out whole, with those after it.
 */
function withProjectContext(
  prompt: string,
  persona: string,
  options: LaunchOptions,
  key: string,
  extras: PrepareExtras,
  tail = '',
): { prompt: string; files: string[] } {
  const env = extras.env ?? process.env;
  const { repoOnly } = options;
  const preferences = preferencesBlock(key, env);
  const cwd = extras.cwd ?? process.cwd();
  // A team's member reads the project's folder, not its worktree's copy: what the person saw, which the member does not write.
  const project = extras.teamFolder ?? cwd;
  const { files, warnings } = loadContext(checkoutRoot(project), key, persona, extras.env, recordedTexts(options, process.env, 'err').problems.repoFile, globalInstructions(repoOnly, project, env));
  for (const warning of warnings) printErr(`rein: ${warning}`);
  const compose = (taken: ContextFile[]) =>
    [prompt, preferences, contextBlock(taken), extras.appendix, tail].filter(Boolean).join('\n\n');
  let fit = files.length;
  while (fit > 0 && Buffer.byteLength(compose(files.slice(0, fit))) > MAX_PROMPT_BYTES) fit--;
  const taken = files.slice(0, fit);
  // At a terminal the start's one line counts them.
  if (!extras.quiet) for (const file of taken) printErr(`rein: context ${shownPath(file.path, checkoutRoot(project), process.stderr)} (${file.layer}, ${linesLabel(file.lines)})`);
  for (const file of files.slice(fit)) {
    printErr(`rein: skipping context file ${file.path}: the system prompt would pass ${MAX_PROMPT_BYTES} bytes, the longest rein builds`);
  }
  const lines = taken.reduce((sum, file) => sum + file.lines, 0);
  if (lines > MAX_CONTEXT_LINES) {
    printErr(
      `rein: the project context of this session is ${linesLabel(lines)}, over ${MAX_CONTEXT_LINES}; ` +
        `nothing is cut, but consider trimming it (rein context status ${persona})`,
    );
  }
  return { prompt: compose(taken), files: taken.map((file) => file.path) };
}

export interface PrepareExtras {
  /** The session's own `--settings` object, such as a lead's guard; rein joins it with the fixed address and credential. */
  settings?: object;
  /** Whose session this is, for the file of Claude Code's debug log (ADR 0035); none for a command that starts nothing. */
  debugLog?: { who: string; session?: string };
  /** What a single session gets of the project's notes (ADR 0024); unlike `settings`, joined with the user's own `--settings`. */
  solo?: object;
  /** The session is a team member's process, or a team's. */
  connection?: ConnectionContext;
  /** Text for the `{{TEAM}}` placeholder. */
  team?: string;
  /** Text for the `{{BOARD}}` placeholder: the team's board file. */
  board?: string;
  /** Text for the `{{SPECS_DIR}}` placeholder: the project's specs folder. */
  specs?: string;
  /** Text for the `{{REIN_MANUAL}}` placeholder. */
  manual?: string;
  /** The team's cost tier, whose model and effort `{{PERSONAS}}` lists (default `medium`). */
  tier?: Tier;
  /** Appended after the persona text and the project context, e.g. a team member's preamble. */
  appendix?: string;
  /** The session's folder, whose project context it gets (default: the current one). Team sessions pass their run's. */
  cwd?: string;
  /** A team's folder, which `cwd` differs from for a member in a worktree. */
  teamFolder?: string;
  /** The language of the spec template, when it is not the session's (ADR 0034, section 7). */
  specLang?: string;
  /** Where the user's context files are found from (default: `process.env`). */
  env?: NodeJS.ProcessEnv;
  /**
   * Whether the persona's model and effort fill what `options` leaves unset (default true). Team
   * sessions pass false: their run records the values resolved when the member was created.
   */
  personaTuning?: boolean;
  /** The arguments as the user typed them, when rein has added its own to `options.passthrough`: an isolated start names those of theirs. */
  typed?: string[];
  /** The arguments rein itself was given, for a command a refusal suggests. */
  line?: readonly string[];
  /** `--print-cmd`, which a person reads to see it all. */
  printCmd?: boolean;
  /** Set by `prepare`: at a terminal, a start says only what changed (`atTerminal`). */
  quiet?: boolean;
  /** Replaces `options.passthrough` when it depends on the context files the system prompt took. */
  passthrough?: (contextFiles: string[]) => string[];
}

/**
 * A solo session's model and effort: what the user chose (`options`, or `--model`/`--effort`
 * forwarded to claude before any `--`), else the persona's. A forwarded flag is never doubled.
 */
export function withPersonaTuning(catalog: PersonaCatalog, options: LaunchOptions): { options: LaunchOptions; warnings: string[] } {
  const persona = options.persona ? catalog.get(options.persona) : undefined;
  if (!persona) return { options, warnings: [] };
  const { warnings, ...declared } = personaTuning(persona, options.lang);
  const forwarded = {
    model: forwardsFlag(options.passthrough, '--model') ? 'default' : undefined,
    effort: forwardsFlag(options.passthrough, '--effort') ? 'default' : undefined,
  };
  const tuning = pickTuning({ model: options.model, effort: options.effort }, forwarded, declared);
  return { options: { ...options, model: tuning.model, effort: tuning.effort }, warnings };
}

/** A persona's prompt, what it took from the project, and whether the repository wrote the persona. */
interface PersonaPrompt {
  prompt: string | undefined;
  files: string[];
  fromProject: boolean;
}

/** The persona's text with the writing rules and its project context, and the context files it took. */
function personaPrompt(catalog: PersonaCatalog, id: string, options: LaunchOptions, extras: PrepareExtras): PersonaPrompt {
  const persona = catalog.get(id);
  if (!persona) throw unknownPersona(id, new Set(catalog.keys()));
  const { variant, fellBack } = resolveVariant(persona, options.lang);
  // A built-in persona is English only: the language of the session steers the reply, not the text (ADR 0016).
  if (fellBack && variant.source !== 'built-in' && !extras.quiet) {
    printErr(`rein: no "${options.lang}" version of ${persona.name}; using "${variant.lang}".`);
  }
  const fromProject = variant.source === 'project';
  if (fromProject && !extras.quiet) {
    // Project personas come from the repository; say so, since they shape a session that may run in yolo mode.
    printErr(`rein: using project persona ${variant.path}`);
  }
  // A project not yet recorded gets its record when its session opens (openSessionProject), not here.
  const paths = projectPaths(extras.cwd ?? process.cwd(), extras.env);
  // A prompt that names .rein/ is built only once git leaves it out, under --print-cmd too: the
  // printed command opens the same session (ADR 0011, section 1).
  // So is a session that can write the project's personas or templates there, whatever the storage mode: they live in .rein/ in both.
  const keepsInRein = paths.context === contextFolder(join(paths.root, REIN_DIR)) || variant.body.includes('{{PROJECT_PERSONA_DIR}}') || existsSync(join(paths.root, REIN_DIR));
  if (keepsInRein) ignoreReinDir(paths.root, extras.env);
  // And nothing is written in .rein/research before git leaves it out (ADR 0011, section 2).
  if (variant.body.includes('{{RESEARCH_DIR}}') && paths.research === join(paths.root, REIN_DIR, 'research')) prepareSelfIgnored(paths.root, 'research');
  // Only a persona that names the spec template hears that the project's own is not used.
  const spec = variant.body.includes('{{SPEC_TEMPLATE}}') ? findTemplate(paths.root, 'spec', extras.specLang ?? options.lang) : undefined;
  const refused = spec && templateWarning(spec, options.lang);
  if (refused) printErr(`rein: ${refused}`);
  const rendered = renderPersona(variant.body, {
    userDir: userPersonaDir(),
    projectDir: projectPersonaDir(),
    privateDir: privatePersonaDir(paths.key, extras.env),
    catalog,
    team: extras.team,
    manual: extras.manual,
    board: extras.board,
    specs: extras.specs,
    specTemplate: spec?.path,
    research: paths.research,
    adrDir: paths.adr,
    tier: extras.tier,
    lang: options.lang,
  });
  const text = [rendered, readBlock('writing', DEFAULT_LANG), secretsNote(extras.env ?? process.env)].filter(Boolean).join('\n\n');
  return { ...withProjectContext(text, persona.name, options, paths.key, extras, replyInstruction(options.lang, options.langChosen === true)), fromProject };
}

/** The folder of a `--settings` file as Claude Code takes it, a link followed; of one that no path leads to (a pipe), the path's. */
function folderOf(file: string): string {
  try {
    return dirname(realpathSync(file));
  } catch {
    return dirname(file);
  }
}

/** The flags of the user's that add something from outside the repository, which an isolated session keeps and names. */
function typedAdditions(typed: string[]): string[] {
  const end = typed.indexOf('--');
  const flags = (end === -1 ? typed : typed.slice(0, end)).map((arg) => arg.split('=')[0]!);
  return [...new Set(flags.filter((flag) => ADDING_FLAGS.has(flag)))];
}

const ADDING_FLAGS = new Set(['--mcp-config', '--plugin-dir', '--plugin-url', '--add-dir', '--settings', '--agents', '--chrome']);

/** What of the person's own in rein stays out: `running` are the personas of theirs that the sessions here do run. */
type LeftOfRein = ReinOwn & { personas: number; running?: number };

/**
 * What of the person's own in rein stays out, as a start says it. A quiet one is compared with the last of the project,
 * whatever persona or team that was of, so it counts over all of them, as `rein bring` does.
 */
function leftOfRein(catalog: PersonaCatalog, cwd: string, personas: readonly string[], quiet: boolean, env: NodeJS.ProcessEnv): LeftOfRein {
  const { key } = lookupProject(cwd, env);
  const left = catalog.userLeftOut ?? 0;
  if (!quiet) return { ...reinOwn(cwd, key, personas, env), personas: left };
  // One of theirs that a session here runs is still in the catalog.
  const running = [...catalog.values()].filter(({ variants }) => [...variants.values()].some((variant) => variant.source === 'user')).length;
  return { ...reinOwn(cwd, key, [...complementNames()], env), personas: left, running };
}

/** `leftOfRein` of an isolated session of a persona; a team's command says its own. */
function sessionLeftOfRein(catalog: PersonaCatalog, { persona, repoOnly }: LaunchOptions, { quiet, teamFolder, cwd = process.cwd(), env = process.env }: PrepareExtras): LeftOfRein | undefined {
  if (!persona || !repoOnly) return undefined;
  return leftOfRein(catalog, teamFolder ?? cwd, [persona], quiet === true, env);
}

/** The line of what is left out of the user's own in rein; none when there is nothing. */
function reinOwnLines(texts: MenuTexts, own: LeftOfRein | undefined): string[] {
  if (!own) return [];
  const { contextFiles, personas, reinOwn: line } = texts.repoOnly;
  const kinds: [number, (count: number) => string][] = [[own.context, contextFiles], [own.personas, personas]];
  const what = kinds.filter(([count]) => count > 0).map(([count, said]) => said(count));
  return what.length > 0 ? [line(what.join(', '))] : [];
}

/** What an isolated start leaves out of what the person keeps in rein, for `rein bring`: `personas` is how many of theirs stay out. */
export function keptInRein(texts: MenuTexts, cwd: string, personas: number, env: NodeJS.ProcessEnv): string[] {
  return reinOwnLines(texts, { ...reinOwn(cwd, lookupProject(cwd, env).key, [...complementNames()], env), personas });
}

/** What `isolationMessages` is told of a start. */
interface Isolation {
  cwd: string;
  env: NodeJS.ProcessEnv;
  lang: string;
  quiet: boolean;
  /** The flags and the `--settings` the person typed. */
  typed: readonly string[];
  flag?: Record<string, unknown>;
  own: LeftOfRein | undefined;
  resumed: boolean;
}

/**
 * The line of the guards that came since the last start, where what is `said` does not hold it: one more of a script that
 * already runs at the same moment leaves the line of those that are on as it was.
 */
function cameLine({ guardsOn, named }: RepoOnlySession, added: readonly string[], said: readonly string[], texts: MenuTexts): string[] {
  const came = named(texts, added.filter((name) => guardsOn.includes(name)));
  return came === undefined || said.includes(texts.repoOnly.guardsOn(named(texts, guardsOn)!)) ? [] : [texts.repoOnly.guardsOn(came)];
}

/**
 * What an isolated start says (ADR 0028, section 7). With `quiet`, at a terminal: what the last start of the project did not say,
 * and each time the person's guards that do not work (ADR 0036, note of 2026-12-30). The first start of a project says it all;
 * the note on a resumed conversation, which is about no change, only that one does.
 */
function isolationMessages(session: RepoOnlySession, { cwd, env, lang, quiet, typed, flag, own, resumed }: Isolation): Message[] {
  const texts = textsFor(lang);
  const whole = (): Message[] => {
    const said = session.said(texts, typed, flag, reinOwnLines(texts, own), resumed ? [texts.repoOnly.resumed] : []);
    return said ? [said] : [];
  };
  if (!quiet) return whole();
  const facts = (t: MenuTexts): string[] => session.lines(t, typed, flag) ?? [];
  const english = textsFor('en');
  // A persona in use does not stay out, but what the last start is compared with must not move with the one that runs.
  const compared = own && { ...own, personas: own.personas + (own.running ?? 0) };
  const news = newsOf(cwd, env, { lines: [...facts(english), ...reinOwnLines(english, compared)], guards: session.guardNames });
  if (!news) return whole();
  const now = facts(texts);
  // One they chose is named by its own line.
  const gone = session.named(texts, news.gone.filter((name) => !session.goneChosen.includes(name)));
  const changed = now.filter((_, i) => news.lines[i]);
  const fresh = [
    ...changed,
    ...cameLine(session, news.added, changed, texts),
    ...(news.lines.slice(now.length).some(Boolean) ? reinOwnLines(texts, own) : []),
    ...(gone === undefined ? [] : [texts.repoOnly.guardsGone(gone)]),
  ];
  const problems = session.guardProblems(texts);
  return [
    ...(fresh.length > 0 ? [attention(texts.repoOnly.newSinceLast, ...fresh, texts.repoOnly.allInBring)] : []),
    ...(problems.full.every((line) => fresh.includes(line)) ? [] : problems.short.map((line) => attention(line))),
  ];
}

/** What the start of an isolated team says of its folder `cwd`, if anything; its sessions say none of it (ADR 0028, section 7). */
export function repoOnlyTeamMessages(
  session: RepoOnlySession,
  { cwd, env, lang, quiet }: Pick<Isolation, 'cwd' | 'env' | 'lang' | 'quiet'>,
  { personas, catalog }: { personas: readonly string[]; catalog: PersonaCatalog },
): Message[] {
  const own = leftOfRein(catalog, cwd, personas, quiet === true, env);
  return isolationMessages(session, { cwd, env, lang, quiet, typed: [], own, resumed: false });
}

/** The one line a quiet start says of a persona's session. */
function quietLine({ quiet }: PrepareExtras, options: LaunchOptions, files: readonly string[], fromProject: boolean): string | undefined {
  if (!quiet) return undefined;
  const { persona, repoOnly } = options;
  const { atStart } = recordedTexts(options, process.env, 'err');
  return atStart.session(fromProject ? atStart.projectPersona(persona!) : persona!, files.length, repoOnly === true);
}

const sayStart = (line: string | undefined): void => {
  if (line !== undefined) printErr(`rein: ${line}`);
};

/** What the start of an isolated session says (ADR 0028, section 7). */
function sayRepoOnly(repoOnly: RepoOnlySession | undefined, options: LaunchOptions, extras: PrepareExtras, flag: object | undefined, own: (ReinOwn & { personas: number }) | undefined): void {
  if (!repoOnly) return;
  const lang = recordedLang(options, process.env, 'err');
  const texts = textsFor(lang);
  // A team's lines are its command's, said of the team's folder; the servers that stay out of a worktree of another are said here.
  if (extras.connection?.team) {
    const servers = extras.teamFolder !== undefined && extras.cwd !== extras.teamFolder ? repoOnly.leftOutServers(texts) : [];
    if (servers.length) showMessage(attention(texts.repoOnly.serversOutHere, ...servers));
    return;
  }
  const start = {
    cwd: extras.cwd ?? process.cwd(),
    env: extras.env ?? process.env,
    lang,
    quiet: extras.quiet === true,
    typed: typedAdditions(extras.typed ?? options.passthrough),
    flag: flag as Record<string, unknown> | undefined,
    own,
    resumed: resumesConversation(options),
  };
  // On stderr, since each is an attention message: stdout is for the answer of a `-p` session.
  for (const message of isolationMessages(repoOnly, start)) showMessage(message);
}

/** Whether the session starts in the background, where rein keeps its files (`background-files.ts`). `--tmux` is not such a start. */
function startsDetached(args: string[]): boolean {
  return forwardsFlag(args, '--bg', '--background') && !forwardsFlag(args, '--tmux');
}

/**
 * The mark of a `--settings` value that goes in a file: the one built from the user's file, or an isolated one with a secret
 * or anything of the user's, and on Windows any isolated one, for its length. rein deletes the file when the session ends, and a session sent to the background reads it again
 * (ADR 0012, section 10), so there is none then, but for an isolated session that starts with `--bg`, whose files stay.
 */
function filePrefix(options: LaunchOptions, fromFile: boolean, settings: object, ofTheUser: boolean): string {
  const detach = detachFlag(options.passthrough);
  if (fromFile) {
    if (detach) throw new LocalizedError(`${detach} cannot be used with --settings <file>.`, (t) => t.connection.fileNoBackground(detach));
    return SETTINGS_FILE_PREFIX;
  }
  if (options.repoOnly !== true) return '';
  // A background start always has its file: it is how rein finds the conversation after (`onDetached`).
  if (startsDetached(options.passthrough)) return SETTINGS_PRIVATE_PREFIX;
  const isPrivate = ofTheUser || holdsSecret(JSON.stringify(settings));
  // Windows takes 32,767 characters: the rules of an isolated session, each with a path, can pass that.
  if (!isPrivate && (process.platform !== 'win32' || detach)) return '';
  if (detach) throw refused((t) => t.repoOnly.noBackground(detach));
  return SETTINGS_PRIVATE_PREFIX;
}

/**
 * Claude Code takes a yes to its warning about skipped permission checks, for a background session, from the settings it
 * reads, and in an isolated session it reads none of the user's: said before anything starts, with the way on.
 */
function refuseDetachedBypass(options: LaunchOptions, settings: { permissions?: unknown }, cwd: string, env: NodeJS.ProcessEnv, line: readonly string[]): void {
  if (options.repoOnly !== true || !startsDetached(options.passthrough)) return;
  const mode = modeOf(options.permission, options.passthrough);
  if (mode !== 'yolo' && mode !== 'bypassPermissions') return;
  const passed = settings.permissions as { disableBypassPermissionsMode?: unknown } | undefined;
  const project = projectFiles(cwd).filter((file) => !file.local);
  if (passed?.disableBypassPermissionsMode === 'disable' || bypassWarning(claudeConfigDir(env), project, undefined, false) !== 'asks') return;
  const flag = detachFlag(options.passthrough)!;
  throw refusedWhole((t) => detachedBypass(t.repoOnly.noBackgroundBypass, flag, line, resumesConversation(options)));
}

/**
 * What `refuseDetachedBypass` says, with each way on as a command built from `line`, the arguments rein was given. Where
 * the menu chose the start, or the line cannot be written back, the ways are named instead.
 */
function detachedBypass(texts: MenuTexts['repoOnly']['noBackgroundBypass'], flag: string, line: readonly string[], resumes: boolean): Message {
  const ways = line.includes(flag)
    ? [
        { say: texts.safe, args: typedAgain(line, { add: ['--safe'] }) },
        { say: texts.acceptEdits, args: typedAgain(line, { add: ['--mode', 'acceptEdits'] }) },
        // A resumed conversation that was isolated stays so.
        { say: texts.unisolated, args: resumes ? undefined : typedAgain(line, { more: ['--with-my-setup'] }) },
      ]
    : [];
  const next = ways.flatMap(({ say, args }) => (args ? [{ say, commands: [formatCommand('rein', args, undefined, undefined, terminalShell())] }] : []));
  return { mark: 'failed', title: texts.title(flag), text: next.length > 0 ? [texts.waits] : [texts.waits, texts.noLine], next };
}

/**
 * Over the user's own values: `/bg` and agent view would detach a session whose files rein deletes. One that starts in the
 * background keeps them, so it needs none of this.
 */
function stayInForeground(settings: Record<string, unknown>, passthrough: string[]): void {
  if (startsDetached(passthrough)) return;
  settings.disableAgentView = true;
  (settings.env as Record<string, unknown>)[NO_BACKGROUND_ENV] = '1';
}

/**
 * `args` without `--advisor` and its model, before any `--`: rein starts every session with the advisor off (`fixedSettings`),
 * and says so when one was typed.
 */
function withoutAdvisor(args: string[], lang: string): string[] {
  const at = args.indexOf('--');
  const end = at === -1 ? args.length : at;
  const isValue = (i: number): boolean => args[i - 1] === '--advisor' && !args[i]!.startsWith('-');
  const kept = args.filter((arg, i) => i >= end || (arg !== '--advisor' && !arg.startsWith('--advisor=') && !isValue(i)));
  if (kept.length < args.length) printErr(`rein: ${textsFor(lang).connection.advisorLeftOut}`);
  return kept;
}

/** A settings file read for a value that only tunes a session: one that cannot be read says nothing. */
function tuningSettings(file: string): Record<string, unknown> {
  try {
    return readSettingsFile(file) ?? {};
  } catch {
    return {};
  }
}

/**
 * Puts in a team session's `settings` the lifetime it asks of the prompt cache (`teamCacheTtl`): its sessions wait for each
 * other for longer than the five minutes a cache lasts where each token is paid.
 */
function askTeamCache(settings: Record<string, unknown>, cwd: string, user: Record<string, unknown>, address: string): void {
  // The project's files, the one Claude Code puts first at the front, then the user's.
  const project = projectFiles(cwd)
    .toSorted((a, b) => Number(b.local) - Number(a.local))
    .map(({ path }) => tuningSettings(path));
  const ttl = teamCacheTtl([...project, user], address, settings.env as Record<string, unknown>);
  if (ttl) settings.promptCacheTtl = ttl;
}

/** Whether the session has the guard of the passwords of `.env`: every one with a persona, a lead's and a member's too (ADR 0037). */
const hasGuard = (options: LaunchOptions, env: NodeJS.ProcessEnv): boolean => options.persona !== undefined && secretsOn(env);

const guarded = (settings: ReturnType<typeof mergeSettings>, options: LaunchOptions, env: NodeJS.ProcessEnv): ReturnType<typeof mergeSettings> =>
  hasGuard(options, env) ? mergeSettings(settings, secretSettings(options.lang)) : settings;

/**
 * `settings` with what keeps that guard on whatever the repository's file says, now or later (ADR 0037, section 3), or, where it is off, with the rules
 * that take part of its place, and says so. A `disableAllHooks: false` that is there stands: a guard of the person's needs it. What a
 * team's session finds is said by the command that starts it: nobody watches a member's own start.
 */
function withGuardKept(settings: Record<string, unknown>, options: LaunchOptions, extras: PrepareExtras, env: NodeJS.ProcessEnv): Record<string, unknown> {
  if (!hasGuard(options, env) || settings.disableAllHooks === false) return settings;
  const { repoOnly, passthrough } = options;
  const cwd = extras.cwd ?? process.cwd();
  const off = settings.disableAllHooks === true ? TYPED_OFF : hooksOff({ cwd, env, repoOnly, passthrough });
  if (!off) return { ...settings, disableAllHooks: false };
  if (extras.connection?.team !== true) showMessage(hooksOffMessage(off, recordedTexts(options, process.env, 'err').secret));
  return added(settings, { permissions: { deny: envDenyRules(cwd, env) } });
}

/**
 * The one `--settings` of the session (ADR 0012, section 10), and the forwarded arguments without the user's own,
 * which is taken into it.
 */
function sessionSettings(options: LaunchOptions, extras: PrepareExtras, leftOfRein?: ReinOwn & { personas: number }, startLine?: string): { value: string; passthrough: string[]; mcpConfig: string | undefined } {
  const env = extras.env ?? process.env;
  const taken = takeSettingsFlag(options.passthrough, extras.cwd);
  const user = readUserSettings(env);
  // A team's sessions take the user's `--settings` from nobody: their address and credential come from the folder's settings.json and
  // sign-in alone (ADR 0012, section 10). They are fixed in `--settings` all the same, or the project's files would win over the folder's.
  const team = extras.connection?.team === true;
  // A file's settings go on in a copy that is elsewhere, so the paths that count from its folder are written in full.
  const dropped: string[] = [];
  const own = taken.file === undefined ? taken.object : anchorSettings(taken.object!, folderOf(taken.file), (rule) => dropped.push(rule));
  const flag = team ? undefined : own;
  if (!team && dropped.length > 0) printErr(`rein: ${recordedTexts(options, process.env, 'err').connection.allowLeftOut(taken.file!, dropped.join(', '))}`);
  const fromFile = taken.file !== undefined && !team;
  const repoOnly = options.repoOnly ? repoOnlySession(extras.cwd ?? process.cwd(), env) : undefined;
  const resolved = resolveConnection(env, user, flag, extras.connection);
  // A profile session has none of the user's own credentials (they are pinned to `""`), and the profile's address and key win (ADR 0018, section 5).
  const profile = options.profile;
  const connection = profile ? { ...resolved, address: String((profile.forced.env as Record<string, string>)[ADDRESS_VAR]), credentials: [] } : resolved;
  // Every session but the persona creator's is kept off the persona and context files (ADR 0017). The rules are added to the
  // user's own `permissions`, which `joinSettings` would replace with them.
  // A persona's session has the project's facts by rein's hook already; a plain one had them by the file it no longer reads.
  const facts = repoOnly?.memoryHook && !options.persona ? memorySettings(extras.cwd ?? process.cwd()) : undefined;
  const given = mergeSettings(extras.settings ?? mergeSettings(flag, extras.solo), facts);
  const extra = guarded(mergeSettings(given, personaSettings(options.persona, extras.cwd ?? process.cwd(), env)), options, env);
  const joined = joinSettings(fixedSettings(connection, user, flag, userSettingsFile(env), profile?.mode === 'token' || profile?.mode === 'translator'), flag, extra as Record<string, unknown> | undefined, profile?.forced);
  // Under rein's values and the typed ones: what Claude Code no longer reads of the user's settings in an isolated session.
  const settings = withGuardKept(repoOnly ? added(repoOnly.settings, joined) : joined, options, extras, env);
  // `token` mode: the token goes in the environment of `claude` only, so a typed `env.ANTHROPIC_AUTH_TOKEN` must not take its place.
  if (profile?.mode === 'token' || profile?.mode === 'translator') delete (settings.env as Record<string, unknown>).ANTHROPIC_AUTH_TOKEN;
  // `claude` talks to the translator on this machine, whatever proxy the terminal or the user's settings have.
  if (profile?.mode === 'translator') Object.assign(settings.env as Record<string, unknown>, loopbackNoProxy(env, user, flag));
  if (team) askTeamCache(settings, extras.cwd ?? process.cwd(), user, connection.address);
  // One memory, rein's own (ADR 0026, section 2); `rein --plain` keeps Claude Code's.
  if (options.persona) settings.autoMemoryEnabled = false;
  const mcpConfig = withRepositoryServers(options.mcpConfig, repoOnly?.servers ?? [], repoOnly?.ownServers);
  // A server's definition may hold a key too, and its file is deleted as the settings' is.
  const prefix = filePrefix(options, fromFile, settings, repoOnly?.ofTheUser === true || mcpConfig !== options.mcpConfig);
  refuseDetachedBypass(options, settings, extras.cwd ?? process.cwd(), env, extras.line ?? []);
  if (prefix) stayInForeground(settings, options.passthrough);
  // After every refusal above: a start that is refused says why, and nothing of a session.
  sayStart(startLine);
  sayRepoOnly(repoOnly, options, extras, flag, leftOfRein);
  const folders = (repoOnly?.pluginFolders ?? []).flatMap((folder) => ['--plugin-dir', folder]);
  return { value: prefix + JSON.stringify(settings), passthrough: [...folders, ...withoutAdvisor(taken.passthrough, options.lang)], mcpConfig };
}

/**
 * Resolves the persona text, its project context and the session name, then builds the claude argv.
 * Every persona's text is followed by the writing rules (`blocks/en/writing.md`), which no
 * persona file has to ask for, so a user's or a project's persona gets them too.
 */
export function prepare(catalog: PersonaCatalog, options: LaunchOptions, extras: PrepareExtras = {}): string[] {
  let prompt: string | undefined;
  let files: string[] = [];
  let startLine: string | undefined;
  extras = { ...extras, quiet: atTerminal(options.passthrough, extras.printCmd) };
  if (extras.personaTuning !== false) {
    const tuned = withPersonaTuning(catalog, options);
    for (const warning of tuned.warnings) printErr(`rein: ${warning}`);
    options = tuned.options;
  }
  if (options.persona) {
    let fromProject: boolean;
    ({ prompt, files, fromProject } = personaPrompt(catalog, options.persona, options, extras));
    startLine = quietLine(extras, options, files, fromProject);
  } else {
    // `rein --plain` has no text of rein's to add to, but a language chosen is said to it. A session with an appendix
    // (a team's, a creator's) ends with the reply language, chosen or not.
    const says = extras.appendix !== undefined || options.langChosen === true;
    prompt = says ? [extras.appendix, replyInstruction(options.lang, options.langChosen === true)].filter(Boolean).join('\n\n') : undefined;
  }
  if (extras.passthrough) options = { ...options, passthrough: extras.passthrough(files) };
  const name =
    !options.name && shouldNameSession(options) ? suggestSessionName(process.cwd(), options.persona!, undefined, undefined, notedNames(process.cwd(), options.persona!)) : undefined;
  const { value, passthrough, mcpConfig } = sessionSettings(options, extras, sessionLeftOfRein(catalog, options, extras), startLine);
  const { debugLog } = extras;
  // The person's own --debug or --debug-file wins.
  const ownDebug = forwardsFlag(passthrough, '--debug', '-d', '--debug-file');
  const who = ownDebug ? undefined : debugLog?.who;
  const debugFile = debugLog ? claudeDebugFile(extras.cwd ?? process.cwd(), extras.env ?? process.env, who, debugLog.session) : undefined;
  return buildClaudeArgs({ ...options, passthrough, mcpConfig, debugFile }, prompt, name, undefined, value, options.repoOnly === true && existsSync(managedMcpFile()));
}
