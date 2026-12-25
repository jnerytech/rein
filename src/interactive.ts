import {
  confirm,
  intro,
  isCancel,
  MULTISELECT_INSTRUCTIONS,
  note,
  outro,
  S_BAR,
  S_STEP_CANCEL,
  S_STEP_SUBMIT,
  select,
  SELECT_INSTRUCTIONS,
  text,
  unicodeOr,
} from '@clack/prompts';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { emitKeypressEvents } from 'node:readline';
import { styleText } from 'node:util';
import { withPromptRefresh } from './claude-cli.js';
import { buildClaudeArgs, formatCommand, terminalShell } from './command.js';
import { withPersonaTuning } from './launch.js';
import { withSoloHub } from './solo-hub.js';
import type { ReviewAccount } from './memory/background.js';
import { installAtStart, startMemory } from './memory/start.js';
import { notedNames } from './solo-notes.js';
import { writeFileAtomic } from './fs-util.js';
import { reinConfigDir } from './locations.js';
import { MENU_TEXTS, textsFor, type MenuTexts } from './menu-texts.js';
import {
  DEFAULT_LANG,
  EFFORT_LEVELS,
  isPermissionMode,
  SESSION_MODES,
  type LaunchOptions,
  type PermissionMode,
  type SessionMode,
} from './options.js';
import { complementNames, interfaceDescription, personaTuning, resolveVariant, type PersonaCatalog, type Tuning } from './personas.js';
import { matchLang } from './lang.js';
import { RefusedError } from './errors.js';
import { readBoardMode } from './storage.js';
import { insideSession } from './connection.js';
import { isProject, planStorage, setBoardMode, setGitignore, setSpecsMode, setStorage, specsTracked, storageState } from './project.js';
import { contextTarget, openProject, personaContextLines } from './context-command.js';
import { setWorktrees, worktreesChoice, worktreesLine } from './project-worktrees.js';
import type { ContextTarget } from './context-command.js';
import { personaNameProblem, personaNewPrompt, personaTarget, type PersonaPlace, type PersonaTarget } from './persona-new.js';
import { CONTEXT_NEW_FLAGS, CONTEXT_NEW_PERMISSION, contextNewPrompt, creatorModeFlags, CREATOR, maintainerOffer } from './context-new.js';
import { resumableSessions, suggestSessionName, timeAgo } from './session-name.js';
import { activeRuns } from './team/active-runs.js';
import { RUN_ENV } from './team/session-args.js';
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

export const NONE = '';

/** The first step of the menu: one session with a persona, or a team. */
type StartChoice = 'persona' | 'context' | 'newPersona' | 'team';

const START_CHOICES: StartChoice[] = ['persona', 'context', 'newPersona', 'team'];

export const LANG_LABELS: Record<string, string> = {
  en: 'English',
  'pt-BR': 'Português (Brasil)',
};

const PERMISSION_CHOICES: PermissionMode[] = ['yolo', 'default', 'acceptEdits', 'auto', 'plan'];

/** Thrown when the user leaves the menu: Ctrl+C, or Esc where there is no step to go back to. */
export class MenuCancelled extends Error {
  override name = 'MenuCancelled';
}

/** Unwraps a prompt answer, turning clack's cancel symbol into `MenuCancelled`. */
export async function ask<T>(answer: Promise<T>, texts: MenuTexts = MENU_TEXTS.en): Promise<Exclude<T, symbol>> {
  const value = await answer;
  if (isCancel(value)) {
    outro(texts.cancelled);
    throw new MenuCancelled();
  }
  return value as Exclude<T, symbol>;
}

/** What a step answers to go one step back: Esc. */
export const BACK = '\u0000back';

/**
 * `ask` for a step that has one before it: Esc answers `BACK`, Ctrl+C still cancels the menu.
 * clack reports both as the same cancel, and its aliases cannot be removed, so the key is read
 * from stdin, where clack itself reads it. clack's listener, added first, settles the prompt in that
 * same keypress dispatch; ours still runs before the `await` here resumes.
 */
export async function askStep<T>(answer: Promise<T>, texts: MenuTexts): Promise<Exclude<T, symbol> | typeof BACK> {
  let escaped = false;
  const watch = (_input: unknown, key?: { name?: string }): void => {
    escaped = key?.name === 'escape';
  };
  process.stdin.on('keypress', watch);
  try {
    const value = await answer;
    return isCancel(value) && escaped ? BACK : await ask(Promise.resolve(value), texts);
  } finally {
    process.stdin.off('keypress', watch);
  }
}

