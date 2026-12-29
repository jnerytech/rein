import { LocalizedError, UsageError } from './errors.js';
import { nearCommand, readsAsArguments, slippedWord } from './near-command.js';
import type { ProfileFlags } from './profile-session.js';
import { CLAUDE_FLAGS_WITHOUT_VALUE, CLAUDE_OTHER_SWITCHES, CLAUDE_TAKES_MANY, CLAUDE_TAKES_ONE, DEFAULT_LANG, isPermissionMode, PERMISSION_MODES, type LaunchOptions } from './options.js';
import { usage } from './say.js';
import { KEYS, plain, shellQuote } from './fs-util.js';

export { FolderError, LocalizedError, RefusedError, UsageError } from './errors.js';

export type ParsedArgs =
  /** `topic`: a command, or `all`; without it, the basics. */
  | { action: 'help'; topic?: string }
  | { action: 'version' }
  | { action: 'list'; lang: string }
  /** `lang` is what `--lang`/`--pt` asked for; REIN_LANG is the menu's to read. */
  | { action: 'interactive'; lang?: string; profile?: ProfileFlags }
  /** `lang` is what `--lang`/`--pt` asked for before `team`; the arguments after it may ask again. */
  | { action: 'team'; argv: string[]; lang?: string }
  | { action: 'note'; argv: string[] }
  | { action: 'memory'; argv: string[]; lang?: string }
  | { action: 'context'; argv: string[]; lang?: string; profile?: ProfileFlags }
  | { action: 'persona'; argv: string[]; lang?: string; profile?: ProfileFlags }
  /** `rein profile ...`: the commands that keep the profiles of `.env` files (ADR 0018). `lang` is taken out of `argv`. */
  | { action: 'profile'; argv: string[]; lang?: string }
  /** `lang` is what `--lang`/`--pt` asked for, taken out of `argv`. */
  | { action: 'project'; argv: string[]; lang?: string }
  | { action: 'read'; lang?: string; translate?: boolean }
  /** `rein secret` and its words (ADR 0037). `lang` is taken out of `argv`, up to any `--`. */
  | { action: 'secret'; argv: string[]; lang?: string }
  | { action: 'bring'; argv: string[]; lang?: string }
  /** `rein report` and `rein log` (ADR 0035). */
  | { action: 'report'; days?: number; claude?: boolean; lang?: string }
  | { action: 'log'; word: 'on' | 'off' | 'status'; which?: 'rein' | 'claude'; lang?: string }
  /** `rein setup facts`, `save` and `show` (ADR 0033): what a session runs. */
  | { action: 'setup'; argv: string[]; lang?: string }
  /** `rein opencode login` and `rein opencode allow` (ADR 0021). `lang` is taken out of `argv`. */
  | { action: 'opencode'; argv: string[]; lang?: string }
  | { action: 'launch'; options: LaunchOptions; printCmd: boolean; last: boolean; modeTyped?: true; profile?: ProfileFlags; cut?: CutShort };

/** Reads `--flag value` or `--flag=value`; returns the value and how many extra tokens were used. */
export function takeValue(argv: string[], index: number, flag: string): { value: string; used: number } {
  const token = argv[index] ?? '';
  if (token.startsWith(`${flag}=`)) return { value: token.slice(flag.length + 1), used: 0 };
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('-')) throw usage((t) => t.commandErrors.needsValue(flag));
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

/** `--name=value` in its two parts; any other argument whole. */
function splitOption(token: string): [name: string, joined: string | undefined] {
  const equals = token.indexOf('=');
  return token.startsWith('--') && equals > 0 ? [token.slice(0, equals), token.slice(equals + 1)] : [token, undefined];
}

function mcpClient(given: string): McpClient {
  if (!MCP_CLIENTS.includes(given)) throw usage((t) => t.commandErrors.unknownClient(JSON.stringify(given), MCP_USAGE));
  return given as McpClient;
}

/** The value of the option `name`: what was joined to it, else the next argument, which is no option. */
function mcpValue(name: string, joined: string | undefined, next: string | undefined): string {
  const given = joined ?? next;
  if (given === undefined || (joined === undefined && given.startsWith('-'))) throw usage((t) => t.commandErrors.needsValueThen(name, MCP_USAGE));
  return given;
}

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
    const [name, joined] = splitOption(token);
    if (token === '-h' || token === '--help') return { help: true };
    const value = () => mcpValue(name, joined, joined === undefined ? argv[++i] : undefined);
    if (name === '--only') only.push(value());
    else if (config && name === '--client') client = mcpClient(value());
    else if (config && name === '--lang') value();
    else if (!(config && token === '--pt')) throw usage((t) => t.commandErrors.unknownOption(JSON.stringify(token), MCP_USAGE));
  }
  return { ...(config ? { client } : {}), ...(only.length ? { only } : {}) };
}

/**
 * Turns rein's argv into an action. rein's own flags and `--<persona>` are consumed;
 * everything else is forwarded to `claude` in the original order.
 */
