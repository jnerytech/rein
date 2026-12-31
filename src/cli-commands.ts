/**
 * Every command of `rein`, loaded by the entry (`cli.ts`) when what it was asked is not one it answers itself. Each command
 * imports its own modules here, once the arguments are read and before it asks, writes or starts anything: a file that
 * cannot be loaded then stops it whole, and an update of rein during a question mixes no two versions.
 */
import { languageFlag, languageOnly, MCP_USAGE, mcpArgv, parseArgs, parseMcpArgs, type ActionOf, type McpClient } from './args.js';
import { terminalAsk } from './ask-sync.js';
import { MenuCancelled } from './errors.js';
import { claudeBin } from './claude-bin.js';
import { forgetGitPlaces, keepGitPlaces } from './locations.js';
import { menuLanguage } from './menu-language.js';
import { textsFor } from './menu-texts.js';
import { complementNames, curatorPersona, loadPersonas, personaList, projectPersonaDir, type PersonaCatalog } from './personas.js';
import { privatePersonasOf } from './project.js';
import { printErr, printOut, printWhole, showMessage, terminalWidth } from './terminal.js';
import { version } from './version.js';

/** `rein memory curate`: the account and the profile are those of this terminal or session. */
async function curateMemory(argv: string[], lang: string | undefined): Promise<void> {
  const [{ runMemoryCurate }, { reviewerFor }, { takeLock }, { refused }, { soloProfile }] = await Promise.all([
    import('./memory/command.js'),
    import('./memory/reviewer.js'),
    import('./team/registry.js'),
    import('./say.js'),
    import('./solo-command.js'),
  ]);
  const team = process.env.REIN_TEAM_RUN;
  showMessage(
    await runMemoryCurate(argv, {
      // Two at once never: a lock of a process that died is taken over.
      lock: (file) => takeLock(file, () => refused((t) => t.commandErrors.reviewRunning), { timeoutMs: 0, staleMs: 10_000 }),
      reviewer: async (flags) => {
        const profile = await soloProfile(flags, [], 'default', menuLanguage(lang).texts);
        return { reviewer: reviewerFor(profile), ...(profile ? { origin: profile.origin.text } : {}), ...(profile?.close ? { close: () => profile.close!() } : {}) };
      },
      overQuota: team !== undefined && (await import('./team/review.js')).isOverQuota(team),
      terminal: Boolean(process.stdout.isTTY),
    }, undefined, undefined, undefined, menuLanguage(lang).texts),
  );
}

async function printList(catalog: PersonaCatalog, lang: string): Promise<void> {
  if (catalog.size === 0) {
    printOut('No personas found.');
    return;
  }
  const [{ personaContextLines }, { markLabel, personaCopyMarks }] = await Promise.all([import('./context-command.js'), import('./prompt-copy.js')]);
  const context = personaContextLines(process.cwd(), complementNames());
  const width = terminalWidth();
  const t = textsFor(lang);
  const marks = new Map([...context].map(([name, lines]) => [name, width === undefined ? t.personaContext(lines).trim() : t.personaContextShort(lines)]));
  // A copy of a built-in persona that is not current, after its context mark.
  for (const name of catalog.keys()) {
    const stale = personaCopyMarks(name).map((mark) => markLabel(mark, t.promptCopy));
    if (stale.length) marks.set(name, [marks.get(name), ...stale].filter(Boolean).join(' '));
  }
  for (const line of personaList(catalog, lang, marks, width, t.personaDescriptions)) printWhole(line);
  printOut('');
  printOut(t.curatorLine(curatorPersona().own));
}

/** `rein mcp` (ADR 0020). The server and the SDK are loaded here alone, so no other command pays for them. */
async function runMcp(argv: string[], entry: string): Promise<void> {
  const args = parseMcpArgs(argv);
  if (args.help) {
    printOut(MCP_USAGE);
    return;
  }
  if (args.client) return runMcpConfig(args.client, args.only, entry);
  const { serveMcp } = await import('./mcp/server.js');
  serveMcp(version(), args.only);
}

