/**
 * `rein --<persona>`, `rein --plain` and whatever else opens one session from the command line, with the checks every single
 * session has before it: its profile, the project's files and the notice of a newer rein. It is what most starts pay for, so
 * nothing of a team, of the menus or of the creators is imported here (tests/cli-loads.test.ts counts the files).
 */
import { mergeSettings } from './claude-settings.js';
import { logSettings } from './log-place.js';
import { randomUUID } from 'node:crypto';
import { languageFlag } from './args.js';
import { terminalAsk } from './ask-sync.js';
import { withPromptRefresh } from './claude-cli.js';
import { flagValue, formatCommand, forwardsFlag, modeOf, PROMPT_FILE_PREFIX, resumesConversation, shouldNameSession, terminalShell } from './command.js';
import { dropTypedInput } from './typed-input.js';
import { launch, type LaunchHooks, prepare } from './launch.js';
import { menuLanguage, recordedLang, recordedTexts } from './menu-language.js';
import type { MenuTexts } from './menu-texts.js';
import type { LaunchOptions, PermissionMode } from './options.js';
import type { ActionOf } from './args.js';
import type { PersonaCatalog } from './personas.js';
import { profileLines, soloHooks, startProfileSession, withTranslator, type ProfileFlags, type ProfileSession } from './profile-session.js';
import { savedProfile } from './project-answers.js';
import { checkSessionProject, describeSessionProject } from './project-connection.js';
import { whyNotIsolated } from './isolation.js';
import { askRepositoryServers, isolatedPersonas, recordedRepoOnly, recordRepoOnly } from './repo-only.js';
import { atTerminal } from './start-notice.js';
import { claudeConfigDir, latestOrNewSession, lineage, resumedByClaude, resumeMode, timeAgo } from './session-name.js';
import { refused } from './say.js';
import { openSessionProject } from './session-project.js';
import { memoryForSolo } from './memory/progress.js';
import { exportForHub, withSetupSkill, withSoloHub } from './solo-hub.js';
import { notedNames, soloSession } from './solo-notes.js';
import { comment, printErr, printErrWhole, printWhole } from './terminal.js';
import { newerVersion } from './update-notice.js';
import { version } from './version.js';

/** Says that a newer rein is out, in a terminal only, before the menu or a single session. */
export function sayNewer(texts: MenuTexts): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return;
  const installed = version();
  const latest = newerVersion(installed);
  if (latest !== undefined) printErr(texts.newerVersion(latest, installed));
}

/** The project's files before a solo session: stops, or asks once. With `printCmd`, asks nothing and returns the comment to show. */
export function checkSoloProject(passthrough: string[], texts: MenuTexts, printCmd = false, repoOnly?: boolean): string | undefined {
  const session = { cwd: process.cwd(), env: process.env, passthrough, repoOnly, texts, ask: terminalAsk(), say: (line: string) => printErr(`rein: ${line}`) };
  if (printCmd) return describeSessionProject(session);
  checkSessionProject(session);
  return undefined;
}

/**
 * `--print-cmd` of a single session: the text that goes in the prompt file, as comment lines, then the command. The text is partly the
 * project's, so a lone carriage return ends a line as well, and any other control character but a tab is written out.
 */
function printCommand(bin: string, args: string[]): void {
  const prompt = args.find((arg) => arg.startsWith(PROMPT_FILE_PREFIX))?.slice(PROMPT_FILE_PREFIX.length);
  if (prompt !== undefined) {
    printWhole('# <system prompt> is a file rein writes as claude starts and deletes when it ends. Its text:');
    const written = (char: string): string => String.raw`\x${char.codePointAt(0)!.toString(16).padStart(2, '0')}`;
    for (const line of prompt.split(/\r\n|\r|\n/)) printWhole(`#   ${line.replaceAll(/[^\P{Cc}\t]/gu, written)}`.trimEnd());
  }
  printWhole(formatCommand(bin, args, undefined, undefined, terminalShell()));
}

/**
 * Before the first question of a single session in auto mode: says that its gateway may not let the safety check through, or stops where
 * it cannot. Loaded only then: other modes have no such check.
 */
async function checkSoloAuto(flags: ProfileFlags, passthrough: string[], texts: MenuTexts, printCmd: boolean): Promise<void> {
  const { soloNotice } = await import('./auto-check.js');
  const notice = soloNotice(flags, savedProfile(process.cwd()), passthrough, process.cwd(), process.env);
  if (!notice) return;
  const text = notice.text(texts);
  if (printCmd) printWhole(comment(notice.refused ? texts.connection.willStop(text) : text));
  else if (notice.refused) throw refused(notice.text);
  else printErr(`rein: ${text}`);
}