export function parseArgs(argv: string[], personaNames: ReadonlySet<string>, env: NodeJS.ProcessEnv = process.env, builtins: ReadonlySet<string> = new Set()): ParsedArgs {
  const command = leadingLanguage(argv).rest[0];
  // `rein team` reads `--profile`, `--no-env` and `--profiles` itself; `note`, `project`, `opencode`, `secret` and `bring` have no use for them.
  if (command === 'bring' || command === 'team' || command === 'note' || command === 'memory' || command === 'project' || command === 'profile' || command === 'opencode' || command === 'secret') return parseCommand(argv, personaNames, env, builtins);
  const { argv: rest, flags } = takeProfileFlags(argv);
  const parsed = parseCommand(rest, personaNames, env, builtins, flags);
  const asked = flags.name !== undefined || flags.noEnv === true;
  if (!asked || !['interactive', 'context', 'persona', 'launch'].includes(parsed.action)) return parsed;
  return { ...parsed, profile: flags } as ParsedArgs;
}

/** The arguments without `--pt` and `--lang`, and the language they name, else `given`. */
export function takeLanguage(argv: string[], given: string | undefined): { argv: string[]; lang?: string } {
  const rest: string[] = [];
  let lang = given;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--pt') lang = 'pt-BR';
    else if (token === '--lang' || token.startsWith('--lang=')) {
      const taken = takeValue(argv, i, '--lang');
      lang = taken.value;
      i += taken.used;
    } else rest.push(token);
  }
  return { argv: rest, ...(lang !== undefined ? { lang } : {}) };
}

/**
 * The help `words` name: everything (`all`), a command of rein, or one of its commands, where a word of `rein team` may
 * come without `team` (`rein help stop`). A command with a help of its own gets that one, else its part of the whole.
 */
function namedHelp(words: readonly string[], lang: { lang?: string }): ParsedArgs | undefined {
  const [first = '', ...after] = words;
  if (!after.length && (first === HELP_ALL || first === 'version')) return { action: 'help', topic: first };
  if (!after.length && first === 'help') return { action: 'help' };
  const [command = '', sub, ...more] = !Object.hasOwn(COMMANDS, first) && COMMANDS.team!.includes(first) ? ['team', ...words] : words;
  if (more.length || !Object.hasOwn(COMMANDS, command) || (sub !== undefined && !COMMANDS[command]!.includes(sub))) return undefined;
  if (command === 'team') return { action: command, argv: sub === undefined ? ['--help'] : [sub, '--help'], ...lang };
  return command === 'profile' ? { action: command, argv: ['--help'], ...lang } : { action: 'help', topic: command };
}

/** `rein help` and `rein help <words>`. Words that name no command stop here: a session is not opened with them. */
function parseHelp(after: string[], lang: string | undefined, profile: ProfileFlags, personaNames: ReadonlySet<string>): ParsedArgs {
  // The language flags count after the word as before it, and `-h` beside a command asks for no more than `help` did.
  const { argv, ...withLang } = takeLanguage(after, lang);
  const words = argv.filter((word) => word !== '-h' && word !== '--help');
  if (!words.length) return { action: 'help' };
  const help = namedHelp(words, withLang);
  if (help) return help;
  const named = words.join(' ');
  // rein's options typed among the words are no part of the request: the line keeps them as options.
  // `--version` is left out of the reading: with `-h` and `--help`, gone already, it would answer for the other flags.
  const read = readLaunchFlags(['help', ...words.filter((word) => word !== '--version')], personaNames) as LaunchFlags;
  const line = requestLine(read.passthrough, { ...read, lang: read.lang ?? withLang.lang }, profile);
  if (typedKey(after, profile, lang) || pastProfileName(words)) throw new LocalizedError('No help for those words.', (t) => t.mistyped.helpNoLine);
  throw new LocalizedError(`No help for "${named}".`, (t) => t.mistyped.help(named, line));
}

/** `rein team …`: a subcommand takes the language flags after its word too; a start reads its own, with its other options. */
function parseTeam(after: string[], lang: string | undefined): ParsedArgs {
  const [word, ...more] = after;
  if (word === undefined || !COMMANDS.team!.includes(word)) return { action: 'team', argv: after, ...(lang !== undefined ? { lang } : {}) };
  const taken = takeLanguage(more, lang);
  return { action: 'team', ...taken, argv: [word, ...taken.argv] };
}

/**
 * `rein read` takes the language flags and whether to translate. With a word after it, it is a request, as `rein read the spec` is; with an
 * option it does not know, it stops, so no session opens by mistake.
 */