/**
 * Waits for `work` under a spinner, with the keys of a step: Esc stops waiting and answers `BACK`
 * (`work` goes on), Ctrl+C cancels the menu. clack's own spinner ends the process on either key.
 */
export async function waitStep<T>(
  work: Promise<T>,
  message: string,
  done: (value: T) => string,
  texts: MenuTexts,
): Promise<T | typeof BACK> {
  const { stdin, stdout } = process;
  const frames = [unicodeOr('◒', '•'), unicodeOr('◐', 'o'), unicodeOr('◓', 'O'), unicodeOr('◑', '0')];
  const draw = (symbol: string, words: string): boolean => stdout.write(`\r\u001b[K${symbol}  ${words}`);
  let frame = 0;
  const spin = (): boolean => draw(styleText('magenta', frames[frame++ % frames.length]!), message);

  let press!: (key: 'esc' | 'ctrl-c') => void;
  const pressed = new Promise<'esc' | 'ctrl-c'>((resolve) => (press = resolve));
  const watch = (_input: unknown, key?: { name?: string; ctrl?: boolean }): void => {
    if (key?.name === 'escape') press('esc');
    else if (key?.ctrl && key.name === 'c') press('ctrl-c');
  };
  emitKeypressEvents(stdin);
  stdin.on('keypress', watch);
  if (stdin.isTTY) stdin.setRawMode(true);
  stdin.resume();
  // The guide line above it and a hidden cursor, as clack draws its own.
  stdout.write(`\u001b[?25l${styleText('gray', S_BAR)}\n`);
  spin();
  const timer = setInterval(spin, 100);
  try {
    const first = await Promise.race([work.then((value) => ({ value })), pressed]);
    clearInterval(timer);
    if (typeof first !== 'string') {
      draw(styleText('green', S_STEP_SUBMIT), `${done(first.value)}\n`);
      return first.value;
    }
    draw(styleText('red', S_STEP_CANCEL), `${message}\n`);
    if (first === 'esc') return BACK;
    outro(texts.cancelled);
    throw new MenuCancelled();
  } finally {
    clearInterval(timer);
    stdin.off('keypress', watch);
    if (stdin.isTTY) stdin.setRawMode(false);
    stdin.pause();
    stdout.write('\u001b[?25h');
  }
}

/** One step of a walk: it asks, and moves on, back, or is skipped (it does not apply). */
export type StepResult = 'next' | 'back' | 'skip';
/** `returning` is true when the user came back to this step from the next one. */
export type Step = (returning: boolean) => Promise<StepResult>;

/**
 * Runs `steps` in order. "Back" returns to the last step that asked something (skipped steps are
 * passed over); back from the first one ends the walk with 'back'. `fromEnd` starts on the last
 * step, as if every earlier one had been asked: how a walk nested in a step is returned to.
 */
export async function walk(steps: Step[], fromEnd = false): Promise<'done' | 'back'> {
  const asked: number[] = fromEnd ? steps.slice(0, -1).map((_, i) => i) : [];
  let i = fromEnd ? steps.length - 1 : 0;
  let returning = false;
  while (i < steps.length) {
    const result = await steps[i]!(returning);
    returning = result === 'back';
    if (result === 'back') {
      const previous = asked.pop();
      if (previous === undefined) return 'back';
      i = previous;
    } else {
      if (result === 'next') asked.push(i);
      i++;
    }
  }
  return 'done';
}

/**
 * `openProject` as a session opens from this terminal, in the session's language: it asks only when
 * someone can answer, which is never in a team's session. Then what the user is told and asked about the memory
 * (ADR 0026, section 2): `passthrough` is what the session gives claude. Then rein's memory files are installed in the
 * repository (section 4), but not for a `guided` session, which only writes context or personas.
 */
export async function openSessionProject(
  cwd: string,
  catalog: PersonaCatalog,
  lang: string,
  env: NodeJS.ProcessEnv = process.env,
  tty: boolean = Boolean(process.stdin.isTTY && process.stdout.isTTY),
  answer?: (message: string) => Promise<boolean>,
  passthrough: string[] = [],
  account?: ReviewAccount,
  guided = false,
): Promise<void> {
  const texts = textsFor(lang);
  const reply = answer ?? ((message: string) => ask(confirm({ message, active: texts.yes, inactive: texts.no }), texts));
  await openProject(cwd, { personas: complementNames(), env, texts, confirm: tty && !env[RUN_ENV] ? reply : undefined });
  if (await startMemory(cwd, env, texts.memory, passthrough, undefined, account)) throw new MenuCancelled();
  if (!guided) installAtStart(cwd, env, texts.memory, passthrough);
}