/** `rein mcp config`: standard output holds only what is pasted, so it is not wrapped to the terminal. */
async function runMcpConfig(client: McpClient, only: readonly string[] | undefined, entry: string): Promise<void> {
  const [{ buildConfig, configInputs }, { parseOnly }] = await Promise.all([import('./mcp/config.js'), import('./mcp/tools.js')]);
  // Standard output holds what is pasted: all that is said goes to the error output.
  const menu = menuLanguage(languageFlag(process.argv.slice(2)), process.env, 'err');
  if (menu.notice) printErr(`rein: ${menu.notice}`);
  const warnings: string[] = [];
  const result = buildConfig(configInputs(client, only ? parseOnly(only) : [], entry, process.env, process.cwd(), warnings));
  for (const warning of warnings) printErr(warning);
  if ('refusal' in result) {
    printErr(`rein: ${result.refusal(menu.texts)}`);
    process.exitCode = 2;
    return;
  }
  for (const note of result.notes(menu.texts)) printErr(note);
  console.log(result.text);
}

async function profileCommand(parsed: ActionOf<'profile'>): Promise<void> {
  const [{ runProfile }, { clackPrompter }] = await Promise.all([import('./profile-command.js'), import('./profile-prompts.js')]);
  const texts = menuLanguage(parsed.lang).texts;
  const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  await runProfile(parsed.argv, { cwd: process.cwd(), env: process.env, texts, say: printOut, terminal, ...(terminal ? { prompter: clackPrompter(texts) } : {}) });
}

async function memoryCommand(parsed: ActionOf<'memory'>): Promise<void> {
  if (!parsed.argv.length) {
    const { reviewPreferences } = await import('./memory/start.js');
    if (await reviewPreferences(process.cwd(), process.env, menuLanguage(parsed.lang).texts.memory)) throw new MenuCancelled();
  } else if (parsed.argv[0] === 'curate') await curateMemory(parsed.argv.slice(1), parsed.lang);
  else {
    const { runMemory } = await import('./memory/command.js');
    for (const message of runMemory(parsed.argv, undefined, undefined, undefined, menuLanguage(parsed.lang).texts)) showMessage(message);
  }
}

async function readDocs(parsed: ActionOf<'read'>): Promise<void> {
  const { readCommand } = await import('./read-command.js');
  const language = menuLanguage(parsed.lang);
  if (language.notice) printErr(`rein: ${language.notice}`);
  await readCommand(language, parsed.translate);
}

async function projectCommand(parsed: ActionOf<'project'>): Promise<void> {
  const [{ runProject }, { activeMemberCount, activeRuns }] = await Promise.all([import('./project-command.js'), import('./team/active-runs.js')]);
  const { texts } = menuLanguage(parsed.lang);
  const ask = terminalAsk();
  runProject(parsed.argv, {
    activeRuns,
    activeMembers: activeMemberCount,
    texts: texts.storage,
    place: texts.place,
    ...(ask ? { terminal: { ask, words: texts.connection } } : {}),
  });
}