function parseRead(after: string[], lang: string | undefined): ParsedArgs | undefined {
  if (after.includes('-h') || after.includes('--help')) return { action: 'help', topic: 'read' };
  const taken = takeLanguage(after, lang);
  const translate = taken.argv.findLast((word) => TRANSLATE_FLAGS.has(word));
  const first = taken.argv.find((word) => !TRANSLATE_FLAGS.has(word));
  if (first === undefined) return { action: 'read', ...(taken.lang !== undefined ? { lang: taken.lang } : {}), ...(translate ? { translate: TRANSLATE_FLAGS.get(translate)! } : {}) };
  if (first.startsWith('-')) throw usage((t) => t.commandErrors.unknownOption(JSON.stringify(first), READ_USAGE));
  return undefined;
}

const TRANSLATE_FLAGS: ReadonlyMap<string, boolean> = new Map([['--translate', true], ['--no-translate', false]]);
const READ_USAGE = 'Usage: rein read [--lang <lang>] [--translate|--no-translate]';

const REPORT_USAGE = 'Usage: rein report [--days <1-14>] [--lang <lang>]';

/** `rein report` takes its days and the language flags; words after it are a request, as for `rein read`. */
function parseReport(after: string[], lang: string | undefined): ParsedArgs | undefined {
  if (after.includes('-h') || after.includes('--help')) return { action: 'help', topic: 'report' };
  const taken = takeLanguage(after, lang);
  const withLang = taken.lang !== undefined ? { lang: taken.lang } : {};
  const argv = taken.argv.filter((arg) => arg !== '--claude');
  if (argv.length < taken.argv.length) Object.assign(withLang, { claude: true });
  const [first] = argv;
  if (first === undefined) return { action: 'report', ...withLang };
  if (!first.startsWith('-')) return undefined;
  if (first !== '--days' && !first.startsWith('--days=')) throw usage((t) => t.commandErrors.unknownOption(JSON.stringify(first), REPORT_USAGE));
  const { value, used } = takeValue(argv, 0, '--days');
  const extra = argv[used + 1];
  if (extra !== undefined || !/^([1-9]|1[0-4])$/.test(value)) throw usage((t) => t.commandErrors.unknownOption(JSON.stringify(extra ?? value), REPORT_USAGE));
  return { action: 'report', days: Number(value), ...withLang };
}

/** `rein log`, alone or with `on`, `off` or `status`; `rein log the errors` is a request. */
function parseLog(after: string[], lang: string | undefined): ParsedArgs | undefined {
  if (after.includes('-h') || after.includes('--help')) return { action: 'help', topic: 'log' };
  const taken = takeLanguage(after, lang);
  const [first = 'status', which, ...more] = taken.argv;
  if (more.length || (first !== 'on' && first !== 'off' && first !== 'status')) return undefined;
  if (which !== undefined && (first === 'status' || (which !== 'rein' && which !== 'claude'))) return undefined;
  return { action: 'log', word: first, ...(which === undefined ? {} : { which }), ...(taken.lang !== undefined ? { lang: taken.lang } : {}) };
}

/** `rein setup` with one of its words, alone or with an option; `rein setup the tests` is a request, as `rein fix the tests` is. */
function parseSetup(after: string[], lang: string | undefined): ParsedArgs | undefined {
  if (after.includes('-h') || after.includes('--help')) return { action: 'help', topic: 'setup' };
  const taken = takeLanguage(after, lang);
  const [first] = taken.argv;
  return first === undefined || first.startsWith('-') || COMMANDS.setup!.includes(first) ? { action: 'setup', ...taken } : undefined;
}

/** `rein secret`: what follows `--` is the command `run` starts, so neither a language flag nor `-h` is looked for there. */
function parseSecret(after: string[], lang: string | undefined): ParsedArgs {
  const dashes = after.indexOf('--');
  const end = dashes < 0 ? after.length : dashes;
  const taken = takeLanguage(after.slice(0, end), lang);
  const argv = [...taken.argv, ...after.slice(end)];
  if (taken.argv.includes('-h') || taken.argv.includes('--help')) return { action: 'help', topic: 'secret' };
  return { action: 'secret', ...taken, argv };
}

/** A command that takes the language flags after its words too, so they are taken out of what it reads. */
function parseWords(action: 'bring' | 'memory' | 'context' | 'persona' | 'profile' | 'project' | 'opencode', after: string[], lang: string | undefined): ParsedArgs {
  return { action, ...takeLanguage(after, lang) };
}

/** A subcommand of rein, with the arguments after it; undefined when there is none. */
function parseSubcommand(argv: string[], profile: ProfileFlags, personaNames: ReadonlySet<string>): ParsedArgs | undefined {
  // Only a leading "team" is the subcommand (after any language flags), so `rein --architect team` still sends "team" to claude.
  const { lang, rest } = leadingLanguage(argv);
  const [command, ...after] = rest;
  switch (command) {
    case 'help':
      return parseHelp(after, lang, profile, personaNames);
    case 'version':
      // With more words than a language it is a prompt.
      return takeLanguage(after, lang).argv.length ? undefined : { action: 'version' };
    case 'team':
      return parseTeam(after, lang);
    case 'read':
      return parseRead(after, lang);
    case 'report':
      return parseReport(after, lang);
    case 'log':
      return parseLog(after, lang);
    case 'setup':
      return parseSetup(after, lang);
    case 'secret':
      return parseSecret(after, lang);
    case 'note':
      // Its own words are the note's, and what it says is read by a session: no language.
      return after.includes('-h') || after.includes('--help') ? { action: 'help', topic: command } : { action: command, argv: after };
    case 'profile':
      // `-h` is the command's own: it prints the usage of `rein profile`.
      return parseWords(command, after, lang);
    case 'bring':
    case 'memory':
    case 'persona':
    case 'context':
    case 'project':
    case 'opencode':
      if (argv.includes('-h') || argv.includes('--help')) return { action: 'help', topic: command };
      return parseWords(command, after, lang);
    default:
      return undefined;
  }
}

