#!/usr/bin/env node
// First: it says where programs are looked up, and every import after it may start one.
import './program-lookup.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { languageFlag, MCP_USAGE, mcpArgv, parseArgs, parseMcpArgs, type McpClient } from './args.js';
import { RefusedError, UsageError } from './errors.js';
import { withPromptRefresh } from './claude-cli.js';
import { formatCommand, forwardsFlag, PROMPT_FILE_PREFIX, shouldNameSession, terminalShell } from './command.js';
import { requireClaude } from './claude-bin.js';
import { helpText } from './help.js';
import { claudeBin, endLike, launch, prepare, type LaunchHooks } from './launch.js';
import { forgetGitPlaces, ignoredFolderVariables, keepGitPlaces } from './locations.js';
import { refused, saidIn } from './say.js';
import { exportEffort, withSoloHub } from './solo-hub.js';
import { notedNames, soloSession } from './solo-notes.js';
import { openSessionProject, runInteractive, type InteractiveResult } from './interactive.js';
import { menuLanguage } from './menu-language.js';
import { InputClosed, MenuCancelled } from './prompts.js';
import { terminalAsk } from './ask-sync.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from './menu-texts.js';
import { checkSessionProject, describeSessionProject } from './project-connection.js';
import { profileLines, soloHooks, startProfileSession, withTranslator, type ProfileFlags, type ProfileSession } from './profile-session.js';
import { runProfile } from './profile-command.js';
import { clackPrompter } from './profile-prompts.js';
import type { LaunchOptions } from './options.js';
import { builtinPersonaNames, complementNames, loadPersonas, personaList, projectPersonaDir, type PersonaCatalog } from './personas.js';
import { reviewPending, terminalReviewIo } from './context-review.js';
import { finishPendingReview, openGuided, runPersonaCopy, runPersonaReviewed, runReviewed } from './context-session.js';
import { parsePersonaCopy } from './persona-copy.js';
import { markLabel, personaCopyMarks } from './prompt-copy.js';
import { contextNewLaunch, contextNewSession, maintainerOffer, parseContextNew } from './context-new.js';
import type { ContextTarget } from './context-command.js';
import { parsePersonaNew, personaNewLaunch, personaNewSession, preparePersonaDir, type PersonaTarget } from './persona-new.js';
import { privatePersonasOf } from './project.js';
import { personaContextLines, prepareContextFile, refuseContextWrite, runContext } from './context-command.js';
import { runProject } from './project-command.js';
import { savedProfile } from './project-answers.js';
import { printErr, printOut, terminalWidth } from './terminal.js';
import { latestOrNewSession, timeAgo } from './session-name.js';
import { activeMemberCount, activeRuns, openMembersOn } from './team/active-runs.js';
import { carryOutChoice, runNote, runTeam } from './team/index.js';
import { newerVersion } from './update-notice.js';
import { runMemory, runMemoryReview } from './memory/command.js';
import { reviewerFor } from './memory/reviewer.js';
import { reviewPreferences } from './memory/start.js';
import { takeLock } from './team/registry.js';
import { enterMemberFolder } from './team/launch.js';
import { runTeamMenu } from './team/menu.js';
import { runOpencode } from './team/opencode/command.js';



/** Says that a newer rein is out, in a terminal only, before the menu or a single session. */
function sayNewer(texts: MenuTexts): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return;
  const installed = version();
  const latest = newerVersion(installed);
  if (latest !== undefined) printErr(texts.newerVersion(latest, installed));
}

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return pkg.version;
}

/** The project's files before a solo session: stops, or asks once. With `printCmd`, asks nothing and returns the comment to show. */
function checkSoloProject(passthrough: string[], texts: MenuTexts, printCmd = false): string | undefined {
  const session = { cwd: process.cwd(), env: process.env, passthrough, texts, ask: terminalAsk(), say: (line: string) => printErr(`rein: ${line}`) };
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
    console.log('# <system prompt> is a file rein writes as claude starts and deletes when it ends. Its text:');
    const written = (char: string): string => String.raw`\x${char.codePointAt(0)!.toString(16).padStart(2, '0')}`;
    for (const line of prompt.split(/\r\n|\r|\n/)) console.log(`#   ${line.replaceAll(/[^\P{Cc}\t]/gu, written)}`.trimEnd());
  }
  console.log(formatCommand(bin, args, undefined, undefined, terminalShell()));
}