/** How many saved sessions of the persona the Session step offers to resume. */
const MAX_RESUME_CHOICES = 5;

export const MODEL_CHOICES = [NONE, 'opus', 'sonnet', 'haiku'];
export const EFFORT_CHOICES: string[] = [NONE, ...EFFORT_LEVELS];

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

export interface MenuLanguage {
  /** `--lang`/`--pt`, else REIN_LANG: personas and teams take it without being asked. */
  given?: string;
  /** The language personas and teams start with: `given`, else English. A language chosen in a menu is for that run only. */
  lang: string;
  /** The menu's own words: `lang`'s, else English. */
  texts: MenuTexts;
  /** Set when the menu has no words for `given`. */
  notice?: string;
}

export function menuLanguage(flag?: string, env: NodeJS.ProcessEnv = process.env): MenuLanguage {
  const given = flag || env.REIN_LANG || undefined;
  const lang = given ?? DEFAULT_LANG;
  const found = matchLang(lang, Object.keys(MENU_TEXTS));
  return {
    given,
    lang,
    texts: textsFor(lang),
    ...(given && !found ? { notice: `no "${given}" version of the menu; using "${DEFAULT_LANG}".` } : {}),
  };
}

/**
 * clack words the key hints under a list in English; replacing its exported lists is how to change
 * them. `back` adds the Esc hint, for the lists where Esc goes one step back.
 */
