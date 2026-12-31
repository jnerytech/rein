import { confirm, intro, note, outro, select, text } from './clack.js';
import { userConfigFile } from './worktrees-choice.js';
import { addPlugin, INSTALL_LINE, offersPluginRow } from './setup/plugin.js';
import { logState, setLogSwitch } from './log-place.js';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withPromptRefresh } from './claude-cli.js';
import { buildClaudeArgs, formatCommand, terminalShell } from './command.js';
import { isProjectIsolated, setProjectIsolated } from './isolation.js';
import { bringDir } from './bring.js';
import { homedir } from 'node:os';
import { showMessage } from './terminal.js';
import { withPersonaTuning } from './launch.js';
import { saidIn } from './say.js';
import { messageLines, messagesText } from './message.js';
import { withSetupSkill, withSoloHub } from './solo-hub.js';
import { notedNames } from './solo-notes.js';
import { plain, writeFileAtomic } from './fs-util.js';
import { home, reinConfigDir } from './locations.js';
import { tildePath } from './file-place.js';
import { clean } from './shared/clean-text.js';
import { textsFor, type MenuTexts } from './menu-texts.js';
import { keepScreens, keptScreens, LANG_LABELS, menuLanguage, type MenuLanguage } from './menu-language.js';
import { ask, askStep, BACK, walk, wordKeyHints, type Step } from './prompts.js';
import {
  DEFAULT_LANG,
  EFFORT_CHOICES,
  isPermissionMode,
  MODEL_CHOICES,
  NONE,
  SESSION_MODES,
  type LaunchOptions,
  type PermissionMode,
  type SessionMode,
} from './options.js';
import { complementNames, interfaceDescription, personaTuning, resolveVariant, withoutUserPersonas, type PersonaCatalog, type Tuning } from './personas.js';
import { matchLang, normalizeLang } from './lang.js';
import { answerLanguage, askAnswerLanguage } from './answer-language.js';
import { RefusedError } from './errors.js';
import { readBoardMode } from './storage.js';
import { insideSession } from './connection.js';
import { chooseMemory, memoryChoice, type MemoryChoice } from './memory/auto.js';
import { saveTranslation, translationChoice } from './project-answers.js';
import { isProject, specsTracked, storageState } from './project.js';
import { planStorage, setBoardMode, setGitignore, setSpecsMode, setStorage } from './project-storage.js';
import { contextTarget, passSetup, pendingSetup, personaContextLines, setupPassed } from './context-command.js';
import { setWorktrees, worktreesChoice, worktreesLine } from './project-worktrees.js';
import type { ContextTarget } from './context-command.js';
import { copyPaths } from './prompt-copy.js';
import { personaNameProblem, personaNewPrompt, personaTarget, type PersonaPlace, type PersonaTarget } from './persona-new.js';
import { CONTEXT_NEW_FLAGS, CONTEXT_NEW_PERMISSION, contextNewPrompt, creatorModeFlags, CREATOR, maintainerOffer } from './context-new.js';
import { resumableSessions, resumeMode, suggestSessionName, timeAgo } from './session-name.js';
import { activeRuns } from './team/active-runs.js';
import { runningHere } from './team/commands.js';
import { goBackFromMenu, goBackRow, type MenuResult } from './team/menu.js';
import type { TeamRun } from './team/registry.js';
import { clackScreen, NO_PROFILE, profilesMenu, sessionProfiles, profileLabel } from './profile-menu.js';
import { userProfileFile, type ProfileFlags } from './profile-session.js';

/** Choices remembered between runs and offered as defaults. */
interface LastChoices {
  start?: StartChoice;
  persona?: string;
  permission?: PermissionMode;
  model?: string;
  effort?: string;
  session?: SessionMode;
}

/** The first step of the menu: one session with a persona, or a team. */
type StartChoice = 'persona' | 'context' | 'newPersona' | 'team';

const START_CHOICES: StartChoice[] = ['persona', 'context', 'newPersona', 'team'];

const PERMISSION_CHOICES: PermissionMode[] = ['yolo', 'default', 'acceptEdits', 'auto', 'plan'];

/** How many saved sessions of the persona the Session step offers to resume. */
const MAX_RESUME_CHOICES = 5;

export function lastChoicesPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(reinConfigDir(env), 'last.json');
}

/** The remembered choices; a file that is damaged, or whose values are not text, counts as not there. */
function readLastChoices(path: string): LastChoices {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const choices: Record<string, string> = {};
    for (const key of ['start', 'persona', 'permission', 'model', 'effort', 'session']) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === 'string') choices[key] = value;
    }
    return choices as LastChoices;
  } catch {
    return {};
  }
}

/** Saves the choices for the next menu. A `last.json` that is a link is neither written through nor replaced, and the user is told. */
function saveLastChoices(path: string, choices: LastChoices, t: MenuTexts): void {
  try {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return note(t.session.choicesLinked(path));
    writeFileAtomic(path, `${JSON.stringify(choices, null, 2)}\n`);
  } catch {
    // Remembering choices is a convenience; never block a launch on it.
  }
}

/** Where the persona list starts when no choice was saved; without it, on the first name of the alphabet. */
const FIRST_PERSONA = 'architect';

/** Keeps a remembered default only if it is still one of the choices. */
function validDefault<T>(value: T | undefined, allowed: readonly T[]): T | undefined {
  return value !== undefined && allowed.includes(value) ? value : undefined;
}

function label(value: string, fallback: string): string {
  return value === NONE ? fallback : value;
}

