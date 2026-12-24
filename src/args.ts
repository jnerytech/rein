import type { MenuTexts } from './menu-texts.js';
import type { ProfileFlags } from './profile-session.js';
import { DEFAULT_LANG, isPermissionMode, PERMISSION_MODES, type LaunchOptions } from './options.js';

export class UsageError extends Error {}

/** A session could not start because its folder cannot be entered: nothing was started. */
export class FolderError extends UsageError {}

/** A usage error the menu's catalog also words: the CLI shows it in the chosen language. */
export class LocalizedError extends UsageError {
  constructor(
    message: string,
    readonly localized: (texts: MenuTexts) => string,
  ) {
    super(message);
  }
}

/** A command used right that rein will not carry out: exits like a usage error, without pointing at the help. */
export class RefusedError extends UsageError {}

export type ParsedArgs =
  | { action: 'help' }
  | { action: 'version' }
  | { action: 'list'; lang: string }
  /** `lang` is what `--lang`/`--pt` asked for; REIN_LANG is the menu's to read. */
  | { action: 'interactive'; lang?: string; profile?: ProfileFlags }
  /** `lang` is what `--lang`/`--pt` asked for before `team`; the arguments after it may ask again. */
  | { action: 'team'; argv: string[]; lang?: string }
  | { action: 'note'; argv: string[] }
  | { action: 'context'; argv: string[]; lang?: string; profile?: ProfileFlags }
  | { action: 'persona'; argv: string[]; lang?: string; profile?: ProfileFlags }
  /** `rein profile ...`: the commands that keep the profiles of `.env` files (ADR 0018). `lang` is taken out of `argv`. */
  | { action: 'profile'; argv: string[]; lang?: string }
  /** `lang` is what `--lang`/`--pt` asked for, taken out of `argv`. */
  | { action: 'project'; argv: string[]; lang?: string }
  /** `rein opencode allow` (ADR 0021). `lang` is taken out of `argv`. */
  | { action: 'opencode'; argv: string[]; lang?: string }
  | { action: 'launch'; options: LaunchOptions; printCmd: boolean; last: boolean; profile?: ProfileFlags };

/** Reads `--flag value` or `--flag=value`; returns the value and how many extra tokens were used. */
export function takeValue(argv: string[], index: number, flag: string): { value: string; used: number } {
  const token = argv[index] ?? '';
  if (token.startsWith(`${flag}=`)) return { value: token.slice(flag.length + 1), used: 0 };
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('-')) throw new UsageError(`${flag} needs a value.`);
  return { value: next, used: 1 };
}

/** The `--lang`/`--pt` anywhere before `--`, for wording an error about a command that did not run. */
export function languageFlag(argv: string[]): string | undefined {
  let lang: string | undefined;
  const end = argv.indexOf('--');
  for (const [i, token] of argv.slice(0, end < 0 ? argv.length : end).entries()) {
    if (token === '--pt') lang = 'pt-BR';
    else if (token === '--lang') lang = argv[i + 1];
    else if (token.startsWith('--lang=')) lang = token.slice('--lang='.length);
  }
  return lang;
}

/** The language asked for when `argv` is nothing but `--lang`/`--pt`: alone, they open a menu. */
export function languageOnly(argv: string[]): string | undefined {
  let lang: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--pt') lang = 'pt-BR';
    else if (token === '--lang' || token.startsWith('--lang=')) {
      const { value, used } = takeValue(argv, i, '--lang');
      lang = value;
      i += used;
    } else return undefined;
  }
  return lang;
}

/** The `--lang`/`--pt` flags that open `argv`, and what follows them: `rein --pt project store` is `project store` in Portuguese. */
function leadingLanguage(argv: string[]): { lang?: string; rest: string[] } {
  let lang: string | undefined;
  let i = 0;
  for (; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--pt') lang = 'pt-BR';
    else if (token === '--lang' || token.startsWith('--lang=')) {
      const taken = takeValue(argv, i, '--lang');
      lang = taken.value;
      i += taken.used;
    } else break;
  }
  return { ...(lang !== undefined ? { lang } : {}), rest: argv.slice(i) };
}

/**
 * The `--profile <name>` and `--no-env` of a solo command (ADR 0018, item 4), taken out of `argv` before any `--`. They are the
 * same for `rein`, `rein <persona>`, `rein context new`, `rein persona new` and `rein persona copy`, so they are read before the
 * command is.
 */