/**
 * The profile of `.env` files a solo or guided session uses (ADR 0018): stops, or asks once, and says where the session goes.
 * With `printCmd` it asks nothing and prints the same lines as comments. It sets the profile's Claude Code folder, if it has one.
 */
export async function soloProfile(flags: ProfileFlags | undefined, passthrough: string[], permission: PermissionMode, texts: MenuTexts, printCmd = false): Promise<ProfileSession | undefined> {
  if (modeOf(permission, passthrough) === 'auto') await checkSoloAuto(flags ?? {}, passthrough, texts, printCmd);
  const session = startProfileSession({ cwd: process.cwd(), env: process.env, flags: flags ?? {}, passthrough, texts, ask: terminalAsk(), say: (line) => printErr(`rein: ${line}`), printCmd, saved: savedProfile(process.cwd()) });
  if (!session) return undefined;
  if (session.configDir) process.env.CLAUDE_CONFIG_DIR = session.configDir;
  for (const line of profileLines(session, texts)) {
    if (printCmd) printWhole(comment(line));
    else printErr(`rein: ${line}`);
  }
  // `--print-cmd` starts nothing: it shows where the translator's address will be.
  return printCmd ? session : withTranslator(session, process.env, texts);
}

/** For --last: switch to resuming the newest saved session of the persona, if there is one. */
function resumeLast(options: LaunchOptions): void {
  const { latest, nextName } = latestOrNewSession(process.cwd(), options.persona!, undefined, undefined, notedNames(process.cwd(), options.persona!));
  if (!latest) {
    printErr(`rein: no saved ${options.persona} session in this folder; starting a new one.`);
    // Named here, from the same scan, so the launch does not read the folder again to pick the name.
    if (!options.name && shouldNameSession(options)) options.name = nextName;
    return;
  }
  printErr(`rein: resuming ${latest.name} (${timeAgo(latest.updatedAt)}).`);
  options.session = 'resume';
  options.resumeId = latest.id;
}

/**
 * A resumed conversation is not looser than it was opened, unless the line says a mode: it takes the one claude recorded in
 * it, and where rein does not know it, the session asks before acting and rein says so. `resumed` is the conversation the
 * start goes on with, in the folder `dir`; gives the mode it took.
 */
function keepMode(parsed: ActionOf<'launch'>, resumed: { id?: string }, dir: string, texts: MenuTexts): PermissionMode | undefined {
  const { options } = parsed;
  if (parsed.modeTyped || forwardsFlag(options.passthrough, '--permission-mode', '--dangerously-skip-permissions')) return undefined;
  const mode = resumed.id === undefined ? undefined : resumeMode(process.cwd(), resumed.id, dir);
  options.permission = mode ?? 'default';
  if (mode === undefined) printErrWhole(`rein: ${texts.resumeMode.unknown}`);
  else if (mode !== 'yolo') printErrWhole(`rein: ${texts.resumeMode.kept(mode)}`);
  return options.permission;
}

/** The conversation a start goes on with, in the folder claude keeps it in; no id where claude picks it from its own list. */
interface Resumed {
  id?: string;
  dir: string;
}

/**
 * Whether a new session starts without the person's own setup (ADR 0036, section 2): sets it in `options`, and says why it does not
 * where the person did not choose that.
 */
export function isolate(options: LaunchOptions, asked: { withMySetup?: boolean; isPlain: boolean }, texts: MenuTexts): void {
  const why = whyNotIsolated({ cwd: process.cwd(), env: process.env, ...asked });
  if (why === 'own-folder') printErrWhole(`rein: ${texts.isolation.ownFolder}`);
  if (why !== undefined) return;
  refuseSettingSources(options);
  options.repoOnly = true;
}

/** rein chooses what Claude Code reads in an isolated session. */
function refuseSettingSources({ passthrough }: LaunchOptions): void {
  if (forwardsFlag(passthrough, '--setting-sources')) throw refused((t) => t.repoOnly.withSettingSources);
}

/**
 * A resumed conversation goes on as it began: isolated when it, or one it came from, was opened that way, and else with the person's
 * own setup, which is in it already. Says which. True when it is isolated. Where rein cannot tell, it has their setup, and says so.
 */