/** What rein reads of a launch: its own flags, and the arguments left for `claude`. */
interface LaunchFlags {
  persona?: string;
  lang?: string;
  permission: LaunchOptions['permission'];
  /** `--safe` or `--mode` was typed: a resumed conversation takes that mode and not the one it was opened with. */
  modeTyped?: true;
  printCmd: boolean;
  last: boolean;
  list: boolean;
  interactive: boolean;
  repoOnly: boolean;
  passthrough: string[];
}

function setPersona(flags: LaunchFlags, name: string): void {
  if (flags.persona && flags.persona !== name) {
    const first = flags.persona;
    throw usage((t) => t.commandErrors.onePersona(first, name));
  }
  flags.persona = name;
}

/** Reads a flag of rein that takes a value. Returns how many further arguments it used; undefined for another argument. */
function takeLaunchValue(argv: string[], index: number, flags: LaunchFlags, personaNames: ReadonlySet<string>): number | undefined {
  const [flag] = argv[index]!.split('=', 1);
  if (flag !== '--lang' && flag !== '--mode' && flag !== '--persona') return undefined;
  const { value, used } = takeValue(argv, index, flag);
  if (flag === '--lang') flags.lang = value;
  else if (flag === '--mode') {
    if (!isPermissionMode(value)) throw usage((t) => t.commandErrors.badMode(PERMISSION_MODES.join(', ')));
    flags.permission = value;
    flags.modeTyped = true;
  } else {
    if (!personaNames.has(value)) throw unknownPersona(value, personaNames);
    setPersona(flags, value);
  }
  return used;
}

/** Reads a flag of rein without a value, or `--<persona>`; anything else goes to `claude`. */
function takeLaunchSwitch(token: string, flags: LaunchFlags, personaNames: ReadonlySet<string>): void {
  switch (token) {
    case '--list':
      flags.list = true;
      break;
    case '-i':
    case '--interactive':
      flags.interactive = true;
      break;
    case '--plain':
      // No persona: plain claude with rein's defaults.
      break;
    case '--safe':
      flags.permission = 'default';
      flags.modeTyped = true;
      break;
    case '--print-cmd':
      flags.printCmd = true;
      break;
    case '--last':
      flags.last = true;
      break;
    case '--pt':
      flags.lang = 'pt-BR';
      break;
    case '--repo-only':
      flags.repoOnly = true;
      break;
    default:
      if (token.startsWith('--') && personaNames.has(token.slice(2))) setPersona(flags, token.slice(2));
      else flags.passthrough.push(token);
  }
}

/** Stops at what `--repo-only` cannot be used with (ADR 0028). */
function refuseRepoOnly({ repoOnly, interactive, persona, passthrough }: LaunchFlags): void {
  if (!repoOnly) return;
  if (interactive) throw usage((t) => t.repoOnly.withMenu);
  // `rein --repo-only team` would open a session with "team" as its prompt.
  if (!persona && passthrough[0] === 'team') throw usage((t) => t.repoOnly.team);
  const end = passthrough.indexOf('--');
  const claudes = end === -1 ? passthrough : passthrough.slice(0, end);
  if (claudes.some((arg) => arg.split('=')[0] === '--setting-sources')) throw usage((t) => t.repoOnly.withSettingSources);
}

/** The flags of a launch, or the help or version the arguments ask for before `--`. */
function readLaunchFlags(argv: string[], personaNames: ReadonlySet<string>): LaunchFlags | { action: 'help' | 'version' } {
  const flags: LaunchFlags = { permission: 'yolo', printCmd: false, last: false, list: false, interactive: false, repoOnly: false, passthrough: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i] ?? '';

    if (token === '--') {
      flags.passthrough.push(...argv.slice(i));
      break;
    }
    if (token === '-h' || token === '--help') return { action: 'help' };
    if (token === '--version') return { action: 'version' };

    const used = takeLaunchValue(argv, i, flags, personaNames);
    if (used === undefined) takeLaunchSwitch(token, flags, personaNames);
    else i += used;
  }
  return flags;
}

