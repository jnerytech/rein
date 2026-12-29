import { languageOnly, takeValue } from '../args.js';
import { LocalizedError, UsageError } from '../errors.js';
import { parseWindow } from '../command.js';
import { plain } from '../fs-util.js';
import { programModelFault } from '../shared/agent-state.js';
import { EFFORT_NAME } from '../shared/hub-status.js';
import type { ProgramChoice } from './program.js';
import { isValidName, RESERVED_TEAM_NAMES } from './definition.js';
import { MENU_TEXTS } from '../menu-texts.js';
import { parseModelCalls, ModelCallsError, type ModelCallsOptions } from '../shared/model-calls.js';
import { applyQuotaChange, refuseIdleMargins, QuotaError, type QuotaChange, type QuotaOptions } from '../shared/quota.js';
import { parseProfiles, type ProfileFiles, type ProfileFlags } from './profiles.js';
import type { ResumeNote } from './member.js';
import { quotaChange, type QuotaFlags } from './quota-flags.js';
import { isPermissionMode, isTier, PERMISSION_MODES, type PermissionMode, type Tier } from '../options.js';
import { usage as badUsage } from '../say.js';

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
  /** Team name for the run id of an ad hoc team (default: a random one). */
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
  /** `--with-my-setup`: the team's sessions have the person's own setup (ADR 0036, section 2). */
  withMySetup?: boolean;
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
  /** `command`: the subcommand whose help was asked for; the whole help without it. */
  | { kind: 'help'; command?: string }
  | { kind: 'list' }
  | StartArgs
  /** `target` is a persona, or the exact name of a member to bring back; `fresh` is `--new`. */
  | { kind: 'add'; target: string; name?: string; run?: string; autocompact?: string; profile?: string; program?: ProgramChoice; fresh: boolean; printCmd: boolean }
  /** With no `member`, the lead. */
  | { kind: 'attach'; member?: string; run?: string }
  /** `json`: the view of ADR 0020, for scripts. */
  | { kind: 'status'; run?: string; json?: boolean }
  | { kind: 'stop'; run?: string }
  /** `discard`: remove the worktree and branch even with work in them. */
  | { kind: 'remove'; member: string; run?: string; discard: boolean }
  /** `members` empty: every member with a worktree. */
  | { kind: 'sweep'; members: string[]; run?: string }
  /** `tier` and `worktrees`: the change `rein team set` makes, applied as the team comes back. `withMySetup`: see `decideAtResume`. */
  | { kind: 'resume'; run?: string; printCmd: boolean; context: boolean; withMySetup?: boolean; tier?: Tier; worktrees?: boolean }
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
/** `add --program`: the model is rein's to ask for, since without one opencode picks a hosted model and sends it the prompt. */
function readProgram(values: ReadonlyMap<string, string>, usage: string): ProgramChoice | undefined {
  const [program, model, effort] = [values.get('--program'), values.get('--model'), values.get('--effort')];
  if (program === undefined) {
    if (model === undefined && effort === undefined) return undefined;
    throw badUsage((t) => t.commandErrors.programOnly(usage));
  }
  if (program !== 'opencode') throw badUsage((t) => t.commandErrors.programTakes(usage));
  if (model === undefined) throw badUsage((t) => t.commandErrors.programNeedsModel(usage));
  const fault = programModelFault(model);
  if (fault) throw badUsage((t) => t.commandErrors.badModel(plain(model), t.commandErrors.modelProblems[fault]));
  if (effort !== undefined && !EFFORT_NAME.test(effort)) throw badUsage((t) => t.commandErrors.badEffort);
  for (const flag of ['--profile', '--autocompact']) if (values.has(flag)) throw badUsage((t) => t.commandErrors.claudeOnly(flag));
  return { model, ...(effort !== undefined ? { effort } : {}) };
}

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
      throw badUsage((t) => t.commandErrors.unknownOption(token, `Usage: ${usage}`));
    } else {
      positionals.push(token);
    }
  }
  if (positionals.length > max) throw badUsage((t) => t.commandErrors.tooMany(usage));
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
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(Number(text))) throw badUsage((t) => t.commandErrors.badMax(text));
  return Number(text);
}