/**
 * Whether a profiles file exists, the user's or the project's, even one that gives no profile: what puts "Profiles" on Start
 * (ADR 0025, section 5). A project's `.env` is one only when it has lines of rein's.
 */
function hasProfilesFile(cwd: string): boolean {
  const { read } = sessionProfiles(cwd, process.env);
  const userFile = userProfileFile(process.env);
  // A link to nothing does not "exist", and is skipped.
  if (existsSync(userFile) || read.skipped.some(({ file }) => file === userFile)) return true;
  // A project's `.env` may only pick a profile the person does not have yet.
  return read.choice.project !== undefined || [read.profiles, read.refused, read.errors].some((found) => found.length > 0);
}

type SettingsItem = 'isolation' | 'bring' | 'files' | 'ignore' | 'specs' | 'board' | 'worktrees' | 'log' | 'claudeLog' | 'translation' | 'memory' | 'profiles' | 'screens';

/** What the settings screen shows, and what choosing an item switches from. */
function settingsState(cwd: string, t: MenuTexts) {
  const state = storageState(cwd, process.env, t.storage);
  return { ...state, specs: specsTracked(state.root), board: readBoardMode(state.root).mode, logs: logState(cwd), translation: !translationChoice(cwd).off, memory: memoryChoice(cwd), isolated: isProjectIsolated(cwd, process.env), screens: keptScreens()?.lang ?? DEFAULT_LANG };
}

type SettingsState = ReturnType<typeof settingsState>;

/** Changes this project's place for worktrees. Esc on either question changes nothing. */
async function changeWorktrees(cwd: string, t: MenuTexts): Promise<void> {
  const { choice, source, copyIgnored } = worktreesChoice(cwd);
  const own = source === 'project' ? choice : undefined;
  const kept = own === 'repo' ? 'repo' : 'folder';
  const where = await askStep(
    select<'default' | 'repo' | 'folder'>({
      message: t.settings.worktreesAsk,
      options: (['default', 'repo', 'folder'] as const).map((value) => ({ value, label: t.settings.worktreesOptions[value] })),
      initialValue: own === undefined ? 'default' : kept,
    }),
    t,
  );
  if (where === BACK) return;
  let value: string = where;
  if (where === 'folder') {
    const typed = await askStep(text({ message: t.settings.worktreesFolderAsk, initialValue: typeof own === 'object' ? own.dir : undefined }), t);
    if (typed === BACK || !typed?.trim()) return;
    value = typed.trim();
    // The command takes these two words as choices, not as folders.
    if (value === 'repo' || value === 'default') throw new RefusedError(`${t.storage.worktreesNotFull(value)} ${t.storage.nothingChanged}`);
  }
  // Confirming the place there is keeps what the user allowed for it.
  const same = own !== undefined && (own === 'repo' ? value === 'repo' : value === own.dir);
  note(setWorktrees(cwd, { value, copyIgnored: same && copyIgnored === true }, { texts: t.storage, place: t.place }).join('\n'), t.settings.done);
}

/** What the memory curator does here, said with what it reads before it is asked. Esc changes nothing. */
async function changeMemory(choice: MemoryChoice, cwd: string, t: MenuTexts): Promise<void> {
  const line = t.memory.readsToo();
  // The commands it suggests are left out: the choice is asked right below.
  note(messageLines({ title: line.title, text: line.text }, { width: undefined, colour: false, unicode: false }).join('\n'), t.settings.memoryMenu);
  const picked = await askStep(
    select<MemoryChoice>({
      message: t.settings.memoryAsk,
      options: (['on', 'without', 'off'] as const).map((value) => ({ value, label: t.settings.memoryOptions[value] })),
      initialValue: choice,
    }),
    t,
  );
  if (picked === BACK) return;
  const forgot = chooseMemory(picked, cwd);
  // Off in every project stays off here: this screen is for one.
  const now = memoryChoice(cwd);
  const stays = now === 'off' && picked !== 'off' ? t.settings.memoryOffEverywhere : t.settings.memoryState(now);
  note([stays, ...(forgot ? [t.memory.curate.forgot] : [])].join('\n'), t.settings.done);
}

/** Writes or removes rein's `.gitignore` for this project's files, or says whose rule ignores them. */
async function changeIgnore(state: SettingsState, t: MenuTexts): Promise<void> {
  // A rule that is only on this machine does not reach other clones: offer rein's own file, which does.
  if (state.otherLocal) {
    note(t.storage.ignoredOnlyHere(state.otherRule ?? ''), t.settings.message);
    const yes = await askStep(confirm({ message: t.settings.writeIgnore, initialValue: true, active: t.yes, inactive: t.no }), t);
    if (yes !== BACK && yes) note(messagesText(setGitignore(state.root, true, { texts: t.storage })), t.settings.done);
    return;
  }
  // Not rein's rule: there is no file of rein's to write or delete, so say whose rule it is.
  if (state.otherRule !== undefined) {
    note(t.storage.ignoredByOther(state.otherRule), t.settings.message);
    return;
  }
  // Only .rein/.gitignore: the mode the file asks for, accepted or not, stays as it is. A file the user edited counts
  // as on: turning it off is refused, naming the file.
  note(messagesText(setGitignore(state.root, state.ignoreFile === 'none', { texts: t.storage })), t.settings.done);
}