/** `--lang` or `--pt`, else a REIN_LANG that is not empty, is a language chosen for the answers too. */
function launchLanguage(flag: string | undefined, env: NodeJS.ProcessEnv): Pick<LaunchOptions, 'lang' | 'langChosen'> {
  const chosen = flag ?? (env.REIN_LANG === '' ? undefined : env.REIN_LANG);
  return chosen === undefined ? { lang: DEFAULT_LANG } : { lang: chosen, langChosen: true };
}

function parseCommand(
  argv: string[],
  personaNames: ReadonlySet<string>,
  env: NodeJS.ProcessEnv,
  builtins: ReadonlySet<string>,
  profile: ProfileFlags = {},
): ParsedArgs {
  if (argv.length === 0) return { action: 'interactive' };
  const subcommand = parseSubcommand(argv, profile, personaNames);
  if (subcommand) return subcommand;
  const menuLang = languageOnly(argv);
  if (menuLang) return { action: 'interactive', lang: menuLang };

  const flags = readLaunchFlags(argv, personaNames);
  if ('action' in flags) return flags;
  const { persona, permission, printCmd, last, passthrough, repoOnly } = flags;
  const language = launchLanguage(flags.lang, env);
  if (flags.list) return { action: 'list', lang: language.lang };
  refuseRepoOnly(flags);
  if (flags.interactive) return { action: 'interactive', ...(flags.lang ? { lang: flags.lang } : {}) };
  if (!persona) refuseMistyped({ words: passthrough, argv, flags, profile }, personaNames, builtins);
  if (last && !persona) throw usage((t) => t.commandErrors.lastNeedsPersona);

  const joined = joinedPrompt(passthrough);
  const cut = cutShort(joined, profile, flags.lang);
  return {
    action: 'launch',
    printCmd,
    last,
    modeTyped: flags.modeTyped,
    options: { persona, ...language, permission, session: 'new', passthrough: joined, ...(repoOnly ? { repoOnly } : {}) },
    // The arguments to give rein for the whole of the request to arrive.
    ...(cut ? { cut: cut.args ? { first: cut.first, args: [...typedOptions(flags, profile), ...cut.args] } : cut } : {}),
  };
}

/** What `rein help` takes for everything. */
const HELP_ALL = 'all';

/** The commands of rein with their subcommands, for a word that is almost one of them. */
export const COMMANDS: Readonly<Record<string, readonly string[]>> = {
  team: ['add', 'attach', 'status', 'stop', 'resume', 'remove', 'refresh', 'list', 'prune', 'sweep', 'edit', 'set', 'help', 'tell', 'copy', 'quota', 'calls'],
  context: ['status', 'new', 'review', 'edit', 'promote', 'link', 'decline'],
  persona: ['new', 'copy'],
  profile: ['list', 'add', 'edit', 'key', 'remove', 'use', 'import', 'test'],
  project: ['store'],
  read: [],
  report: [],
  log: ['on', 'off', 'status'],
  secret: ['list', 'add', 'run', 'on', 'off'],
  bring: ['add', 'remove'],
  memory: ['status', 'curate', 'undo', 'install', 'uninstall'],
  note: [],
  opencode: ['login', 'logout', 'allow'],
  setup: ['facts', 'save', 'show'],
  mcp: ['config'],
};
/** The commands a mistyped word may stand for. Not `setup`: a skill types it, and `rein step` is a prompt. Nor `log`: too short. */
const GUESSED: readonly string[] = Object.keys(COMMANDS).filter((name) => name !== 'setup' && name !== 'log');

/**
 * What claude runs as a command of its own when it is the first word, after the flag rein puts ahead of it (Claude Code
 * 2.1.358). With `-p` it runs none. A command that claude adds goes here, or its words are sent as a request.
 */
const CLAUDE_COMMANDS: ReadonlySet<string> = new Set([
  'accept-program', 'agents', 'auth', 'auto-mode', 'doctor', 'gateway', 'import', 'install', 'mcp', 'plugin', 'plugins',
  'project', 'purge', 'rc', 'remote-control', 'setup-token', 'ultrareview', 'update', 'upgrade',
]);

/**
 * The arguments for claude, with the words of a request joined: claude takes one argument as the prompt and drops the rest.
 * Everything after `--` is the request. With no `--`, the words are one where only flags that take no value stand before them.
 */
function joinedPrompt(args: string[]): string[] {
  const dashes = args.indexOf('--');
  const start = dashes === -1 ? args.findIndex((arg) => !CLAUDE_FLAGS_WITHOUT_VALUE.has(arg)) : dashes + 1;
  const words = args.slice(start);
  if (start === -1 || words.length < 2) return args;
  if (dashes === -1) {
    const print = args.slice(0, start).some((flag) => flag === '-p' || flag === '--print');
    if (words.some((word) => word.startsWith('-')) || (!print && CLAUDE_COMMANDS.has(words[0]!))) return args;
  }
  return [...args.slice(0, start), words.join(' ')];
}

