import { languageOnly, takeValue } from '../args.js';
import { LocalizedError, UsageError } from '../errors.js';
import { parseWindow } from '../command.js';
import { isValidName, RESERVED_TEAM_NAMES } from './definition.js';
import { MENU_TEXTS } from '../menu-texts.js';
import { parseModelCalls, ModelCallsError, type ModelCallsOptions } from '../shared/model-calls.js';
import { applyQuotaChange, QuotaError, type QuotaChange, type QuotaOptions } from '../shared/quota.js';
import { parseProfiles, type ProfileFiles, type ProfileFlags } from './profiles.js';
import type { ResumeNote } from './member.js';
import { quotaChange, type QuotaFlags } from './quota-flags.js';
import { isPermissionMode, isTier, PERMISSION_MODES, type PermissionMode, type Tier } from '../options.js';

export interface StartArgs {
  kind: 'start';
  team?: string;
  members?: string[];
  lang?: string;
  model?: string;
  effort?: string;
  /** `--tier`: the team's cost tier. */
  tier?: Tier;
  /** `--autocompact`: the window of every session that sets none of its own. */
  autocompact?: string;
  permission?: PermissionMode;
  /** Team name for the run id of an ad hoc team (default `team`). */
  name?: string;
  save?: string;
  /** `--project`: save in the project's `.rein/teams`, even where that is not the default. */
  project: boolean;
  /** `--user`: save in the user's folder, even where the project's is the default. */
  user: boolean;
  printCmd: boolean;
  /** `--dynamic`: the lead recruits and removes members within these limits. */
  dynamic: boolean;
  max?: number;
  allow?: string[];
  recruitModel?: string;
  recruitEffort?: string;
  /** `--recruit-autocompact`: the window of recruits that set none of their own. */
  recruitAutocompact?: string;
  /** `--no-worktrees`: the members share the folder (ADR 0005, section 8). */
  noWorktrees?: boolean;
  /** `--profile <name>`, `--no-env` and `--profiles persona=a,member=b`: the `.env` profile of the team and of its members (ADR 0018, item 8). */
  profile?: ProfileFlags;
  /** `--quota`, with `--quota-margins` and `--quota-resume`: the team's quota limit (ADR 0013). */
  quota?: QuotaOptions;
  /** `--max-model-calls`: the model-call limit of a turn (ADR 0014). */
  modelCalls?: ModelCallsOptions;
}

export type TeamArgs =
  /** `lang` is what `--lang`/`--pt` asked for. */
  | { kind: 'menu'; lang?: string }
  | { kind: 'help' }
  | { kind: 'list' }
  | StartArgs
  /** `target` is a persona, or the exact name of a member to bring back; `fresh` is `--new`. */
  | { kind: 'add'; target: string; name?: string; run?: string; autocompact?: string; profile?: string; fresh: boolean; printCmd: boolean }
  | { kind: 'attach'; member: string; run?: string }
  /** `json`: the view of ADR 0020, for scripts. */
  | { kind: 'status'; run?: string; json?: boolean }
  | { kind: 'stop'; run?: string }
  /** `discard`: remove the worktree and branch even with work in them. */
  | { kind: 'remove'; member: string; run?: string; discard: boolean }
  /** `members` empty: every member with a worktree. */
  | { kind: 'sweep'; members: string[]; run?: string }
  /** `tier` and `worktrees`: the change `rein team set` makes, applied as the team comes back. */
  | { kind: 'resume'; run?: string; printCmd: boolean; context: boolean; tier?: Tier; worktrees?: boolean }
  /** Change the tier, the worktrees or the member limit of a saved team (ADR 0010). */
  | { kind: 'edit'; team: string; tier?: Tier; worktrees?: boolean; max?: number; project: boolean }
  /** Change the tier, the worktrees or the member limit of a running team (ADR 0010). */
  | { kind: 'set'; run?: string; tier?: Tier; worktrees?: boolean; max?: number }
  /** Show the quota limit of a running team, or change it (ADR 0013). `change` is empty to show. */
  | { kind: 'quota'; run?: string; change: QuotaChange }
  /** Show the model-call limit of a turn, or change it (ADR 0014). `limit` is the text of `--max-model-calls`, absent to show. */
  | { kind: 'calls'; run?: string; limit?: string }
  /** `members` is empty with `all`. */
  | { kind: 'refresh'; members: string[]; all: boolean; force: boolean; run?: string }
  /** `runs` empty: pick this folder's runs in a terminal. */
  | { kind: 'prune'; runs: string[]; all: boolean; yes: boolean; dryRun: boolean; discard: boolean }
  /**
   * Internal. `revived`: brought back by `rein team add`; `removedAt` is when it had been removed.
   * `refreshed`: restarted by `rein team refresh`.
   */
  | { kind: 'member'; run: string; member: string; revived: boolean; removedAt?: string; refreshed?: boolean; files?: ProfileFiles }
  /** Internal: what the lead's tmux session runs (ADR 0027). */
  | { kind: 'lead-session'; run: string; first: boolean; note?: ResumeNote; files?: ProfileFiles }
  /** The text is not an argument: it comes from standard input (ADR 0021). */
  | { kind: 'tell'; to: string }
  /** A copy of what is in no commit of the folder (ADR 0023, section 3a); with `delete`, its copies. */
  | { kind: 'copy'; delete: boolean; time?: string; all?: boolean; run?: string };