/** `rein memory review`: the account and the profile are those of this terminal or session. */
async function reviewMemory(argv: string[]): Promise<void> {
  const ask = terminalAsk();
  printOut(
    await runMemoryReview(argv, {
      // Two at once never: a lock of a process that died is taken over.
      lock: (file) => takeLock(file, () => refused((t) => t.commandErrors.reviewRunning), { timeoutMs: 0, staleMs: 10_000 }),
      reviewer: async (flags) => {
        const profile = await soloProfile(flags, [], menuLanguage().texts);
        return { reviewer: reviewerFor(profile), ...(profile?.close ? { close: () => profile.close!() } : {}) };
      },
      ...(ask ? { ask: (question: string) => ask(question, 'y/N', ['y', 'yes']) } : {}),
    }),
  );
}

/**
 * The profile of `.env` files a solo or guided session uses (ADR 0018): stops, or asks once, and says where the session goes.
 * With `printCmd` it asks nothing and prints the same lines as comments. It sets the profile's Claude Code folder, if it has one.
 */
async function soloProfile(flags: ProfileFlags | undefined, passthrough: string[], texts: MenuTexts, printCmd = false): Promise<ProfileSession | undefined> {
  const session = startProfileSession({ cwd: process.cwd(), env: process.env, flags: flags ?? {}, passthrough, texts, ask: terminalAsk(), say: (line) => printErr(`rein: ${line}`), printCmd, saved: savedProfile(process.cwd()) });
  if (!session) return undefined;
  if (session.configDir) process.env.CLAUDE_CONFIG_DIR = session.configDir;
  for (const line of profileLines(session, texts)) {
    if (printCmd) console.log(`# ${line}`);
    else printErr(`rein: ${line}`);
  }
  // `--print-cmd` starts nothing: it shows where the translator's address will be.
  return printCmd ? session : withTranslator(session);
}

/** The guard of a creator session over the context file or the persona it writes (ADR 0015, section 2), and the lines to tell first. */
function creatorGuard(target: { context?: ContextTarget[]; persona?: PersonaTarget; copies?: string[] }, catalog: PersonaCatalog, bin: string, texts: MenuTexts, permission: LaunchOptions['permission']) {
  const personas = complementNames();
  if (target.context) return contextNewSession(target.context, personas, bin, texts, { permission, copies: target.copies, maintainer: maintainerOffer(process.cwd(), catalog, permission) });
  return target.persona ? personaNewSession(target.persona, personas, bin, texts, permission) : undefined;
}

/** Runs a session the command line or the menu opened: with the review after one that writes, else until `claude` ends rein. */
async function runOpened(bin: string, args: string[], hooks: LaunchHooks, target: { context?: ContextTarget[]; persona?: PersonaTarget; copies?: string[] }, catalog: PersonaCatalog, texts: MenuTexts, permission: LaunchOptions['permission']): Promise<void> {
  if (target.context) endLike((await runReviewed(bin, args, hooks, target.context, texts, target.copies, maintainerOffer(process.cwd(), catalog, permission))).end);
  else if (target.persona) endLike(await runPersonaReviewed(bin, args, hooks, target.persona, texts));
  else launch(bin, args, hooks);
}

/** Opens the persona-creator session that `context new` and `persona new` prepared. */
async function launchCreator(options: LaunchOptions, catalog: PersonaCatalog, bin: string, lang: string | undefined, target: { context?: ContextTarget[]; persona?: PersonaTarget; copies?: string[] }, flags?: ProfileFlags): Promise<void> {
  const texts = menuLanguage(lang).texts;
  const profile = await soloProfile(flags, options.passthrough, texts);
  options = { ...options, profile };
  checkSoloProject(options.passthrough, texts);
  await openSessionProject(process.cwd(), catalog, options.lang, { passthrough: options.passthrough, guided: true });
  const guard = creatorGuard(target, catalog, bin, texts, options.permission);
  await openGuided({ bin, catalog, options, guard, refreshPrompt: true, userFlags: options.passthrough }, (args, hooks) =>
    runOpened(bin, args, hooks, target, catalog, texts, options.permission),
  );
}