/** `entry` is the file `rein` runs from, which another program is told to start. */
export async function runCommand(entry: string): Promise<void> {
  const mcp = mcpArgv(process.argv.slice(2));
  if (mcp) return runMcp(mcp, entry);
  const bin = claudeBin();
  // The process of a member or of a lead enters its folder before anything is read from the one it is in.
  if (process.argv[2] === 'team') (await import('./team/launch.js')).enterMemberFolder(process.argv.slice(2));
  // The start of a session and `rein note` ask git where the repository is once; any other command asks each time.
  keepGitPlaces();
  const catalog = loadPersonas(undefined, undefined, projectPersonaDir(), privatePersonasOf(process.cwd()));
  // Before the arguments are read: to the parser a refused persona is an unknown one, and this says why.
  for (const warning of catalog.refused ?? []) printErr(`rein: ${warning}`);
  const parsed = parseArgs(process.argv.slice(2), new Set(catalog.keys()), process.env, catalog.builtins);
  if (parsed.action !== 'launch' && parsed.action !== 'note') forgetGitPlaces();

  switch (parsed.action) {
    case 'help':
      printOut((await import('./help.js')).helpText(menuLanguage(languageFlag(process.argv.slice(2))).texts, parsed.topic));
      return;
    case 'version':
      console.log(version());
      return;
    case 'list':
      await printList(catalog, parsed.lang);
      return;
    case 'profile':
      await profileCommand(parsed);
      return;
    case 'read':
      await readDocs(parsed);
      return;
    case 'secret': {
      const { runSecret } = await import('./secret-command.js');
      const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
      await runSecret(parsed.argv, { cwd: process.cwd(), env: process.env, texts: menuLanguage(parsed.lang).texts, terminal });
      return;
    }
    case 'bring': {
      const [{ runBring }, { hasOpencodeMember }, { activeRuns }, { isolatedPersonas }] = await Promise.all([import('./bring-command.js'), import('./team/opencode-here.js'), import('./team/active-runs.js'), import('./repo-only.js')]);
      const [cwd, terminal] = [process.cwd(), Boolean(process.stdin.isTTY && process.stdout.isTTY)];
      const userPersonas = isolatedPersonas(catalog, undefined).userLeftOut;
      await runBring(parsed.argv, { cwd, env: process.env, texts: menuLanguage(parsed.lang).texts, terminal, opencode: hasOpencodeMember(cwd), running: activeRuns(cwd).length > 0, userPersonas });
      return;
    }
    case 'setup':
      await (await import('./setup-command.js')).setupCommand(parsed, catalog, bin);
      return;
    case 'report':
    case 'log': {
      const { REPORT_DAYS, runLog, runReport } = await import('./report.js');
      const { texts } = menuLanguage(parsed.lang);
      const context = { cwd: process.cwd(), env: process.env, texts: texts.log, out: printOut };
      if (parsed.action === 'report') runReport(parsed.days ?? REPORT_DAYS, context, parsed.claude);
      else runLog(parsed.word, context, parsed.which);
      return;
    }
    case 'team':
      // The menu of the teams, and no command of theirs.
      if ((!parsed.argv.length || languageOnly(parsed.argv)) && (await (await import('./setup-command.js')).openWaitingSetup(menuLanguage(languageFlag(parsed.argv) ?? parsed.lang), catalog, bin)) !== 'go on') return;
      await (await import('./team/index.js')).runTeam(parsed.argv, catalog, parsed.lang);
      return;
    case 'note':
      await (await import('./team/note-command.js')).runNote(parsed.argv);
      return;
    case 'memory':
      await memoryCommand(parsed);
      return;
    case 'context':
      await (await import('./creator-command.js')).contextCommand(parsed, catalog, bin);
      return;
    case 'persona':
      await (await import('./creator-command.js')).personaCommand(parsed, catalog, bin);
      return;
    case 'opencode': {
      const [{ runOpencode }, { openMembersOn }] = await Promise.all([import('./team/opencode/command.js'), import('./team/active-runs.js')]);
      await runOpencode(parsed.argv, parsed.lang ?? process.env.REIN_LANG, { cwd: process.cwd(), env: process.env, terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY), openMembers: (provider) => openMembersOn(provider, process.cwd()) });
      return;
    }
    case 'project':
      await projectCommand(parsed);
      return;
    case 'interactive':
      await (await import('./menu-command.js')).interactiveCommand(parsed, catalog, bin);
      return;
    case 'launch':
      await (await import('./solo-command.js')).launchCommand(parsed, catalog, bin, async () => (await import('./team/opencode-here.js')).hasOpencodeMember(process.cwd()));
      return;
  }
}