/**
 * Reads `--run <id>`, `--name <n>`, the boolean `switches` and the `valued` options allowed and at
 * most `max` positionals; rejects anything else.
 */
function readSimple(
  argv: string[],
  max: number,
  usage: string,
  switches: string[] = [],
  valued: string[] = [],
): { positionals: string[]; run?: string; name?: string; on: Set<string>; values: Map<string, string> } {
  const positionals: string[] = [];
  let run: string | undefined;
  let name: string | undefined;
  const on = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    const option = valued.find((flag) => token === flag || token.startsWith(`${flag}=`));
    if (switches.includes(token)) {
      on.add(token);
    } else if (option) {
      const { value, used } = takeValue(argv, i, option);
      values.set(option, value);
      i += used;
    } else if (token === '--run' || token.startsWith('--run=')) {
      const { value, used } = takeValue(argv, i, '--run');
      run = value;
      i += used;
    } else if (token === '--name' || token.startsWith('--name=')) {
      const { value, used } = takeValue(argv, i, '--name');
      name = value;
      i += used;
    } else if (token.startsWith('-')) {
      throw new UsageError(`Unknown option ${token}. Usage: ${usage}`);
    } else {
      positionals.push(token);
    }
  }
  if (positionals.length > max) throw new UsageError(`Too many arguments. Usage: ${usage}`);
  return { positionals, run, name, on, values };
}

/** The arguments of `rein team lead-session`, which rein itself writes (`leadCommand`). */
function parseLeadSession(argv: string[]): Extract<TeamArgs, { kind: 'lead-session' }> {
  const usage = 'Usage: rein team lead-session <run> [--files <root> <user-file>] [--first] [--resumed <iso> [--restarted <names>] [--fresh <names>]] (internal)';
  const [run, ...rest] = argv;
  if (!run) throw new UsageError(usage);
  let files: ProfileFiles | undefined;
  if (rest[0] === '--files') {
    const [, root, userFile] = rest.splice(0, 3);
    if (!root || !userFile) throw new UsageError(usage);
    files = { root, userFile };
  }
  const { on, values } = readSimple(rest, 0, usage, ['--first'], ['--resumed', '--restarted', '--fresh']);
  let note: ResumeNote | undefined;
  const resumed = values.get('--resumed');
  if (resumed !== undefined) {
    const at = new Date(resumed);
    if (Number.isNaN(at.getTime())) throw new UsageError(usage);
    note = { at, restarted: names(values.get('--restarted') ?? ''), fresh: names(values.get('--fresh') ?? '') };
  }
  return { kind: 'lead-session', run, first: on.has('--first'), ...(note ? { note } : {}), ...(files ? { files } : {}) };
}

