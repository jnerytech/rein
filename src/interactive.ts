import { confirm, intro, isCancel, note, outro, select, text } from '@clack/prompts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { withPromptRefresh } from './claude-cli.js';
import { buildClaudeArgs, formatCommand } from './command.js';
import { withPersonaTuning } from './launch.js';
import {
  DEFAULT_LANG,
  EFFORT_LEVELS,
  isPermissionMode,
  SESSION_MODES,
  type LaunchOptions,
  type PermissionMode,
  type SessionMode,
} from './options.js';
import { personaTuning, resolveVariant, sourceTag, type PersonaCatalog, type Tuning } from './personas.js';
import { openProject } from './project.js';
import { resumableSessions, suggestSessionName, timeAgo } from './session-name.js';
import { RUN_ENV } from './team/session-args.js';

/** Choices remembered between runs and offered as defaults. */
interface LastChoices {
  start?: StartChoice;
  persona?: string;
  lang?: string;
  permission?: PermissionMode;
  model?: string;
  effort?: string;
  session?: SessionMode;
}

export const NONE = '';

/** The first step of the menu: one session with a persona, or a team. */
type StartChoice = 'persona' | 'team';

const START_CHOICES: { value: StartChoice; label: string; hint: string }[] = [
  { value: 'persona', label: 'Persona', hint: 'one Claude Code session with a persona' },
  { value: 'team', label: 'Team', hint: 'a lead plus members in the background' },
];

export const LANG_LABELS: Record<string, string> = {
  en: 'English',
  'pt-BR': 'Português (Brasil)',
};

const PERMISSION_CHOICES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'yolo', label: 'yolo', hint: 'skip all permission checks' },
  { value: 'default', label: 'default', hint: 'ask before tools that need approval' },
  { value: 'acceptEdits', label: 'acceptEdits', hint: 'auto-accept file edits, ask for the rest' },
  { value: 'plan', label: 'plan', hint: 'read and plan, no changes until approved' },
];

/** Thrown when the user cancels the menu (Ctrl+C or Esc). */
export class MenuCancelled extends Error {
  override name = 'MenuCancelled';
}

/** Unwraps a prompt answer, turning clack's cancel symbol into `MenuCancelled`. */
export async function ask<T>(answer: Promise<T>): Promise<Exclude<T, symbol>> {
  const value = await answer;
  if (isCancel(value)) {
    outro('Cancelled.');
    throw new MenuCancelled();
  }
  return value as Exclude<T, symbol>;
}

/**
 * `openProject` as a session opens from this terminal: it asks only when someone can answer, which is
 * never in a team's session.
 */
export async function openSessionProject(
  cwd: string,
  catalog: PersonaCatalog,
  env: NodeJS.ProcessEnv = process.env,
  tty: boolean = Boolean(process.stdin.isTTY && process.stdout.isTTY),
  answer: (message: string) => Promise<boolean> = (message) => ask(confirm({ message })),
): Promise<void> {
  await openProject(cwd, { personas: new Set(catalog.keys()), env, confirm: tty && !env[RUN_ENV] ? answer : undefined });
}

/** How many saved sessions of the persona the Session step offers to resume. */
const MAX_RESUME_CHOICES = 5;

export const MODEL_CHOICES = [NONE, 'opus', 'sonnet', 'haiku'];
export const EFFORT_CHOICES: string[] = [NONE, ...EFFORT_LEVELS];

const SESSION_LABELS: Record<SessionMode, string> = {
  new: 'New session',
  continue: 'Continue the latest session here (--continue)',
  resume: 'Pick any session to resume (--resume)',
};

export function lastChoicesPath(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configHome, 'rein', 'last.json');
}

function readLastChoices(path: string): LastChoices {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as LastChoices;
  } catch {
    return {};
  }
}