function printList(catalog: PersonaCatalog, lang: string, context: ReadonlyMap<string, number>): void {
  if (catalog.size === 0) {
    printOut('No personas found.');
    return;
  }
  const width = terminalWidth();
  const t = textsFor(lang);
  const marks = new Map([...context].map(([name, lines]) => [name, width === undefined ? t.personaContext(lines).trim() : t.personaContextShort(lines)]));
  // A copy of a built-in persona that is not current, after its context mark.
  for (const name of catalog.keys()) {
    const stale = personaCopyMarks(name).map((mark) => markLabel(mark, t.promptCopy));
    if (stale.length) marks.set(name, [marks.get(name), ...stale].filter(Boolean).join(' '));
  }
  for (const line of personaList(catalog, lang, marks, width, t.personaDescriptions)) console.log(line);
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

/** `rein mcp` (ADR 0020). The server and the SDK are loaded here alone, so no other command pays for them. */
async function runMcp(argv: string[]): Promise<void> {
  const args = parseMcpArgs(argv);
  if (args.help) {
    printOut(MCP_USAGE);
    return;
  }
  if (args.client) return runMcpConfig(args.client, args.only);
  const { serveMcp } = await import('./mcp/server.js');
  serveMcp(version(), args.only);
}

/** `rein mcp config`: standard output holds only what is pasted, so it is not wrapped to the terminal. */
async function runMcpConfig(client: McpClient, only: readonly string[] | undefined): Promise<void> {
  const [{ buildConfig, configInputs }, { parseOnly }] = await Promise.all([import('./mcp/config.js'), import('./mcp/tools.js')]);
  const menu = menuLanguage(languageFlag(process.argv.slice(2)));
  if (menu.notice) printErr(`rein: ${menu.notice}`);
  const warnings: string[] = [];
  const result = buildConfig(configInputs(client, only ? parseOnly(only) : [], fileURLToPath(import.meta.url), process.env, process.cwd(), warnings));
  for (const warning of warnings) printErr(warning);
  if ('refusal' in result) {
    printErr(`rein: ${result.refusal(menu.texts)}`);
    process.exitCode = 2;
    return;
  }
  for (const note of result.notes(menu.texts)) printErr(note);
  console.log(result.text);
}

/** Said once, before anything reads a folder of rein's. The names alone: a value may hold anything. */
function warnRelativeFolders(): void {
  const names = ignoredFolderVariables();
  if (names.length) printErr(`rein: ${menuLanguage(languageFlag(process.argv.slice(2))).texts.launch.relativeFolders(names.join(', '))}`);
}

type ActionOf<A extends ReturnType<typeof parseArgs>['action']> = Extract<ReturnType<typeof parseArgs>, { action: A }>;

async function profileCommand(parsed: ActionOf<'profile'>): Promise<void> {
  const texts = menuLanguage(parsed.lang).texts;
  const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  await runProfile(parsed.argv, { cwd: process.cwd(), env: process.env, texts, say: printOut, terminal, ...(terminal ? { prompter: clackPrompter(texts) } : {}) });
}

async function memoryCommand(parsed: ActionOf<'memory'>): Promise<void> {
  if (!parsed.argv.length) {
    if (await reviewPreferences(process.cwd(), process.env, menuLanguage(languageFlag(process.argv.slice(2))).texts.memory)) throw new MenuCancelled();
  } else if (parsed.argv[0] === 'review') await reviewMemory(parsed.argv.slice(1));
  else printOut(runMemory(parsed.argv));
}

async function contextCommand(parsed: ActionOf<'context'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  if (parsed.argv[0] === 'review') {
    const texts = menuLanguage(parsed.lang).texts;
    if (parsed.argv.length > 1) throw new UsageError('Usage: rein context review');
    if (!(await reviewPending(process.cwd(), complementNames(), terminalReviewIo(), texts.contextReview))) printOut(texts.contextReview.nothingPending);
    return;
  }
  if (parsed.argv[0] === 'new') {
    refuseContextWrite('context new', process.env, Boolean(process.stdin.isTTY && process.stdout.isTTY));
    // Before the file and its folders are made.
    requireClaude();
    await finishPendingReview(complementNames(), menuLanguage(parsed.lang).texts);
    const request = parseContextNew(parsed.argv.slice(1), complementNames());
    const { options, targets, copies } = contextNewLaunch(request, new Set(catalog.keys()), parsed.lang ?? (process.env.REIN_LANG || undefined), process.cwd(), process.env, maintainerOffer(process.cwd(), catalog, request.permission));
    for (const target of targets) for (const line of prepareContextFile(process.cwd(), target)) printErr(line);
    await launchCreator(options, catalog, bin, parsed.lang, { context: targets, copies }, parsed.profile);
    return;
  }
  const ask = terminalAsk();
  const { contextEdit } = menuLanguage(parsed.lang).texts;
  // Any line answers: the question only waits for the person.
  const done =
    ask &&
    (() => {
      ask(contextEdit.finished, 'Enter', []);
    });
  runContext(parsed.argv, complementNames(), process.cwd(), process.env, undefined, Boolean(process.stdin.isTTY && process.stdout.isTTY), done);
}

async function personaCommand(parsed: ActionOf<'persona'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  if (parsed.argv[0] === 'copy' || parsed.argv[0] === 'new') refuseContextWrite(`persona ${parsed.argv[0]}`, process.env, Boolean(process.stdin.isTTY && process.stdout.isTTY));
  if (parsed.argv[0] === 'copy') {
    const texts = menuLanguage(parsed.lang).texts;
    const request = parsePersonaCopy(parsed.argv.slice(1), new Set(builtinPersonaNames()), texts);
    endLike(
      await runPersonaCopy(request, catalog, parsed.lang ?? (process.env.REIN_LANG || undefined), async (passthrough) => {
        const profile = await soloProfile(parsed.profile, passthrough, texts);
        checkSoloProject(passthrough, texts);
        return profile;
      }),
    );
    return;
  }
  if (parsed.argv[0] !== 'new') throw new UsageError('Usage: rein persona new [<name>] [--global|--project|--repo] [--mode <mode>|--safe]\n       rein persona copy <persona>... [--lang <lang>] [--mode <mode>|--safe]');
  const request = parsePersonaNew(parsed.argv.slice(1));
  requireClaude();
  const { options, target } = personaNewLaunch(request, new Set(catalog.keys()), parsed.lang ?? (process.env.REIN_LANG || undefined), process.cwd(), process.env, maintainerOffer(process.cwd(), catalog, request.permission));
  for (const line of preparePersonaDir(target)) printErr(line);
  await launchCreator(options, catalog, bin, parsed.lang, { persona: target }, parsed.profile);
}

/** Opens the session the menu of `rein` chose. */
async function openChosen(result: InteractiveResult, parsed: ActionOf<'interactive'>, catalog: PersonaCatalog, bin: string, texts: MenuTexts): Promise<void> {
  const { confirmed, contextNew, contextCopies, personaNew } = result;
  if (!confirmed) return;
  if (contextNew) refuseContextWrite('context new', process.env, true);
  if (personaNew) refuseContextWrite('persona new', process.env, true);
  requireClaude();
  if (contextNew) await finishPendingReview(complementNames(), texts);
  for (const target of contextNew ?? []) for (const line of prepareContextFile(process.cwd(), target)) printErr(line);
  if (personaNew) for (const line of preparePersonaDir(personaNew)) printErr(line);
  const profile = await soloProfile(parsed.profile ?? result.profile, result.options.passthrough, texts);
  const options = { ...result.options, profile };
  checkSoloProject(options.passthrough, texts);
  const target = { context: contextNew, copies: contextCopies, persona: personaNew };
  if (options.persona) await openSessionProject(process.cwd(), catalog, options.lang, { passthrough: options.passthrough, account: { profile: options.profile?.name }, guided: Boolean(contextNew ?? personaNew) });
  const guard = creatorGuard(target, catalog, bin, texts, options.permission);
  const unguarded = guard ? undefined : soloSession(options.persona, options.lang);
  await openGuided({ bin, catalog, options, guard, unguarded, refreshPrompt: false, userFlags: options.passthrough }, (args, hooks) =>
    runOpened(bin, args, hooks, target, catalog, texts, options.permission),
  );
}

async function interactiveCommand(parsed: ActionOf<'interactive'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printOut(helpText());
    return;
  }
  const language = menuLanguage(parsed.lang);
  if (language.notice) printErr(`rein: ${language.notice}`);
  sayNewer(language.texts);
  let result = await runInteractive(catalog, bin, process.cwd(), { language, profile: parsed.profile });
  while (result.startTeam) {
    const team = await runTeamMenu(catalog, process.cwd(), { back: true, language });
    // Esc on the team menu's first screen: the Start step again, under the same header.
    if (team.kind === 'back') {
      result = await runInteractive(catalog, bin, process.cwd(), { header: false, language, profile: parsed.profile });
      continue;
    }
    await carryOutChoice(team, catalog, language.lang);
    return;
  }
  await openChosen(result, parsed, catalog, bin, language.texts);
}