/** Moves this project's files to the other place, after showing what moves. */
async function changeFiles(state: SettingsState, t: MenuTexts): Promise<void> {
  const other = state.mode === 'repo' ? 'external' : 'repo';
  // Refuses here, before any question: a switch that cannot run is not offered.
  const { lines, exposed } = planStorage(state.root, other, { activeRuns, texts: t.storage });
  note(lines.length > 0 ? lines.join('\n') : t.settings.nothingToMove, t.settings.moves);
  const yes = await askStep(
    confirm({ message: t.settings.confirm(t.settings.modes[other]), initialValue: false, active: t.yes, inactive: t.no }),
    t,
  );
  if (yes === BACK || !yes) return;
  let share: string[] = [];
  if (exposed.length > 0 && !insideSession(process.env)) {
    // A second yes, of its own: the lines above name the files, and a commit would publish them.
    const also = await askStep(confirm({ message: t.settings.shareContext, initialValue: false, active: t.yes, inactive: t.no }), t);
    if (also === BACK) return;
    if (also) share = exposed.map((move) => move.from);
  }
  note(messagesText(setStorage(state.root, other, { activeRuns, texts: t.storage, share })), t.settings.done);
}

/** The language of rein's own screens, for every project: a choice here is not replaced by a later setup. */
async function changeScreens(now: string, t: MenuTexts): Promise<void> {
  const picked = await askStep(
    select<string>({ message: t.settings.screensAsk, options: Object.entries(LANG_LABELS).map(([value, label]) => ({ value, label })), initialValue: now }),
    t,
  );
  if (picked === BACK) return;
  if (keepScreens(process.env, picked, true)) note(textsFor(picked).settings.screensKept(LANG_LABELS[picked]!), t.settings.done);
  else note(t.settings.screensNotKept(plain(tildePath(userConfigFile(process.env), homedir()))), t.settings.refused);
}

/** Does what the chosen item of the settings is for. */
async function changeSetting(item: SettingsItem, state: SettingsState, cwd: string, t: MenuTexts, userPersonas?: number): Promise<void> {
  switch (item) {
    case 'screens':
      await changeScreens(state.screens, t);
      break;
    case 'profiles':
      await profilesMenu({ cwd, env: process.env, texts: t, screen: clackScreen(t) });
      break;
    case 'worktrees':
      await changeWorktrees(cwd, t);
      break;
    case 'bring': {
      const [{ bringMenu }, { hasOpencodeMember }] = await Promise.all([import('./bring-command.js'), import('./team/opencode-here.js')]);
      await bringMenu({ cwd, env: process.env, texts: t, opencode: hasOpencodeMember(cwd), running: activeRuns(cwd).length > 0, userPersonas });
      break;
    }
    case 'isolation':
      // The person's choice alone (ADR 0036, section 2): not kept from inside a session, and then it is said.
      if (!setProjectIsolated(cwd, process.env, !state.isolated)) showMessage(t.bring.notKept(plain(tildePath(bringDir(cwd, process.env), homedir()))));
      break;
    case 'specs':
      note(messagesText(setSpecsMode(state.root, state.specs ? 'ignored' : 'tracked', { activeRuns, texts: t.storage })), t.settings.done);
      break;
    case 'board':
      note(messagesText(setBoardMode(state.root, state.board === 'run' ? 'project' : 'run', { activeRuns, texts: t.storage })), t.settings.done);
      break;
    case 'memory':
      await changeMemory(state.memory, cwd, t);
      break;
    case 'translation':
      saveTranslation(cwd, { off: state.translation });
      break;
    case 'log':
      setLogSwitch(process.env, !state.logs.rein.on, 'rein');
      break;
    case 'claudeLog':
      setLogSwitch(process.env, !state.logs.claude.on, 'claude');
      break;
    case 'ignore':
      await changeIgnore(state, t);
      break;
    case 'files':
      await changeFiles(state, t);
      break;
  }
}

/** The items that are on the screen in some projects or languages alone. */
interface SettingsShown {
  profilesHere: boolean;
  /** `rein read` has a translation to turn on or off: for the language of the menu, and for a person (ADR 0034, section 3). */
  translates: boolean;
  /** No session around the menu: what the curator reads is the person's to choose. */
  person: boolean;
}

/** The question of the settings screen, each item with its state. */
function askSettings(cwd: string, state: SettingsState, { profilesHere, translates, person }: SettingsShown, at: SettingsItem, t: MenuTexts): Promise<SettingsItem | typeof BACK> {
  wordKeyHints(t, true);
  const ignoreLabels = state.otherRule === undefined ? t.settings.ignoreState : t.settings.ignoreOther;
  return askStep(
    select<SettingsItem>({
      message: t.settings.message,
      options: [
        { value: 'files', label: t.settings.filesState(t.settings.modes[state.mode]) },
        { value: 'ignore', label: (state.otherLocal ? t.settings.ignoreLocal : ignoreLabels)[state.ignore] },
        { value: 'specs', label: t.settings.specsState(state.specs) },
        { value: 'board', label: t.settings.boardState[state.board] },
        ...(process.platform === 'win32'
          ? []
          : [{ value: 'worktrees' as const, label: worktreesLine(cwd, process.env, t.storage, t.settings.worktreesState) }]),
        { value: 'isolation', label: t.settings.isolationState(state.isolated) },
        { value: 'bring', label: t.bring.menu },
        // The person's own choice: a session that opened the menu gets none.
        ...(person ? [{ value: 'memory' as const, label: t.settings.memoryState(state.memory) }] : []),
        ...(translates ? [{ value: 'translation' as const, label: t.settings.translationState(state.translation) }] : []),
        ...(person ? [{ value: 'screens' as const, label: t.settings.screensState(LANG_LABELS[state.screens]!) }] : []),
        // With `REIN_LOG=0` both are off whatever is chosen here, so there is nothing to switch.
        ...(process.env.REIN_LOG === '0'
          ? []
          : [
              { value: 'log' as const, label: t.settings.logState(state.logs.rein.on, Math.ceil(state.logs.rein.bytes / 1024)) },
              { value: 'claudeLog' as const, label: t.settings.claudeLogState(state.logs.claude.on, Math.ceil(state.logs.claude.bytes / 1024)) },
            ]),
        ...(profilesHere ? [{ value: 'profiles' as const, label: t.start.profiles, hint: t.start.profilesHint }] : []),
      ],
      initialValue: at,
    }),
    t,
  );
}