export function wordKeyHints({ keys }: MenuTexts, back = false): void {
  const navigate = `${styleText('dim', '↑/↓')} ${keys.navigate}`;
  const confirmKey = `${styleText('dim', keys.enter)} ${keys.confirm}`;
  const mark = `${styleText('dim', keys.space)} ${keys.select}`;
  const esc = back ? [`${styleText('dim', 'Esc:')} ${keys.back}`] : [];
  SELECT_INSTRUCTIONS.splice(0, SELECT_INSTRUCTIONS.length, navigate, confirmKey, ...esc);
  MULTISELECT_INSTRUCTIONS.splice(0, MULTISELECT_INSTRUCTIONS.length, navigate, mark, confirmKey, ...esc);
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

type SettingsItem = 'files' | 'ignore' | 'specs' | 'board' | 'worktrees' | 'profiles';

/** What the settings screen shows, and what choosing an item switches from. */
function settingsState(cwd: string, t: MenuTexts) {
  const state = storageState(cwd, process.env, t.storage);
  return { ...state, specs: specsTracked(state.root), board: readBoardMode(state.root).mode };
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

/** Writes or removes rein's `.gitignore` for this project's files, or says whose rule ignores them. */
async function changeIgnore(state: SettingsState, t: MenuTexts): Promise<void> {
  // A rule that is only on this machine does not reach other clones: offer rein's own file, which does.
  if (state.otherLocal) {
    note(t.storage.ignoredOnlyHere(state.otherRule ?? ''), t.settings.message);
    const yes = await askStep(confirm({ message: t.settings.writeIgnore, initialValue: true, active: t.yes, inactive: t.no }), t);
    if (yes !== BACK && yes) note(setGitignore(state.root, true, { texts: t.storage }).join('\n'), t.settings.done);
    return;
  }
  // Not rein's rule: there is no file of rein's to write or delete, so say whose rule it is.
  if (state.otherRule !== undefined) {
    note(t.storage.ignoredByOther(state.otherRule), t.settings.message);
    return;
  }
  // Only .rein/.gitignore: the mode the file asks for, accepted or not, stays as it is. A file the user edited counts
  // as on: turning it off is refused, naming the file.
  note(setGitignore(state.root, state.ignoreFile === 'none', { texts: t.storage }).join('\n'), t.settings.done);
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
  note(setStorage(state.root, other, { activeRuns, texts: t.storage, share }).join('\n'), t.settings.done);
}

/** Does what the chosen item of the settings is for. */
async function changeSetting(item: SettingsItem, state: SettingsState, cwd: string, t: MenuTexts): Promise<void> {
  switch (item) {
    case 'profiles':
      await profilesMenu({ cwd, env: process.env, texts: t, screen: clackScreen(t) });
      break;
    case 'worktrees':
      await changeWorktrees(cwd, t);
      break;
    case 'specs':
      note(setSpecsMode(state.root, state.specs ? 'ignored' : 'tracked', { activeRuns, texts: t.storage }).join('\n'), t.settings.done);
      break;
    case 'board':
      note(setBoardMode(state.root, state.board === 'run' ? 'project' : 'run', { activeRuns, texts: t.storage }).join('\n'), t.settings.done);
      break;
    case 'ignore':
      await changeIgnore(state, t);
      break;
    case 'files':
      await changeFiles(state, t);
      break;
  }
}

/** The question of the settings screen, each item with its state. */
function askSettings(cwd: string, state: SettingsState, profilesHere: boolean, at: SettingsItem, t: MenuTexts): Promise<SettingsItem | typeof BACK> {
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
 * go (ADR 0005, section 9; not on Windows, where teams do not run). It runs the same functions as
 * `rein project store`, so the results are the same lines. While there is no profile, "Profiles" is
 * its last item (ADR 0025, section 5). Esc returns to Start.
 */
async function settingsMenu(cwd: string, t: MenuTexts): Promise<void> {
  let at: SettingsItem = 'files';
  // Asked once: the item stays on this screen after it made the first profile.
  const profilesHere = !hasProfilesFile(cwd);
  for (;;) {
    const state = settingsState(cwd, t);
    if (state.notes.length > 0) note(state.notes.join('\n'), t.settings.message);
    const picked = await askSettings(cwd, state, profilesHere, at, t);
    if (picked === BACK) return;
    at = picked;
    try {
      await changeSetting(picked, state, cwd, t);
    } catch (err) {
      if (!(err instanceof RefusedError)) throw err;
      note(err.message, t.settings.refused);
    }
  }
}

export interface InteractiveResult {
  options: LaunchOptions;
  /** False when the user declined at the confirmation step. */
  confirmed: boolean;
  /** The user picked "Team" at the Start step: the caller opens the team menu instead. */
  startTeam?: boolean;
  /** The profile the Profile step chose, when it is not the one the files give (ADR 0018, item 11). */
  profile?: ProfileFlags;
  /** The context file the guided session writes: the caller makes its folder ready before launching. */
  contextNew?: ContextTarget[];
  /** The folder a guided new persona goes in; rein makes it ready before the session. */
  personaNew?: PersonaTarget;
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
  let lang = language.lang;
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
  let guided: { prompt: (mode: PermissionMode) => string; target?: ContextTarget[]; persona?: PersonaTarget } | undefined;
  const withContext = personaContextLines(cwd, new Set([...complementNames(), 'all']));
  let options!: LaunchOptions;
  let confirmed = false;

  const langsOf = (): string[] => (persona ? [...catalog.get(persona)!.variants.keys()] : []);
  /** A language given on the way in, when the persona has a choice to make. */
  const givenLang = (): string | undefined => {
    const langs = langsOf();
    return language.given && langs.length > 1 ? matchLang(language.given, langs) : undefined;
  };
  const askLang = (): Promise<string> => {
    const langs = langsOf();
    return askStep(
      select<string>({
        message: t.session.language,
        options: langs.map((value) => ({ value, label: LANG_LABELS[value] ?? value })),
        initialValue: matchLang(lang, langs) ?? validDefault(DEFAULT_LANG, langs),
      }),
      t,
    );
  };
  const resumeIdOf = (): string | undefined => (sessionChoice.startsWith('id:') ? sessionChoice.slice(3) : undefined);
  const sessionOf = (): SessionMode => (resumeIdOf() ? 'resume' : (sessionChoice as SessionMode));

  const personaStep: Step = async () => {
    const picked = await askStep(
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
    if (picked === BACK) return 'back';
    // A name typed for another persona would mislead.
    if (picked !== persona) typedName = undefined;
    persona = picked;
    return 'next';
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

  const langStep: Step = async () => {
    if (quick) return 'skip';
    const langs = langsOf();
    // A language given on the way in is not asked; the last step offers to change it.
    const given = givenLang();
    if (given) {
      if (!langs.includes(lang)) lang = given;
      return 'skip';
    }
    if (langs.length <= 1) {
      lang = language.lang;
      return 'skip';
    }
    const picked = await askLang();
    if (picked === BACK) return 'back';
    lang = picked;
    return 'next';
  };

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
  const declared = (): Tuning => (persona ? personaTuning(catalog.get(persona)!, lang) : {});

  const modelStep: Step = async () => {
    if (quick) return 'skip';
    const picked = await askStep(
      select<string>({
        message: t.session.model,
        options: MODEL_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared().model)) })),
        initialValue: model,
      }),
      t,
    );
    if (picked === BACK) return 'back';
    model = picked;
    return 'next';
  };

  const effortStep: Step = async () => {
    if (quick) return 'skip';
    const picked = await askStep(
      select<string>({
        message: t.session.effort,
        options: EFFORT_CHOICES.map((value) => ({ value, label: label(value, t.defaultValue(declared().effort)) })),
        initialValue: effort,
      }),
      t,
    );
    if (picked === BACK) return 'back';
    effort = picked;
    return 'next';
  };

  const sessionStep: Step = async () => {
    if (quick || fresh) return 'skip';
    const saved = savedSessions();
    const picked = await askStep(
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
    if (picked === BACK) return 'back';
    sessionChoice = picked;
    return 'next';
  };

  const nameStep: Step = async () => {
    if (quick || !persona || sessionOf() !== 'new') return 'skip';
    const suggested = suggestSessionName(cwd, persona, undefined, undefined, notedNames(cwd, persona));
    const typed = await askStep(
      text({
        message: t.session.name,
        initialValue: typedName ?? suggested,
        defaultValue: suggested,
      }),
      t,
    );
    if (typed === BACK) return 'back';
    typedName = typed.trim() || undefined;
    return 'next';
  };

  const launchStep: Step = async () => {
    for (;;) {
      const session = sessionOf();
      const chosen: LaunchOptions = {
        persona: persona || undefined,
        lang,
        // The guided session has its own mode choice, and its mode is named in its arguments.
        permission: guided ? guidedPermission : permission,
        model: model || undefined,
        effort: effort || undefined,
        session,
        resumeId: resumeIdOf(),
        name: persona && session === 'new' ? typedName : undefined,
        passthrough: guided ? [...creatorModeFlags(guidedPermission), ...CONTEXT_NEW_FLAGS, guided.prompt(guidedPermission)] : [],
      };
      // Here, so the command shown below is the one that runs.
      options = withPromptRefresh(chosen, claudeBin);

      const promptLabel = persona ? t.session.prompt(persona, resolveVariant(catalog.get(persona)!, lang).variant.lang) : undefined;
      // The persona's model and effort as prepare() adds them; its warnings print at launch.
      // The session's `--settings` (the address and credential rein fixes) shows as a label: it has no effect here.
      const args = buildClaudeArgs(withPersonaTuning(catalog, withSoloHub(options)).options, promptLabel ? 'persona' : undefined, undefined, undefined, '{}');
      note(formatCommand(claudeBin, args, promptLabel, 'rein settings', terminalShell()), t.session.command);

      if (!givenLang()) {
        const answer = await askStep(
          confirm({ message: t.session.launch, initialValue: true, active: t.yes, inactive: t.no }),
          t,
        );
        if (answer === BACK) return 'back';
        confirmed = answer;
        return 'next';
      }
      const decision = await askStep(
        select<'launch' | 'language' | 'cancel'>({
          message: t.session.launch,
          options: [
            { value: 'launch', label: t.session.launchChoice },
            { value: 'language', label: t.session.changeLanguage },
            { value: 'cancel', label: t.session.cancel, hint: t.session.cancelHint },
          ],
          initialValue: 'launch',
        }),
        t,
      );
      if (decision === BACK) return 'back';
      if (decision !== 'language') {
        confirmed = decision === 'launch';
        return 'next';
      }
      // Esc on the language list leaves the language as it was.
      const picked = await askLang();
      if (picked !== BACK) lang = picked;
    }
  };

  /** Which persona's project instructions the guided session writes: one, or all. */
  const contextStep: Step = async () => {
    const picked = await askStep(
      select<string>({
        message: t.context.message,
        options: [
          { value: 'all', label: 'all', hint: withContext.has('all') ? t.context.has(withContext.get('all')!) : t.context.allHint },
          ...personaNames.map((name) => ({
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
    if (picked === BACK) return 'back';
    const target = contextTarget(cwd, picked, undefined);
    guidedPermission = CONTEXT_NEW_PERMISSION;
    // The maintainer is offered in the default mode only, so the prompt is made once the mode is chosen.
    guided = { prompt: (mode) => contextNewPrompt([picked], [target], [], undefined, maintainerOffer(cwd, catalog, mode)), target: [target] };
    persona = CREATOR;
    lang = language.lang;
    model = NONE;
    effort = NONE;
    sessionChoice = 'new';
    typedName = undefined;
    return 'next';
  };

  let newPersona: { place: PersonaPlace; name?: string } = { place: 'global' };
  /** Where a persona made with Claude goes. */
  const personaPlaceStep: Step = async () => {
    const picked = await askStep(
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
    if (picked === BACK) return 'back';
    newPersona = { ...newPersona, place: picked };
    return 'next';
  };

  /** The name, or none: Claude and the user choose it. Checked here; it goes into the prompt. */
  const personaNameStep: Step = async () => {
    const typed = await askStep(
      text({
        message: t.newPersona.name,
        initialValue: newPersona.name ?? '',
        validate: (value) => (value?.trim() ? personaNameProblem(value.trim()) : undefined),
      }),
      t,
    );
    if (typed === BACK) return 'back';
    const name = typed.trim() || undefined;
    newPersona = { ...newPersona, ...(name ? { name } : { name: undefined }) };
    const target = personaTarget(cwd, newPersona.place, process.env, name);
    guidedPermission = CONTEXT_NEW_PERMISSION;
    guided = { prompt: (mode) => personaNewPrompt(name, target, new Set(catalog.keys()), maintainerOffer(cwd, catalog, mode)), persona: target };
    persona = CREATOR;
    lang = language.lang;
    model = NONE;
    effort = NONE;
    sessionChoice = 'new';
    typedName = undefined;
    return 'next';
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
  /** What the choice means to the launch: nothing when it is the files' own, `--no-env` for none, else the name. */
  const profileFlags = (): ProfileFlags | undefined => {
    if (profileChoice === undefined || quick) return undefined;
    const { first } = sessionProfiles(cwd, process.env);
    if (profileChoice === first) return undefined;
    return profileChoice === NO_PROFILE ? { noEnv: true } : { name: profileChoice };
  };

  /** A row the start screen's cursor can be on. */
  type MenuRow = StartChoice | 'settings' | 'profiles';
  const steps = [personaStep, continueStep, langStep, permissionStep, modelStep, effortStep, profileStep, sessionStep, nameStep, launchStep];
  let start = validDefault(last.start, START_CHOICES) ?? 'persona';
  // Where the cursor starts on Start: back from the settings, on them.
  let at: MenuRow = start;
  for (;;) {
    // Nothing to go back to here: Esc leaves the menu.
    wordKeyHints(t);
    const project = isProject(cwd) ? storageState(cwd) : undefined;
    const picked: MenuRow = await ask(
      select<MenuRow>({
        message: t.start.message,
        options: [
          { value: 'persona', label: t.start.persona, hint: t.start.personaHint },
          ...(catalog.has(CREATOR)
            ? [
                { value: 'context' as const, label: t.start.context, hint: t.start.contextHint },
                { value: 'newPersona' as const, label: t.start.newPersona, hint: t.start.newPersonaHint },
              ]
            : []),
          { value: 'team', label: t.start.team, hint: t.start.teamHint },
          ...(hasProfilesFile(cwd) ? [{ value: 'profiles' as const, label: t.start.profiles, hint: t.start.profilesHint }] : []),
          ...(project
            ? [{ value: 'settings' as const, label: t.start.settings, hint: t.start.settingsHint(t.settings.modes[project.mode], t.settings.ignored[project.ignore]) }]
            : []),
        ],
        initialValue: at,
      }),
      t,
    );
    if (picked === 'profiles') {
      at = picked;
      await profilesMenu({ cwd, env: process.env, texts: t, screen: clackScreen(t) });
      continue;
    }
    if (picked === 'settings') {
      // Not remembered as the next default: Start comes back as it was.
      at = picked;
      await settingsMenu(cwd, t);
      continue;
    }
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
  const chosen = guided as { target?: ContextTarget[]; persona?: PersonaTarget } | undefined;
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
  const profile = profileFlags();
  return { options, confirmed, ...(profile ? { profile } : {}), ...(chosen?.target ? { contextNew: chosen.target } : {}), ...(chosen?.persona ? { personaNew: chosen.persona } : {}) };
}