export function keepRepoOnly(options: LaunchOptions, resumed: Resumed, texts: MenuTexts, withMySetup = false, printCmd = false): boolean {
  let opened = recordedRepoOnly(resumed.dir, resumed.id === undefined ? undefined : lineage(process.cwd(), resumed.id, resumed.dir));
  // In claude's own list nothing is known of the one picked: it is said only where some session here was isolated.
  if (resumed.id === undefined && opened) opened = undefined;
  if (opened && withMySetup) throw refused((t) => t.isolation.resumesIsolated);
  if (withMySetup) return false;
  // At a terminal the start's one line says whether it is isolated.
  const saidLater = options.persona !== undefined && atTerminal(options.passthrough, printCmd);
  // With their setup: a conversation from before isolation was the default must not lose its tools half way.
  if (opened === undefined) printErrWhole(`rein: ${resumed.id === undefined ? texts.repoOnly.cannotTell : texts.repoOnly.cannotRead}`);
  // One with nothing of rein's is Claude Code as the person has it.
  else if (!opened && options.persona !== undefined && !saidLater) printErrWhole(`rein: ${texts.isolation.asItBegan}`);
  if (!opened) return false;
  refuseSettingSources(options);
  if (!saidLater) printErrWhole(`rein: ${texts.repoOnly.openedWith}`);
  options.repoOnly = true;
  return true;
}

/** Records an isolated conversation in claude's folder `claudeDir`; a record that fails is said. */
function record(claudeDir: string, id: string, texts: MenuTexts): void {
  try {
    recordRepoOnly(claudeDir, id);
  } catch (error) {
    printErr(`rein: ${texts.repoOnly.notRecorded(error instanceof Error ? error.message : String(error))}`);
  }
}

/** What an isolated start does once claude left it in the background: records the conversations its job names. */
function detachedRecord({ repoOnly }: LaunchOptions, texts: MenuTexts): LaunchHooks['onDetached'] {
  if (!repoOnly) return undefined;
  return (claudeDir, sessions) => {
    if (sessions.length === 0) printErrWhole(`rein: ${texts.repoOnly.notRecorded(texts.repoOnly.backgroundId)}`);
    for (const id of sessions) record(claudeDir, id, texts);
  };
}

/**
 * Records the conversation an isolated start opens or goes on with, and names a new one so that it can be. A record that
 * fails is said, and the session starts.
 */
export function noteRepoOnly(options: LaunchOptions, resumed: Resumed | undefined, texts: MenuTexts): void {
  if (!options.repoOnly) return;
  const { passthrough } = options;
  const opensOne = !resumesConversation(options) || forwardsFlag(passthrough, '--fork-session');
  // Under `--bg`, claude chooses the id and ignores one it is given: it is recorded once claude said it (`detachedRecord`).
  if (opensOne && forwardsFlag(passthrough, '--bg', '--background')) return;
  let id = flagValue(passthrough, '--session-id');
  if (id === undefined && opensOne) id = options.sessionId ??= randomUUID();
  id ??= resumed?.id;
  if (id === undefined) return;
  record(opensOne || !resumed ? claudeConfigDir() : resumed.dir, id, texts);
}

/** `--last` found its conversation already, so its mode is known before the first question. */
function keepLastMode(parsed: ActionOf<'launch'>, dir: string, texts: MenuTexts): void {
  if (parsed.options.session === 'resume') keepMode(parsed, { id: parsed.options.resumeId }, dir, texts);
}

/** `--continue` becomes the id of the conversation rein judged, so that claude opens that one. */
export function resumeById(options: LaunchOptions, id: string, rest: string[]): void {
  options.passthrough = rest;
  options.session = 'resume';
  options.resumeId = id;
}

/**
 * The conversation a start goes on with, after the profile: keeps it isolated or not, and the mode of one that claude's own
 * flags name, which is in the folder of the profile. Auto mode found there is checked now.
 */
async function keepResumed(parsed: ActionOf<'launch'>, lastDir: string, texts: MenuTexts): Promise<Resumed | undefined> {
  const { options } = parsed;
  const last = options.session === 'resume';
  const named = last ? { id: options.resumeId } : resumedByClaude(options.passthrough, process.cwd());
  if (!named) return undefined;
  const resumed = { id: named.id, dir: last ? lastDir : claudeConfigDir() };
  if ('rest' in named && named.rest) resumeById(options, named.id!, named.rest);
  if (!last && keepMode(parsed, resumed, resumed.dir, texts) === 'auto') await checkSoloAuto(parsed.profile ?? {}, options.passthrough, texts, parsed.printCmd);
  keepRepoOnly(options, resumed, texts, parsed.withMySetup, parsed.printCmd);
  return resumed;
}

/**
 * The first-start screen of an isolated start (ADR 0036, section 5). True when the person chose their whole setup for this one, and then
 * the start is not isolated. `opencode`: whether a team of this project has a member on it.
 */