/**
 * The "Project settings" screen (ADR 0007 §6b): where this project's files live, whether git
 * ignores `.rein/` and tracks the specs, which board teams get (ADR 0011), and where their worktrees
 * go (ADR 0005, section 9; not on native Windows, where the place cannot be chosen). It runs the same functions as
 * `rein project store`, so the results are the same lines. While there is no profile, "Profiles" is
 * its last item (ADR 0025, section 5). Esc returns to Start.
 */
async function settingsMenu(cwd: string, t: MenuTexts, lang: string, userPersonas?: number): Promise<void> {
  let at: SettingsItem = 'files';
  // Asked once: the item stays on this screen after it made the first profile.
  const shown = { profilesHere: !hasProfilesFile(cwd), translates: matchLang(lang, ['en', 'pt-BR']) === 'pt-BR' && !insideSession(process.env), person: !insideSession(process.env) };
  for (;;) {
    const state = settingsState(cwd, t);
    if (state.notes.length > 0) note(state.notes.join('\n'), t.settings.message);
    const picked = await askSettings(cwd, state, shown, at, t);
    if (picked === BACK) return;
    at = picked;
    try {
      await changeSetting(picked, state, cwd, t, userPersonas);
    } catch (err) {
      if (!(err instanceof RefusedError)) throw err;
      note(saidIn(err, t), t.settings.refused);
    }
  }
}

export interface InteractiveResult {
  options: LaunchOptions;
  /** False when the user declined at the confirmation step. */
  confirmed: boolean;
  /** The user picked "Team" at the Start step: the caller opens the team menu instead. */
  startTeam?: boolean;
  /** The user picked a team that runs: the caller goes back to it. */
  goBack?: MenuResult;
  /** The user picked the setup with Claude: the caller opens its session (ADR 0033). */
  setup?: boolean;
  /** The user picked "Read the documents" at the Start step: the caller writes the page (ADR 0031). */
  read?: boolean;
  /** The profile the Profile step chose, when it is not the one the files give (ADR 0018, item 11). */
  profile?: ProfileFlags;
  /** The context file the guided session writes: the caller makes its folder ready before launching. */
  contextNew?: ContextTarget[];
  /** Where the reading copies of `contextNew` go, in a session that is not in English (ADR 0016, section 3). */
  contextCopies?: string[];
  /** The folder a guided new persona goes in; rein makes it ready before the session. */
  personaNew?: PersonaTarget;
}

/** A step's one question: Esc goes back a step, an answer is taken. */
async function answered<T>(question: Promise<T | typeof BACK>, take: (answer: T) => void): Promise<'next' | 'back'> {
  const answer = await question;
  if (answer === BACK) return 'back';
  take(answer);
  return 'next';
}

/** A row the start screen's cursor can be on. */
type MenuRow = StartChoice | 'goBack' | 'setup' | 'plugin' | 'read' | 'settings' | 'profiles';

/** The first screen: what to start, and the settings and profiles when there are some to open. */
function askStart(cwd: string, catalog: PersonaCatalog, at: MenuRow, isNew: boolean, running: readonly TeamRun[], t: MenuTexts): Promise<MenuRow> {
  const goBack = goBackRow(t, running);
  const project = isProject(cwd) ? storageState(cwd) : undefined;
  const setupRow = [{ value: 'setup' as const, label: t.start.setup, hint: t.start.setupHint }];
  return ask(
    select<MenuRow>({
      message: t.start.message,
      options: [
        ...(goBack ? [{ value: 'goBack' as const, ...goBack }] : []),
        ...(isNew ? setupRow : []),
        { value: 'persona', label: t.start.persona, hint: t.start.personaHint },
        ...(catalog.has(CREATOR)
          ? [
              { value: 'context' as const, label: t.start.context, hint: t.start.contextHint },
              { value: 'newPersona' as const, label: t.start.newPersona, hint: t.start.newPersonaHint },
            ]
          : []),
        { value: 'team', label: t.start.team, hint: t.start.teamHint },
        ...(isNew ? [] : setupRow),
        ...(offersPluginRow(process.env) ? [{ value: 'plugin' as const, label: t.start.plugin, hint: INSTALL_LINE }] : []),
        ...(project ? [{ value: 'read' as const, label: t.start.read, hint: t.start.readHint }] : []),
        ...(hasProfilesFile(cwd) ? [{ value: 'profiles' as const, label: t.start.profiles, hint: t.start.profilesHint }] : []),
        ...(project
          ? [{ value: 'settings' as const, label: t.start.settings, hint: t.start.settingsHint(t.settings.modes[project.mode], t.settings.ignored[project.ignore]) }]
          : []),
      ],
      initialValue: at,
    }),
    t,
  );
}

/** Which session opens, as the Session question says it; `saved` is the name of the one picked. */
function sessionLine({ session, resumeId, name }: LaunchOptions, saved: string | undefined, words: MenuTexts['session']): string {
  if (resumeId !== undefined) return words.resumeNamed(clean(saved ?? resumeId));
  if (session !== 'new') return words[session];
  return name ? `${words.new}: ${clean(name)}` : words.new;
}