/** How many arguments after `args[at]`, an option, are its values; undefined where rein cannot tell. */
function valuesOf(args: readonly string[], at: number): number | undefined {
  const arg = args[at]!;
  if (CLAUDE_FLAGS_WITHOUT_VALUE.has(arg) || CLAUDE_OTHER_SWITCHES.has(arg)) return 0;
  const [name, joined] = splitOption(arg);
  if (CLAUDE_TAKES_ONE.has(name)) return joined === undefined ? 1 : 0;
  if (!CLAUDE_TAKES_MANY.has(name) || joined !== undefined) return undefined;
  const next = args.findIndex((other, i) => i > at && other.startsWith('-'));
  return (next === -1 ? args.length : next) - at - 1;
}

/** Where the arguments that are no option and no value of one are; undefined where rein cannot tell. */
function plainWords(args: readonly string[]): number[] | undefined {
  const words: number[] = [];
  for (let i = 0; i < args.length; i++) {
    if (!args[i]!.startsWith('-')) {
      words.push(i);
      continue;
    }
    const values = valuesOf(args, i);
    if (values === undefined) return undefined;
    i += values;
  }
  return words;
}

/** The options of claude whose value is free text or an address, and either may hold a key. */
const KEY_VALUES: ReadonlySet<string> = new Set(['--append-system-prompt', '--plugin-url', '--system-prompt']);

/** A value given to a name that says it is a secret: `API_KEY=…`, `--token=…`, `pwd=…`, `api_key: …`. */
const NAMED_SECRET = /(?:key|token|secret|pass|pwd|auth)[\w-]*(?:=.|:(?:\s*\S|$))/i;

/** A long run of letters and digits that is no file name, which is what a key of a form rein does not know looks like. */
const longToken = (part: string): boolean =>
  part.length >= 32 && /^[\w.+-]+$/.test(part) && /[a-z]/i.test(part) && /\d/.test(part) && !/\.[a-z]{1,5}$/i.test(part);

/**
 * Whether a message that repeats `args` could write a key to the error output: by such an option, inline JSON, an address
 * with a user or a query, a key of a known form, a named secret or a long token.
 */