/** `--max`: the member limit of a dynamic team, as a start, `edit` and `set` take it. */
function parseMax(text: string): number {
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) throw new UsageError(`--max must be a whole number of at least 1, not "${text}".`);
  return Number(text);
}

/** The settings `rein team edit` and `set` change (ADR 0010); at least one. `resume` takes no `--max`. */
function readChange(on: Set<string>, values: Map<string, string>, usage: string, optional = false): { tier?: Tier; worktrees?: boolean; max?: number } {
  const tier = values.get('--tier');
  if (tier !== undefined && !isTier(tier)) throw new UsageError(MENU_TEXTS.en.problems.badTier(tier));
  if (on.has('--worktrees') && on.has('--no-worktrees')) throw new UsageError(`Pass --worktrees or --no-worktrees, not both. Usage: ${usage}`);
  let worktrees: boolean | undefined;
  if (on.has('--worktrees')) worktrees = true;
  else if (on.has('--no-worktrees')) worktrees = false;
  const max = values.has('--max') ? parseMax(values.get('--max')!) : undefined;
  if (!optional && tier === undefined && worktrees === undefined && max === undefined) {
    throw new LocalizedError(MENU_TEXTS.en.change.nothing(usage), (texts) => texts.change.nothing(usage));
  }
  return { ...(tier !== undefined ? { tier } : {}), ...(worktrees !== undefined ? { worktrees } : {}), ...(max !== undefined ? { max } : {}) };
}

/** The names of a list, separated by commas, or by spaces: PowerShell hands on an unquoted `a,b` as `a b`. */
const names = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