/** The settings `rein team edit` and `set` change (ADR 0010); at least one. `resume` takes no `--max`. */
function readChange(on: Set<string>, values: Map<string, string>, usage: string, optional = false): { tier?: Tier; worktrees?: boolean; max?: number } {
  const tier = values.get('--tier');
  if (tier !== undefined && !isTier(tier)) throw badUsage((t) => t.problems.badTier(tier));
  if (on.has('--worktrees') && on.has('--no-worktrees')) throw badUsage((t) => t.commandErrors.worktreesBoth(usage));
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

function parseRemove(rest: string[]): Extract<TeamArgs, { kind: 'remove' }> {
  const usage = 'rein team remove <member> [--discard] [--run <run>]';
  const { positionals, run, on } = readSimple(rest, 1, usage, ['--discard']);
  if (!positionals[0]) throw badUsage((t) => t.commandErrors.whichMember(usage));
  return { kind: 'remove', member: positionals[0], run, discard: on.has('--discard') };
}

function parseStatus(rest: string[]): Extract<TeamArgs, { kind: 'status' }> {
  const { positionals, run, on } = readSimple(rest, 1, 'rein team status [<run>] [--json]', ['--json']);
  return { kind: 'status', run: run ?? positionals[0], ...(on.has('--json') ? { json: true } : {}) };
}

function parseResume(rest: string[]): Extract<TeamArgs, { kind: 'resume' }> {
  const usage = 'rein team resume [<run>] [--print-cmd] [--context] [--with-my-setup] [--tier <t>] [--worktrees | --no-worktrees]';
  const { positionals, run, on, values } = readSimple(rest, 1, usage, ['--print-cmd', '--context', '--with-my-setup', '--worktrees', '--no-worktrees'], ['--tier']);
  if (on.has('--context') && on.has('--print-cmd')) throw new LocalizedError(MENU_TEXTS.en.contextOffer.withPrint, (texts) => texts.contextOffer.withPrint);
  return { kind: 'resume', run: run ?? positionals[0], printCmd: on.has('--print-cmd'), context: on.has('--context'), ...(on.has('--with-my-setup') ? { withMySetup: true } : {}), ...readChange(on, values, usage, true) };
}

function parseRefresh(rest: string[]): Extract<TeamArgs, { kind: 'refresh' }> {
  const usage = 'rein team refresh <member>... | --all [--force] [--run <run>]';
  const { positionals, run, on } = readSimple(rest, Infinity, usage, ['--all', '--force']);
  if (positionals.length && on.has('--all')) throw badUsage((t) => t.commandErrors.membersOrAll(usage));
  if (!positionals.length && !on.has('--all')) throw badUsage((t) => t.commandErrors.whichMember(usage));
  return { kind: 'refresh', members: positionals, all: on.has('--all'), force: on.has('--force'), run };
}

function parseEdit(rest: string[]): Extract<TeamArgs, { kind: 'edit' }> {
  const usage = 'rein team edit <team> [--tier <t>] [--worktrees | --no-worktrees] [--max <n>] [--project]';
  const { positionals, on, values } = readSimple(rest, 1, usage, ['--worktrees', '--no-worktrees', '--project'], ['--tier', '--max']);
  if (!positionals[0]) throw badUsage((t) => t.commandErrors.whichTeam(usage));
  return { kind: 'edit', team: positionals[0], project: on.has('--project'), ...readChange(on, values, usage) };
}

function parseQuota(rest: string[]): Extract<TeamArgs, { kind: 'quota' }> {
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

function parseCalls(rest: string[]): Extract<TeamArgs, { kind: 'calls' }> {
  const usage = 'rein team calls [<run>] [--max-model-calls warn=100,stop=200 | off]';
  const { positionals, run, values } = readSimple(rest, 1, usage, [], ['--max-model-calls']);
  return { kind: 'calls', run: positionals[0] ?? run, ...(values.has('--max-model-calls') ? { limit: values.get('--max-model-calls') } : {}) };
}

function parsePrune(rest: string[]): Extract<TeamArgs, { kind: 'prune' }> {
  const usage = 'rein team prune [<run>... | --all] [--yes] [--dry-run] [--discard]';
  const { positionals, run, on } = readSimple(rest, Infinity, usage, ['--all', '--yes', '--dry-run', '--discard']);
  const runs = run ? [...positionals, run] : positionals;
  if (runs.length && on.has('--all')) throw badUsage((t) => t.commandErrors.runsOrAll(usage));
  return { kind: 'prune', runs, all: on.has('--all'), yes: on.has('--yes'), dryRun: on.has('--dry-run'), discard: on.has('--discard') };
}

function parseTell(rest: string[]): Extract<TeamArgs, { kind: 'tell' }> {
  const [to, ...extra] = rest;
  // Never an argument: a shell could run part of a text on the way to it (ADR 0020, section 6).
  if (!to || to.startsWith('-') || extra.length) throw badUsage((t) => t.commandErrors.tellUsage);
  return { kind: 'tell', to };
}

function parseCopy(rest: string[]): Extract<TeamArgs, { kind: 'copy' }> {
  const usage = 'rein team copy [--delete [<date-time> | --all]] [--run <run>]';
  const { positionals, run, on } = readSimple(rest, 1, usage, ['--delete', '--all']);
  const [time] = positionals;
  const all = on.has('--all');
  if ((!on.has('--delete') && (all || time)) || (all && time)) throw new UsageError(`Usage: ${usage}`);
  return { kind: 'copy', delete: on.has('--delete'), ...(time ? { time } : {}), ...(all ? { all } : {}), ...(run ? { run } : {}) };
}

function parseMember(rest: string[]): Extract<TeamArgs, { kind: 'member' }> {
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

/** What a start reads: its arguments, and what is put together once all are read. */
interface StartDraft {
  start: StartArgs;
  quota: QuotaFlags;
  modelCalls?: string;
}

/** The options of a start that take a value. */
const START_VALUES = new Map<string, (draft: StartDraft, value: string) => void>([
  ['--members', ({ start }, value) => (start.members = names(value))],
  ['--lang', ({ start }, value) => (start.lang = value)],
  ['--model', ({ start }, value) => (start.model = value)],
  ['--effort', ({ start }, value) => (start.effort = value)],
  ['--tier', ({ start }, value) => {
    if (!isTier(value)) throw badUsage((t) => t.problems.badTier(value));
    start.tier = value;
  }],
  ['--autocompact', ({ start }, value) => (start.autocompact = parseWindow(value, 'for --autocompact', (t) => t.commandErrors.forFlag('--autocompact')))],
  ['--quota', ({ quota }, value) => (quota.limit = value)],
  ['--quota-margins', ({ quota }, value) => quota.margins.push(value)],
  ['--quota-resume', ({ quota }, value) => (quota.resume = value)],
  ['--max-model-calls', (draft, value) => (draft.modelCalls = value)],
  ['--profile', ({ start }, value) => (start.profile = { ...start.profile, name: value })],
  ['--profiles', ({ start }, value) => (start.profile = { ...start.profile, members: parseProfiles(value, MENU_TEXTS.en) })],
  ['--mode', ({ start }, value) => {
    if (!isPermissionMode(value)) throw badUsage((t) => t.commandErrors.badMode(PERMISSION_MODES.join(', ')));
    start.permission = value;
  }],
  ['--save', ({ start }, value) => (start.save = value)],
  ['--name', ({ start }, value) => (start.name = value)],
  ['--max', ({ start }, value) => (start.max = parseMax(value))],
  ['--allow', ({ start }, value) => (start.allow = names(value))],
  ['--recruit-model', ({ start }, value) => (start.recruitModel = value)],
  ['--recruit-effort', ({ start }, value) => (start.recruitEffort = value)],
  ['--recruit-autocompact', ({ start }, value) => (start.recruitAutocompact = parseWindow(value, 'for --recruit-autocompact', (t) => t.commandErrors.forFlag('--recruit-autocompact')))],
]);

/** The options of a start that take none. */
const START_SWITCHES = new Map<string, (start: StartArgs) => void>([
  ['--pt', (start) => (start.lang = 'pt-BR')],
  ['--no-env', (start) => (start.profile = { ...start.profile, noEnv: true })],
  ['--safe', (start) => (start.permission = 'default')],
  ['--project', (start) => (start.project = true)],
  ['--user', (start) => (start.user = true)],
  ['--print-cmd', (start) => (start.printCmd = true)],
  ['--no-worktrees', (start) => (start.noWorktrees = true)],
  ['--with-my-setup', (start) => (start.withMySetup = true)],
  ['--dynamic', (start) => (start.dynamic = true)],
]);

/** `rein team [<name>] …`: everything that names no subcommand starts a team. */
function parseStart(argv: string[], env: NodeJS.ProcessEnv, lang: string | undefined): StartArgs {
  const start: StartArgs = { kind: 'start', project: false, user: false, printCmd: false, dynamic: false, lang: lang ?? (env.REIN_LANG || undefined) };
  const draft: StartDraft = { start, quota: { margins: [] } };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    const name = token.startsWith('--') && token.includes('=') ? token.slice(0, token.indexOf('=')) : token;
    const valued = START_VALUES.get(name);
    const switched = START_SWITCHES.get(token);
    if (valued) {
      const { value, used } = takeValue(argv, i, name);
      valued(draft, value);
      i += used;
    } else if (switched) switched(start);
    else if (token.startsWith('-')) throw badUsage((t) => t.commandErrors.unknownOption(token, t.commandErrors.seeTeamHelp));
    else if (!start.team) start.team = token;
    else throw badUsage((t) => t.commandErrors.unexpected(token));
  }
  setStartQuota(start, draft.quota);
  if (draft.modelCalls !== undefined) setStartModelCalls(start, draft.modelCalls);
  refuseStart(start);
  return start;
}

function setStartQuota(start: StartArgs, quotaFlags: QuotaFlags): void {
  if (quotaFlags.limit !== undefined) {
    try {
      const change = quotaChange(quotaFlags, false);
      start.quota = applyQuotaChange(undefined, change);
      if (start.quota) refuseIdleMargins(change.windowMargins, start.quota);
    } catch (err) {
      if (err instanceof QuotaError) throw badUsage((t) => err.said(t.problems.quota));
      throw err;
    }
  } else if (quotaFlags.margins.length || quotaFlags.resume !== undefined) {
    throw badUsage((t) => t.commandErrors.marginsNeedQuota);
  }
}

function setStartModelCalls(start: StartArgs, text: string): void {
  try {
    start.modelCalls = parseModelCalls(text, undefined);
  } catch (err) {
    if (err instanceof ModelCallsError) throw badUsage((t) => err.said(t.problems.modelCalls));
    throw err;
  }
}

/** Stops on options that do not go together. */
function refuseStart(start: StartArgs): void {
  if (!start.dynamic) {
    const ofDynamic: Array<[string, boolean]> = [
      ['--max', start.max !== undefined],
      ['--allow', Boolean(start.allow)],
      ['--recruit-model', Boolean(start.recruitModel)],
      ['--recruit-effort', Boolean(start.recruitEffort)],
      ['--recruit-autocompact', Boolean(start.recruitAutocompact)],
    ];
    const flag = ofDynamic.find(([, given]) => given)?.[0];
    if (flag) throw badUsage((t) => t.commandErrors.needsDynamic(flag));
  }
  if (!start.team && !start.members && !start.dynamic) {
    throw badUsage((t) => t.commandErrors.noTeamNamed);
  }
  if (start.team && start.members) {
    throw badUsage((t) => t.commandErrors.nameOrMembers);
  }
  if (start.name && (!isValidName(start.name) || RESERVED_TEAM_NAMES.has(start.name))) {
    const named = start.name;
    throw badUsage((t) => t.commandErrors.badTeamName(named));
  }
  for (const flag of ['project', 'user'] as const) {
    if (start[flag] && !start.save) throw badUsage((t) => t.commandErrors.needsSave(flag));
  }
  if (start.project && start.user) throw badUsage((t) => t.commandErrors.projectOrUser);
}

/** `rein team add`. */
function parseAdd(rest: string[]): TeamArgs {
  const usage = 'rein team add <persona|member> [--new] [--name <member>] [--profile <name>] [--autocompact <window>] [--program opencode --model <provider/model> [--effort <variant>]] [--run <run>] [--print-cmd]';
  const { positionals, run, name, on, values } = readSimple(rest, 1, usage, ['--new', '--print-cmd'], ['--autocompact', '--profile', '--program', '--model', '--effort']);
  if (!positionals[0]) throw badUsage((t) => t.commandErrors.whichPersona(usage));
  const window = values.get('--autocompact');
  const autocompact = window === undefined ? undefined : parseWindow(window, 'for --autocompact', (t) => t.commandErrors.forFlag('--autocompact'));
  const profile = values.get('--profile');
  const program = readProgram(values, usage);
  return { kind: 'add', target: positionals[0], name, run, autocompact, ...(profile !== undefined ? { profile } : {}), ...(program ? { program } : {}), fresh: on.has('--new'), printCmd: on.has('--print-cmd') };
}

function parseList(rest: string[]): TeamArgs {
  readSimple(rest, 0, 'rein team list');
  return { kind: 'list' };
}

function parseAttach(rest: string[]): TeamArgs {
  const { positionals, run } = readSimple(rest, 1, 'rein team attach [<member>|lead] [--run <run>]');
  return { kind: 'attach', member: positionals[0], run };
}

function parseSweep(rest: string[]): TeamArgs {
  const { positionals, run } = readSimple(rest, Infinity, 'rein team sweep [<member>...] [--run <run>]');
  return { kind: 'sweep', members: positionals, run };
}

function parseStop(rest: string[]): TeamArgs {
  const { positionals, run } = readSimple(rest, 1, 'rein team stop [<run>]');
  return { kind: 'stop', run: run ?? positionals[0] };
}

function parseSet(rest: string[]): TeamArgs {
  const usage = 'rein team set [--run <run>] [--tier <t>] [--worktrees | --no-worktrees] [--max <n>]';
  const { run, on, values } = readSimple(rest, 0, usage, ['--worktrees', '--no-worktrees'], ['--tier', '--max']);
  return { kind: 'set', run, ...readChange(on, values, usage) };
}

/** The subcommands of `rein team`, each with what reads the arguments after its word. */
const SUBCOMMANDS: Readonly<Record<string, (rest: string[]) => TeamArgs>> = {
  'lead-session': parseLeadSession,
  list: parseList,
  add: parseAdd,
  attach: parseAttach,
  remove: parseRemove,
  sweep: parseSweep,
  status: parseStatus,
  stop: parseStop,
  resume: parseResume,
  refresh: parseRefresh,
  edit: parseEdit,
  quota: parseQuota,
  calls: parseCalls,
  set: parseSet,
  prune: parsePrune,
  tell: parseTell,
  copy: parseCopy,
  member: parseMember,
};

export const TEAM_SUBCOMMANDS: readonly string[] = Object.keys(SUBCOMMANDS);

/** Parses the arguments after `rein team`. */
export function parseTeamArgs(argv: string[], env: NodeJS.ProcessEnv = process.env, lang?: string): TeamArgs {
  const [first, ...rest] = argv;
  if (first === undefined) return { kind: 'menu', ...(lang !== undefined ? { lang } : {}) };
  const subcommand = Object.hasOwn(SUBCOMMANDS, first) ? SUBCOMMANDS[first] : undefined;
  // Before anything reads what stands beside it: a command asked for help is never run.
  if (first === 'help' || argv.includes('--help') || argv.includes('-h')) return { kind: 'help', ...(subcommand ? { command: first } : {}) };
  const menuLang = languageOnly(argv);
  if (menuLang) return { kind: 'menu', lang: menuLang };

  return subcommand ? subcommand(rest) : parseStart(argv, env, lang);
}