async function launchCommand(parsed: ActionOf<'launch'>, catalog: PersonaCatalog, bin: string): Promise<void> {
  if (parsed.last) resumeLast(parsed.options);
  const texts = menuLanguage(languageFlag(process.argv.slice(2))).texts;
  // A project's own gateway or credential stops the start, or is asked about once (ADR 0012, section 6); --print-cmd only says so.
  const profile = await soloProfile(parsed.profile, parsed.options.passthrough, texts, parsed.printCmd);
  parsed.options.profile = profile;
  const note = checkSoloProject(parsed.options.passthrough, texts, parsed.printCmd);
  if (note) console.log(`# ${note}`);
  // Only a session with a persona has project context; --print-cmd records nothing about the project.
  if (parsed.options.persona && !parsed.printCmd) await openSessionProject(process.cwd(), catalog, parsed.options.lang, { passthrough: parsed.options.passthrough, account: { profile: parsed.options.profile?.name } });
  const args = prepare(catalog, withPromptRefresh(withSoloHub(parsed.options), bin), soloSession(parsed.options.persona, parsed.options.lang));
  if (parsed.printCmd) printCommand(bin, args);
  else {
    if (!forwardsFlag(parsed.options.passthrough, '-p', '--print')) sayNewer(texts);
    exportEffort(args);
    launch(bin, args, soloHooks(profile, undefined, parsed.options.passthrough));
  }
}

