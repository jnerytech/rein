import { confirm, input, select } from '@inquirer/prompts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildClaudeArgs, formatCommand } from './command.js';
import {
  DEFAULT_LANG,
  isPermissionMode,
  SESSION_MODES,
  type LaunchOptions,
  type PermissionMode,
  type SessionMode,
} from './options.js';
import { resolveVariant, type PersonaCatalog } from './personas.js';
import { resumableSessions, suggestSessionName, timeAgo } from './session-name.js';

/** Choices remembered between runs and offered as defaults. */
interface LastChoices {
  persona?: string;
  lang?: string;
  permission?: PermissionMode;
  model?: string;
  effort?: string;
  session?: SessionMode;
}

const NONE = '';

const LANG_LABELS: Record<string, string> = {
  en: 'English',
  'pt-BR': 'Português (Brasil)',
};

const PERMISSION_CHOICES: { value: PermissionMode; name: string; description: string }[] = [
  { value: 'yolo', name: 'yolo', description: 'Skip all permission checks (--dangerously-skip-permissions)' },
  { value: 'default', name: 'default', description: 'Ask before tools that need approval' },
  { value: 'acceptEdits', name: 'acceptEdits', description: 'Auto-accept file edits, ask for the rest' },
  { value: 'plan', name: 'plan', description: 'Plan mode: read and plan, no changes until approved' },
];

/** How many saved sessions of the persona the Session step offers to resume. */
const MAX_RESUME_CHOICES = 5;

const MODEL_CHOICES = [NONE, 'opus', 'sonnet', 'haiku'];
const EFFORT_CHOICES = [NONE, 'low', 'medium', 'high', 'xhigh', 'max'];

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

export interface InteractiveResult {
  options: LaunchOptions;
  /** False when the user declined at the confirmation step. */
  confirmed: boolean;
}

/** Walks the user through the session settings. Throws `ExitPromptError` on Ctrl+C. */
export async function runInteractive(
  catalog: PersonaCatalog,
  claudeBin: string,
  cwd: string = process.cwd(),
): Promise<InteractiveResult> {
  const lastPath = lastChoicesPath();
  const last = readLastChoices(lastPath);

  const personaNames = [...catalog.keys()];
  const persona = await select({
    message: 'Persona',
    choices: [
      ...personaNames.map((name) => {
        const variant = resolveVariant(catalog.get(name)!, last.lang ?? DEFAULT_LANG).variant;
        const userTag = variant.source === 'user' ? ' (user)' : '';
        return { value: name, name: `${name}${userTag}`, description: variant.description || undefined };
      }),
      { value: NONE, name: 'None', description: 'Plain Claude Code, no persona' },
    ],
    default: validDefault(last.persona, [...personaNames, NONE]),
  });

  let lang = last.lang ?? DEFAULT_LANG;
  if (persona) {
    const langs = [...catalog.get(persona)!.variants.keys()];
    if (langs.length > 1) {
      lang = await select({
        message: 'Language',
        choices: langs.map((value) => ({ value, name: LANG_LABELS[value] ?? value })),
        default: validDefault(lang, langs) ?? validDefault(DEFAULT_LANG, langs),
      });
    }
  }

  const permission = await select({
    message: 'Permissions',
    choices: PERMISSION_CHOICES,
    default: last.permission && isPermissionMode(last.permission) ? last.permission : 'yolo',
  });

  const model = await select({
    message: 'Model',
    choices: MODEL_CHOICES.map((value) => ({ value, name: label(value, 'default') })),
    default: validDefault(last.model ?? NONE, MODEL_CHOICES),
  });

  const effort = await select({
    message: 'Effort',
    choices: EFFORT_CHOICES.map((value) => ({ value, name: label(value, 'default') })),
    default: validDefault(last.effort ?? NONE, EFFORT_CHOICES),
  });

  // Saved sessions of this persona here can be resumed by name; `id:` marks those choices.
  const saved = persona ? resumableSessions(cwd, persona).slice(0, MAX_RESUME_CHOICES) : [];
  const sessionChoice = await select({
    message: 'Session',
    choices: [
      { value: 'new', name: SESSION_LABELS.new },
      ...saved.map((s) => ({ value: `id:${s.id}`, name: `Resume ${s.name}`, description: `Last used ${timeAgo(s.updatedAt)}` })),
      { value: 'continue', name: SESSION_LABELS.continue },
      { value: 'resume', name: SESSION_LABELS.resume },
    ],
    default: validDefault(last.session, SESSION_MODES) ?? 'new',
  });
  const resumeId = sessionChoice.startsWith('id:') ? sessionChoice.slice(3) : undefined;
  const session: SessionMode = resumeId ? 'resume' : (sessionChoice as SessionMode);

  let name: string | undefined;
  if (persona && session === 'new') {
    name = (
      await input({
        message: 'Session name',
        default: suggestSessionName(cwd, persona),
        prefill: 'editable',
      })
    ).trim() || undefined;
  }

  const options: LaunchOptions = {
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

  const promptLabel = persona ? `${persona} persona, ${resolveVariant(catalog.get(persona)!, lang).variant.lang}` : undefined;
  const args = buildClaudeArgs(options, promptLabel ? 'persona' : undefined);
  console.log(`\n  ${formatCommand(claudeBin, args, promptLabel)}\n`);

  const confirmed = await confirm({ message: 'Launch?', default: true });
  if (confirmed) {
    saveLastChoices(lastPath, {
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