export function takeProfileFlags(argv: string[]): { argv: string[]; flags: ProfileFlags } {
  const kept: string[] = [];
  const flags: ProfileFlags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--') {
      kept.push(...argv.slice(i));
      break;
    }
    if (token === '--no-env') flags.noEnv = true;
    else if (token === '--profile' || token.startsWith('--profile=')) {
      const { value, used } = takeValue(argv, i, '--profile');
      flags.name = value;
      i += used;
    } else kept.push(token);
  }
  return { argv: kept, flags };
}

/**
 * The arguments of `rein mcp`, after any language flags; undefined for another command. It is told apart before anything of
 * the current folder is read: the server answers about every project, whatever folder it starts in.
 */
export function mcpArgv(argv: string[]): string[] | undefined {
  const [command, ...after] = leadingLanguage(argv).rest;
  return command === 'mcp' ? after : undefined;
}

export const MCP_USAGE = 'Usage: rein mcp [--only <folder>]...\n       rein mcp config [--client claude-desktop|claude-code] [--only <folder>]...';

export type McpClient = 'claude-desktop' | 'claude-code';
const MCP_CLIENTS: readonly string[] = ['claude-desktop', 'claude-code'] satisfies McpClient[];

/**
 * The options of `rein mcp`, and of `rein mcp config` when `client` is set. `only` is absent without `--only`, which shows
 * every team; anything unknown, and an option with no value, stop the command, since an ignored limit would widen what is seen.
 */
export function parseMcpArgs(argv: readonly string[]): { help: true } | { help?: undefined; client?: McpClient; only?: string[] } {
  const config = argv[0] === 'config';
  const only: string[] = [];
  let client: McpClient = 'claude-desktop';
  for (let i = config ? 1 : 0; i < argv.length; i++) {
    const token = argv[i]!;
    const equals = token.indexOf('=');
    const [name, joined] = token.startsWith('--') && equals > 0 ? [token.slice(0, equals), token.slice(equals + 1)] : [token, undefined];
    if (token === '-h' || token === '--help') return { help: true };
    const value = () => {
      const given = joined ?? argv[++i];
      if (given === undefined || (joined === undefined && given.startsWith('-'))) throw new UsageError(`${name} needs a value. ${MCP_USAGE}`);
      return given;
    };
    if (name === '--only') only.push(value());
    else if (config && name === '--client') {
      const given = value();
      if (!MCP_CLIENTS.includes(given)) throw new UsageError(`Unknown client ${JSON.stringify(given)}. ${MCP_USAGE}`);
      client = given as McpClient;
    } else if (config && name === '--lang') value();
    else if (!(config && token === '--pt')) throw new UsageError(`Unknown option ${JSON.stringify(token)}. ${MCP_USAGE}`);
  }
  return { ...(config ? { client } : {}), ...(only.length ? { only } : {}) };
}

/**
 * Turns rein's argv into an action. rein's own flags and `--<persona>` are consumed;
 * everything else is forwarded to `claude` in the original order.
 */
export function parseArgs(argv: string[], personaNames: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env): ParsedArgs {
  const command = leadingLanguage(argv).rest[0];
  // `rein team` reads `--profile`, `--no-env` and `--profiles` itself; `note`, `project` and `opencode` have no use for them.
  if (command === 'team' || command === 'note' || command === 'project' || command === 'profile' || command === 'opencode') return parseCommand(argv, personaNames, env);
  const { argv: rest, flags } = takeProfileFlags(argv);
  const parsed = parseCommand(rest, personaNames, env);
  const asked = flags.name !== undefined || flags.noEnv === true;
  if (!asked || !['interactive', 'context', 'persona', 'launch'].includes(parsed.action)) return parsed;
  return { ...parsed, profile: flags } as ParsedArgs;
}