function saveLastChoices(path: string, choices: LastChoices): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(choices, null, 2)}\n`);
  } catch {
    // Remembering choices is a convenience; never block a launch on it.
  }
}

/** Keeps a remembered default only if it is still one of the choices. */
function validDefault<T>(value: T | undefined, allowed: readonly T[]): T | undefined {
  return value !== undefined && allowed.includes(value) ? value : undefined;
}

function label(value: string, fallback: string): string {
  return value === NONE ? fallback : value;
}

/** The "default" choice: the persona's value when it declares one (`default (persona: opus)`). */
export function defaultLabel(personaValue: string | undefined): string {
  return personaValue ? `default (persona: ${personaValue})` : 'default';
}

export interface InteractiveResult {
  options: LaunchOptions;
  /** False when the user declined at the confirmation step. */
  confirmed: boolean;
  /** The user picked "Team" at the Start step: the caller opens the team menu instead. */
  startTeam?: boolean;
}

/** Walks the user through the session settings. Throws `MenuCancelled` on Ctrl+C or Esc. */
export async function runInteractive(
  catalog: PersonaCatalog,
  claudeBin: string,
  cwd: string = process.cwd(),
  { header = true }: { header?: boolean } = {},
): Promise<InteractiveResult> {
  const lastPath = lastChoicesPath();
  const last = readLastChoices(lastPath);

  // Off when the user comes back from the team menu: the header is already on screen.
  if (header) intro('rein');

  const start = await ask(
    select<StartChoice>({
      message: 'Start',
      options: START_CHOICES,
      initialValue: validDefault(last.start, START_CHOICES.map((c) => c.value)) ?? 'persona',
    }),
  );
  if (start === 'team') {
    saveLastChoices(lastPath, { ...last, start });
    return { options: { lang: DEFAULT_LANG, permission: 'yolo', session: 'new', passthrough: [] }, confirmed: false, startTeam: true };
  }

  const personaNames = [...catalog.keys()];
  const persona = await ask(
    select<string>({
      message: 'Persona',
      options: [
        ...personaNames.map((name) => {
          const variant = resolveVariant(catalog.get(name)!, last.lang ?? DEFAULT_LANG).variant;
          return { value: name, label: `${name}${sourceTag(variant.source)}`, hint: variant.description || undefined };
        }),
        { value: NONE, label: 'None', hint: 'plain Claude Code, no persona' },
      ],
      initialValue: validDefault(last.persona, [...personaNames, NONE]),
      maxItems: 10,
    }),
  );
  let lang = last.lang ?? DEFAULT_LANG;
  if (persona) {
    const langs = [...catalog.get(persona)!.variants.keys()];
    if (langs.length > 1) {
      lang = await ask(
        select<string>({
          message: 'Language',
          options: langs.map((value) => ({ value, label: LANG_LABELS[value] ?? value })),
          initialValue: validDefault(lang, langs) ?? validDefault(DEFAULT_LANG, langs),
        }),
      );
    }
  }

  const permission = await ask(
    select<PermissionMode>({
      message: 'Permissions',
      options: PERMISSION_CHOICES,
      initialValue: last.permission && isPermissionMode(last.permission) ? last.permission : 'yolo',
    }),
  );

  // "default" leaves the field unset: the persona's value applies, else Claude Code's.
  const declared: Tuning = persona ? personaTuning(catalog.get(persona)!, lang) : {};
  const model = await ask(
    select<string>({
      message: 'Model',
      options: MODEL_CHOICES.map((value) => ({ value, label: label(value, defaultLabel(declared.model)) })),
      initialValue: validDefault(last.model ?? NONE, MODEL_CHOICES),
    }),
  );

  const effort = await ask(
    select<string>({
      message: 'Effort',
      options: EFFORT_CHOICES.map((value) => ({ value, label: label(value, defaultLabel(declared.effort)) })),
      initialValue: validDefault(last.effort ?? NONE, EFFORT_CHOICES),
    }),
  );

  // Saved sessions of this persona here can be resumed by name; `id:` marks those choices.
  const saved = persona ? resumableSessions(cwd, persona).slice(0, MAX_RESUME_CHOICES) : [];
  const sessionChoice = await ask(
    select<string>({
      message: 'Session',
      options: [
        { value: 'new', label: SESSION_LABELS.new },
        ...saved.map((s) => ({ value: `id:${s.id}`, label: `Resume ${s.name}`, hint: `last used ${timeAgo(s.updatedAt)}` })),
        { value: 'continue', label: SESSION_LABELS.continue },
        { value: 'resume', label: SESSION_LABELS.resume },
      ],
      initialValue: validDefault(last.session, SESSION_MODES) ?? 'new',
    }),
  );
  const resumeId = sessionChoice.startsWith('id:') ? sessionChoice.slice(3) : undefined;
  const session: SessionMode = resumeId ? 'resume' : (sessionChoice as SessionMode);

  let name: string | undefined;
  if (persona && session === 'new') {
    const suggested = suggestSessionName(cwd, persona);
    name =
      (
        await ask(
          text({
            message: 'Session name',
            initialValue: suggested,
            defaultValue: suggested,
          }),
        )
      ).trim() || undefined;
  }

  const chosen: LaunchOptions = {
    persona: persona || undefined,
    lang,
    permission,
    model: model || undefined,
    effort: effort || undefined,
    session,
    resumeId,
    name,
    passthrough: [],
  };
  // Here, so the command shown below is the one that runs.
  const options = withPromptRefresh(chosen, claudeBin);

  const promptLabel = persona ? `${persona} persona, ${resolveVariant(catalog.get(persona)!, lang).variant.lang}` : undefined;
  // The persona's model and effort as prepare() adds them; its warnings print at launch.
  const args = buildClaudeArgs(withPersonaTuning(catalog, options).options, promptLabel ? 'persona' : undefined);
  note(formatCommand(claudeBin, args, promptLabel), 'Command');

  const confirmed = await ask(confirm({ message: 'Launch?', initialValue: true }));
  outro(confirmed ? 'Starting Claude Code…' : 'Not launched.');
  if (confirmed) {
    saveLastChoices(lastPath, {
      start,
      persona,
      lang,
      permission,
      model,
      effort,
      // Resuming one specific session is a one-off; remember a plain new session instead.
      session: resumeId ? 'new' : session,
    });
  }
  return { options, confirmed };
}