/** The persona, and the language of its text where that is not English: a user's own persona may have another. */
function personaLabel(catalog: PersonaCatalog, persona: string, lang: string): string {
  const text = resolveVariant(catalog.get(persona)!, lang).variant.lang;
  return text === DEFAULT_LANG ? persona : `${persona} (${text})`;
}

/** What the session is, in a few lines: who, with which model, what it may do and where it writes. The command is a choice of the last question. */
function showSummary(options: LaunchOptions, { catalog, cwd, writes, saved }: { catalog: PersonaCatalog; cwd: string; writes: string[]; saved?: string }, t: MenuTexts): void {
  const words = t.session;
  const { persona, lang, permission, model, effort } = withPersonaTuning(catalog, options).options;
  // With no --model, Claude Code opens a saved session on the model it was saved with.
  const unset = options.session === 'new' ? words.claudeModel : words.savedModel;
  const rows = [
    [words.message, sessionLine(options, saved, words)],
    [words.persona, persona ? personaLabel(catalog, persona, lang) : words.noneHint],
    [t.answers.row, answerLanguage(t, options.langChosen ? lang : undefined)],
    [words.model, [model ?? unset, ...(effort ? [`${words.effort.toLowerCase()} ${effort}`] : [])].join(', ')],
    [words.permissions, `${permission}: ${words.permissionHints[permission]}`],
    ...(writes.length ? writes : [cwd]).map((path) => [writes.length ? words.writes : words.worksIn, clean(tildePath(path, home()))]),
  ];
  const width = Math.max(...rows.map(([label]) => label!.length));
  note(rows.map(([label, value]) => `${label!.padEnd(width)}  ${value}`).join('\n'), words.summary);
}

/** Shows the command that would run. */
function showCommand(options: LaunchOptions, { catalog, claudeBin, lang }: { catalog: PersonaCatalog; claudeBin: string; lang: string }, t: MenuTexts): void {
  const { persona } = options;
  const promptLabel = persona ? t.session.prompt(persona, resolveVariant(catalog.get(persona)!, lang).variant.lang) : undefined;
  // The persona's model and effort as prepare() adds them; its warnings print at launch.
  // The session's `--settings` (the address and credential rein fixes) shows as a label: it has no effect here.
  const session = withSoloHub(options);
  // The session that writes instructions has a guard, and gets no skill (`openGuided`).
  const args = buildClaudeArgs(withPersonaTuning(catalog, persona === CREATOR ? session : withSetupSkill(session)).options, promptLabel ? 'persona' : undefined, undefined, undefined, '{}');
  note(formatCommand(claudeBin, args, promptLabel, 'rein settings', terminalShell()), t.session.command);
}

/** The last question: start or not, or change the language of the answers. `show` prints the command, and the question comes again. */
async function askLaunch(show: () => void, t: MenuTexts): Promise<'launch' | 'language' | 'cancel' | typeof BACK> {
  for (;;) {
    const picked = await askStep(
      select<'launch' | 'language' | 'command' | 'cancel'>({
        message: t.session.launch,
        options: [
          { value: 'launch', label: t.session.launchChoice },
          { value: 'language', label: t.answers.change },
          { value: 'command', label: t.session.showCommand },
          { value: 'cancel', label: t.session.cancel, hint: t.session.cancelHint },
        ],
        initialValue: 'launch',
      }),
      t,
    );
    if (picked !== 'command') return picked;
    show();
  }
}

/** What the profile chosen means to the launch: nothing when it is the files' own, `--no-env` for none, else the name. */
function profileFlags(cwd: string, choice: string | undefined): ProfileFlags | undefined {
  if (choice === undefined) return undefined;
  const { first } = sessionProfiles(cwd, process.env);
  if (choice === first) return undefined;
  return choice === NO_PROFILE ? { noEnv: true } : { name: choice };
}

function resultOf(
  options: LaunchOptions,
  confirmed: boolean,
  profile: ProfileFlags | undefined,
  guided: { target?: ContextTarget[]; copies?: () => string[]; persona?: PersonaTarget } | undefined,
): InteractiveResult {
  const contextCopies = guided?.copies?.() ?? [];
  return {
    options,
    confirmed,
    ...(profile ? { profile } : {}),
    ...(guided?.target ? { contextNew: guided.target } : {}),
    ...(contextCopies.length ? { contextCopies } : {}),
    ...(guided?.persona ? { personaNew: guided.persona } : {}),
  };
}

/**
 * Walks the user through the session settings. Esc goes one step back; on the first step it throws
 * `MenuCancelled`, as Ctrl+C does anywhere.
 */