function parseCommand(
  argv: string[],
  personaNames: ReadonlySet<string>,
  env: NodeJS.ProcessEnv = process.env,
): ParsedArgs {
  if (argv.length === 0) return { action: 'interactive' };
  // Only a leading "team" is the subcommand (after any language flags), so `rein --architect team` still sends "team" to claude.
  const leading = leadingLanguage(argv);
  const [command, ...after] = leading.rest;
  if (command === 'team') return { action: 'team', argv: after, ...(leading.lang !== undefined ? { lang: leading.lang } : {}) };
  if (command === 'note') {
    return after.includes('-h') || after.includes('--help') ? { action: 'help' } : { action: 'note', argv: after };
  }
  if (command === 'persona') {
    if (argv.includes('-h') || argv.includes('--help')) return { action: 'help' };
    return { action: 'persona', argv: after, ...(leading.lang !== undefined ? { lang: leading.lang } : {}) };
  }
  if (command === 'profile') {
    // `-h` is the command's own: it prints the usage of `rein profile`.
    const rest: string[] = [];
    let lang = leading.lang;
    for (let i = 0; i < after.length; i++) {
      const token = after[i]!;
      if (token === '--pt') lang = 'pt-BR';
      else if (token === '--lang' || token.startsWith('--lang=')) {
        const taken = takeValue(after, i, '--lang');
        lang = taken.value;
        i += taken.used;
      } else rest.push(token);
    }
    return { action: 'profile', argv: rest, ...(lang !== undefined ? { lang } : {}) };
  }
  if (command === 'context' || command === 'project' || command === 'opencode') {
    if (argv.includes('-h') || argv.includes('--help')) return { action: 'help' };
    if (command !== 'context') {
      const rest: string[] = [];
      let lang = leading.lang;
      for (let i = 0; i < after.length; i++) {
        const token = after[i]!;
        if (token === '--pt') lang = 'pt-BR';
        else if (token === '--lang' || token.startsWith('--lang=')) {
          const taken = takeValue(after, i, '--lang');
          lang = taken.value;
          i += taken.used;
        } else rest.push(token);
      }
      return { action: command, argv: rest, ...(lang !== undefined ? { lang } : {}) };
    }
    return { action: 'context', argv: after, ...(leading.lang !== undefined ? { lang: leading.lang } : {}) };
  }
  const menuLang = languageOnly(argv);
  if (menuLang) return { action: 'interactive', lang: menuLang };

  let persona: string | undefined;
  let langFlag: string | undefined;
  let permission: LaunchOptions['permission'] = 'yolo';
  let printCmd = false;
  let last = false;
  let list = false;
  let interactive = false;
  const passthrough: string[] = [];

  const setPersona = (name: string): void => {
    if (persona && persona !== name) {
      throw new UsageError(`Only one persona per session (got --${persona} and --${name}).`);
    }
    persona = name;
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? '';

    if (token === '--') {
      passthrough.push(...argv.slice(i));
      break;
    }
    if (token === '-h' || token === '--help') return { action: 'help' };
    if (token === '--version') return { action: 'version' };

    if (token === '--list') list = true;
    else if (token === '-i' || token === '--interactive') interactive = true;
    else if (token === '--plain') {
      // No persona: plain claude with rein's defaults.
    } else if (token === '--safe') permission = 'default';
    else if (token === '--print-cmd') printCmd = true;
    else if (token === '--last') last = true;
    else if (token === '--pt') langFlag = 'pt-BR';
    else if (token === '--lang' || token.startsWith('--lang=')) {
      const { value, used } = takeValue(argv, i, '--lang');
      langFlag = value;
      i += used;
    } else if (token === '--mode' || token.startsWith('--mode=')) {
      const { value, used } = takeValue(argv, i, '--mode');
      if (!isPermissionMode(value)) {
        throw new UsageError(`--mode must be one of: ${PERMISSION_MODES.join(', ')}.`);
      }
      permission = value;
      i += used;
    } else if (token === '--persona' || token.startsWith('--persona=')) {
      const { value, used } = takeValue(argv, i, '--persona');
      if (!personaNames.has(value)) throw unknownPersona(value, personaNames);
      setPersona(value);
      i += used;
    } else if (token.startsWith('--') && personaNames.has(token.slice(2))) {
      setPersona(token.slice(2));
    } else {
      passthrough.push(token);
    }
  }

  const lang = langFlag ?? (env.REIN_LANG || DEFAULT_LANG);
  if (list) return { action: 'list', lang };
  if (interactive) return { action: 'interactive', ...(langFlag ? { lang: langFlag } : {}) };
  if (last && !persona) throw new UsageError('--last needs a persona, e.g. rein --architect --last.');

  return {
    action: 'launch',
    printCmd,
    last,
    options: { persona, lang, permission, session: 'new', passthrough },
  };
}

export function unknownPersona(name: string, personaNames: ReadonlySet<string>): UsageError {
  const known = [...personaNames].join(', ') || '(none)';
  return new UsageError(`Unknown persona "${name}". Available: ${known}.`);
}