async function main(): Promise<void> {
  warnRelativeFolders();
  const mcp = mcpArgv(process.argv.slice(2));
  if (mcp) return runMcp(mcp);
  const bin = claudeBin();
  enterMemberFolder(process.argv.slice(2));
  // The start of a session and `rein note` ask git where the repository is once; any other command asks each time.
  keepGitPlaces();
  const catalog = loadPersonas(undefined, undefined, projectPersonaDir(), privatePersonasOf(process.cwd()));
  // Before the arguments are read: to the parser a refused persona is an unknown one, and this says why.
  for (const warning of catalog.refused ?? []) printErr(`rein: ${warning}`);
  const parsed = parseArgs(process.argv.slice(2), new Set(catalog.keys()));
  if (parsed.action !== 'launch' && parsed.action !== 'note') forgetGitPlaces();

  switch (parsed.action) {
    case 'help':
      printOut(helpText());
      return;
    case 'version':
      console.log(version());
      return;
    case 'list':
      printList(catalog, parsed.lang, personaContextLines(process.cwd(), complementNames()));
      return;
    case 'profile':
      await profileCommand(parsed);
      return;
    case 'team':
      await runTeam(parsed.argv, catalog, parsed.lang);
      return;
    case 'note':
      await runNote(parsed.argv);
      return;
    case 'memory':
      await memoryCommand(parsed);
      return;
    case 'context':
      await contextCommand(parsed, catalog, bin);
      return;
    case 'persona': {
      await personaCommand(parsed, catalog, bin);
      return;
    }
    case 'opencode':
      await runOpencode(parsed.argv, parsed.lang ?? process.env.REIN_LANG, { cwd: process.cwd(), env: process.env, terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY), openMembers: (provider) => openMembersOn(provider, process.cwd()) });
      return;
    case 'project': {
      const { texts } = menuLanguage(parsed.lang);
      const ask = terminalAsk();
      runProject(parsed.argv, {
        activeRuns,
        activeMembers: activeMemberCount,
        texts: texts.storage,
        place: texts.place,
        ...(ask ? { terminal: { ask, words: texts.connection } } : {}),
      });
      return;
    }
    case 'interactive':
      await interactiveCommand(parsed, catalog, bin);
      return;
    case 'launch':
      await launchCommand(parsed, catalog, bin);
      return;
  }
}

/** Says that the input ended at a question, on a line of its own. What was done before that question stays done. */
function sayInputClosed(): void {
  process.stdout.write(`\n${menuLanguage(languageFlag(process.argv.slice(2))).texts.inputClosed}\n`);
}

// Ctrl+D closes the input of a menu's question, which is then never answered. With nothing left to run and `main` still
// waiting, this leaves as a cancel does, and puts back the cursor the menu hid.
let over = false;
process.once('beforeExit', () => {
  if (over) return;
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  if (process.stdout.isTTY) process.stdout.write('\u001b[?25h');
  sayInputClosed();
  process.exitCode = 130;
});

// Not awaited at the top level: Node warns of an await that never settled, and ends with 13.
main().then(() => {
  over = true;
}).catch((err: unknown) => {
  if (err instanceof InputClosed) sayInputClosed();
  if (err instanceof MenuCancelled) process.exit(130);
  if (err instanceof UsageError) {
    // What the catalog does not word stays English, with its hint. So does `rein mcp`, whose usage is English only.
    const worded = err.localized && !mcpArgv(process.argv.slice(2));
    const texts = worded ? menuLanguage(languageFlag(process.argv.slice(2))).texts : MENU_TEXTS.en;
    const message = saidIn(err, texts);
    const help = err instanceof RefusedError ? '' : `\n${texts.problems.usageHint}`;
    printErr(`rein: ${message}${help}`);
    process.exit(2);
  }
  if (err instanceof Error) printErr(`rein: ${err.message}`);
  else console.error(err);
  process.exit(1);
});