/** Parses the arguments after `rein team`. */
export function parseTeamArgs(argv: string[], env: NodeJS.ProcessEnv = process.env, lang?: string): TeamArgs {
  const [first, ...rest] = argv;
  if (first === undefined) return { kind: 'menu', ...(lang !== undefined ? { lang } : {}) };
  const menuLang = languageOnly(argv);
  if (menuLang) return { kind: 'menu', lang: menuLang };
  if (first === '-h' || first === '--help' || first === 'help') return { kind: 'help' };

  switch (first) {
    case 'lead-session':
      return parseLeadSession(rest);
    case 'list':
      readSimple(rest, 0, 'rein team list');
      return { kind: 'list' };
    case 'add': {
      const usage = 'rein team add <persona|member> [--new] [--name <member>] [--profile <name>] [--autocompact <window>] [--run <run>] [--print-cmd]';
      const { positionals, run, name, on, values } = readSimple(rest, 1, usage, ['--new', '--print-cmd'], ['--autocompact', '--profile']);
      if (!positionals[0]) throw new UsageError(`Which persona? Usage: ${usage}`);
      const window = values.get('--autocompact');
      const autocompact = window === undefined ? undefined : parseWindow(window, 'for --autocompact');
      const profile = values.get('--profile');
      return { kind: 'add', target: positionals[0], name, run, autocompact, ...(profile !== undefined ? { profile } : {}), fresh: on.has('--new'), printCmd: on.has('--print-cmd') };
    }
    case 'attach': {
      const usage = 'rein team attach <member> [--run <run>]';
      const { positionals, run } = readSimple(rest, 1, usage);
      if (!positionals[0]) throw new UsageError(`Which member? Usage: ${usage}`);
      return { kind: 'attach', member: positionals[0], run };
    }
    case 'remove': {
      const usage = 'rein team remove <member> [--discard] [--run <run>]';
      const { positionals, run, on } = readSimple(rest, 1, usage, ['--discard']);
      if (!positionals[0]) throw new UsageError(`Which member? Usage: ${usage}`);
      return { kind: 'remove', member: positionals[0], run, discard: on.has('--discard') };
    }
    case 'sweep': {
      const { positionals, run } = readSimple(rest, Infinity, 'rein team sweep [<member>...] [--run <run>]');
      return { kind: 'sweep', members: positionals, run };
    }
    case 'status': {
      const { positionals, run, on } = readSimple(rest, 1, 'rein team status [<run>] [--json]', ['--json']);
      return { kind: first, run: run ?? positionals[0], ...(on.has('--json') ? { json: true } : {}) };
    }
    case 'stop': {
      const { positionals, run } = readSimple(rest, 1, `rein team ${first} [<run>]`);
      return { kind: first, run: run ?? positionals[0] };
    }
    case 'resume': {
      const usage = 'rein team resume [<run>] [--print-cmd] [--context] [--tier <t>] [--worktrees | --no-worktrees]';
      const { positionals, run, on, values } = readSimple(rest, 1, usage, ['--print-cmd', '--context', '--worktrees', '--no-worktrees'], ['--tier']);
      if (on.has('--context') && on.has('--print-cmd')) throw new LocalizedError(MENU_TEXTS.en.contextOffer.withPrint, (texts) => texts.contextOffer.withPrint);
      return { kind: 'resume', run: run ?? positionals[0], printCmd: on.has('--print-cmd'), context: on.has('--context'), ...readChange(on, values, usage, true) };
    }
    case 'refresh': {
      const usage = 'rein team refresh <member>... | --all [--force] [--run <run>]';
      const { positionals, run, on } = readSimple(rest, Infinity, usage, ['--all', '--force']);
      if (positionals.length && on.has('--all')) throw new UsageError(`Name members or pass --all, not both. Usage: ${usage}`);
      if (!positionals.length && !on.has('--all')) throw new UsageError(`Which member? Usage: ${usage}`);
      return { kind: 'refresh', members: positionals, all: on.has('--all'), force: on.has('--force'), run };
    }
    case 'edit': {
      const usage = 'rein team edit <team> [--tier <t>] [--worktrees | --no-worktrees] [--max <n>] [--project]';
      const { positionals, on, values } = readSimple(rest, 1, usage, ['--worktrees', '--no-worktrees', '--project'], ['--tier', '--max']);
      if (!positionals[0]) throw new UsageError(`Which team? Usage: ${usage}`);
      return { kind: 'edit', team: positionals[0], project: on.has('--project'), ...readChange(on, values, usage) };
    }
    case 'quota': {
      const usage = 'rein team quota [<run>] [--limit <5h=70,7d=50>] [--margins <10,5,2>]... [--resume auto|manual] [--max-resumes <n>] [--max-wait-hours <n>] [--off] [--continue]';
      // --margins may come once per window, which `readSimple` (one value per option) cannot hold.
      const margins: string[] = [];
      const others: string[] = [];
      for (let i = 0; i < rest.length; i++) {
        const token = rest[i]!;
        if (token === '--margins' || token.startsWith('--margins=')) {
          const { value, used } = takeValue(rest, i, '--margins');
          margins.push(value);
          i += used;
        } else others.push(token);
      }
      const { positionals, run, on, values } = readSimple(others, 1, usage, ['--off', '--continue'], ['--limit', '--resume', '--max-resumes', '--max-wait-hours']);
      const flags: QuotaFlags = {
        margins,
        ...(values.has('--limit') ? { limit: values.get('--limit') } : {}),
        ...(values.has('--resume') ? { resume: values.get('--resume') } : {}),
        ...(values.has('--max-resumes') ? { maxResumes: values.get('--max-resumes') } : {}),
        ...(values.has('--max-wait-hours') ? { maxWaitHours: values.get('--max-wait-hours') } : {}),
        ...(on.has('--off') ? { off: true } : {}),
        ...(on.has('--continue') ? { continue: true } : {}),
      };
      return { kind: 'quota', run: positionals[0] ?? run, change: quotaChange(flags, true) };
    }
    case 'calls': {
      const usage = 'rein team calls [<run>] [--max-model-calls warn=100,stop=200 | off]';
      const { positionals, run, values } = readSimple(rest, 1, usage, [], ['--max-model-calls']);
      return { kind: 'calls', run: positionals[0] ?? run, ...(values.has('--max-model-calls') ? { limit: values.get('--max-model-calls') } : {}) };
    }
    case 'set': {
      const usage = 'rein team set [--run <run>] [--tier <t>] [--worktrees | --no-worktrees] [--max <n>]';
      const { run, on, values } = readSimple(rest, 0, usage, ['--worktrees', '--no-worktrees'], ['--tier', '--max']);
      return { kind: 'set', run, ...readChange(on, values, usage) };
    }
    case 'prune': {
      const usage = 'rein team prune [<run>... | --all] [--yes] [--dry-run] [--discard]';
      const { positionals, run, on } = readSimple(rest, Infinity, usage, ['--all', '--yes', '--dry-run', '--discard']);
      const runs = run ? [...positionals, run] : positionals;
      if (runs.length && on.has('--all')) throw new UsageError(`Name runs or pass --all, not both. Usage: ${usage}`);
      return { kind: 'prune', runs, all: on.has('--all'), yes: on.has('--yes'), dryRun: on.has('--dry-run'), discard: on.has('--discard') };
    }
    case 'tell': {
      const [to, ...extra] = rest;
      // Never an argument: a shell could run part of a text on the way to it (ADR 0020, section 6).
      if (!to || to.startsWith('-') || extra.length) throw new UsageError('Usage: rein team tell <member|lead> < <file>. Write the text to a file first: it is never taken from the command line.');
      return { kind: 'tell', to };
    }
    case 'copy': {
      const usage = 'rein team copy [--delete [<date-time> | --all]] [--run <run>]';
      const { positionals, run, on } = readSimple(rest, 1, usage, ['--delete', '--all']);
      const [time] = positionals;
      const all = on.has('--all');
      if ((!on.has('--delete') && (all || time)) || (all && time)) throw new UsageError(`Usage: ${usage}`);
      return { kind: 'copy', delete: on.has('--delete'), ...(time ? { time } : {}), ...(all ? { all } : {}), ...(run ? { run } : {}) };
    }
    case 'member': {
      const [run, member, ...tail] = rest;
      const usage = 'Usage: rein team member <run> <member> [--files <root> <user-file>] [--revived [<iso>] | --refreshed] (internal)';
      if (!run || !member) throw new UsageError(usage);
      // The profile files of the member, from the main checkout: its process reads the profile from them at every start.
      let files: { files: ProfileFiles } | undefined;
      if (tail[0] === '--files') {
        const [, root, userFile] = tail.splice(0, 3);
        if (!root || !userFile) throw new UsageError(usage);
        files = { files: { root, userFile } };
      }
      const [flag, value] = tail;
      if (flag === undefined) return { kind: 'member', run, member, revived: false, ...files };
      if (flag === '--refreshed') return { kind: 'member', run, member, revived: false, refreshed: true, ...files };
      if (flag === '--revived') return { kind: 'member', run, member, revived: true, ...(value ? { removedAt: value } : {}), ...files };
      if (flag.startsWith('--revived=')) return { kind: 'member', run, member, revived: true, removedAt: flag.slice('--revived='.length), ...files };
      throw new UsageError(usage);
    }
  }

  const quotaFlags: QuotaFlags = { margins: [] };
  let modelCallsText: string | undefined;
  const start: StartArgs = { kind: 'start', project: false, user: false, printCmd: false, dynamic: false, lang: lang ?? (env.REIN_LANG || undefined) };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    const value = (flag: string): string => {
      const { value: v, used } = takeValue(argv, i, flag);
      i += used;
      return v;
    };
    const is = (flag: string): boolean => token === flag || token.startsWith(`${flag}=`);

    if (is('--members')) {
      start.members = names(value('--members'));
    } else if (is('--lang')) start.lang = value('--lang');
    else if (token === '--pt') start.lang = 'pt-BR';
    else if (is('--model')) start.model = value('--model');
    else if (is('--effort')) start.effort = value('--effort');
    else if (is('--tier')) {
      const tier = value('--tier');
      if (!isTier(tier)) throw new UsageError(MENU_TEXTS.en.problems.badTier(tier));
      start.tier = tier;
    } else if (is('--autocompact')) start.autocompact = parseWindow(value('--autocompact'), 'for --autocompact');
    else if (is('--quota')) quotaFlags.limit = value('--quota');
    else if (is('--quota-margins')) quotaFlags.margins.push(value('--quota-margins'));
    else if (is('--quota-resume')) quotaFlags.resume = value('--quota-resume');
    else if (is('--max-model-calls')) modelCallsText = value('--max-model-calls');
    else if (is('--profile')) start.profile = { ...start.profile, name: value('--profile') };
    else if (token === '--no-env') start.profile = { ...start.profile, noEnv: true };
    else if (is('--profiles')) start.profile = { ...start.profile, members: parseProfiles(value('--profiles'), MENU_TEXTS.en) };
    else if (token === '--safe') start.permission = 'default';
    else if (is('--mode')) {
      const mode = value('--mode');
      if (!isPermissionMode(mode)) throw new UsageError(`--mode must be one of: ${PERMISSION_MODES.join(', ')}.`);
      start.permission = mode;
    } else if (is('--save')) start.save = value('--save');
    else if (is('--name')) start.name = value('--name');
    else if (token === '--project') start.project = true;
    else if (token === '--user') start.user = true;
    else if (token === '--print-cmd') start.printCmd = true;
    else if (token === '--no-worktrees') start.noWorktrees = true;
    else if (token === '--dynamic') start.dynamic = true;
    else if (is('--max')) start.max = parseMax(value('--max'));
    else if (is('--allow')) start.allow = names(value('--allow'));
    else if (is('--recruit-model')) start.recruitModel = value('--recruit-model');
    else if (is('--recruit-effort')) start.recruitEffort = value('--recruit-effort');
    else if (is('--recruit-autocompact')) start.recruitAutocompact = parseWindow(value('--recruit-autocompact'), 'for --recruit-autocompact');
    else if (token.startsWith('-')) throw new UsageError(`Unknown option ${token}. See rein team --help.`);
    else if (!start.team) start.team = token;
    else throw new UsageError(`Unexpected argument "${token}". See rein team --help.`);
  }

  if (quotaFlags.limit !== undefined) {
    try {
      start.quota = applyQuotaChange(undefined, quotaChange(quotaFlags, false));
    } catch (err) {
      if (err instanceof QuotaError) throw new UsageError(err.message);
      throw err;
    }
  } else if (quotaFlags.margins.length || quotaFlags.resume !== undefined) {
    throw new UsageError('--quota-margins and --quota-resume only apply together with --quota.');
  }
  if (modelCallsText !== undefined) {
    try {
      start.modelCalls = parseModelCalls(modelCallsText, undefined);
    } catch (err) {
      if (err instanceof ModelCallsError) throw new UsageError(err.message);
      throw err;
    }
  }
  if (!start.dynamic) {
    const ofDynamic: Array<[string, boolean]> = [
      ['--max', start.max !== undefined],
      ['--allow', Boolean(start.allow)],
      ['--recruit-model', Boolean(start.recruitModel)],
      ['--recruit-effort', Boolean(start.recruitEffort)],
      ['--recruit-autocompact', Boolean(start.recruitAutocompact)],
    ];
    const flag = ofDynamic.find(([, given]) => given)?.[0];
    if (flag) throw new UsageError(`${flag} only applies together with --dynamic.`);
  }
  if (!start.team && !start.members && !start.dynamic) {
    throw new UsageError('Name a saved team, or pass --members or --dynamic. See rein team --help.');
  }
  if (start.team && start.members) {
    throw new UsageError('Use either a saved team name or --members, not both.');
  }
  if (start.name && (!isValidName(start.name) || RESERVED_TEAM_NAMES.has(start.name))) {
    throw new UsageError(`Invalid team name "${start.name}": use lowercase letters, digits and hyphens, not a subcommand.`);
  }
  for (const flag of ['project', 'user'] as const) {
    if (start[flag] && !start.save) throw new UsageError(`--${flag} only applies together with --save <name>.`);
  }
  if (start.project && start.user) throw new UsageError('Use either --project or --user, not both.');
  return start;
}