const mayHoldKey = (args: readonly string[]): boolean =>
  args.some(
    (arg) =>
      KEY_VALUES.has(splitOption(arg)[0]) ||
      arg.includes('{') ||
      (arg.includes('://') && (arg.includes('@') || arg.includes('?'))) ||
      KEYS.some((key) => key.test(arg)) ||
      NAMED_SECRET.test(arg) ||
      arg.split(/[\s=:,'"/\\;~()<>|&?#@]+/).some(longToken),
  );

/** The flags that set the permission mode, rein's and claude's, and whether the value is the next argument. */
const MODE_FLAGS = new Map([['--safe', false], ['--dangerously-skip-permissions', false], ['--mode', true], ['--permission-mode', true]]);

/** `options` without the flags of `MODE_FLAGS` and their values. */
function withoutMode(options: readonly string[]): string[] {
  const kept: string[] = [];
  let isValue = false;
  for (const arg of options) {
    const [flag, joined] = splitOption(arg);
    const takesValue = MODE_FLAGS.get(flag);
    if (!isValue && takesValue === undefined) kept.push(arg);
    isValue = !isValue && takesValue === true && joined === undefined;
  }
  return kept;
}

/**
 * The start as it was typed, `argv`, changed so that it can be pasted after rein refused it: with `add` in place of every flag
 * that sets the permission mode, or without rein's `drop`. Undefined where the line may hold a key or has `--settings`, whose
 * value a printed command hides, and where there is no `drop` to take out.
 */
export function typedAgain(argv: readonly string[], { add, drop }: { add?: readonly string[]; drop?: string }): string[] | undefined {
  const dashes = argv.indexOf('--');
  const end = dashes === -1 ? argv.length : dashes;
  const options = argv.slice(0, end);
  if (mayHoldKey(argv) || options.some((arg) => splitOption(arg)[0] === '--settings')) return undefined;
  if (drop !== undefined && !options.includes(drop)) return undefined;
  return [...(add ?? []), ...(add ? withoutMode(options) : options).filter((arg) => arg !== drop), ...argv.slice(end)];
}

/** Whether what is typed after `rein` may hold a key, with the values of `--profile` and `--lang`, which a line writes back. */
const typedKey = (args: readonly string[], { name }: ProfileFlags, lang: string | undefined): boolean =>
  mayHoldKey([...args, name ?? '', lang ?? '']);

/** Whether `words` go on past the profile's name of `profile key`, where what follows is a key whatever it looks like. */
const pastProfileName = ([command = '', sub, , value]: readonly string[]): boolean =>
  sub === 'key' && value !== undefined && (command === 'profile' || nearCommand(command, ['profile']) !== undefined);

/**
 * The word claude takes of a request that is left in several arguments, and the arguments with those quoted as one. Neither
 * is given where no line can show them: one would hold what may be a key, or hide a value and so not run when pasted.
 */
export interface CutShort {
  first?: string;
  args?: string[];
}

/**
 * What claude would read only the start of. Nothing is said where rein cannot tell the words of a request from the values of
 * an option: a quiet miss is better than a wrong warning.
 */
function cutShort(args: readonly string[], profile: ProfileFlags, lang: string | undefined): CutShort | undefined {
  if (args.includes('--')) return undefined;
  const words = plainWords(args) ?? [];
  const [start] = words;
  // Words apart from each other are not one request to quote.
  if (start === undefined || words.length < 2 || words.at(-1)! - start !== words.length - 1) return undefined;
  const first = args[start]!;
  if (!args.some((arg) => arg === '-p' || arg === '--print') && CLAUDE_COMMANDS.has(first)) return undefined;
  // A printed command hides the value of `--settings`.
  if (typedKey(args, profile, lang) || args.some((arg) => splitOption(arg)[0] === '--settings')) return {};
  const end = start + words.length;
  return { first: plain(first), args: [...args.slice(0, start), args.slice(start, end).join(' '), ...args.slice(end)] };
}

/** What a message needs of a launch to suggest a command for it: the line typed, and what rein read of it. */
interface Typed {
  words: readonly string[];
  argv: readonly string[];
  flags: Pick<LaunchFlags, 'lang' | 'permission'> & Partial<Pick<LaunchFlags, 'printCmd' | 'repoOnly' | 'persona' | 'last'>>;
  profile: ProfileFlags;
}

/** `args` as a message gives them after `rein`, to paste into a shell. */
const pasted = (args: readonly string[]): string => args.map(shellQuote).join(' ');

function languageFlags(lang: string | undefined): string[] {
  if (lang === undefined) return [];
  return lang === 'pt-BR' ? ['--pt'] : ['--lang', lang];
}

/** The language flags of a line that is shown though the line typed may hold a key: none where the language itself may. */
const shownLanguageFlags = (lang: string | undefined): string[] => (mayHoldKey([lang ?? '']) ? [] : languageFlags(lang));

function permissionFlags(permission: LaunchOptions['permission']): string[] {
  if (permission === 'yolo') return [];
  return permission === 'default' ? ['--safe'] : ['--mode', permission];
}

function profileFlags({ name, noEnv }: ProfileFlags): string[] {
  return [...(name === undefined ? [] : ['--profile', name]), ...(noEnv ? ['--no-env'] : [])];
}

/** claude's `--permission-mode` and its value apart from the words, up to any `--`: a suggested line keeps it an option. */
function splitPermissionMode(words: readonly string[]): { mode: string[]; rest: string[] } {
  const dashes = words.indexOf('--');
  const end = dashes === -1 ? words.length : dashes;
  const mode: string[] = [];
  const rest: string[] = [];
  let value = false;
  words.forEach((word, i) => {
    const taken = value || (i < end && (word === '--permission-mode' || word.startsWith('--permission-mode=')));
    value = !value && i < end && word === '--permission-mode';
    (taken ? mode : rest).push(word);
  });
  return { mode, rest };
}

/** rein's options that were read of a launch, written again for a line that runs it. */
function typedOptions(flags: Typed['flags'], profile: ProfileFlags): string[] {
  return [
    ...languageFlags(flags.lang),
    ...permissionFlags(flags.permission),
    ...(flags.repoOnly ? ['--repo-only'] : []),
    ...(flags.printCmd ? ['--print-cmd'] : []),
    ...(flags.persona === undefined ? [] : [`--${flags.persona}`]),
    ...(flags.last ? ['--last'] : []),
    ...profileFlags(profile),
  ];
}

/**
 * What follows `rein` in the line that sends `words` to claude as the request, with the options that were typed, so that
 * pasting it asks for permission where the person asked for it.
 */
function requestLine(words: readonly string[], flags: Typed['flags'], profile: ProfileFlags): string {
  const { mode, rest } = splitPermissionMode(words);
  return pasted([...typedOptions(flags, profile), ...mode, '--', rest.join(' ')]);
}

/** The commands that take a permission flag of their own, after their words. */
const OWN_PERMISSION: ReadonlySet<string> = new Set(['context new', 'persona new', 'persona copy']);

/** The commands that start sessions in the mode saved with a team, so they take no permission flag. */
const TEAM_MODE: ReadonlySet<string> = new Set(['team add', 'team resume', 'team refresh']);

/** What follows `rein` in the line that runs the command `meant`, with the typed options that it takes. */
function commandLine(meant: string, { words, flags }: Typed): string {
  // claude's `--permission-mode` typed among the words is said in rein's own form, which these commands read.
  const claudes = splitPermissionMode(words).mode.join('=').split('=').at(-1);
  const permission = claudes ? ['--mode', shellQuote(claudes)] : permissionFlags(flags.permission);
  return [...shownLanguageFlags(flags.lang).map(shellQuote), meant, ...(OWN_PERMISSION.has(meant) ? permission : [])].join(' ');
}

/** The line that sends the words to claude; undefined where the line typed may hold a key, and no word of it is written again. */
const sayable = ({ words, argv, flags, profile }: Typed): string | undefined =>
  typedKey(argv, profile, flags.lang) || pastProfileName(words) ? undefined : requestLine(words, flags, profile);

/** The refusal of `given`, which names `meant`, the command as `line` runs it, and `said`, which sends the words to claude. */
function notCommand(given: string, meant: string, line: string, said: string | undefined, { words, flags }: Typed): LocalizedError {
  // Where a mode was typed and the line cannot hold it, the message says so: the line may ask for less than the person did.
  const saved = TEAM_MODE.has(meant) && (flags.permission !== 'yolo' || splitPermissionMode(words).mode.length > 0);
  // A start takes the mode only with the team's name, which the line does not know.
  const start = meant === 'team' ? permissionFlags(flags.permission).join(' ') : '';
  return new LocalizedError(`"${given}" is not a command of rein.`, (t) => {
    let note = '';
    if (saved) note = ` ${t.mistyped.teamMode}`;
    else if (start) note = ` ${t.mistyped.startMode(start)}`;
    return said === undefined ? t.mistyped.commandNoLine(given, line, note) : t.mistyped.command(given, line, said, note);
  });
}

/**
 * Stops at a persona flag with a slip (`--developr`), at a word of `rein team` typed without `team`, and at such a word
 * alone with a slip of its own (`staus`).
 */
function refuseSlip(typed: Typed, personaNames: ReadonlySet<string>, builtins: ReadonlySet<string>): void {
  const { words } = typed;
  const [word, ...after] = words;
  // Built-in names only, checked against the flags of claude: a persona of the user's could be one letter from `--model`.
  // Short names are too close to them as well.
  const long = [...builtins].filter((name) => name.length > 4);
  for (const flag of words.slice(0, words.includes('--') ? words.indexOf('--') : words.length)) {
    const meant = flag.startsWith('--') ? nearCommand(flag.slice(2), long) : undefined;
    if (meant === undefined) continue;
    const line = pasted([...profileFlags(typed.profile), ...typed.argv.map((arg) => (arg === flag ? `--${meant}` : arg))]);
    const unshown = typedKey(typed.argv, typed.profile, typed.flags.lang);
    throw new LocalizedError(`"${flag}" is not an option of rein.`, (t) => (unshown ? t.mistyped.flagNoLine(flag, `--${meant}`) : t.mistyped.flag(flag, line)));
  }
  if (word === undefined || word === 'help' || !readsAsArguments(after, personaNames)) return;
  const said = sayable(typed);
  const command = (meant: string) => notCommand(word, meant, commandLine(meant, typed), said, typed);
  const menu = () => new LocalizedError(`"${word}" is not a command of rein.`, (t) => (said === undefined ? t.mistyped.menuNoLine(word) : t.mistyped.menu(word, said)));
  if (word === 'menu') throw menu();
  const subcommands = COMMANDS.team!.filter((name) => name !== 'help');
  const teamWords = said === undefined ? [word] : words;
  if (subcommands.includes(word)) throw notCommand(word, `team ${word}`, pasted([...shownLanguageFlags(typed.flags.lang), 'team', ...teamWords]), said, typed);
  // A word of its own, not a slip of a command: `rein nots` is near `note`, which the caller tells.
  const meant = after.length || nearCommand(word, GUESSED) !== undefined ? undefined : slippedWord(word, [...subcommands, 'menu']);
  if (meant === 'menu') throw menu();
  if (meant !== undefined) throw command(`team ${meant}`);
}

/**
 * Stops at a word that is almost a command, alone or before a subcommand of it, which would open claude with it as the prompt.
 * Any other words after it are a prompt, and so is what comes after `--`.
 */
function refuseMistyped(typed: Typed, personaNames: ReadonlySet<string>, builtins: ReadonlySet<string>): void {
  refuseSlip(typed, personaNames, builtins);
  const { words } = typed;
  const [word, next] = words;
  const refuse = (given: string, meant: string) => notCommand(given, meant, commandLine(meant, typed), sayable(typed), typed);
  // `help` is no key of `COMMANDS`: after a flag it is refused where the word after it names a command, as `team stop` is.
  if (word === 'help' && (next === undefined || namedHelp([next], {}))) {
    const given = next === undefined ? word : `${word} ${next}`;
    throw refuse(given, given);
  }
  const command = word === undefined ? undefined : nearCommand(word, GUESSED);
  if (command === undefined || (next !== undefined && !COMMANDS[command]!.includes(next))) return;
  if (next === undefined) throw refuse(word!, command);
  throw refuse(`${word} ${next}`, `${command} ${next}`);
}

export function unknownPersona(name: string, personaNames: ReadonlySet<string>): UsageError {
  const known = [...personaNames].join(', ');
  return usage((t) => t.commandErrors.unknownPersona(name, known || t.commandErrors.noPersona));
}

/** What `parseArgs` gives for one command. */
export type ActionOf<A extends ReturnType<typeof parseArgs>['action']> = Extract<ReturnType<typeof parseArgs>, { action: A }>;