export async function choseOwnSetup(options: LaunchOptions, resume: boolean, opencode?: () => Promise<boolean>): Promise<boolean> {
  if (!options.repoOnly) return false;
  const { firstStart } = await import('./bring-screen.js');
  const chosen = await firstStart({ cwd: process.cwd(), texts: recordedTexts(options), passthrough: options.passthrough, resume, opencode });
  if (chosen !== 'own') return false;
  options.repoOnly = false;
  return true;
}

/** The personas of the start after the screen: all of the person's where they chose their own setup. `--print-cmd` asks nothing. */
async function catalogAfterScreen(parsed: ActionOf<'launch'>, resume: boolean, isolated: PersonaCatalog, all: PersonaCatalog, opencode?: () => Promise<boolean>): Promise<PersonaCatalog> {
  return !parsed.printCmd && (await choseOwnSetup(parsed.options, resume, opencode)) ? all : isolated;
}

/** Says that claude would read only the first word of the request, with the line that sends it whole where one can be shown. */
function sayCutShort({ first, args }: NonNullable<ActionOf<'launch'>['cut']>, texts: MenuTexts): void {
  const line = args && formatCommand('rein', args, undefined, undefined, terminalShell());
  printErrWhole(`rein: ${line && first ? texts.mistyped.oneWord(first, line) : texts.mistyped.oneWordNoLine}`);
}

export async function launchCommand(parsed: ActionOf<'launch'>, all: PersonaCatalog, bin: string, opencode?: () => Promise<boolean>): Promise<void> {
  const { persona } = parsed.options;
  // Before a profile gives claude a folder of its own.
  const lastDir = claudeConfigDir();
  if (parsed.last) resumeLast(parsed.options);
  const texts = menuLanguage(languageFlag(process.argv.slice(2))).texts;
  keepLastMode(parsed, lastDir, texts);
  // A project's own gateway or credential stops the start, or is asked about once (ADR 0012, section 6); --print-cmd only says so.
  const profile = await soloProfile(parsed.profile, parsed.options.passthrough, parsed.options.permission, texts, parsed.printCmd);
  parsed.options.profile = profile;
  const resumed = await keepResumed(parsed, lastDir, texts);
  if (!resumed) isolate(parsed.options, { withMySetup: parsed.withMySetup, isPlain: persona === undefined }, texts);
  const catalog = await catalogAfterScreen(parsed, resumed !== undefined, parsed.options.repoOnly ? isolatedPersonas(all, persona) : all, all, opencode);
  const note = checkSoloProject(parsed.options.passthrough, texts, parsed.printCmd, parsed.options.repoOnly);
  if (note) printWhole(comment(note));
  // Only a session with a persona has project context; --print-cmd records nothing about the project.
  if (parsed.options.persona && !parsed.printCmd) await openSessionProject(process.cwd(), catalog, recordedLang(parsed.options), { passthrough: parsed.options.passthrough, account: { profile: parsed.options.profile?.name }, repoOnly: parsed.options.repoOnly });
  if (parsed.options.repoOnly && !parsed.printCmd) await askRepositoryServers(process.cwd(), { env: process.env, ask: terminalAsk(), lang: recordedLang(parsed.options), drop: dropTypedInput });
  if (!parsed.printCmd) noteRepoOnly(parsed.options, resumed, texts);
  const notes = soloSession(parsed.options.persona, parsed.options.lang, undefined, undefined, parsed.options.passthrough);
  const extras = {
    ...notes,
    solo: mergeSettings(notes?.solo, logSettings(process.cwd())),
    debugLog: parsed.printCmd ? undefined : { who: parsed.options.persona ?? 'session', session: resumed?.id },
    typed: parsed.options.passthrough,
    line: process.argv.slice(2),
    printCmd: parsed.printCmd,
  };
  const args = prepare(catalog, withPromptRefresh(withSetupSkill(withSoloHub(parsed.options)), bin), extras);
  // Said on the error output, so that what `-p` prints into a pipe stays claude's alone, and whole, so that it pastes.
  if (parsed.cut) sayCutShort(parsed.cut, texts);
  if (parsed.printCmd) printCommand(bin, args);
  else {
    if (!forwardsFlag(parsed.options.passthrough, '-p', '--print')) sayNewer(texts);
    exportForHub(args, parsed.options.lang, process.env, memoryForSolo(parsed.options, process.cwd(), process.env));
    launch(bin, args, { ...soloHooks(profile, undefined, parsed.options.passthrough), onDetached: detachedRecord(parsed.options, texts) });
  }
}