export async function runInteractive(
  catalog: PersonaCatalog,
  claudeBin: string,
  cwd: string = process.cwd(),
  { header = true, language = menuLanguage(), profile: givenProfile }: { header?: boolean; language?: MenuLanguage; profile?: ProfileFlags } = {},
): Promise<InteractiveResult> {
  const lastPath = lastChoicesPath();
  const last = readLastChoices(lastPath);
  const t = language.texts;

  // Off when the user comes back from the team menu: the header is already on screen.
  if (header) intro('rein');

  const personaNames = [...catalog.keys()];
  // The answers so far: a step asked again starts on them.
  let persona = validDefault(last.persona, [...personaNames, NONE]);
  // What Claude answers in, asked in the steps; `--lang` or REIN_LANG is where the question starts.
  const given = language.given === undefined ? undefined : normalizeLang(language.given);
  let reply = given;
  /** The language of the persona's text and of the session: the one chosen for the answers, else the menu's. */
  const lang = (): string => reply ?? language.lang;
  /** The mode of a guided session: its own choice, with the safe one first, whatever the mode last chosen for common sessions. */
  let guidedPermission: PermissionMode = CONTEXT_NEW_PERMISSION;
  let permission: PermissionMode = last.permission && isPermissionMode(last.permission) ? last.permission : 'yolo';
  let model = validDefault(last.model ?? NONE, MODEL_CHOICES) ?? NONE;
  let effort = validDefault(last.effort ?? NONE, EFFORT_CHOICES) ?? NONE;
  let sessionChoice: string = validDefault(last.session, SESSION_MODES) ?? 'new';
  let typedName: string | undefined;
  /** A saved session picked on the Continue step: the settings steps are skipped, its command is next. */
  let quick = false;
  /** "New session" picked on the Continue step: it already answered the Session step. */
  let fresh = false;
  /** A guided session of the creator: its first message, and the file or folder it writes. */
  let guided: { prompt: (mode: PermissionMode) => string; target?: ContextTarget[]; copies?: () => string[]; persona?: PersonaTarget } | undefined;
  const withContext = personaContextLines(cwd, new Set([...complementNames(), 'all']));
  let options!: LaunchOptions;
  let confirmed = false;

  const resumeIdOf = (): string | undefined => (sessionChoice.startsWith('id:') ? sessionChoice.slice(3) : undefined);
  const sessionOf = (): SessionMode => (resumeIdOf() ? 'resume' : (sessionChoice as SessionMode));

  const personaStep: Step = async () => {
    const picked = askStep(
      select<string>({
        message: t.session.persona,
        options: [
          ...personaNames.map((name) => {
            const variant = resolveVariant(catalog.get(name)!, language.lang).variant;
            return { value: name, label: `${name}${t.personaSource[variant.source]}${withContext.has(name) ? t.personaContext(withContext.get(name)!) : ''}`, hint: interfaceDescription(name, variant, t.personaDescriptions) || undefined };
          }),
          { value: NONE, label: t.session.none, hint: t.session.noneHint },
        ],
        initialValue: persona ?? validDefault(FIRST_PERSONA, personaNames),
        maxItems: 10,
      }),
      t,
    );
    return answered(picked, (chosen) => {
      // A name typed for another persona would mislead.
      if (chosen !== persona) typedName = undefined;
      persona = chosen;
    });
  };

  /** Saved sessions of this persona here, newest first; `id:` marks a choice of one. */
  const savedSessions = () => (persona ? resumableSessions(cwd, persona).slice(0, MAX_RESUME_CHOICES) : []);

  // Straight after the persona: whoever has a session to go back to should not walk the settings to find it.
  const continueStep: Step = async () => {
    quick = false;
    fresh = false;
    const saved = savedSessions();
    if (saved.length === 0) return 'skip';
    const picked = await askStep(
      select<string>({
        message: t.session.continueMessage,
        options: [
          ...saved.map((s, i) => ({
            value: `id:${s.id}`,
            label: i === 0 ? t.session.continueNamed(s.name) : t.session.resumeNamed(s.name),
            hint: t.session.lastUsed(timeAgo(s.updatedAt, new Date(), t.ago)),
          })),
          { value: 'new', label: t.session.new },
          { value: 'more', label: t.session.moreOptions },
        ],
        initialValue: `id:${saved[0]!.id}`,
      }),
      t,
    );
    if (picked === BACK) return 'back';
    if (picked === 'more') return 'next';
    sessionChoice = picked;
    fresh = picked === 'new';
    if (picked.startsWith('id:')) {
      // The persona's own model and effort apply again on resume.
      quick = true;
      model = NONE;
      effort = NONE;
    }
    return 'next';
  };

  const askReply = async (): Promise<'next' | 'back'> => {
    const picked = await askAnswerLanguage(t, reply);
    if (picked === BACK) return 'back';
    reply = picked;
    return 'next';
  };

  const replyStep: Step = async () => (quick ? 'skip' : askReply());

  const permissionStep: Step = async () => {
    if (quick) return 'skip';
    const picked = await askStep(
      select<PermissionMode>({
        message: t.session.permissions,
        options: PERMISSION_CHOICES.map((value) => ({ value, label: value, hint: t.session.permissionHints[value] })),
        initialValue: guided ? guidedPermission : permission,
      }),
      t,
    );
    if (picked === BACK) return 'back';
    if (guided) guidedPermission = picked;
    else permission = picked;
    return 'next';
  };

  // "default" leaves the field unset: the persona's value applies, else Claude Code's.
  const declared = (): Tuning => (persona ? personaTuning(catalog.get(persona)!, lang()) : {});

  const modelStep: Step = async () => {
    if (quick) return 'skip';
    const picked = askStep(
      select<string>({
        message: t.session.model,
        options: MODEL_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared().model)) })),
        initialValue: model,
      }),
      t,
    );
    return answered(picked, (chosen) => (model = chosen));
  };

  const effortStep: Step = async () => {
    if (quick) return 'skip';
    const picked = askStep(
      select<string>({
        message: t.session.effort,
        options: EFFORT_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared().effort)) })),
        initialValue: effort,
      }),
      t,
    );
    return answered(picked, (chosen) => (effort = chosen));
  };

  const sessionStep: Step = async () => {
    if (quick || fresh) return 'skip';
    const saved = savedSessions();
    const picked = askStep(
      select<string>({
        message: t.session.message,
        options: [
          { value: 'new', label: t.session.new },
          ...saved.map((s) => ({
            value: `id:${s.id}`,
            label: t.session.resumeNamed(s.name),
            hint: t.session.lastUsed(timeAgo(s.updatedAt, new Date(), t.ago)),
          })),
          { value: 'continue', label: t.session.continue },
          { value: 'resume', label: t.session.resume },
        ],
        initialValue: sessionChoice,
      }),
      t,
    );
    return answered(picked, (chosen) => (sessionChoice = chosen));
  };

  const nameStep: Step = async () => {
    if (quick || !persona || sessionOf() !== 'new') return 'skip';
    const suggested = suggestSessionName(cwd, persona, undefined, undefined, notedNames(cwd, persona));
    const typed = askStep(
      text({
        message: t.session.name,
        initialValue: typedName ?? suggested,
        defaultValue: suggested,
      }),
      t,
    );
    return answered(typed, (chosen) => (typedName = chosen.trim() || undefined));
  };

  /** What a guided session writes: the context files, or the new persona's file (its folder, until it has a name). */
  const guidedFiles = (): string[] => {
    if (guided?.target) return guided.target.map((target) => target.path);
    if (!guided?.persona) return [];
    const { dir, name } = guided.persona;
    return [name ? join(dir, DEFAULT_LANG, `${name}.md`) : join(dir, DEFAULT_LANG)];
  };

  /** The mode of the session about to open; said where it is that of a saved session and rein does not know it. */
  const launchMode = (): PermissionMode => {
    // The guided session has its own mode choice, and its mode is named in its arguments.
    if (guided) return guidedPermission;
    // A saved session picked without the permission step keeps the mode it was opened with, and asks where none is known.
    if (!quick) return permission;
    const kept = resumeMode(cwd, resumeIdOf() ?? '');
    if (kept === undefined) note(t.resumeMode.unknown);
    return kept ?? 'default';
  };

  const launchStep: Step = async () => {
    for (;;) {
      const session = sessionOf();
      const chosen: LaunchOptions = {
        persona: persona || undefined,
        lang: lang(),
        ...(reply === undefined ? {} : { langChosen: true }),
        permission: launchMode(),
        model: model || undefined,
        effort: effort || undefined,
        session,
        resumeId: resumeIdOf(),
        name: persona && session === 'new' ? typedName : undefined,
        passthrough: guided ? [...creatorModeFlags(guidedPermission), ...CONTEXT_NEW_FLAGS, guided.prompt(guidedPermission)] : [],
      };
      // Here, so the command the user can ask to see is the one that runs.
      options = withPromptRefresh(chosen, claudeBin);

      showSummary(options, { catalog, cwd, writes: guidedFiles(), saved: savedSessions().find(({ id }) => id === resumeIdOf())?.name }, t);
      const decision = await askLaunch(() => showCommand(options, { catalog, claudeBin, lang: lang() }, t), t);
      if (decision === BACK) return 'back';
      if (decision !== 'language') {
        confirmed = decision === 'launch';
        return 'next';
      }
      // Esc on the language list leaves the language as it was.
      await askReply();
    }
  };

  /** Sets the answers a guided session of the creator takes for granted. */
  const startGuided = (plan: NonNullable<typeof guided>): void => {
    guidedPermission = CONTEXT_NEW_PERMISSION;
    guided = plan;
    persona = CREATOR;
    reply = given;
    model = NONE;
    effort = NONE;
    sessionChoice = 'new';
    typedName = undefined;
  };

  /**
   * Which persona's project instructions the guided session writes: one of rein's, or all. A persona of the user's own has none, as
   * `rein context new` says: what it should know is in its own file.
   */
  const contextStep: Step = async () => {
    const withInstructions = complementNames();
    const picked = askStep(
      select<string>({
        message: t.context.message,
        options: [
          { value: 'all', label: 'all', hint: withContext.has('all') ? t.context.has(withContext.get('all')!) : t.context.allHint },
          ...personaNames.filter((name) => withInstructions.has(name)).map((name) => ({
            value: name,
            label: `${name}${t.personaSource[resolveVariant(catalog.get(name)!, language.lang).variant.source]}`,
            hint: withContext.has(name) ? t.context.has(withContext.get(name)!) : undefined,
          })),
        ],
        initialValue: guided ? undefined : 'all',
        maxItems: 10,
      }),
      t,
    );
    return answered(picked, (chosen) => {
      const target = contextTarget(cwd, chosen, undefined);
      // Read when they are asked for: the last step may still change the session's language.
      const copies = () => copyPaths('context', [chosen], lang(), cwd);
      // The maintainer is offered in the default mode only, so the prompt is made once the mode is chosen.
      startGuided({ prompt: (mode) => contextNewPrompt([chosen], [target], copies(), lang(), maintainerOffer(cwd, catalog, mode)), target: [target], copies });
    });
  };

  let newPersona: { place: PersonaPlace; name?: string } = { place: 'global' };
  /** Where a persona made with Claude goes. */
  const personaPlaceStep: Step = async () => {
    const picked = askStep(
      select<PersonaPlace>({
        message: t.newPersona.place,
        options: [
          { value: 'repo', label: t.newPersona.repo, hint: t.newPersona.repoHint },
          { value: 'project', label: t.newPersona.project, hint: t.newPersona.projectHint },
          { value: 'global', label: t.newPersona.user, hint: t.newPersona.userHint },
        ],
        initialValue: guided ? newPersona.place : personaTarget(cwd).place,
      }),
      t,
    );
    return answered(picked, (place) => (newPersona = { ...newPersona, place }));
  };

  /** The name, or none: Claude and the user choose it. Checked here; it goes into the prompt. */
  const personaNameStep: Step = async () => {
    const typed = askStep(
      text({
        message: t.newPersona.name,
        initialValue: newPersona.name ?? '',
        validate: (value) => (value?.trim() ? personaNameProblem(value.trim(), t) : undefined),
      }),
      t,
    );
    return answered(typed, (chosen) => {
      const name = chosen.trim() || undefined;
      newPersona = { ...newPersona, name };
      const target = personaTarget(cwd, newPersona.place, process.env, name);
      startGuided({ prompt: (mode) => personaNewPrompt(name, target, new Set(catalog.keys()), maintainerOffer(cwd, catalog, mode)), persona: target });
    });
  };

  /** The Profile step: which profile the session uses, starting on the one the files give (ADR 0018, item 4). */
  let profileChoice: string | undefined;
  const profileStep: Step = async () => {
    // A profile named on the way in (--profile) is not asked again, and a saved session keeps what the files give.
    if (quick || givenProfile) return 'skip';
    const { profiles: usable, first } = sessionProfiles(cwd, process.env);
    if (usable.length === 0) return 'skip';
    note(t.profileMenu.same('rein --profile <name>'), t.profileMenu.session);
    const picked = await askStep(
      select<string>({
        message: t.profileMenu.session,
        options: [...usable.map((profile) => ({ value: profile.name, ...profileLabel(t, profile) })), { value: NO_PROFILE, label: t.profileMenu.sessionNone }],
        initialValue: profileChoice ?? first ?? NO_PROFILE,
      }),
      t,
    );
    if (picked === BACK) return 'back';
    profileChoice = picked;
    return 'next';
  };
  const steps = [personaStep, continueStep, replyStep, permissionStep, modelStep, effortStep, profileStep, sessionStep, nameStep, launchStep];
  let start = validDefault(last.start, START_CHOICES) ?? 'persona';
  // Where the cursor starts on Start: back from the settings, on them.
  let at: MenuRow = start;
  const isNew = isProject(cwd) && pendingSetup(cwd, complementNames()) !== undefined;
  // Once: whoever chose another row there starts on their last choice from then on.
  const beginsOnSetup = isNew && !setupPassed(cwd);
  if (beginsOnSetup) at = 'setup';
  // A team that runs here comes before that, and is not remembered: with none running, Start begins where it did.
  const running = runningHere(cwd);
  if (running.length) at = 'goBack';
  for (;;) {
    // Nothing to go back to here: Esc leaves the menu.
    wordKeyHints(t);
    const picked = await askStart(cwd, catalog, at, isNew, running, t);
    if (picked === 'goBack') {
      at = picked;
      wordKeyHints(t, true);
      const goBack = await goBackFromMenu(t, catalog, running);
      if (goBack === BACK) continue;
      return { options: { lang: DEFAULT_LANG, permission: 'yolo', session: 'new', passthrough: [] }, confirmed: false, goBack };
    }
    if (picked === 'plugin') {
      addPlugin(process.env, t);
      continue;
    }
    if (picked === 'profiles') {
      at = picked;
      await profilesMenu({ cwd, env: process.env, texts: t, screen: clackScreen(t) });
      continue;
    }
    if (picked === 'settings') {
      // Not remembered as the next default: Start comes back as it was.
      at = picked;
      await settingsMenu(cwd, t, language.lang, withoutUserPersonas(catalog).userLeftOut);
      continue;
    }
    if (picked === 'read') {
      // Not remembered as the next default: nothing is started.
      outro(t.start.read);
      return { options: { lang: DEFAULT_LANG, permission: 'yolo', session: 'new', passthrough: [] }, confirmed: false, read: true };
    }
    if (picked === 'setup') {
      outro(t.start.setup);
      return { options: { lang: DEFAULT_LANG, permission: 'default', session: 'new', passthrough: [] }, confirmed: false, setup: true };
    }
    if (beginsOnSetup) passSetup(cwd);
    at = start = picked;
    if (start === 'team') {
      saveLastChoices(lastPath, { ...last, start }, t);
      return { options: { lang: DEFAULT_LANG, permission: 'yolo', session: 'new', passthrough: [] }, confirmed: false, startTeam: true };
    }
    wordKeyHints(t, true);
    guided = undefined;
    // A guided session asks the Profile step too: its code goes to the gateway or the account the answer names. A resumed session of an earlier walk must not skip it.
    quick = false;
    if (start === 'context') {
      if ((await walk([contextStep, permissionStep, profileStep, launchStep])) === 'done') break;
      continue;
    }
    if (start === 'newPersona') {
      if ((await walk([personaPlaceStep, personaNameStep, permissionStep, profileStep, launchStep])) === 'done') break;
      continue;
    }
    if ((await walk(steps)) === 'done') break;
  }

  // The steps set it; the compiler cannot see through them.
  const chosen = guided as { target?: ContextTarget[]; copies?: () => string[]; persona?: PersonaTarget } | undefined;
  if (confirmed) {
    saveLastChoices(lastPath, {
      start,
      // The guided session's creator is not a choice to offer again.
      persona: chosen ? last.persona : persona,
      permission,
      model,
      effort,
      // Resuming one specific session is a one-off; remember a plain new session instead.
      session: resumeIdOf() ? 'new' : sessionOf(),
    }, t);
  }
  outro(confirmed ? t.session.starting : t.session.notLaunched);
  const profile = quick ? undefined : profileFlags(cwd, profileChoice);
  return resultOf(options, confirmed, profile, chosen);
}
